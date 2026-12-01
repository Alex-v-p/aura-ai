import { describe, expect, it } from 'vitest';
import type { PersonaProfile } from './persona-models';
import {
  draftOf, joinNames, personaSessionProblem, personaSignInUrl, sameDraft,
  saveImpactNote, savedMessage, sessionProblemFromStatus, trimDraft, usedByLabel,
} from './persona-list-support';

function persona(agents: string[], count = agents.length): PersonaProfile {
  return {
    id: 'p1', displayName: 'Calm and practical', status: 'active', version: 3, currentRevisionId: 'r2',
    revisions: [
      { id: 'r1', profileId: 'p1', revision: 1, displayName: 'Old', description: 'Old text', behavioralInstructions: 'Old way', status: 'active', createdAt: '2026-09-14T10:00:00Z' },
      { id: 'r2', profileId: 'p1', revision: 2, displayName: 'Calm and practical', description: 'Short, clear answers.', behavioralInstructions: 'Be calm.', status: 'active', createdAt: '2026-11-18T10:00:00Z' },
    ],
    assignedAgentCount: count,
    assignedAgents: agents.map((name, index) => ({ agentProfileId: `a${index}`, displayName: name, status: 'active', currentRevisionNumber: 1 })),
    assignedAgentsTruncated: count > agents.length,
  };
}

describe('persona list support', () => {
  it('reads 401/403 from the store status signals', () => {
    const source = (list: number | null, detail: number | null, last: number | null) =>
      ({ errorStatus: () => list, detailErrorStatus: () => detail, lastFailureStatus: () => last });
    expect(sessionProblemFromStatus(401)).toBe('signed-out');
    expect(sessionProblemFromStatus(403)).toBe('forbidden');
    expect(sessionProblemFromStatus(409)).toBeNull();
    expect(personaSessionProblem(source(401, null, null))).toBe('signed-out');
    expect(personaSessionProblem(source(null, 403, null))).toBe('forbidden');
    expect(personaSessionProblem(source(403, null, 401))).toBe('signed-out');
    expect(personaSessionProblem(source(500, 404, 409))).toBeNull();
    expect(personaSessionProblem(source(null, null, null))).toBeNull();
  });

  it('builds the sign-in link with a return path', () => {
    expect(personaSignInUrl('/personas/p1?x=1')).toBe('/api/v1/auth/login?return_to=%2Fpersonas%2Fp1%3Fx%3D1');
    expect(personaSignInUrl('')).toBe('/api/v1/auth/login?return_to=%2F');
  });

  it('labels usage in plain words', () => {
    expect(usedByLabel(0)).toBe('Not used');
    expect(usedByLabel(1)).toBe('Used by 1 assistant');
    expect(usedByLabel(2)).toBe('Used by 2 assistants');
  });

  it('joins names with "and" and a remainder', () => {
    expect(joinNames(['Home helper'])).toBe('Home helper');
    expect(joinNames(['Home helper', 'Money check'])).toBe('Home helper and Money check');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
    expect(joinNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
    expect(joinNames(['A', 'B'], 64)).toBe('A, B and 62 more');
  });

  it('takes the draft from the current revision and compares trimmed drafts', () => {
    const draft = draftOf(persona([]));
    expect(draft).toEqual({ displayName: 'Calm and practical', description: 'Short, clear answers.', behavioralInstructions: 'Be calm.' });
    expect(sameDraft(draft, trimDraft({ ...draft, description: ' Short, clear answers. ' }))).toBe(true);
  });

  it('names the assistants a save updates', () => {
    expect(savedMessage(persona(['Home helper', 'Money check']))).toBe('Saved. Home helper and Money check now talk this way.');
    expect(savedMessage(persona(['Home helper']))).toBe('Saved. Home helper now talks this way.');
    expect(savedMessage(persona([]))).toBe('Saved. The old version is in History.');
    expect(saveImpactNote(persona(['Home helper', 'Money check']))).toBe('Saving updates Home helper and Money check. Old versions stay in History.');
    expect(saveImpactNote(persona([]))).toBe('Old versions stay in History.');
  });
});
