import { Injectable } from '@angular/core';
import {
  AURA_API_OPERATIONS,
  AuraApiClient,
  type ConversationDetail,
  type ConversationBranchDetail as ApiConversationBranchDetail,
  type ConversationBranchPage as ApiConversationBranchPage,
  type ConversationBranchSummary as ApiConversationBranchSummary,
  type ConversationPage,
  type ConversationArchiveState,
  type ConversationRunAccepted,
  type ConversationSummary,
  type MemoryCandidateDetail,
  type MemoryDetail,
  type MemoryScope,
  type ModelCatalog,
  type Run,
  type RunEvent,
  type RunMemoryActivitySnapshot,
  type Session,
} from '@aura/aura-api-client';
import {
  AuraHttpTransport,
  createIdempotencyKey,
  readProblemBody,
  readSseStream,
} from '@aura/aura-http';
import type { AttachmentSelection } from './conversation-attachments';

export type ConversationBranchSummary = ApiConversationBranchSummary;
export type ConversationBranchDetail = ApiConversationBranchDetail;
export type ConversationBranchRunAccepted = ConversationRunAccepted;
export type ConversationBranchPage = ApiConversationBranchPage;

export interface ConversationApiError {
  readonly message: string;
  readonly code?: string;
  readonly retryable: boolean;
  readonly status?: number;
  readonly traceId?: string;
}

export class ConversationRequestError extends Error implements ConversationApiError {
  readonly code?: string;
  readonly retryable: boolean;
  readonly status?: number;
  readonly traceId?: string;

  constructor(error: ConversationApiError) {
    super(error.message);
    this.name = 'ConversationRequestError';
    this.code = error.code;
    this.retryable = error.retryable;
    this.status = error.status;
    this.traceId = error.traceId;
  }
}

export interface RunEventSubscription {
  readonly close: () => void;
}

export interface ConversationListFilters {
  readonly q?: string;
  readonly agentProfileId?: string;
  readonly modelId?: string;
  readonly runStatus?: Run['status'];
  readonly archiveState?: ConversationArchiveState;
  readonly activityFrom?: string;
  readonly activityTo?: string;
  /** Only pinned (true) or only unpinned (false) chats. */
  readonly pinned?: boolean;
}

/** Fields a metadata PATCH may change. `pinned` is audited as conversation.pin/unpin. */
export interface ConversationMetadataUpdate {
  readonly title?: string;
  readonly archived?: boolean;
  readonly pinned?: boolean;
  readonly version: number;
}

/** The Library artifact created from a saved assistant answer. */
export interface SavedAnswerArtifact {
  readonly artifactId: string;
  readonly title: string;
  readonly createdAt: string;
}

/**
 * A parsed SSE payload and its transport cursor.  The cursor comes from the
 * SSE `id` field, not from the JSON payload: liveness heartbeats deliberately
 * have no `id` and therefore must never advance reconnect state.
 */
export type RunEventHandler = (event: RunEvent, cursor?: string) => void;

export interface ConversationApi {
  getSession(): Promise<Session>;
  startLogin(returnTo?: string): void;
  logout(csrfToken: string): Promise<void>;
  listModels(): Promise<ModelCatalog>;
  listConversations(cursor?: string, filters?: ConversationListFilters): Promise<ConversationPage>;
  getConversation(conversationId: string): Promise<ConversationDetail>;
  updateConversationMetadata?(
    conversationId: string,
    metadata: ConversationMetadataUpdate,
    idempotencyKey: string,
  ): Promise<ConversationSummary>;
  createConversation(
    message: string,
    modelId: string,
    idempotencyKey: string,
    agentRevisionId?: string,
    personaRevisionId?: string,
    clientTimeZone?: string,
    attachments?: ReadonlyArray<AttachmentSelection>,
  ): Promise<ConversationRunAccepted>;
  updateConversation(
    conversationId: string,
    modelId: string,
    version: number,
    idempotencyKey: string,
    agentRevisionId?: string,
    transcriptSharingConfirmed?: boolean,
    personaRevisionId?: string,
    useAgentDefaultPersona?: boolean,
  ): Promise<ConversationSummary>;
  createRun(
    conversationId: string,
    message: string,
    version: number,
    idempotencyKey: string,
    clientTimeZone?: string,
    branchId?: string,
    attachments?: ReadonlyArray<AttachmentSelection>,
  ): Promise<ConversationRunAccepted>;
  cancelRun(runId: string, csrfToken: string, idempotencyKey: string): Promise<Run>;
  retryRun(
    runId: string,
    csrfToken: string,
    idempotencyKey: string,
  ): Promise<ConversationRunAccepted>;
  listConversationBranches?(
    conversationId: string,
    cursor?: string,
  ): Promise<ConversationBranchPage>;
  getConversationBranch?(
    conversationId: string,
    branchId: string,
  ): Promise<ConversationBranchDetail>;
  createConversationBranch?(
    conversationId: string,
    sourceUserMessageId: string,
    message: string,
    version: number,
    idempotencyKey: string,
    clientTimeZone?: string,
    branchId?: string,
    attachments?: ReadonlyArray<AttachmentSelection>,
  ): Promise<ConversationBranchRunAccepted>;
  regenerateRun?(
    conversationId: string,
    runId: string,
    version: number,
    idempotencyKey: string,
    clientTimeZone?: string,
  ): Promise<ConversationBranchRunAccepted>;
  /** Copies a stored assistant answer into a Library generated_text artifact. */
  saveMessageToLibrary?(
    conversationId: string,
    messageId: string,
    idempotencyKey: string,
  ): Promise<SavedAnswerArtifact>;
  getRunMemoryActivity?(runId: string): Promise<RunMemoryActivitySnapshot>;
  /** Owner-authorized popup detail reads; content remains in session memory. */
  getMemoryDetail?(memoryId: string, scope?: MemoryScope): Promise<MemoryDetail>;
  getMemoryCandidateDetail?(candidateId: string): Promise<MemoryCandidateDetail>;
  streamRunEvents(
    runId: string,
    lastEventId: string | undefined,
    onEvent: RunEventHandler,
    onError: (error: ConversationApiError) => void,
  ): RunEventSubscription;
}

function emptyInput(): {
  path: Record<string, never>;
  query: Record<string, never>;
  headers: Record<string, never>;
  body: never;
} {
  return { path: {}, query: {}, headers: {}, body: undefined as never };
}

function randomKey(): string {
  return createIdempotencyKey();
}

/** Same-origin implementation for Aura Web. It deliberately keeps provider URLs out of the browser. */
@Injectable({ providedIn: 'root' })
export class AuraConversationApi implements ConversationApi {
  private readonly transport = new AuraHttpTransport({
    omitQueryValues: 'undefined',
    toError: toRequestError,
  });
  private readonly client = new AuraApiClient(this.transport);

  getSession(): Promise<Session> {
    return this.client.execute('getSession', emptyInput()).then((session) => {
      this.sessionToken = session.csrfToken;
      return session;
    });
  }

  startLogin(
    returnTo = typeof window === 'undefined'
      ? '/'
      : window.location.pathname + window.location.search,
  ): void {
    if (typeof window !== 'undefined') {
      const query = new URLSearchParams({ return_to: returnTo });
      window.location.assign(`${AURA_API_OPERATIONS.startLogin.pathTemplate}?${query.toString()}`);
    }
  }

  logout(csrfToken: string): Promise<void> {
    return this.client.execute('logout', {
      ...emptyInput(),
      headers: { 'X-CSRF-Token': csrfToken },
    });
  }

  listModels(): Promise<ModelCatalog> {
    return this.client.execute('listModels', emptyInput());
  }

  listConversations(
    cursor?: string,
    filters: ConversationListFilters = {},
  ): Promise<ConversationPage> {
    return this.client.execute('listConversations', {
      ...emptyInput(),
      query: { ...(cursor ? { cursor } : {}), limit: 30, ...filters },
    });
  }

  getConversation(conversationId: string): Promise<ConversationDetail> {
    return this.client.execute('getConversation', {
      ...emptyInput(),
      path: { conversation_id: conversationId },
    });
  }

  updateConversationMetadata(
    conversationId: string,
    metadata: ConversationMetadataUpdate,
    idempotencyKey = randomKey(),
  ): Promise<ConversationSummary> {
    return this.client.execute('updateConversationMetadata', {
      ...emptyInput(),
      path: { conversation_id: conversationId },
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
      body: metadata,
    });
  }

  createConversation(
    message: string,
    modelId: string,
    idempotencyKey = randomKey(),
    agentRevisionId?: string,
    personaRevisionId?: string,
    clientTimeZone?: string,
    attachments?: ReadonlyArray<AttachmentSelection>,
  ): Promise<ConversationRunAccepted> {
    return this.client.execute('createConversation', {
      ...emptyInput(),
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
      body: {
        message,
        modelId,
        ...(agentRevisionId ? { agentRevisionId } : {}),
        ...(personaRevisionId ? { personaRevisionId } : {}),
        ...(clientTimeZone ? { clientTimeZone } : {}),
        ...(attachments?.length ? { attachments } : {}),
      } as never,
    });
  }

  updateConversation(
    conversationId: string,
    modelId: string,
    version: number,
    idempotencyKey = randomKey(),
    agentRevisionId?: string,
    transcriptSharingConfirmed?: boolean,
    personaRevisionId?: string,
    useAgentDefaultPersona?: boolean,
  ): Promise<ConversationSummary> {
    return this.client.execute('updateConversation', {
      ...emptyInput(),
      path: { conversation_id: conversationId },
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
      body: {
        ...(modelId ? { modelId } : {}),
        version,
        ...(agentRevisionId ? { agentRevisionId } : {}),
        ...(personaRevisionId ? { personaRevisionId } : {}),
        ...(useAgentDefaultPersona ? { useAgentDefaultPersona: true } : {}),
        ...(transcriptSharingConfirmed ? { transcriptSharingConfirmed } : {}),
      } as never,
    });
  }

  createRun(
    conversationId: string,
    message: string,
    version: number,
    idempotencyKey = randomKey(),
    clientTimeZone?: string,
    branchId?: string,
    attachments?: ReadonlyArray<AttachmentSelection>,
  ): Promise<ConversationRunAccepted> {
    return this.client.execute('createRun', {
      ...emptyInput(),
      path: { conversation_id: conversationId },
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
      body: {
        message,
        conversationVersion: version,
        ...(branchId ? { branchId } : {}),
        ...(clientTimeZone ? { clientTimeZone } : {}),
        ...(attachments?.length ? { attachments } : {}),
      } as never,
    });
  }

  cancelRun(
    runId: string,
    csrfToken = this.csrfToken(),
    idempotencyKey = randomKey(),
  ): Promise<Run> {
    return this.client.execute('cancelRun', {
      ...emptyInput(),
      path: { run_id: runId },
      headers: { 'X-CSRF-Token': csrfToken, 'Idempotency-Key': idempotencyKey },
    });
  }

  retryRun(
    runId: string,
    csrfToken = this.csrfToken(),
    idempotencyKey = randomKey(),
  ): Promise<ConversationRunAccepted> {
    return this.client.execute('retryRun', {
      ...emptyInput(),
      path: { run_id: runId },
      headers: { 'X-CSRF-Token': csrfToken, 'Idempotency-Key': idempotencyKey },
    });
  }

  listConversationBranches(
    conversationId: string,
    cursor?: string,
  ): Promise<ConversationBranchPage> {
    return this.client.execute('listConversationBranches', {
      ...emptyInput(),
      path: { conversation_id: conversationId },
      query: { limit: 100, ...(cursor ? { cursor } : {}) },
    });
  }

  getConversationBranch(
    conversationId: string,
    branchId: string,
  ): Promise<ConversationBranchDetail> {
    return this.client.execute('getConversationBranch', {
      ...emptyInput(),
      path: { conversation_id: conversationId, branch_id: branchId },
    });
  }

  createConversationBranch(
    conversationId: string,
    sourceUserMessageId: string,
    message: string,
    version: number,
    idempotencyKey = randomKey(),
    clientTimeZone?: string,
    branchId?: string,
    attachments?: ReadonlyArray<AttachmentSelection>,
  ): Promise<ConversationBranchRunAccepted> {
    return this.client.execute('createConversationBranch', {
      ...emptyInput(),
      path: { conversation_id: conversationId },
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
      body: {
        sourceUserMessageId,
        message,
        conversationVersion: version,
        ...(branchId ? { branchId } : {}),
        ...(clientTimeZone ? { clientTimeZone } : {}),
        ...(attachments?.length ? { attachments } : {}),
      },
    });
  }

  regenerateRun(
    _conversationId: string,
    runId: string,
    version: number,
    idempotencyKey = randomKey(),
    clientTimeZone?: string,
  ): Promise<ConversationBranchRunAccepted> {
    return this.client.execute('regenerateRun', {
      ...emptyInput(),
      path: { run_id: runId },
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
      body: { conversationVersion: version, ...(clientTimeZone ? { clientTimeZone } : {}) },
    });
  }

  saveMessageToLibrary(
    conversationId: string,
    messageId: string,
    idempotencyKey = randomKey(),
  ): Promise<SavedAnswerArtifact> {
    // A hand-built descriptor keeps this working before and after the generated
    // client gains the operation; the transport still owns credentials and errors.
    return this.transport.json<SavedAnswerArtifact>(SAVE_MESSAGE_TO_LIBRARY, {
      path: { conversation_id: conversationId, message_id: messageId },
      headers: { 'X-CSRF-Token': this.csrfToken(), 'Idempotency-Key': idempotencyKey },
    });
  }

  getRunMemoryActivity(runId: string): Promise<RunMemoryActivitySnapshot> {
    return this.client.execute('getRunMemoryActivity', {
      ...emptyInput(),
      path: { run_id: runId },
    });
  }

  getMemoryDetail(memoryId: string, scope?: MemoryScope): Promise<MemoryDetail> {
    return this.client.execute('getMemory', {
      ...emptyInput(),
      path: { memory_id: memoryId },
      query: memoryScopeQuery(scope),
    });
  }

  getMemoryCandidateDetail(candidateId: string): Promise<MemoryCandidateDetail> {
    return this.client.execute('getMemoryCandidate', {
      ...emptyInput(),
      path: { candidate_id: candidateId },
    });
  }

  streamRunEvents(
    runId: string,
    lastEventId: string | undefined,
    onEvent: RunEventHandler,
    onError: (error: ConversationApiError) => void,
  ): RunEventSubscription {
    const controller = new AbortController();
    // The generated client intentionally has no streaming implementation. Use the same-origin
    // adapter here so the client remains transport-only and the feature owns SSE reconciliation.
    void readEventStream(this.transport, runId, lastEventId, controller.signal, onEvent, onError);
    return { close: () => controller.abort() };
  }

  private csrfToken(): string {
    return this.sessionToken;
  }

  private sessionToken = '';
}

function memoryScopeQuery(scope?: MemoryScope): {
  readonly scopeType?: MemoryScope['type'];
  readonly agentProfileId?: string;
} {
  return scope?.type === 'agent'
    ? { scopeType: 'agent', agentProfileId: scope.agentProfileId }
    : scope
      ? { scopeType: 'user' }
      : {};
}

async function toRequestError(response: Response): Promise<ConversationRequestError> {
  const payload = ((await readProblemBody(response)) ?? {}) as Partial<ConversationApiError> & {
    detail?: string;
  };
  return new ConversationRequestError({
    message:
      payload.message ??
      payload.detail ??
      (response.status === 401
        ? 'Please sign in to continue.'
        : 'We could not complete that request.'),
    code: payload.code,
    retryable: payload.retryable ?? response.status >= 500,
    status: response.status,
    traceId: payload.traceId,
  });
}

function toApiError(error: unknown): ConversationApiError {
  if (error instanceof ConversationRequestError) return error;
  return { message: 'We could not connect to Aura. Your draft is still here.', retryable: true };
}

const SAVE_MESSAGE_TO_LIBRARY = {
  method: 'POST',
  pathTemplate: '/api/v1/conversations/{conversation_id}/messages/{message_id}/save-to-library',
} as const;

const RUN_EVENTS = { method: 'GET', pathTemplate: '/api/v1/runs/{run_id}/events' } as const;

async function readEventStream(
  transport: AuraHttpTransport,
  runId: string,
  lastEventId: string | undefined,
  signal: AbortSignal,
  onEvent: RunEventHandler,
  onError: (error: ConversationApiError) => void,
): Promise<void> {
  try {
    const response = await transport.request(
      RUN_EVENTS,
      {
        path: { run_id: runId },
        headers: lastEventId ? { 'Last-Event-ID': lastEventId } : {},
        signal,
      },
      'text/event-stream',
    );
    if (!response.body)
      throw new ConversationRequestError({
        message: 'The live response connection is unavailable.',
        retryable: true,
      });
    let data = '';
    let cursor: string | undefined;
    const flush = (): void => {
      if (!data) return;
      try {
        const event = JSON.parse(data) as RunEvent;
        // The SSE id is the only authoritative reconnect cursor.  Heartbeats
        // are intentionally emitted without an id by Core and must not inherit
        // or manufacture one from their JSON eventId field.
        // Thinking is intentionally ephemeral.  Even if a proxy accidentally
        // includes an SSE id, never let it advance the durable replay cursor:
        // reconnects must resume from the last persisted event and must not
        // fabricate a thinking replay.
        onEvent(
          event,
          event.eventType === 'heartbeat' || event.eventType === 'model.thinking.delta'
            ? undefined
            : cursor,
        );
      } catch {
        onError({ message: 'Aura sent an unreadable live update.', retryable: true });
      }
      data = '';
      cursor = undefined;
    };
    // Cursor and data state deliberately survive across blocks: an id-only block
    // carries its cursor to the next block that has data.
    const handleBlock = (block: string): void => {
      for (const line of block.split(/\r?\n/)) {
        if (!line) {
          flush();
          continue;
        }
        if (line.startsWith('id:')) {
          const value = line.slice(3).trim();
          cursor = value || undefined;
        } else if (line.startsWith('event:')) continue;
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      flush();
    };
    const result = await readSseStream(response.body, handleBlock, signal);
    // A final event without its terminating blank line is still delivered at a clean EOF.
    if (result.ended && result.rest.trim()) handleBlock(result.rest);
  } catch (error: unknown) {
    if (!signal.aborted) onError(toApiError(error));
  }
}
