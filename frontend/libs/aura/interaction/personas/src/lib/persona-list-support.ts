import { AURA_API_OPERATIONS } from '@aura/aura-api-client';
import type { PersonaDraft, PersonaProfile, PersonaRevision } from './persona-models';

/** Pure helpers shared by the Personalities screens (list, detail, new). */

export type PersonaSessionProblem = 'signed-out' | 'forbidden' | null;

/** The status signals `PersonaStore` keeps for its last list, detail and mutation calls. */
export interface PersonaSessionSource {
  readonly errorStatus: () => number | null;
  readonly detailErrorStatus: () => number | null;
  readonly lastFailureStatus: () => number | null;
}

/** 401 → signed out, 403 → no access, anything else → null. */
export function sessionProblemFromStatus(status: number | null | undefined): PersonaSessionProblem {
  if (status === 401) return 'signed-out';
  if (status === 403) return 'forbidden';
  return null;
}

/** The session problem behind the store's most recent failures, if any (401 wins over 403). */
export function personaSessionProblem(store: PersonaSessionSource): PersonaSessionProblem {
  const problems = [store.errorStatus(), store.detailErrorStatus(), store.lastFailureStatus()].map(sessionProblemFromStatus);
  if (problems.includes('signed-out')) return 'signed-out';
  if (problems.includes('forbidden')) return 'forbidden';
  return null;
}

/** Sign-in link that returns to `returnTo` (a path in Aura Web) afterwards. */
export function personaSignInUrl(returnTo: string): string {
  const query = new URLSearchParams({ return_to: returnTo || '/' });
  return `${AURA_API_OPERATIONS.startLogin.pathTemplate}?${query.toString()}`;
}

export function currentRevision(persona: PersonaProfile): PersonaRevision | undefined {
  return persona.revisions.find((revision) => revision.id === persona.currentRevisionId) ?? persona.revisions.at(-1);
}

export function draftOf(persona: PersonaProfile): PersonaDraft {
  const revision = currentRevision(persona);
  return {
    displayName: revision?.displayName ?? persona.displayName,
    description: revision?.description ?? '',
    behavioralInstructions: revision?.behavioralInstructions ?? '',
  };
}

export function sameDraft(a: PersonaDraft, b: PersonaDraft): boolean {
  return a.displayName === b.displayName && a.description === b.description && a.behavioralInstructions === b.behavioralInstructions;
}

export function trimDraft(draft: PersonaDraft): PersonaDraft {
  return { displayName: draft.displayName.trim(), description: draft.description.trim(), behavioralInstructions: draft.behavioralInstructions.trim() };
}

/** "Used by 2 assistants", "Used by 1 assistant", "Not used". */
export function usedByLabel(count: number): string {
  if (count <= 0) return 'Not used';
  return `Used by ${count} ${count === 1 ? 'assistant' : 'assistants'}`;
}

/** "Home helper", "Home helper and Money check", "A, B and 3 more". */
export function joinNames(names: ReadonlyArray<string>, total = names.length, max = 3): string {
  const shown = names.slice(0, max);
  const rest = Math.max(0, total - shown.length);
  if (shown.length === 0) return '';
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** Toast after saving a new version. */
export function savedMessage(persona: PersonaProfile): string {
  const names = persona.assignedAgents.map((agent) => agent.displayName);
  if (persona.assignedAgentCount <= 0 || names.length === 0) return 'Saved. The old version is in History.';
  const verb = persona.assignedAgentCount === 1 ? 'talks' : 'talk';
  return `Saved. ${joinNames(names, persona.assignedAgentCount)} now ${verb} this way.`;
}

/** Footer note under the form. */
export function saveImpactNote(persona: PersonaProfile): string {
  const names = persona.assignedAgents.map((agent) => agent.displayName);
  if (persona.assignedAgentCount <= 0 || names.length === 0) return 'Old versions stay in History.';
  return `Saving updates ${joinNames(names, persona.assignedAgentCount)}. Old versions stay in History.`;
}

export function agentStatusLabel(status: 'active' | 'disabled'): string {
  return status === 'active' ? 'Turned on' : 'Turned off';
}
