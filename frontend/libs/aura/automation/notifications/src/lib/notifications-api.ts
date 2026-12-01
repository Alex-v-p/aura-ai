import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type NotificationStatus,
  type NotificationStreamEvent,
} from '@aura/aura-api-client';
import {
  AuraHttpTransport,
  createIdempotencyKey,
  parseSseBlock,
  problemMessage,
  readProblemBody,
  readSseStream,
} from '@aura/aura-http';
import {
  acknowledgeUnreadInBatches,
  acknowledgeUnreadOneByOne,
  isValidNotificationEvent,
  NotificationApiError,
  type AcknowledgeAllOptions,
  type AcknowledgeAllResult,
  type NotificationBulkAnswer,
  type NotificationBulkRequest,
  type NotificationEvent,
  type NotificationPage,
  type NotificationRecord,
  type NotificationStream,
  type NotificationsApi,
} from './notification-models';
import { NotificationSessionHydrator } from './notification-session-hydration';

function emptyInput(): {
  path: Record<string, never>;
  query: Record<string, never>;
  headers: Record<string, never>;
  body: never;
} {
  return { path: {}, query: {}, headers: {}, body: undefined as never };
}

const idempotencyKey = (): string => createIdempotencyKey();

async function notificationError(response: Response): Promise<NotificationApiError> {
  const detail = problemMessage(await readProblemBody(response));
  return new NotificationApiError(
    response.status,
    detail || 'The notification request could not be completed.',
    response.status >= 500 || response.status === 409 || response.status === 429,
  );
}

@Injectable({ providedIn: 'root' })
export class AuraNotificationsApi implements NotificationsApi {
  private readonly client = new AuraApiClient(
    new AuraHttpTransport({ toError: notificationError }),
  );
  private readonly session = new NotificationSessionHydrator(
    () => this.client.execute('getSession', emptyInput()).then((value) => value.csrfToken),
    () => new NotificationApiError(401, 'Session changed.'),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async list(cursor?: string, status?: NotificationStatus): Promise<NotificationPage> {
    await this.ensureSession();
    return this.client.execute('listNotifications', {
      ...emptyInput(),
      query: { limit: 50, ...(cursor ? { cursor } : {}), ...(status ? { status } : {}) },
    });
  }

  async get(id: string): Promise<NotificationRecord> {
    await this.ensureSession();
    return this.client.execute('getNotification', {
      ...emptyInput(),
      path: { notification_id: id },
    });
  }

  async acknowledge(id: string, expectedVersion: number): Promise<NotificationRecord> {
    await this.ensureSession();
    return this.client.execute('acknowledgeNotification', {
      ...emptyInput(),
      path: { notification_id: id },
      headers: this.mutationHeaders(),
      body: { expectedVersion },
    });
  }

  /**
   * Core's bulk `POST /notifications/acknowledge-all` (up to 500 per call, repeated while
   * `hasMore`, each call with a new Idempotency-Key). Falls back to the per-item loop only when
   * the endpoint is missing (404/405 from an older Core).
   */
  acknowledgeAllUnread(options: AcknowledgeAllOptions = {}): Promise<AcknowledgeAllResult> {
    return acknowledgeUnreadInBatches((body) => this.acknowledgeBatch(body), () => acknowledgeUnreadOneByOne(this, options), options);
  }

  private async acknowledgeBatch(body: NotificationBulkRequest): Promise<NotificationBulkAnswer> {
    await this.ensureSession();
    return this.client.execute('acknowledgeAllNotifications', {
      ...emptyInput(),
      headers: this.mutationHeaders(),
      body,
    });
  }

  stream(
    lastEventId: string | undefined,
    onEvent: (event: NotificationEvent) => void,
    onError: (error: NotificationApiError) => void,
  ): NotificationStream {
    const controller = new AbortController();
    void this.readStream(lastEventId, onEvent, onError, controller.signal);
    return { close: () => controller.abort() };
  }

  private async readStream(
    lastEventId: string | undefined,
    onEvent: (event: NotificationEvent) => void,
    onError: (error: NotificationApiError) => void,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      await this.ensureSession();
      const response = await fetch('/api/v1/notifications/stream', {
        credentials: 'include',
        headers: {
          Accept: 'text/event-stream',
          ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
        },
        signal,
      });
      if (!response.ok) {
        onError(
          new NotificationApiError(
            response.status,
            response.status === 401
              ? 'Your session has expired.'
              : 'The notification stream is temporarily unavailable.',
            response.status >= 500 || response.status === 410 || response.status === 429,
          ),
        );
        return;
      }
      if (!response.body) {
        onError(new NotificationApiError(null, 'The notification stream returned no body.'));
        return;
      }
      await readSseStream(response.body, (block) => this.parseEvent(block, onEvent), signal);
      if (!signal.aborted)
        onError(new NotificationApiError(null, 'The notification stream closed.'));
    } catch (error: unknown) {
      if (signal.aborted) return;
      onError(
        error instanceof NotificationApiError
          ? error
          : new NotificationApiError(null, 'Aura could not keep the notification stream open.'),
      );
    }
  }

  private parseEvent(block: string, onEvent: (event: NotificationEvent) => void): void {
    const message = parseSseBlock(block);
    if (message.data === null || message.event === 'heartbeat') return;
    try {
      const payload = JSON.parse(message.data) as NotificationStreamEvent;
      if (!isValidNotificationEvent(payload)) return;
      onEvent(payload);
    } catch {
      // Durable reconciliation on reconnect is authoritative.
    }
  }

  private async ensureSession(): Promise<void> {
    await this.session.ensure();
  }

  private mutationHeaders(): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return {
      'X-CSRF-Token': this.session.currentToken(),
      'Idempotency-Key': idempotencyKey(),
    };
  }
}
