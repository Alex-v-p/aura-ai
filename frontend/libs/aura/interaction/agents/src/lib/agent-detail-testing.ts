import type { PersonaApi, PersonaProfile } from '@aura/aura/interaction/personas';
import { AgentApiError } from './agent-api';
import type { AgentApi, AgentDraft, AgentProfile, AgentStatus } from './agent-models';

/** Test fixtures for the assistant page specs. Not exported from the library. */
export function detailAgent(patch: Partial<AgentProfile> = {}): AgentProfile {
  const revision = {
    profileId: 'home', revisionId: 'home-r1', revision: 1, displayName: 'Home helper', status: 'active' as AgentStatus,
    purpose: 'Keeps track of the house: bills, repairs and the garden.', behavioralInstructions: 'Help me run the house.',
    personaRevisionId: 'calm-r1', promptBundleRevisionId: 'prompt-1', modelPolicyRevisionId: 'model-1', createdAt: '2026-11-20T10:00:00Z',
  };
  return { id: 'home', displayName: 'Home helper', status: 'active', version: 1, currentRevisionId: 'home-r1', revisions: [revision], ...patch };
}

type Method = 'listAgents' | 'getAgent' | 'createRevision' | 'setStatus';

/** In-memory AgentApi with one-shot failures and a hook to simulate edits made elsewhere. */
export class FakeDetailAgentApi implements AgentApi {
  agents: AgentProfile[];
  readonly calls: Array<{ method: Method; args: unknown[] }> = [];
  private readonly failures = new Map<Method, Error[]>();

  constructor(agents: AgentProfile[] = [detailAgent()]) { this.agents = agents; }

  fail(method: Method, status: number, times = 1): void {
    const list = this.failures.get(method) ?? [];
    for (let index = 0; index < times; index += 1) list.push(new AgentApiError(status, 'We could not complete that configuration change.'));
    this.failures.set(method, list);
  }

  /** Someone saved the assistant in another tab. */
  changeElsewhere(id: string): void {
    this.agents = this.agents.map((agent) => agent.id === id ? { ...agent, version: agent.version + 1 } : agent);
  }

  clearSession(): void { /* nothing cached */ }

  listAgents(): Promise<ReadonlyArray<AgentProfile>> { return this.run('listAgents', [], () => this.agents.map(copy)); }

  getAgent(id: string): Promise<AgentProfile> {
    return this.run('getAgent', [id], () => {
      const agent = this.agents.find((item) => item.id === id);
      if (!agent) throw new AgentApiError(404, 'We could not complete that configuration change.');
      return copy(agent);
    });
  }

  createAgent(): Promise<AgentProfile> { return Promise.reject(new Error('not used')); }

  createRevision(id: string, draft: AgentDraft, expectedVersion: number): Promise<AgentProfile> {
    return this.run('createRevision', [id, draft, expectedVersion], () => {
      const agent = this.require(id, expectedVersion);
      const number = agent.revisions.length + 1;
      const revision = { ...agent.revisions[0], ...draft, revisionId: `${id}-r${number}`, revision: number, createdAt: '2026-11-26T09:00:00Z' };
      return this.store({ ...agent, displayName: draft.displayName, version: agent.version + 1, currentRevisionId: revision.revisionId, revisions: [...agent.revisions, revision] });
    });
  }

  setStatus(id: string, status: AgentStatus, expectedVersion: number): Promise<AgentProfile> {
    return this.run('setStatus', [id, status, expectedVersion], () => this.store({ ...this.require(id, expectedVersion), status, version: expectedVersion + 1 }));
  }

  private require(id: string, expectedVersion: number): AgentProfile {
    const agent = this.agents.find((item) => item.id === id);
    if (!agent) throw new AgentApiError(404, 'We could not complete that configuration change.');
    if (agent.version !== expectedVersion) throw new AgentApiError(409, 'We could not complete that configuration change.');
    return agent;
  }

  private store(agent: AgentProfile): AgentProfile {
    this.agents = this.agents.map((item) => item.id === agent.id ? agent : item);
    return copy(agent);
  }

  private run<T>(method: Method, args: unknown[], body: () => T): Promise<T> {
    this.calls.push({ method, args });
    const failure = this.failures.get(method)?.shift();
    if (failure) return Promise.reject(failure);
    try { return Promise.resolve(body()); } catch (error: unknown) { return Promise.reject(error); }
  }
}

function copy(agent: AgentProfile): AgentProfile { return { ...agent, revisions: agent.revisions.map((revision) => ({ ...revision })) }; }

export function fakeDetailPersonaApi(): PersonaApi {
  const calm: PersonaProfile = {
    id: 'calm', displayName: 'Calm and practical', status: 'active', version: 1, currentRevisionId: 'calm-r1', assignedAgentCount: 1, assignedAgents: [], assignedAgentsTruncated: false,
    revisions: [{ id: 'calm-r1', profileId: 'calm', revision: 1, displayName: 'Calm and practical', description: 'Short, clear, no fuss', behavioralInstructions: 'Be calm.', status: 'active', createdAt: '2026-01-01T00:00:00Z' }],
  };
  return {
    listPersonas: () => Promise.resolve([calm]),
    getPersona: () => Promise.resolve(calm),
    listModels: () => Promise.resolve([]),
    createPersona: () => Promise.reject(new Error('not used')),
    createRevision: () => Promise.reject(new Error('not used')),
    setStatus: () => Promise.reject(new Error('not used')),
    preview: () => Promise.reject(new Error('not used')),
  };
}
