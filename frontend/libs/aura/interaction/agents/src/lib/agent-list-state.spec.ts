import { describe, expect, it } from 'vitest';
import { agentListIssue, countAgents, currentRevision, filterAgents, filteredEmptyCopy, personalityName } from './agent-list-state';
import { fakeAgent, fakePersonaProfile } from './agent-list-testing';
import { assistantSignInUrl } from './assistant-sign-in';

describe('agent list state', () => {
  const agents = [fakeAgent('a', 'Aura'), fakeAgent('b', 'Home helper'), fakeAgent('c', 'Garden planner', { status: 'disabled' })];

  it('counts and filters by Turned on / Turned off', () => {
    expect(countAgents(agents)).toEqual({ all: 3, on: 2, off: 1 });
    expect(filterAgents(agents, 'all')).toHaveLength(3);
    expect(filterAgents(agents, 'on').map((agent) => agent.id)).toEqual(['a', 'b']);
    expect(filterAgents(agents, 'off').map((agent) => agent.id)).toEqual(['c']);
  });

  it('picks the current revision, falling back to the newest', () => {
    const agent = fakeAgent('a', 'Aura');
    expect(currentRevision(agent)?.revisionId).toBe('a-r1');
    expect(currentRevision({ ...agent, currentRevisionId: 'missing' })?.revisionId).toBe('a-r1');
  });

  it('maps the store error status to the recovery', () => {
    expect(agentListIssue(false, 401)).toBe('none');
    expect(agentListIssue(true, 401)).toBe('session');
    expect(agentListIssue(true, 403)).toBe('forbidden');
    expect(agentListIssue(true, 503)).toBe('error');
    expect(agentListIssue(true, null)).toBe('error');
  });

  it('names the personality or omits it, never showing an id', () => {
    const lookup = { loading: false, loadFailed: false, personas: [fakePersonaProfile('calm', 'Calm and practical')] };
    expect(personalityName('calm-r1', lookup)).toBe('Calm and practical');
    expect(personalityName('unknown-r9', lookup)).toBeNull();
    expect(personalityName('', lookup)).toBeNull();
    expect(personalityName('calm-r1', { ...lookup, loading: true })).toBe('Loading…');
    expect(personalityName('calm-r1', { ...lookup, loadFailed: true })).toBeNull();
  });

  it('words the filtered-empty state', () => {
    expect(filteredEmptyCopy('off')).toEqual({ title: 'No turned-off assistants', message: 'Every assistant is turned on.' });
    expect(filteredEmptyCopy('on').title).toBe('No turned-on assistants');
  });

  it('builds the sign-in link back to the page', () => {
    expect(assistantSignInUrl('/agents?x=1')).toBe('/api/v1/auth/login?return_to=%2Fagents%3Fx%3D1');
  });
});
