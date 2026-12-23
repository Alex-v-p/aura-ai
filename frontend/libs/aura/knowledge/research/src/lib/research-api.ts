import { Injectable } from '@angular/core';
import {
  AURA_API_OPERATIONS,
  type AuraApiOperations,
  type AuraOperationDescriptor,
  type AuraOperationId,
  type AuraOperationInput,
  type AuraOperationResponse,
  type CreateResearchRequest,
  type GeneratedArtifactDetail,
  type GeneratedArtifactPreview,
  type ReplaceResearchSettingsRequest,
  type ResearchAdmission,
  type ResearchBudget,
  type ResearchDetail,
  type ResearchEvidencePage,
  type ResearchPage,
  type ResearchSettings,
  type Session,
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
import type { ResearchApi, ResearchListQuery, ResearchStreamEvent } from './research-models';

type StreamState = 'connected' | 'disconnected' | 'unauthorized' | 'malformed' | 'gap';

const MAX_STREAM_ATTEMPTS = 6;
const SESSION_EXPIRED = 'Your session has expired.';

function input<K extends AuraOperationId>(
  path: AuraApiOperations[K]['path'],
  query: AuraApiOperations[K]['query'],
  headers: AuraApiOperations[K]['headers'],
  body?: AuraApiOperations[K]['body'],
): AuraOperationInput<K> {
  return { path, query, headers, ...(body === undefined ? {} : { body }) } as AuraOperationInput<K>;
}

@Injectable({ providedIn: 'root' })
export class AuraResearchApi implements ResearchApi {
  private readonly transport = new ResearchTransport();
  private readonly session = new CsrfSession(
    (signal) =>
      this.transport
        .execute(AURA_API_OPERATIONS.getSession, input<'getSession'>({}, {}, {}), signal)
        .then((value) => (value as Session).csrfToken),
    () => new ResearchApiError(401, SESSION_EXPIRED),
  );

  clearSession(): void {
    this.session.clearSession();
    this.transport.clear();
  }

  async getSettings(signal?: AbortSignal): Promise<ResearchSettings> {
    await this.session.ensure(signal);
    return this.execute('getResearchSettings', input<'getResearchSettings'>({}, {}, {}), signal);
  }

  async replaceSettings(
    body: ReplaceResearchSettingsRequest,
    signal?: AbortSignal,
    idempotencyKey?: string,
  ): Promise<ResearchSettings> {
    await this.session.ensure(signal);
    return this.execute(
      'replaceResearchSettings',
      input<'replaceResearchSettings'>({}, {}, this.headers(idempotencyKey ?? 'settings'), body),
      signal,
    );
  }

  async list(query: ResearchListQuery = {}, signal?: AbortSignal): Promise<ResearchPage> {
    await this.session.ensure(signal);
    return this.execute(
      'listResearchTasks',
      input<'listResearchTasks'>({}, { limit: 50, ...query }, {}),
      signal,
    );
  }

  async create(
    body: CreateResearchRequest,
    signal?: AbortSignal,
    idempotencyKey?: string,
  ): Promise<ResearchAdmission> {
    await this.session.ensure(signal);
    return this.execute(
      'createResearchTask',
      input<'createResearchTask'>({}, {}, this.headers(idempotencyKey ?? 'create'), body),
      signal,
    );
  }

  async get(id: string, signal?: AbortSignal): Promise<ResearchDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'getResearchTask',
      input<'getResearchTask'>({ research_id: id }, {}, {}),
      signal,
    );
  }

  async evidence(id: string, signal?: AbortSignal, cursor?: string): Promise<ResearchEvidencePage> {
    await this.session.ensure(signal);
    return this.execute(
      'listResearchEvidence',
      input<'listResearchEvidence'>({ research_id: id }, { limit: 50, ...(cursor ? { cursor } : {}) }, {}),
      signal,
    );
  }

  async cancel(
    id: string,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<ResearchDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'cancelResearchTask',
      input<'cancelResearchTask'>({ research_id: id }, {}, this.headers(key), { expectedVersion }),
      signal,
    );
  }

  async extend(
    id: string,
    expectedVersion: number,
    cumulativeBudget: ResearchBudget,
    key: string,
    signal?: AbortSignal,
  ): Promise<ResearchDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'extendResearchTask',
      input<'extendResearchTask'>({ research_id: id }, {}, this.headers(key), {
        expectedVersion,
        cumulativeBudget,
      }),
      signal,
    );
  }

  async delete(
    id: string,
    expectedVersion: number,
    linked: boolean,
    key: string,
    signal?: AbortSignal,
  ): Promise<ResearchDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'deleteResearchContent',
      input<'deleteResearchContent'>({ research_id: id }, {}, this.headers(key), {
        expectedVersion,
        deleteLinkedArtifacts: linked,
      }),
      signal,
    );
  }

  async retryCleanup(
    id: string,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<ResearchDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'retryResearchCleanup',
      input<'retryResearchCleanup'>({ research_id: id }, {}, this.headers(key), {
        expectedVersion,
      }),
      signal,
    );
  }

  async reconcileCleanup(
    id: string,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<ResearchDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'reconcileResearchCleanup',
      input<'reconcileResearchCleanup'>({ research_id: id }, {}, this.headers(key), {
        expectedVersion,
      }),
      signal,
    );
  }

  /** The linked "Made by Aura" report (title and state). */
  async artifact(artifactId: string, signal?: AbortSignal): Promise<GeneratedArtifactDetail> {
    await this.session.ensure(signal);
    return this.execute(
      'getGeneratedArtifact',
      input<'getGeneratedArtifact'>({ artifact_id: artifactId }, {}, {}),
      signal,
    );
  }

  /** The linked report's text, used for the summary and key findings in the report drawer. */
  async artifactPreview(artifactId: string, signal?: AbortSignal): Promise<GeneratedArtifactPreview> {
    await this.session.ensure(signal);
    return this.execute(
      'previewGeneratedArtifact',
      input<'previewGeneratedArtifact'>({ artifact_id: artifactId }, {}, {}),
      signal,
    );
  }

  subscribe(
    taskId: string,
    lastEventId: string | null,
    onEvent: (event: ResearchStreamEvent) => void,
    onState: (state: StreamState) => void,
  ): () => void {
    return this.transport.stream(taskId, lastEventId, onEvent, onState);
  }

  private async execute<K extends AuraOperationId>(
    operation: K,
    request: AuraOperationInput<K>,
    signal?: AbortSignal,
  ): Promise<AuraOperationResponse<K>> {
    try {
      return await this.transport.execute(AURA_API_OPERATIONS[operation], request, signal);
    } catch (error) {
      if (error instanceof ResearchApiError && (error.status === 401 || error.status === 403)) {
        this.clearSession();
      }
      throw error;
    }
  }

  private headers(key: string): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return {
      'X-CSRF-Token': this.session.currentToken(),
      'Idempotency-Key': key === 'create' || key === 'settings' ? createIdempotencyKey() : key,
    };
  }
}

export class ResearchTransport {
  private readonly http = new AuraHttpTransport({
    cache: 'no-store',
    omitQueryValues: 'empty',
    toError: (response) =>
      new ResearchApiError(
        response.status,
        response.status === 401
          ? SESSION_EXPIRED
          : response.status === 403
            ? 'You do not have permission to access research.'
            : 'Aura could not complete that research action.',
      ),
  });

  clear(): void {
    this.http.abortAll();
  }

  async execute<K extends AuraOperationId>(
    descriptor: AuraOperationDescriptor,
    request: AuraOperationInput<K>,
    signal?: AbortSignal,
  ): Promise<AuraOperationResponse<K>> {
    const raw: AuraRequestInput = { ...(request as AuraRequestInput), signal };
    return (await this.http.send(
      { method: descriptor.method, pathTemplate: descriptor.pathTemplate },
      raw,
    )) as AuraOperationResponse<K>;
  }

  stream(
    taskId: string,
    lastEventId: string | null,
    onEvent: (event: ResearchStreamEvent) => void,
    onState: (state: StreamState) => void,
  ): () => void {
    const controller = new AbortController();
    let cursor = lastEventId;
    let attempts = 0;
    let stopped = false;
    const run = async (): Promise<void> => {
      while (!stopped && !controller.signal.aborted && attempts < MAX_STREAM_ATTEMPTS) {
        try {
          const response = await fetch(`/api/v1/tasks/${encodeURIComponent(taskId)}/events`, {
            credentials: 'include',
            cache: 'no-store',
            headers: sseHeaders(cursor),
            signal: controller.signal,
          });
          if (response.status === 401 || response.status === 403) {
            onState('unauthorized');
            return;
          }
          if (response.status === 410) {
            cursor = null;
            onState('gap');
            attempts += 1;
            if (attempts >= MAX_STREAM_ATTEMPTS) return;
            await abortableDelay(backoffDelay(attempts), controller.signal);
            continue;
          }
          if (!response.ok || !response.body) throw new Error('stream unavailable');
          onState('connected');
          let malformed = false;
          const result = await readSseStream(
            response.body,
            (block) => {
              const event = parseEvent(block);
              if (!event) {
                malformed = true;
                return;
              }
              if (event.taskId === taskId && event.eventId !== cursor) {
                cursor = event.eventId;
                onEvent(event);
              }
            },
            controller.signal,
          );
          if (result.rest.trim()) malformed = true;
          if (malformed) onState('malformed');
          if (result.ended && !stopped) onState('disconnected');
        } catch {
          if (stopped || controller.signal.aborted) return;
          onState('disconnected');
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

function parseEvent(block: string): ResearchStreamEvent | null {
  const { id, data } = parseSseBlock(block);
  if (!id || !data) return null;
  try {
    const value = JSON.parse(data) as Partial<ResearchStreamEvent>;
    if (
      value.eventId !== id ||
      typeof value.taskId !== 'string' ||
      typeof value.sourceVersion !== 'number' ||
      typeof value.occurredAt !== 'string' ||
      typeof value.sourceKind !== 'string' ||
      typeof value.sourceId !== 'string'
    ) {
      return null;
    }
    return value as ResearchStreamEvent;
  } catch {
    return null;
  }
}

export class ResearchApiError extends ApiError {
  constructor(
    override readonly status: number,
    message: string,
  ) {
    super(status, message);
    this.name = 'ResearchApiError';
  }
}

/** 32 hex characters; research keeps this format instead of a UUID. */
function createIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else {
    const now = Date.now();
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (now + index * 31) & 255;
  }
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}
