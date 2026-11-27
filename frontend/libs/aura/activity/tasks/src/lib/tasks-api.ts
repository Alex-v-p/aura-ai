import { Injectable } from '@angular/core';
import {
  AURA_API_OPERATIONS,
  type DurableTaskDetail,
  type DurableTaskPage,
  type Session,
  type TaskCommandReceipt,
  type TaskStreamEvent,
} from '@aura/aura-api-client';
import {
  abortableDelay,
  ApiError,
  AuraHttpTransport,
  backoffDelay,
  CsrfSession,
  parseSseBlock,
  readSseStream,
  sseHeaders,
  type AuraRequestInput,
} from '@aura/aura-http';
import type { TaskListQuery, TasksApi } from './tasks-models';

type StreamState = 'connected' | 'disconnected' | 'unauthorized' | 'malformed' | 'gap';
type Descriptor = { readonly method: string; readonly pathTemplate: string };
type RequestParts = {
  path: Record<string, string>;
  query: Record<string, unknown>;
  headers: Record<string, string>;
  body: unknown;
};

const MAX_STREAM_ATTEMPTS = 6;

/** Sign-in URL that brings the owner back to `returnTo` (a same-site path) afterwards. */
export function tasksLoginHref(returnTo = '/tasks'): string {
  const path = returnTo.startsWith('/') && !returnTo.startsWith('//') && returnTo.length <= 2048 ? returnTo : '/tasks';
  return `${AURA_API_OPERATIONS.startLogin.pathTemplate}?${new URLSearchParams({ return_to: path }).toString()}`;
}
const SESSION_DENIED = 'Your session ended. Sign in again to see your tasks.';

@Injectable({ providedIn: 'root' })
export class AuraTasksApi implements TasksApi {
  private readonly transport = new TaskTransport();
  private readonly session = new CsrfSession(
    (signal) =>
      this.transport
        .json(
          AURA_API_OPERATIONS.getSession,
          { path: {}, query: {}, headers: {}, body: undefined },
          signal,
        )
        .then((value) => (value as Session).csrfToken),
    () => new TasksApiError(401, SESSION_DENIED),
  );

  clearSession(): void {
    this.session.clearSession();
    this.transport.abort();
  }

  async list(query: TaskListQuery = {}, signal?: AbortSignal): Promise<DurableTaskPage> {
    await this.session.ensure(signal);
    return this.transport.json(
      AURA_API_OPERATIONS.listDurableTasks,
      { path: {}, query: { limit: 50, ...query }, headers: {}, body: undefined },
      signal,
    ) as Promise<DurableTaskPage>;
  }

  async get(id: string, signal?: AbortSignal): Promise<DurableTaskDetail> {
    await this.session.ensure(signal);
    return this.transport.json(
      AURA_API_OPERATIONS.getDurableTask,
      { path: { task_id: id }, query: {}, headers: {}, body: undefined },
      signal,
    ) as Promise<DurableTaskDetail>;
  }

  async cancel(
    id: string,
    version: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<TaskCommandReceipt> {
    await this.session.ensure(signal);
    return this.command(
      AURA_API_OPERATIONS.cancelDurableTask,
      id,
      version,
      key,
      signal,
    ) as Promise<TaskCommandReceipt>;
  }

  async retry(
    id: string,
    version: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<TaskCommandReceipt> {
    await this.session.ensure(signal);
    return this.command(
      AURA_API_OPERATIONS.retryDurableTask,
      id,
      version,
      key,
      signal,
    ) as Promise<TaskCommandReceipt>;
  }

  subscribe(
    id: string,
    lastEventId: string | null,
    onEvent: (event: TaskStreamEvent) => void,
    onState?: (state: StreamState) => void,
  ): () => void {
    return this.transport.stream(id, lastEventId, onEvent, onState);
  }

  private command(
    descriptor: Descriptor,
    id: string,
    version: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.json(
      descriptor,
      {
        path: { task_id: id },
        query: {},
        headers: { 'X-CSRF-Token': this.session.currentToken(), 'Idempotency-Key': key },
        body: { expectedSourceVersion: version },
      },
      signal,
    );
  }
}

export class TaskTransport {
  private readonly http = new AuraHttpTransport({
    cache: 'no-store',
    omitQueryValues: 'undefined',
    toError: (response) =>
      new TasksApiError(
        response.status,
        response.status === 401 || response.status === 403
          ? SESSION_DENIED
          : "Aura couldn't load your tasks.",
      ),
  });

  abort(): void {
    this.http.abortAll();
  }

  json(descriptor: Descriptor, input: RequestParts, signal?: AbortSignal): Promise<unknown> {
    const request: AuraRequestInput = { ...input, signal };
    return this.http.send(
      { method: descriptor.method, pathTemplate: descriptor.pathTemplate },
      request,
    );
  }

  stream(
    id: string,
    lastEventId: string | null,
    onEvent: (event: TaskStreamEvent) => void,
    onState?: (state: StreamState) => void,
  ): () => void {
    const controller = new AbortController();
    let attempts = 0;
    let stopped = false;
    let current = lastEventId;
    const run = async (): Promise<void> => {
      while (!stopped && !controller.signal.aborted && attempts < MAX_STREAM_ATTEMPTS) {
        try {
          const response = await fetch(`/api/v1/tasks/${encodeURIComponent(id)}/events`, {
            credentials: 'include',
            cache: 'no-store',
            headers: sseHeaders(current),
            signal: controller.signal,
          });
          if (response.status === 401 || response.status === 403) {
            onState?.('unauthorized');
            return;
          }
          if (response.status === 410) {
            current = null;
            onState?.('gap');
            attempts += 1;
            if (attempts >= MAX_STREAM_ATTEMPTS) return;
            await abortableDelay(backoffDelay(attempts), controller.signal);
            continue;
          }
          if (!response.ok || !response.body) throw new Error('stream unavailable');
          onState?.('connected');
          let malformed = false;
          const result = await readSseStream(
            response.body,
            (block) => {
              const event = parseEvent(block);
              if (!event) {
                malformed = true;
                return;
              }
              if (event.taskId === id && event.eventId !== current) {
                current = event.eventId;
                onEvent(event);
              }
            },
            controller.signal,
          );
          if (result.rest.trim()) malformed = true;
          if (malformed) onState?.('malformed');
          if (result.ended && !stopped) onState?.('disconnected');
        } catch {
          if (stopped || controller.signal.aborted) return;
          onState?.('disconnected');
        }
        if (stopped || controller.signal.aborted) return;
        attempts += 1;
        if (attempts >= MAX_STREAM_ATTEMPTS) return;
        await abortableDelay(backoffDelay(attempts), controller.signal);
      }
    };
    void run();
    return () => {
      stopped = true;
      controller.abort();
    };
  }
}

function parseEvent(block: string): TaskStreamEvent | null {
  const { id, data } = parseSseBlock(block);
  if (!id || !data) return null;
  try {
    const value = JSON.parse(data) as Partial<TaskStreamEvent>;
    if (
      value.eventId !== id ||
      typeof value.taskId !== 'string' ||
      typeof value.sourceKind !== 'string' ||
      typeof value.sourceId !== 'string' ||
      typeof value.sourceVersion !== 'number' ||
      typeof value.occurredAt !== 'string'
    ) {
      return null;
    }
    return value as TaskStreamEvent;
  } catch {
    return null;
  }
}

export class TasksApiError extends ApiError {
  constructor(
    override readonly status: number,
    message: string,
  ) {
    super(status, message);
    this.name = 'TasksApiError';
  }
}
