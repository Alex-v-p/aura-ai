import type { PersonaProfile } from '@aura/aura/interaction/personas';
import type { AgentProfile, AgentRevision } from './agent-models';

/** Client-side filter on /agents (ASST-03). */
export type AgentListFilter = 'all' | 'on' | 'off';

/** Why the list is not showing, derived from the AgentStore state. */
export type AgentListIssue = 'none' | 'session' | 'forbidden' | 'error';

export interface AgentListCounts { readonly all: number; readonly on: number; readonly off: number }

/** Cards shown per page before "Load more" (the long-content board draws "Showing 24 of 31"). */
export const AGENT_LIST_PAGE_SIZE = 24;

export const AGENT_LIST_FILTERS: ReadonlyArray<{ readonly id: AgentListFilter; readonly label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'on', label: 'Turned on' },
  { id: 'off', label: 'Turned off' },
];

export function countAgents(agents: ReadonlyArray<AgentProfile>): AgentListCounts {
  const on = agents.filter((agent) => agent.status === 'active').length;
  return { all: agents.length, on, off: agents.length - on };
}

export function filterAgents(agents: ReadonlyArray<AgentProfile>, filter: AgentListFilter): ReadonlyArray<AgentProfile> {
  if (filter === 'on') return agents.filter((agent) => agent.status === 'active');
  if (filter === 'off') return agents.filter((agent) => agent.status !== 'active');
  return agents;
}

/** The revision the assistant runs today: the current one, else the newest. */
export function currentRevision(agent: AgentProfile): AgentRevision | undefined {
  return agent.revisions.find((revision) => revision.revisionId === agent.currentRevisionId) ?? agent.revisions.at(-1);
}

/** Why the list is not showing: 401 and 403 come from the AgentStore status signals. */
export function agentListIssue(loadFailed: boolean, status: number | null): AgentListIssue {
  if (!loadFailed) return 'none';
  if (status === 401) return 'session';
  if (status === 403) return 'forbidden';
  return 'error';
}

export interface PersonaLookup {
  readonly loading: boolean;
  readonly loadFailed: boolean;
  readonly personas: ReadonlyArray<PersonaProfile>;
}

/**
 * The personality name for a card. `null` means "omit the line": there is no personality,
 * personalities couldn't load, or the revision is unknown. Never shows an id.
 */
export function personalityName(personaRevisionId: string | undefined, lookup: PersonaLookup): string | null {
  if (!personaRevisionId) return null;
  if (lookup.loading) return 'Loading…';
  if (lookup.loadFailed) return null;
  for (const persona of lookup.personas) {
    const revision = persona.revisions.find((item) => item.id === personaRevisionId);
    if (revision) return revision.displayName || persona.displayName;
  }
  return null;
}

/** Copy for the filtered-empty state (ASST-03). */
export function filteredEmptyCopy(filter: AgentListFilter): { readonly title: string; readonly message: string } {
  return filter === 'off'
    ? { title: 'No turned-off assistants', message: 'Every assistant is turned on.' }
    : { title: 'No turned-on assistants', message: 'Every assistant is turned off.' };
}
