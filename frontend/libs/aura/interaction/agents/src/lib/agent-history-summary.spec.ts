import { describe, expect, it } from 'vitest';
import type { AgentRevision } from './agent-models';
import { changedFields, compareNote, describeChanges, formatVersionDate, formatVersionDay, joinWords, sortRevisions } from './agent-history-summary';

function revision(n: number, patch: Partial<AgentRevision> = {}): AgentRevision {
  return {
    profileId: 'helper', revisionId: `rev-${n}`, revision: n, displayName: 'Home helper', status: 'active',
    purpose: 'Keeps track of the house.', behavioralInstructions: 'Help me run the house.', personaRevisionId: 'persona-1',
    promptBundleRevisionId: `prompt-${n}`, modelPolicyRevisionId: 'model-policy-default', memoryPolicyRevisionId: 'mp-1',
    toolPolicyRevisionId: 'tp-1', createdAt: '2026-11-20T09:12:00Z', ...patch,
  };
}

describe('agent history summary', () => {
  it('lists the changed fields in a fixed order, ignoring prompt bundle ids and surrounding spaces', () => {
    const a = revision(1);
    expect(changedFields(a, revision(2, { purpose: ' Keeps track of the house. ' }))).toEqual([]);
    expect(changedFields(a, revision(2, { personaRevisionId: 'persona-2', behavioralInstructions: 'New', displayName: 'Helper' })))
      .toEqual(['name', 'instructions', 'personality']);
    expect(changedFields(a, revision(2, { toolPolicyRevisionId: undefined, memoryPolicyRevisionId: 'mp-2', modelPolicyRevisionId: 'm2' })))
      .toEqual(['tools', 'memory', 'model']);
  });

  it('describes what changed in words', () => {
    expect(describeChanges(undefined, revision(1))).toBe('Created');
    expect(describeChanges(revision(1), revision(2))).toBe('Saved without changes');
    expect(describeChanges(revision(1), revision(2, { purpose: 'New purpose' }))).toBe("Changed: what it's for");
    const names: Record<string, string> = { 'persona-1': 'Friendly coach' };
    expect(describeChanges(revision(1), revision(2, { personaRevisionId: 'persona-2', purpose: 'x' }), (id) => names[id]))
      .toBe("Changed: what it's for, personality (was Friendly coach)");
    expect(describeChanges(revision(1), revision(2, { personaRevisionId: 'persona-2' }))).toBe('Changed: personality');
  });

  it('writes the compare note for the fields not shown side by side', () => {
    expect(compareNote(revision(1), revision(2, { behavioralInstructions: 'x' }))).toBe("Name, what it's for and personality: no change.");
    expect(compareNote(revision(1), revision(2, { purpose: 'x' }))).toBe("Also changed: what it's for. Name and personality: no change.");
    expect(compareNote(revision(1), revision(2, { purpose: 'x', displayName: 'y', personaRevisionId: 'z' })))
      .toBe("Also changed: name, what it's for and personality.");
  });

  it('joins words and sorts newest first', () => {
    expect(joinWords([])).toBe('');
    expect(joinWords(['a'])).toBe('a');
    expect(joinWords(['a', 'b', 'c'])).toBe('a, b and c');
    expect(sortRevisions([revision(1), revision(3), revision(2)]).map((r) => r.revision)).toEqual([3, 2, 1]);
  });

  it('formats dates without the year in the current year', () => {
    const now = new Date('2026-11-26T12:00:00');
    expect(formatVersionDate('2026-11-20T09:12:00', now)).toBe('20 Nov, 09:12');
    expect(formatVersionDate('2025-09-14T21:30:00', now)).toBe('14 Sep 2025, 21:30');
    expect(formatVersionDate('not a date', now)).toBe('Date not recorded');
    expect(formatVersionDay('2026-10-02T10:05:00', now)).toBe('2 Oct');
    expect(formatVersionDay('', now)).toBe('no date');
  });
});
