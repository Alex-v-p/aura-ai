import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type PersonaDetail as TransportPersonaDetail,
  type PersonaPreviewRequest as GeneratedPersonaPreviewRequest,
  type PersonaRevision as TransportPersonaRevision,
} from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport, CsrfSession, createIdempotencyKey } from '@aura/aura-http';
import type {
  PersonaApi,
  PersonaDraft,
  PersonaModelOption,
  PersonaPreviewRequest,
  PersonaProfile,
  PersonaRevision,
} from './persona-models';

@Injectable()
export class AuraPersonaApi implements PersonaApi {
  private readonly client = new AuraApiClient(
    new AuraHttpTransport({
      toError: (response) =>
        new PersonaApiError(
          response.status,
          response.status === 401
            ? 'Sign in to manage personas.'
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

  async listModels(): Promise<ReadonlyArray<PersonaModelOption>> {
    const result = await this.client.execute('listModels', emptyInput());
    const options = result.models
      .filter((model) => model.selectable && model.availability === 'available')
      .map((model) => ({ id: model.id, displayName: model.displayName, isDefault: model.id === result.defaultModelId }));
    // The catalogue's default model comes first, so previews start on the model assistants use.
    return [...options.filter((model) => model.isDefault), ...options.filter((model) => !model.isDefault)];
  }

  async listPersonas(): Promise<ReadonlyArray<PersonaProfile>> {
    await this.session.ensure();
    const result = await this.client.execute('listPersonas', emptyInput());
    return result.items.map((item) =>
      this.mapDetail({
        ...item,
        revisions: [item.currentRevision],
        assignedAgents: [],
        assignedAgentsTruncated: false,
      }),
    );
  }

  async getPersona(id: string): Promise<PersonaProfile> {
    await this.session.ensure();
    return this.mapDetail(
      await this.client.execute('getPersona', {
        ...emptyInput(),
        path: { persona_profile_id: id },
      }),
    );
  }

  async createPersona(draft: PersonaDraft): Promise<PersonaProfile> {
    await this.session.ensure();
    return this.mapDetail(
      await this.client.execute('createPersona', {
        ...emptyInput(),
        headers: this.mutationHeaders(),
        body: {
          displayName: draft.displayName,
          description: draft.description,
          instructions: draft.behavioralInstructions,
        },
      }),
    );
  }

  async createRevision(
    id: string,
    draft: PersonaDraft,
    expectedVersion: number,
  ): Promise<PersonaProfile> {
    await this.session.ensure();
    return this.mapDetail(
      await this.client.execute('createPersonaRevision', {
        ...emptyInput(),
        path: { persona_profile_id: id },
        headers: this.mutationHeaders(),
        body: {
          displayName: draft.displayName,
          description: draft.description,
          instructions: draft.behavioralInstructions,
          expectedVersion,
        },
      }),
    );
  }

  async setStatus(
    id: string,
    status: 'active' | 'disabled',
    expectedVersion: number,
  ): Promise<PersonaProfile> {
    await this.session.ensure();
    return this.mapDetail(
      await this.client.execute('updatePersonaStatus', {
        ...emptyInput(),
        path: { persona_profile_id: id },
        headers: this.mutationHeaders(),
        body: { status, expectedVersion },
      }),
    );
  }

  async preview(request: PersonaPreviewRequest) {
    await this.session.ensure();
    let body: GeneratedPersonaPreviewRequest;
    if (request.draft !== undefined) {
      const draft = request.draft;
      body = {
        modelId: request.modelId,
        prompt: request.prompt,
        draft: {
          displayName: draft.displayName,
          description: draft.description,
          instructions: draft.behavioralInstructions,
        },
      };
    } else {
      body = {
        modelId: request.modelId,
        prompt: request.prompt,
        personaRevisionId: request.personaRevisionId,
      };
    }
    return this.client.execute('previewPersona', {
      ...emptyInput(),
      headers: { 'X-CSRF-Token': this.session.currentToken() },
      body,
    });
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

  private mapDetail(detail: TransportPersonaDetail): PersonaProfile {
    return {
      id: detail.id,
      displayName: detail.currentRevision.displayName,
      status: detail.status,
      version: detail.version,
      currentRevisionId: detail.currentRevision.id,
      revisions: detail.revisions.map((revision) => this.mapRevision(revision, detail.status)),
      assignedAgentCount: detail.assignedAgentCount,
      assignedAgents: detail.assignedAgents,
      assignedAgentsTruncated: detail.assignedAgentsTruncated,
    };
  }

  private mapRevision(
    revision: TransportPersonaRevision,
    status: 'active' | 'disabled',
  ): PersonaRevision {
    return {
      id: revision.id,
      profileId: revision.profileId,
      revision: revision.revision,
      displayName: revision.displayName,
      description: revision.description,
      behavioralInstructions: revision.instructions,
      status,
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

export class PersonaApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'PersonaApiError';
  }
}
