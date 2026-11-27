import type { AgentMemoryPolicy } from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import {
  createPolicyBody, filterByName, formFromPolicy, joinNames, matchLevelFor, matchLevelLabel, matchLevelValue, matchOptions,
  nextExpectedRevision, roomLevelFor, roomLevelLabel, roomLevelValue, roomOptions, sameMemoryPolicyForm, shortDate, validateMemoryPolicyForm,
  versionSummary, versionsNewestFirst,
} from './agent-memory-policy-levels';

const policy = (patch: Partial<AgentMemoryPolicy> = {}): AgentMemoryPolicy => ({
  id: 'policy-1', agentProfileId: 'helper', revision: 1, recallMode: 'automatic', automaticRecallThreshold: 0.7,
  sharedUserRead: true, currentAgentRead: false, sharedUserPromotion: true, fallbackRelevanceThreshold: 0.45,
  maxMemories: 8, contextBudgetFraction: 0.15, fallbackAgentProfileIds: ['aura', 'money'], createdAt: '2026-11-20T10:00:00Z', ...patch,
});

describe('agent memory policy levels', () => {
  it('maps match words to thresholds and back, with Custom for values in between', () => {
    expect([matchLevelValue('loose'), matchLevelValue('balanced'), matchLevelValue('strict')]).toEqual([0.45, 0.7, 0.85]);
    expect(matchLevelFor(0.7)).toBe('balanced');
    expect(matchLevelFor(0.70000001)).toBe('balanced');
    expect(matchLevelFor(0.52)).toBe('custom');
    expect(matchLevelValue('custom')).toBeNull();
    expect(matchLevelLabel(0.85)).toBe('Strict');
    expect(matchLevelLabel(0.52)).toBe('Custom (0.52)');
  });

  it('maps room words to the share of context', () => {
    expect([roomLevelValue('small'), roomLevelValue('medium'), roomLevelValue('large'), roomLevelValue('largest')]).toEqual([0.05, 0.1, 0.15, 0.2]);
    expect(roomLevelFor(0.15)).toBe('large');
    expect(roomLevelFor(0.12)).toBe('custom');
    expect(roomLevelLabel(0.05)).toBe('Small (5%)');
    expect(roomLevelLabel(0.125)).toBe('Custom (12.5%)');
  });

  it('marks the starting value as recommended and adds a Custom option only when needed', () => {
    expect(matchOptions(0.7, 0.7).map((option) => option.label)).toEqual(['Loose', 'Balanced (recommended)', 'Strict']);
    expect(matchOptions(0.6, 0.7).at(-1)).toEqual({ value: 'custom', label: 'Custom (0.6)' });
    expect(roomOptions(0.05, 0.05).map((option) => option.label)).toEqual(['Small (5%, recommended)', 'Medium (10%)', 'Large (15%)', 'Largest (20%)']);
    expect(roomOptions(0.12, 0.05).at(-1)).toEqual({ value: 'custom', label: 'Custom (12%)' });
  });

  it('keeps the attached policy values, or the starting settings when nothing was saved', () => {
    const form = formFromPolicy(policy());
    expect(form).toMatchObject({ recallMode: 'automatic', recallThreshold: '0.7', fallbackThreshold: '0.45', maxMemories: '8', budgetFraction: '0.15', currentAgentRead: false, fallbackAgentIds: ['aura', 'money'] });
    expect(formFromPolicy(null)).toMatchObject({ recallMode: 'off', maxMemories: '2', budgetFraction: '0.05', fallbackAgentIds: [] });
  });

  it('reports out-of-range values in plain words', () => {
    const form = formFromPolicy(null);
    expect(validateMemoryPolicyForm(form)).toEqual({});
    expect(validateMemoryPolicyForm({ ...form, maxMemories: '12' })).toEqual({ maxMemories: 'Between 1 and 8.' });
    expect(validateMemoryPolicyForm({ ...form, maxMemories: '2.5' }).maxMemories).toBe('Between 1 and 8.');
    expect(validateMemoryPolicyForm({ ...form, maxMemories: '' }).maxMemories).toBe('Between 1 and 8.');
    expect(validateMemoryPolicyForm({ ...form, recallThreshold: '1.2', fallbackThreshold: '-1' })).toEqual({ recallThreshold: 'Between 0 and 1.', fallbackThreshold: 'Between 0 and 1.' });
    expect(validateMemoryPolicyForm({ ...form, budgetFraction: '0' }).budgetFraction).toBe('Above 0, up to 0.2.');
    expect(validateMemoryPolicyForm({ ...form, budgetFraction: '0.25' }).budgetFraction).toBe('Above 0, up to 0.2.');
  });

  it('compares forms by value so "0.70" equals "0.7"', () => {
    const form = formFromPolicy(policy());
    expect(sameMemoryPolicyForm(form, { ...form, recallThreshold: '0.70' })).toBe(true);
    expect(sameMemoryPolicyForm(form, { ...form, fallbackAgentIds: ['aura'] })).toBe(false);
    expect(sameMemoryPolicyForm(form, { ...form, recallMode: 'off' })).toBe(false);
  });

  it('builds the create body against the newest revision', () => {
    const policies = [policy({ revision: 1 }), policy({ id: 'policy-3', revision: 3 }), policy({ id: 'policy-2', revision: 2 })];
    expect(nextExpectedRevision(policies)).toBe(3);
    expect(nextExpectedRevision([])).toBe(0);
    expect(createPolicyBody({ ...formFromPolicy(policy()), maxMemories: '4' }, 3)).toEqual({
      recallMode: 'automatic', automaticRecallThreshold: 0.7, sharedUserRead: true, currentAgentRead: false, sharedUserPromotion: true,
      fallbackRelevanceThreshold: 0.45, maxMemories: 4, contextBudgetFraction: 0.15, fallbackAgentProfileIds: ['aura', 'money'], expectedRevision: 3,
    });
    expect(versionsNewestFirst(policies).map((item) => item.revision)).toEqual([3, 2, 1]);
  });

  it('summarises a version in plain words', () => {
    const names: Record<string, string> = { aura: 'Aura', money: 'Money check' };
    expect(versionSummary(policy(), (id) => names[id] ?? 'another assistant')).toBe('Automatic, up to 8 memories, reads Aura and Money check');
    expect(versionSummary(policy({ maxMemories: 1, fallbackAgentProfileIds: [] }), () => '')).toBe('Automatic, up to 1 memory');
    expect(versionSummary(policy({ recallMode: 'off' }), () => '')).toBe('Off');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
    expect(joinNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 more');
    expect(joinNames([])).toBe('');
  });

  it('formats dates short, with the year only outside the current year', () => {
    const now = new Date('2026-11-27T12:00:00Z');
    expect(shortDate('2026-11-20T12:00:00Z', now)).toBe('20 Nov');
    expect(shortDate('2025-10-02T12:00:00Z', now)).toBe('2 Oct 2025');
    expect(shortDate('not a date', now)).toBe('');
  });

  it('filters assistants by name', () => {
    const items = [{ name: 'Money check' }, { name: 'Move-out helper' }, { name: 'Aura' }];
    expect(filterByName(items, ' mo ').map((item) => item.name)).toEqual(['Money check', 'Move-out helper']);
    expect(filterByName(items, '')).toHaveLength(3);
  });
});
