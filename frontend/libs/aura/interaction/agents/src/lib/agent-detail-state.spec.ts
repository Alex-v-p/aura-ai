import { describe, expect, it } from 'vitest';
import { agentDetailView, authStatusOf, currentRevision, draftFromAgent, sameDraft, sectionFromFragment, shortDate, storeDraft, takeStoredDraft, validateDraft } from './agent-detail-state';
import { detailAgent } from './agent-detail-testing';

const base = { hasAgent: false, listLoading: false, listFailed: false, detailLoading: false, authStatus: null, detailStatus: null, detailFailed: false };

describe('agent detail state', () => {
  it('classifies the page view from the store status signals', () => {
    expect(agentDetailView({ ...base, hasAgent: true })).toBe('ready');
    expect(agentDetailView({ ...base, listLoading: true })).toBe('loading');
    expect(agentDetailView({ ...base, detailLoading: true })).toBe('loading');
    expect(agentDetailView(base)).toBe('not-found');
    expect(agentDetailView({ ...base, detailFailed: true, detailStatus: 404 })).toBe('not-found');
    expect(agentDetailView({ ...base, detailFailed: true, detailStatus: 500 })).toBe('unavailable');
    expect(agentDetailView({ ...base, listFailed: true })).toBe('unavailable');
    expect(agentDetailView({ ...base, authStatus: 401 })).toBe('signed-out');
    expect(agentDetailView({ ...base, hasAgent: true, authStatus: 403 })).toBe('forbidden');
  });

  it('picks the first 401/403 among the status signals', () => {
    expect(authStatusOf(null, 500, null)).toBeNull();
    expect(authStatusOf(null, 401, 409)).toBe(401);
    expect(authStatusOf(403, null, null)).toBe(403);
  });

  it('maps #versions to History and everything else to Basics', () => {
    expect(sectionFromFragment('versions')).toBe('history');
    expect(sectionFromFragment('behavior')).toBe('basics');
    expect(sectionFromFragment(null)).toBe('basics');
  });

  it('builds the draft from the current revision and compares drafts', () => {
    const agent = detailAgent();
    expect(currentRevision(agent)?.revisionId).toBe('home-r1');
    const draft = draftFromAgent(agent);
    expect(draft).toEqual({ displayName: 'Home helper', purpose: agent.revisions[0].purpose, behavioralInstructions: 'Help me run the house.', personaRevisionId: 'calm-r1' });
    expect(sameDraft(draft, { ...draft })).toBe(true);
    expect(sameDraft(draft, { ...draft, purpose: 'x' })).toBe(false);
  });

  it('validates every required field in plain words', () => {
    expect(validateDraft({ displayName: ' ', purpose: '', behavioralInstructions: '', personaRevisionId: '' })).toEqual({
      displayName: 'Give it a name.', purpose: "Say in one sentence what it's for.", personaRevisionId: 'Pick a personality.', behavioralInstructions: 'Tell it how to do its job.',
    });
    expect(validateDraft(draftFromAgent(detailAgent()))).toEqual({});
  });

  it('formats short dates', () => {
    const now = new Date('2026-11-26T12:00:00Z');
    expect(shortDate('2026-11-20T10:00:00Z', now)).toBe('20 Nov');
    expect(shortDate('2025-03-02T10:00:00Z', now)).toBe('2 Mar 2025');
    expect(shortDate('nope', now)).toBe('');
    expect(shortDate(undefined, now)).toBe('');
  });

  it('keeps unsaved edits once per tab and ignores stale ones', () => {
    const draft = draftFromAgent(detailAgent());
    storeDraft('home', 'home-r1', draft);
    expect(takeStoredDraft('home', 'home-r1')).toEqual(draft);
    expect(takeStoredDraft('home', 'home-r1')).toBeNull();
    storeDraft('home', 'home-r1', draft);
    expect(takeStoredDraft('home', 'home-r2')).toBeNull();
    storeDraft('home', 'home-r1', draft);
    storeDraft('home', 'home-r1', null);
    expect(takeStoredDraft('home', 'home-r1')).toBeNull();
  });
});
