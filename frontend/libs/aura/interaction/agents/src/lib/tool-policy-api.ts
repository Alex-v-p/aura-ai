import { Injectable } from '@angular/core';
import { AuraApiClient, type ToolGrant } from '@aura/aura-api-client';
import {
  ApiError,
  AuraHttpTransport,
  CsrfSession,
  createIdempotencyKey,
  problemMessage,
  readProblemBody,
} from '@aura/aura-http';
import type { ToolPolicyApi } from './tool-policy-models';

@Injectable({ providedIn: 'root' })
export class AuraToolPolicyApi implements ToolPolicyApi {
  private readonly client = new AuraApiClient(
    new AuraHttpTransport({ toError: toToolPolicyError }),
  );
  private readonly session = new CsrfSession(
    () => this.client.execute('getSession', emptyInput()).then((session) => session.csrfToken),
    () => new SessionHydrationInvalidatedError(),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async listCatalog() {
    await this.session.ensure();
    return this.client.execute('listTools', emptyInput());
  }

  async listPolicies(agentProfileId: string) {
    await this.session.ensure();
    return this.client.execute('listAgentToolPolicies', {
      ...emptyInput(),
      path: { agent_profile_id: agentProfileId },
    });
  }

  async createPolicy(
    agentProfileId: string,
    grants: ReadonlyArray<ToolGrant>,
    expectedRevision: number,
  ) {
    await this.session.ensure();
    return this.client.execute('createAgentToolPolicy', {
      ...emptyInput(),
      path: { agent_profile_id: agentProfileId },
      headers: this.headers(),
      body: { grants, expectedRevision },
    });
  }

  async attachPolicy(
    agentProfileId: string,
    policyRevisionId: string,
    expectedAgentVersion: number,
  ) {
    await this.session.ensure();
    await this.client.execute('attachAgentToolPolicy', {
      ...emptyInput(),
      path: { agent_profile_id: agentProfileId, tool_policy_revision_id: policyRevisionId },
      headers: this.headers(),
      body: { expectedAgentVersion },
    });
  }

  private headers(): { readonly 'X-CSRF-Token': string; readonly 'Idempotency-Key': string } {
    return {
      'X-CSRF-Token': this.session.currentToken(),
      'Idempotency-Key': createIdempotencyKey(),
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

async function toToolPolicyError(response: Response): Promise<ToolPolicyApiError> {
  const detail = problemMessage(await readProblemBody(response));
  return new ToolPolicyApiError(
    response.status,
    detail ||
      (response.status === 401
        ? 'Sign in to manage tool policies.'
        : response.status === 409
          ? 'This agent changed elsewhere. Refresh and try again.'
          : 'We could not complete that tool policy change.'),
  );
}

export class ToolPolicyApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'ToolPolicyApiError';
  }
}
