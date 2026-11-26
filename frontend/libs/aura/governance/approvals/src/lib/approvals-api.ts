import { Injectable } from '@angular/core';
import { AURA_API_OPERATIONS, AuraApiClient, type ApprovalEvent } from '@aura/aura-api-client';
import {
  AuraHttpTransport,
  parseSseBlock,
  problemMessage,
  readProblemBody,
  splitSseBlocks,
  sseHeaders,
} from '@aura/aura-http';
import {
  approvalStreamBlockWithinBounds,
  approvalStreamBufferWithinBounds,
  createUuidV4,
  isValidApprovalEvent,
  ApprovalApiError,
  type ApprovalDetail,
  type ApprovalPage,
  type ApprovalStream,
  type ApprovalStreamEvent,
  type ApprovalSummary,
  type ApprovalsApi,
  type ApprovalStatus,
} from './approval-models';
import { ApprovalSessionHydrator } from './approval-session-hydration';

function emptyInput(): {
  path: Record<string, never>;
  query: Record<string, never>;
  headers: Record<string, never>;
  body: never;
} {
  return { path: {}, query: {}, headers: {}, body: undefined as never };
}

const key = (): string => createUuidV4();

async function approvalError(response: Response): Promise<ApprovalApiError> {
  const detail = problemMessage(await readProblemBody(response));
  return new ApprovalApiError(
    response.status,
    detail || 'The approval request could not be completed.',
    response.status >= 500 || response.status === 409 || response.status === 429,
  );
}

@Injectable({ providedIn: 'root' })
export class AuraApprovalsApi implements ApprovalsApi {
  private readonly client = new AuraApiClient(new AuraHttpTransport({ toError: approvalError }));
  private readonly session = new ApprovalSessionHydrator(
    () => this.client.execute('getSession', emptyInput()).then((value) => value.csrfToken),
    () => new ApprovalApiError(401, 'Session changed.'),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async list(cursor?: string, status?: ApprovalStatus): Promise<ApprovalPage> {
    await this.ensureSession();
    return this.client.execute('listApprovals', {
      ...emptyInput(),
      query: { limit: 50, ...(cursor ? { cursor } : {}), ...(status ? { status } : {}) },
    }) as Promise<ApprovalPage>;
  }

  async get(id: string): Promise<ApprovalDetail> {
    await this.ensureSession();
    return this.client.execute('getApproval', {
      ...emptyInput(),
      path: { approval_id: id },
    }) as Promise<ApprovalDetail>;
  }

  async approve(id: string, expectedVersion: number): Promise<ApprovalSummary> {
    await this.ensureSession();
    return this.client.execute('approveApproval', {
      ...emptyInput(),
      path: { approval_id: id },
      headers: this.mutationHeaders(),
      body: { expectedVersion },
    }) as Promise<ApprovalSummary>;
  }

  async reject(id: string, expectedVersion: number): Promise<ApprovalSummary> {
    await this.ensureSession();
    return this.client.execute('rejectApproval', {
      ...emptyInput(),
      path: { approval_id: id },
      headers: this.mutationHeaders(),
      body: { expectedVersion },
    }) as Promise<ApprovalSummary>;
  }

  stream(
    lastEventId: string | undefined,
    onEvent: (event: ApprovalStreamEvent) => void,
    onError: (error: ApprovalApiError) => void,
  ): ApprovalStream {
    const controller = new AbortController();
    void this.readStream(lastEventId, onEvent, onError, controller.signal);
    return { close: () => controller.abort() };
  }

  private async readStream(
    lastEventId: string | undefined,
    onEvent: (event: ApprovalStreamEvent) => void,
    onError: (error: ApprovalApiError) => void,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      await this.ensureSession();
      const response = await fetch(AURA_API_OPERATIONS.streamApprovals.pathTemplate, {
        credentials: 'include',
        headers: sseHeaders(lastEventId),
        signal,
      });
      if (!response.ok) {
        onError(
          new ApprovalApiError(
            response.status,
            response.status === 401
              ? 'Your session has expired.'
              : 'The approval stream is temporarily unavailable.',
            response.status >= 500 || response.status === 410 || response.status === 429,
          ),
        );
        return;
      }
      if (!response.body) {
        onError(new ApprovalApiError(null, 'The approval stream returned no body.'));
        return;
      }
      // Read chunk by chunk (not readSseStream) so the buffer bound is checked before appending.
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!signal.aborted) {
        const chunk = await reader.read();
        if (signal.aborted) return;
        if (chunk.done) break;
        const decoded = decoder.decode(chunk.value, { stream: true });
        if (!approvalStreamBufferWithinBounds(buffer, decoded)) {
          onError(
            new ApprovalApiError(null, 'The approval stream exceeded its safety limit.', false),
          );
          return;
        }
        const parsed = splitSseBlocks(buffer + decoded);
        buffer = parsed.rest;
        for (const block of parsed.blocks) {
          if (this.parseEvent(block, onEvent) === 'overflow') {
            onError(
              new ApprovalApiError(null, 'The approval event exceeded its safety limit.', false),
            );
            return;
          }
        }
      }
      if (!signal.aborted) onError(new ApprovalApiError(null, 'The approval stream closed.'));
    } catch (error: unknown) {
      if (!signal.aborted) {
        onError(
          error instanceof ApprovalApiError
            ? error
            : new ApprovalApiError(null, 'Aura could not keep the approval stream open.'),
        );
      }
    }
  }

  private parseEvent(
    block: string,
    onEvent: (event: ApprovalStreamEvent) => void,
  ): 'ok' | 'ignored' | 'overflow' {
    if (!approvalStreamBlockWithinBounds(block)) return 'overflow';
    const message = parseSseBlock(block);
    if (message.data === null || message.event === 'heartbeat') return 'ignored';
    try {
      const payload = JSON.parse(message.data) as ApprovalStreamEvent;
      if (isValidApprovalEvent(payload)) onEvent(payload as ApprovalEvent);
    } catch {
      /* Authoritative reconciliation handles malformed replay data. */
    }
    return 'ok';
  }

  private async ensureSession(): Promise<void> {
    await this.session.ensure();
  }

  private mutationHeaders(): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return { 'X-CSRF-Token': this.session.currentToken(), 'Idempotency-Key': key() };
  }
}
