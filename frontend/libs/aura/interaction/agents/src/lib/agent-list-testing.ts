import { signal } from '@angular/core';
import type { PersonaProfile } from '@aura/aura/interaction/personas';
import type { AgentProfile } from './agent-models';

/** Test fixtures for the All assistants list specs. Not exported from the library. */
export function fakeAgent(id: string, name: string, options: { status?: 'active' | 'disabled'; purpose?: string; persona?: string } = {}): AgentProfile {
  const status = options.status ?? 'active';
  const revision = {
    profileId: id, revisionId: `${id}-r1`, revision: 1, displayName: name, status, purpose: options.purpose ?? `${name} helps.`,
    behavioralInstructions: 'Be kind.', personaRevisionId: options.persona ?? 'calm-r1', promptBundleRevisionId: 'p', modelPolicyRevisionId: 'm', createdAt: '2026-01-01T00:00:00Z',
  };
  return { id, displayName: name, status, version: 1, currentRevisionId: revision.revisionId, revisions: [revision] };
}

export function fakePersonaProfile(id: string, name: string): PersonaProfile {
  return {
    id, displayName: name, status: 'active', version: 1, currentRevisionId: `${id}-r1`, assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false,
    revisions: [{ id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description: '', behavioralInstructions: '', status: 'active', createdAt: '2026-01-01T00:00:00Z' }],
  };
}

/** The AgentStore surface the list page reads. */
export function fakeAgentListStore(agents: ReadonlyArray<AgentProfile> = []) {
  const store = {
    agents: signal<ReadonlyArray<AgentProfile>>(agents),
    loading: signal(false),
    loadFailed: signal(false),
    notice: signal<string | null>(null),
    errorStatus: signal<number | null>(null),
    detailErrorStatus: signal<number | null>(null),
    lastFailureStatus: signal<number | null>(null),
    resetEpoch: signal(0),
    loadCalls: 0,
    load: async (): Promise<void> => { store.loadCalls += 1; },
  };
  return store;
}

export function fakePersonaListStore(personas: ReadonlyArray<PersonaProfile> = [fakePersonaProfile('calm', 'Calm and practical')]) {
  return { personas: signal(personas), loading: signal(false), loadFailed: signal(false) };
}
