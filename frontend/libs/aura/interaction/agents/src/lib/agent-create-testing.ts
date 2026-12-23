import type { PersonaApi, PersonaProfile } from '@aura/aura/interaction/personas';
import type { AgentApi, AgentDraft, AgentProfile } from './agent-models';
import type { ToolDescriptorSummary, ToolPolicyApi } from './tool-policy-models';

/** Test fakes shared by the New assistant specs (not exported from the library). */
export function fakePersona(id: string, name: string, description: string, status: 'active' | 'disabled' = 'active'): PersonaProfile {
  const revision = { id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description, behavioralInstructions: 'Talk plainly.', status, createdAt: '2026-01-01T00:00:00Z' };
  return { id, displayName: name, status, version: 1, currentRevisionId: revision.id, revisions: [revision], assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false };
}

export function fakePersonaApi(list: () => Promise<ReadonlyArray<PersonaProfile>>): PersonaApi {
  let cache: ReadonlyArray<PersonaProfile> = [];
  return {
    listPersonas: async () => { cache = await list(); return cache; },
    getPersona: async (id: string) => { const found = cache.find((item) => item.id === id); if (!found) throw new Error('missing'); return found; },
    listModels: async () => [],
    createPersona: () => Promise.reject(new Error('unused')),
    createRevision: () => Promise.reject(new Error('unused')),
    setStatus: () => Promise.reject(new Error('unused')),
    preview: () => Promise.reject(new Error('unused')),
  };
}

export function fakeTool(id: string, displayName: string, description = 'A tool.'): ToolDescriptorSummary {
  return { id, version: 1, displayName, description, classification: 'read', permissionScope: `${id}:read`, confirmation: 'never', timeoutMs: 30_000, retryLimit: 0, idempotency: 'read_only', sensitivity: 'private', observableComponent: 'aura.runtime.tool_execution' };
}

export function fakeToolPolicyApi(catalog: () => Promise<ReadonlyArray<ToolDescriptorSummary>>): ToolPolicyApi {
  return {
    listCatalog: async () => ({ items: await catalog() }),
    listPolicies: async () => ({ items: [], attachedPolicyRevisionId: '', agentVersion: 1 }),
    createPolicy: () => Promise.reject(new Error('unused')),
    attachPolicy: () => Promise.reject(new Error('unused')),
  };
}

export interface FakeAgentApi extends AgentApi { readonly created: AgentDraft[]; failNext: unknown; }

export function fakeAgentApi(): FakeAgentApi {
  const api: FakeAgentApi = {
    created: [],
    failNext: null,
    listAgents: async () => [],
    getAgent: () => Promise.reject(new Error('unused')),
    createAgent: async (draft: AgentDraft): Promise<AgentProfile> => {
      if (api.failNext) { const error = api.failNext; api.failNext = null; throw error; }
      api.created.push(draft);
      const revision = { profileId: 'agent-new', revisionId: 'agent-new-r1', revision: 1, displayName: draft.displayName, status: 'active' as const, purpose: draft.purpose, behavioralInstructions: draft.behavioralInstructions, personaRevisionId: draft.personaRevisionId, promptBundleRevisionId: 'bundle', modelPolicyRevisionId: 'model', createdAt: '2026-01-01T00:00:00Z' };
      return { id: 'agent-new', displayName: draft.displayName, status: 'active', version: 1, currentRevisionId: revision.revisionId, revisions: [revision] };
    },
    createRevision: () => Promise.reject(new Error('unused')),
    setStatus: () => Promise.reject(new Error('unused')),
  };
  return api;
}
