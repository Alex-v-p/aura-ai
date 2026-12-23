import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type AgentDetail as TransportAgentDetail,
  type AgentRevision as TransportAgentRevision,
} from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport, CsrfSession, createIdempotencyKey } from '@aura/aura-http';
import type { AgentApi, AgentDraft, AgentProfile, AgentRevision } from './agent-models';

@Injectable()
export class AuraAgentApi implements AgentApi {
  private readonly client = new AuraApiClient(
    new AuraHttpTransport({
      toError: (response) =>
        new AgentApiError(
          response.status,
          response.status === 401
            ? 'Sign in to manage agents.'
            : 'We could not complete that configuration change.',
        ),
    }),
  );
  private readonly session = new CsrfSession(
    () => this.client.execute('getSession', emptyInput()).then((session) => session.csrfToken),
    () => new SessionHydrationInvalidatedError(),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async listAgents(): Promise<ReadonlyArray<AgentProfile>> {
    await this.session.ensure();
    const result = await this.client.execute('listAgents', emptyInput());
    return result.items.map((item) =>
      this.mapDetail({ ...item, revisions: [item.currentRevision] }),
    );
  }

  async getAgent(profileId: string): Promise<AgentProfile> {
    await this.session.ensure();
    return this.mapDetail(
      await this.client.execute('getAgent', {
        ...emptyInput(),
        path: { agent_profile_id: profileId },
      }),
    );
  }

  async createAgent(draft: AgentDraft): Promise<AgentProfile> {
    await this.session.ensure();
    const result = await this.client.execute('createAgent', {
      ...emptyInput(),
      headers: this.mutationHeaders(),
      body: {
        displayName: draft.displayName,
        purpose: draft.purpose,
        instructions: draft.behavioralInstructions,
        personaRevisionId: draft.personaRevisionId,
        ...(draft.initialToolGrants ? { initialToolGrants: draft.initialToolGrants } : {}),
        ...(draft.initialMemoryPolicy ? { initialMemoryPolicy: draft.initialMemoryPolicy } : {}),
      },
    });
    return this.mapDetail(result);
  }

  async createRevision(
    profileId: string,
    draft: AgentDraft,
    expectedVersion: number,
  ): Promise<AgentProfile> {
    await this.session.ensure();
    const result = await this.client.execute('createAgentRevision', {
      ...emptyInput(),
      path: { agent_profile_id: profileId },
      headers: this.mutationHeaders(),
      body: {
        displayName: draft.displayName,
        purpose: draft.purpose,
        instructions: draft.behavioralInstructions,
        personaRevisionId: draft.personaRevisionId,
        expectedVersion,
      },
    });
    return this.mapDetail(result);
  }

  async setStatus(
    profileId: string,
    status: 'active' | 'disabled',
    expectedVersion: number,
  ): Promise<AgentProfile> {
    await this.session.ensure();
    const result = await this.client.execute('updateAgentStatus', {
      ...emptyInput(),
      path: { agent_profile_id: profileId },
      headers: this.mutationHeaders(),
      body: { status, expectedVersion },
    });
    return this.mapDetail(result);
  }

  private mutationHeaders(): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return {
      'X-CSRF-Token': this.session.currentToken(),
      'Idempotency-Key': createIdempotencyKey(),
    };
  }

  private mapDetail(detail: TransportAgentDetail): AgentProfile {
    return {
      id: detail.id,
      displayName: detail.currentRevision.displayName,
      status: detail.status,
      version: detail.version,
      currentRevisionId: detail.currentRevision.id,
      revisions: detail.revisions.map((revision) => this.mapRevision(revision, detail.status)),
    };
  }

  private mapRevision(
    revision: TransportAgentRevision,
    status: 'active' | 'disabled',
  ): AgentRevision {
    return {
      profileId: revision.profileId,
      revisionId: revision.id,
      revision: revision.revision,
      displayName: revision.displayName,
      status,
      purpose: revision.purpose,
      behavioralInstructions: revision.instructions,
      personaRevisionId: revision.personaRevisionId,
      promptBundleRevisionId: revision.promptBundleRevisionId,
      modelPolicyRevisionId: revision.modelPolicyRevisionId,
      memoryPolicyRevisionId: revision.memoryPolicyRevisionId,
      toolPolicyRevisionId: revision.toolPolicyRevisionId,
      createdAt: revision.createdAt,
    };
  }
}

class SessionHydrationInvalidatedError extends Error {
  constructor() {
    super('Session hydration was invalidated.');
    this.name = 'SessionHydrationInvalidatedError';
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

export class AgentApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'AgentApiError';
  }
}
