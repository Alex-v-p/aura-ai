import { describe, expect, it } from 'vitest';
import { ResearchDraftStore } from './research-draft';

const budget = { wallTimeSeconds: 600, fetchedSources: 20, searchRequests: 10, browserPages: 2, modelCalls: 6 };

describe('ResearchDraftStore', () => {
  it('starts empty on Standard', () => {
    const draft = new ResearchDraftStore();
    expect(draft.isEmpty()).toBe(true);
    expect(draft.mode()).toBe('auto');
    expect(draft.effectiveMode()).toBe('auto');
    expect(draft.letAuraDecide()).toBe(false);
    expect(draft.advancedOpen()).toBe(false);
    expect(draft.focusRequest()).toBe(0);
  });

  it('is not empty once anything is typed or changed (whitespace does not count)', () => {
    const draft = new ResearchDraftStore();
    draft.question.set('   ');
    expect(draft.isEmpty()).toBe(true);
    draft.question.set('Heat pumps?');
    expect(draft.isEmpty()).toBe(false);
    draft.reset();
    draft.domains.set('example.com');
    expect(draft.isEmpty()).toBe(false);
    draft.reset();
    draft.seeds.set('https://example.com/');
    expect(draft.isEmpty()).toBe(false);
    draft.reset();
    draft.budget.set(budget);
    expect(draft.isEmpty()).toBe(false);
    draft.reset();
    draft.letAuraDecide.set(true);
    expect(draft.isEmpty()).toBe(false);
    draft.reset();
    draft.selectMode('deep');
    expect(draft.isEmpty()).toBe(false);
  });

  it('sends agent_led while "Let Aura decide" is on', () => {
    const draft = new ResearchDraftStore();
    draft.selectMode('deep');
    draft.letAuraDecide.set(true);
    expect(draft.effectiveMode()).toBe('agent_led');
    draft.letAuraDecide.set(false);
    expect(draft.effectiveMode()).toBe('deep');
  });

  it('drops limits typed for another depth when the depth changes', () => {
    const draft = new ResearchDraftStore();
    draft.budget.set(budget);
    draft.selectMode('quick');
    expect(draft.mode()).toBe('quick');
    expect(draft.budget()).toBeNull();
  });

  it('resets everything except the focus counter', () => {
    const draft = new ResearchDraftStore();
    draft.question.set('q');
    draft.selectMode('deep');
    draft.letAuraDecide.set(true);
    draft.domains.set('a.com');
    draft.seeds.set('https://a.com/');
    draft.budget.set(budget);
    draft.advancedOpen.set(true);
    draft.requestFocus();
    draft.reset();
    expect(draft.isEmpty()).toBe(true);
    expect(draft.mode()).toBe('auto');
    expect(draft.advancedOpen()).toBe(false);
    expect(draft.focusRequest()).toBe(1);
  });

  it('prefills an agent-led research as "Let Aura decide" and keeps the depth on Standard', () => {
    const draft = new ResearchDraftStore();
    draft.prefill({ question: 'Which e-bike?', mode: 'agent_led' });
    expect(draft.question()).toBe('Which e-bike?');
    expect(draft.letAuraDecide()).toBe(true);
    expect(draft.mode()).toBe('auto');
    expect(draft.effectiveMode()).toBe('agent_led');
    expect(draft.budget()).toBeNull();
    expect(draft.advancedOpen()).toBe(false);
  });

  it('prefills depth, limits, sites and links and opens Advanced', () => {
    const draft = new ResearchDraftStore();
    draft.prefill({ question: 'Garden shed permit', mode: 'quick', budget, domains: ['a.com', 'b.org'], seeds: ['https://a.com/x', 'https://b.org/y'] });
    expect(draft.mode()).toBe('quick');
    expect(draft.letAuraDecide()).toBe(false);
    expect(draft.budget()).toEqual(budget);
    expect(draft.budget()).not.toBe(budget);
    expect(draft.domains()).toBe('a.com, b.org');
    expect(draft.seeds()).toBe('https://a.com/x\nhttps://b.org/y');
    expect(draft.advancedOpen()).toBe(true);
  });

  it('replaces whatever was typed before when prefilling', () => {
    const draft = new ResearchDraftStore();
    draft.question.set('old');
    draft.domains.set('old.com');
    draft.letAuraDecide.set(true);
    draft.advancedOpen.set(true);
    draft.prefill({ question: 'new', mode: 'deep', budget: null, domains: [], seeds: [] });
    expect(draft.question()).toBe('new');
    expect(draft.domains()).toBe('');
    expect(draft.letAuraDecide()).toBe(false);
    expect(draft.mode()).toBe('deep');
    expect(draft.advancedOpen()).toBe(false);
  });

  it('counts focus requests', () => {
    const draft = new ResearchDraftStore();
    draft.requestFocus();
    draft.requestFocus();
    expect(draft.focusRequest()).toBe(2);
  });
});
