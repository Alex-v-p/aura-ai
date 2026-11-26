import { Injectable } from '@angular/core';
import {
  AURA_API_OPERATIONS,
  AuraApiClient,
  type AuraApiOperations,
  type AuraOperationDescriptor,
  type AuraOperationId,
  type AuraOperationInput,
  type AuraTransport,
} from '@aura/aura-api-client';
import {
  ApiError,
  AuraHttpTransport,
  CsrfSession,
  parseSseBlock,
  readProblemBody,
  splitSseBlocks,
  sseHeaders,
} from '@aura/aura-http';
import type {
  CreateWorkflowDraftRequest,
  ResolveWorkflowInstanceRequest,
  StartWorkflowInstanceRequest,
  WorkflowDeletionScope,
  WorkflowStreamEvent,
  WorkflowStudioApi,
  WorkflowStreamError,
  UpdateWorkflowDraftRequest,
} from './workflow-models';
import {
  isValidWorkflowStreamEvent,
  workflowLoginHref as buildWorkflowLoginHref,
  WorkflowStreamError as StreamError,
} from './workflow-models';

type EmptyInput = {
  readonly path: Record<string, never>;
  readonly query: Record<string, never>;
  readonly headers: Record<string, never>;
  readonly body: never;
};
const emptyInput = (): EmptyInput => ({
  path: {},
  query: {},
  headers: {},
  body: undefined as never,
});
export const workflowApiLoginHref = (returnTo = '/workflows'): string =>
  buildWorkflowLoginHref(returnTo, AURA_API_OPERATIONS.startLogin.pathTemplate);
const key = (): string => {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function')
    throw new WorkflowApiError(0, 'Secure mutation identity is unavailable.');
  return crypto.randomUUID();
};

/** Safety limits for the live stream: total unread buffer and a single event record. */
const STREAM_BUFFER_LIMIT = 131072;
const STREAM_RECORD_LIMIT = 65536;

@Injectable({ providedIn: 'root' })
export class AuraWorkflowApi implements WorkflowStudioApi {
  private readonly client = new AuraApiClient(new WorkflowTransport());
  private readonly session = new CsrfSession(
    () => this.client.execute('getSession', emptyInput()).then((value) => value.csrfToken),
    () => new WorkflowApiError(401, 'Your session changed.'),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async establishSession(): Promise<void> {
    await this.session.ensure();
  }

  async list() {
    return this.client.execute('listWorkflows', emptyInput());
  }

  async listAgents() {
    return this.client.execute('listAgents', emptyInput());
  }

  async get(id: string) {
    return this.client.execute('getWorkflow', { ...emptyInput(), path: { workflow_id: id } });
  }

  async createDraft(request: CreateWorkflowDraftRequest, idempotencyKey: string) {
    await this.session.ensure();
    return this.client.execute('createWorkflowDraft', {
      ...emptyInput(),
      headers: this.headers(idempotencyKey),
      body: request,
    });
  }

  async cloneDraft(
    workflowId: string,
    revisionId: string,
    expectedDefinitionVersion: number,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('cloneWorkflowDraft', {
      ...emptyInput(),
      path: { workflow_id: workflowId },
      headers: this.headers(idempotencyKey),
      body: { revisionId, expectedDefinitionVersion },
    });
  }

  async getDraft(workflowId: string, draftId: string) {
    return this.client.execute('getWorkflowDraft', {
      ...emptyInput(),
      path: { workflow_id: workflowId, draft_id: draftId },
    });
  }

  async updateDraft(
    workflowId: string,
    draftId: string,
    request: UpdateWorkflowDraftRequest,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('updateWorkflowDraft', {
      ...emptyInput(),
      path: { workflow_id: workflowId, draft_id: draftId },
      headers: this.headers(idempotencyKey),
      body: request,
    });
  }

  async validateDraft(
    workflowId: string,
    draftId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('validateWorkflowDraft', {
      ...emptyInput(),
      path: { workflow_id: workflowId, draft_id: draftId },
      headers: this.headers(idempotencyKey),
      body: { expectedVersion },
    });
  }

  async publishDraft(
    workflowId: string,
    draftId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('publishWorkflowDraft', {
      ...emptyInput(),
      path: { workflow_id: workflowId, draft_id: draftId },
      headers: this.headers(idempotencyKey),
      body: { expectedVersion },
    });
  }

  async getRevision(workflowId: string, revisionId: string) {
    return this.client.execute('getWorkflowRevision', {
      ...emptyInput(),
      path: { workflow_id: workflowId, revision_id: revisionId },
    });
  }

  async retireDefinition(workflowId: string, expectedVersion: number, idempotencyKey: string) {
    await this.session.ensure();
    return this.client.execute('retireWorkflowDefinition', {
      ...emptyInput(),
      path: { workflow_id: workflowId },
      headers: this.headers(idempotencyKey),
      body: { expectedVersion },
    });
  }

  async retireRevision(
    workflowId: string,
    revisionId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('retireWorkflowRevision', {
      ...emptyInput(),
      path: { workflow_id: workflowId, revision_id: revisionId },
      headers: this.headers(idempotencyKey),
      body: { expectedVersion },
    });
  }

  async listInstances(workflowId: string) {
    return this.client.execute('listWorkflowInstances', {
      ...emptyInput(),
      path: { workflow_id: workflowId },
    });
  }

  async startInstance(
    workflowId: string,
    request: StartWorkflowInstanceRequest,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('startWorkflowInstance', {
      ...emptyInput(),
      path: { workflow_id: workflowId },
      headers: this.headers(idempotencyKey),
      body: request,
    });
  }

  async getInstance(workflowId: string, instanceId: string) {
    return this.client.execute('getWorkflowInstance', {
      ...emptyInput(),
      path: { workflow_id: workflowId, instance_id: instanceId },
    });
  }

  async cancelInstance(
    workflowId: string,
    instanceId: string,
    expectedVersion: number,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('cancelWorkflowInstance', {
      ...emptyInput(),
      path: { workflow_id: workflowId, instance_id: instanceId },
      headers: this.headers(idempotencyKey),
      body: { expectedVersion },
    });
  }

  async resolveInstance(
    workflowId: string,
    instanceId: string,
    request: ResolveWorkflowInstanceRequest,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    return this.client.execute('resolveWorkflowInstance', {
      ...emptyInput(),
      path: { workflow_id: workflowId, instance_id: instanceId },
      headers: this.headers(idempotencyKey),
      body: request,
    });
  }

  async delete(
    scope: WorkflowDeletionScope,
    workflowId: string,
    targetId: string | null,
    expectedVersion: number,
    idempotencyKey: string,
  ) {
    await this.session.ensure();
    const headers = this.headers(idempotencyKey);
    if (scope === 'draft') {
      if (!targetId) throw new WorkflowApiError(400, 'A draft target is required.');
      return this.client.execute('deleteWorkflowDraft', {
        ...emptyInput(),
        path: { workflow_id: workflowId, draft_id: targetId },
        headers,
        body: { scope, expectedVersion },
      });
    }
    if (scope === 'retired_definition')
      return this.client.execute('deleteWorkflowDefinition', {
        ...emptyInput(),
        path: { workflow_id: workflowId },
        headers,
        body: { scope, expectedVersion },
      });
    if (scope === 'published_revision') {
      if (!targetId) throw new WorkflowApiError(400, 'A published revision target is required.');
      return this.client.execute('deleteWorkflowRevision', {
        ...emptyInput(),
        path: { workflow_id: workflowId, revision_id: targetId },
        headers,
        body: { scope, expectedVersion },
      });
    }
    if (!targetId) throw new WorkflowApiError(400, 'A terminal instance target is required.');
    const path = { workflow_id: workflowId, instance_id: targetId };
    if (scope === 'terminal_instance_state')
      return this.client.execute('deleteWorkflowInstanceState', {
        ...emptyInput(),
        path,
        headers,
        body: { scope, expectedVersion },
      });
    if (scope === 'terminal_instance_history')
      return this.client.execute('deleteWorkflowInstanceHistory', {
        ...emptyInput(),
        path,
        headers,
        body: { scope, expectedVersion },
      });
    if (scope === 'terminal_instance_result')
      return this.client.execute('deleteWorkflowInstanceResult', {
        ...emptyInput(),
        path,
        headers,
        body: { scope, expectedVersion },
      });
    return this.client.execute('deleteWorkflowInstanceCheckpoints', {
      ...emptyInput(),
      path,
      headers,
      body: { scope, expectedVersion },
    });
  }

  stream(
    onEvent: (event: WorkflowStreamEvent) => void,
    onError: (error: WorkflowStreamError) => void,
    lastEventId?: string,
  ): () => void {
    const controller = new AbortController();
    void fetch(AURA_API_OPERATIONS.streamWorkflowEvents.pathTemplate, {
      credentials: 'include',
      cache: 'no-store',
      headers: sseHeaders(lastEventId),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok)
          throw new StreamError(response.status, 'Workflow live updates are unavailable.', 'http');
        if (!response.body)
          throw new StreamError(0, 'The workflow stream returned no body.', 'protocol');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!controller.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          const decoded = decoder.decode(chunk.value, { stream: true });
          if (buffer.length + decoded.length > STREAM_BUFFER_LIMIT)
            throw new StreamError(0, 'The workflow stream exceeded its safety limit.', 'overflow');
          const { blocks, rest } = splitSseBlocks(buffer + decoded);
          buffer = rest;
          for (const record of blocks) {
            if (record.length > STREAM_RECORD_LIMIT)
              throw new StreamError(0, 'The workflow event exceeded its safety limit.', 'overflow');
            const message = parseSseBlock(record);
            if (message.data === null) continue;
            let payload: unknown;
            try {
              payload = JSON.parse(message.data);
            } catch {
              continue;
            }
            if (!isValidWorkflowStreamEvent(payload)) continue;
            if (message.id && 'eventId' in payload && message.id !== payload.eventId) continue;
            onEvent(payload);
          }
        }
        if (!controller.signal.aborted)
          onError(new StreamError(0, 'The workflow stream disconnected.', 'eof'));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          onError(
            error instanceof StreamError
              ? error
              : new StreamError(0, 'Aura could not keep the workflow stream open.', 'protocol'),
          );
      });
    return () => controller.abort();
  }

  private headers(idempotencyKey: string): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return {
      'X-CSRF-Token': this.session.currentToken(),
      'Idempotency-Key': idempotencyKey || key(),
    };
  }
}

export class WorkflowApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'WorkflowApiError';
  }
}

/** Shared transport plus the workflow-specific offline and problem-body messages. */
class WorkflowTransport implements AuraTransport {
  private readonly http = new AuraHttpTransport({ cache: 'no-store', toError: workflowError });

  async execute<K extends AuraOperationId>(
    descriptor: AuraOperationDescriptor,
    input: AuraOperationInput<K>,
  ): Promise<AuraApiOperations[K]['response']> {
    let response: Response;
    try {
      response = await this.http.request(descriptor, input);
    } catch (error: unknown) {
      if (error instanceof WorkflowApiError) throw error;
      throw new WorkflowApiError(0, 'Workflow service is unavailable while you are offline.');
    }
    return response.status === 204
      ? (undefined as AuraApiOperations[K]['response'])
      : ((await response.json()) as AuraApiOperations[K]['response']);
  }
}

async function workflowError(response: Response): Promise<WorkflowApiError> {
  const body = await readProblemBody(response);
  const message =
    typeof body?.message === 'string'
      ? body.message
      : typeof body?.detail === 'string'
        ? body.detail
        : 'Aura could not complete that workflow action.';
  return new WorkflowApiError(response.status, message);
}
