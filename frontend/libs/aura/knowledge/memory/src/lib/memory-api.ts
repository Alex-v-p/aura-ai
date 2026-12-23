import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type MemoryCandidateEdit,
  type MemoryScope,
  type SearchMemoriesRequest,
} from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport, CsrfSession, createIdempotencyKey } from '@aura/aura-http';
import { CreateRequestIdempotency, publicMemoryError } from './memory-api-support';
import type { MemoryApi, MemoryFilters } from './memory-models';

/** A safe, status-aware transport error used for expected first-run states. */
export class MemoryApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'MemoryApiError';
  }
}

function emptyInput(): {
  path: Record<string, never>;
  query: Record<string, never>;
  headers: Record<string, never>;
  body: never;
} {
  return { path: {}, query: {}, headers: {}, body: undefined as never };
}

@Injectable({ providedIn: 'root' })
export class AuraMemoryApi implements MemoryApi {
  private readonly client = new AuraApiClient(
    new AuraHttpTransport({
      toError: (response) =>
        new MemoryApiError(response.status, publicMemoryError(response.status)),
    }),
  );
  private readonly session = new CsrfSession(
    () => this.client.execute('getSession', emptyInput()).then((value) => value.csrfToken),
    () => new MemoryApiError(401, 'Session expired.'),
  );
  private readonly createIdempotency = new CreateRequestIdempotency();

  clearSession(): void {
    this.session.clearSession();
    this.createIdempotency.clear();
  }

  cancelCreateDraft(): void {
    this.createIdempotency.clear();
  }

  async listMemories(cursor?: string, filters: MemoryFilters = {}) {
    await this.ensureSession();
    // `pinned` is sent only when set: omitted means pinned and unpinned memories.
    const { q, pinned, ...rest } = filters;
    const queryFilters = typeof pinned === 'boolean' ? { ...rest, pinned } : rest;
    if (q?.trim())
      return this.client.execute('searchMemories', {
        ...emptyInput(),
        headers: { 'X-CSRF-Token': this.session.currentToken() },
        body: {
          query: q.trim().slice(0, 200),
          cursor,
          limit: 30,
          ...queryFilters,
        } satisfies SearchMemoriesRequest,
      });
    return this.client.execute('listMemories', {
      ...emptyInput(),
      query: { ...(cursor ? { cursor } : {}), limit: 30, ...queryFilters },
    });
  }

  async getMemory(id: string, scope?: MemoryScope) {
    await this.ensureSession();
    return this.client.execute('getMemory', {
      ...emptyInput(),
      path: { memory_id: id },
      query: scopeQuery(scope),
    });
  }

  async createMemory(body: Parameters<MemoryApi['createMemory']>[0]) {
    await this.ensureSession();
    const result = await this.client.execute('createMemory', {
      ...emptyInput(),
      headers: this.headers(this.createIdempotency.next(body)),
      body,
    });
    this.createIdempotency.clear();
    return result;
  }

  async correctMemory(
    id: string,
    scope: MemoryScope,
    body: Parameters<MemoryApi['correctMemory']>[2],
  ) {
    await this.ensureSession();
    return this.client.execute('correctMemory', {
      ...emptyInput(),
      path: { memory_id: id },
      query: scopeQuery(scope),
      headers: this.headers(),
      body,
    });
  }

  async updateStatus(
    id: string,
    status: Parameters<MemoryApi['updateStatus']>[1],
    expectedVersion: number,
    relatedMemoryId: string | null = null,
    scope?: MemoryScope,
  ) {
    await this.ensureSession();
    return this.client.execute('updateMemoryStatus', {
      ...emptyInput(),
      path: { memory_id: id },
      query: scopeQuery(scope),
      headers: this.headers(),
      body: { status, expectedVersion, relatedMemoryId },
    });
  }

  async updatePin(id: string, pinned: boolean, expectedVersion: number, scope?: MemoryScope) {
    await this.ensureSession();
    return this.client.execute('updateMemoryPin', {
      ...emptyInput(),
      path: { memory_id: id },
      query: scopeQuery(scope),
      headers: this.headers(),
      body: { pinned, expectedVersion },
    });
  }

  async purge(
    id: string,
    scope: MemoryScope,
    confirmation: 'PURGE MEMORY',
    expectedVersion: number,
  ) {
    await this.ensureSession();
    return this.client.execute('purgeMemory', {
      ...emptyInput(),
      path: { memory_id: id },
      query: scopeQuery(scope),
      headers: this.headers(),
      body: { confirmation, expectedVersion },
    });
  }

  async listCandidates(cursor?: string, state?: Parameters<MemoryApi['listCandidates']>[1]) {
    await this.ensureSession();
    return this.client.execute('listMemoryCandidates', {
      ...emptyInput(),
      query: { limit: 30, ...(cursor ? { cursor } : {}), ...(state ? { state } : {}) },
    });
  }

  async getCandidate(id: string) {
    await this.ensureSession();
    return this.client.execute('getMemoryCandidate', {
      ...emptyInput(),
      path: { candidate_id: id },
    });
  }

  async approveCandidate(id: string, expectedVersion: number, edit?: MemoryCandidateEdit) {
    await this.ensureSession();
    return this.client.execute('approveMemoryCandidate', {
      ...emptyInput(),
      path: { candidate_id: id },
      headers: this.headers(),
      body: { expectedVersion, ...(edit ? { edit } : {}) },
    });
  }

  async rejectCandidate(id: string, expectedVersion: number, reason: string) {
    await this.ensureSession();
    return this.client.execute('rejectMemoryCandidate', {
      ...emptyInput(),
      path: { candidate_id: id },
      headers: this.headers(),
      body: { expectedVersion, reason },
    });
  }

  async getModelInventory() {
    await this.ensureSession();
    return this.client.execute('getMemoryModelInventory', emptyInput());
  }

  async getModelConfiguration() {
    await this.ensureSession();
    return this.client.execute('getMemoryModelConfiguration', emptyInput());
  }

  async updateModelConfiguration(
    extractionModelId: string,
    embeddingModelId: string,
    expectedVersion: number,
  ) {
    await this.ensureSession();
    return this.client.execute('updateMemoryModelConfiguration', {
      ...emptyInput(),
      headers: this.headers(),
      body: { extractionModelId, embeddingModelId, expectedVersion },
    });
  }

  async getReindexStatus() {
    await this.ensureSession();
    return this.client.execute('getMemoryReindexStatus', emptyInput());
  }

  async resumeReindex(generationId: string) {
    await this.ensureSession();
    return this.client.execute('resumeMemoryReindex', {
      ...emptyInput(),
      headers: this.headers(),
      body: { generationId },
    });
  }

  async listAgentPolicies(agentProfileId: string) {
    await this.ensureSession();
    return this.client.execute('listAgentMemoryPolicies', {
      ...emptyInput(),
      path: { agent_profile_id: agentProfileId },
    });
  }

  async createAgentPolicy(
    agentProfileId: string,
    body: Parameters<MemoryApi['createAgentPolicy']>[1],
  ) {
    await this.ensureSession();
    return this.client.execute('createAgentMemoryPolicy', {
      ...emptyInput(),
      path: { agent_profile_id: agentProfileId },
      headers: this.headers(),
      body,
    });
  }

  async attachAgentPolicy(
    agentProfileId: string,
    policyRevisionId: string,
    expectedAgentVersion: number,
  ) {
    await this.ensureSession();
    return this.client.execute('attachAgentMemoryPolicy', {
      ...emptyInput(),
      path: { agent_profile_id: agentProfileId, policy_revision_id: policyRevisionId },
      headers: this.headers(),
      body: { expectedAgentVersion },
    });
  }

  private ensureSession(): Promise<void> {
    return this.session.ensure();
  }

  private headers(idempotencyKey = createIdempotencyKey()): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return { 'X-CSRF-Token': this.session.currentToken(), 'Idempotency-Key': idempotencyKey };
  }
}

function scopeQuery(scope?: MemoryScope): Record<string, string> {
  return scope?.type === 'agent'
    ? { scopeType: scope.type, agentProfileId: scope.agentProfileId }
    : scope
      ? { scopeType: scope.type }
      : {};
}
