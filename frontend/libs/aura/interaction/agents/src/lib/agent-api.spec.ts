import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@aura/aura-http';
import { AgentApiError, AuraAgentApi } from './agent-api';
import type { AgentDraft } from './agent-models';

const revision = {
  id: 'rev-1',
  profileId: 'agent-1',
  revision: 1,
  displayName: 'Planner',
  purpose: 'Plan',
  instructions: 'Be brief',
  personaRevisionId: 'persona-rev-1',
  promptBundleRevisionId: 'prompt-1',
  modelPolicyRevisionId: 'model-1',
  memoryPolicyRevisionId: 'memory-1',
  toolPolicyRevisionId: 'tool-1',
  createdAt: '2026-11-26T09:00:00.000Z',
};
const detail = {
  id: 'agent-1',
  status: 'active',
  version: 3,
  currentRevision: revision,
  revisions: [revision],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(
  handler: (url: string, init: RequestInit) => Response,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) =>
    url === '/api/v1/auth/session' ? json({ csrfToken: 'csrf-1' }) : handler(url, init),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const draft = {
  displayName: 'Planner',
  purpose: 'Plan',
  behavioralInstructions: 'Be brief',
  personaRevisionId: 'persona-rev-1',
} as AgentDraft;

describe('AuraAgentApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and maps agent details', async () => {
    const fetchMock = stubFetch(() => json(detail));
    const api = new AuraAgentApi();

    const profile = await api.getAgent('agent/1');
    await api.getAgent('agent/1');

    expect(profile).toMatchObject({
      id: 'agent-1',
      displayName: 'Planner',
      currentRevisionId: 'rev-1',
      revisions: [{ revisionId: 'rev-1', behavioralInstructions: 'Be brief', status: 'active' }],
    });
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls.filter((url) => url === '/api/v1/auth/session')).toHaveLength(1);
    expect(urls).toContain('/api/v1/agents/agent%2F1');
  });

  it('sends CSRF and idempotency headers with mutation bodies', async () => {
    const fetchMock = stubFetch(() => json(detail));

    await new AuraAgentApi().createRevision('agent-1', draft, 3);

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('/api/v1/agents/agent-1/revisions');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(headers['X-CSRF-Token']).toBe('csrf-1');
    expect(headers['Idempotency-Key']).toMatch(/\S+/);
    expect(JSON.parse(init.body as string)).toEqual({
      displayName: 'Planner',
      purpose: 'Plan',
      instructions: 'Be brief',
      personaRevisionId: 'persona-rev-1',
      expectedVersion: 3,
    });
  });

  it('maps failures to AgentApiError with public text', async () => {
    stubFetch((_url, init) => (init.method === 'PATCH' ? json({}, 401) : json({}, 500)));
    const api = new AuraAgentApi();

    const unauthorized = await api.setStatus('agent-1', 'disabled', 3).catch((error) => error);
    expect(unauthorized).toBeInstanceOf(AgentApiError);
    expect(unauthorized).toBeInstanceOf(ApiError);
    expect(unauthorized).toMatchObject({
      name: 'AgentApiError',
      status: 401,
      message: 'Sign in to manage agents.',
    });
    await expect(api.listAgents()).rejects.toMatchObject({
      status: 500,
      message: 'We could not complete that configuration change.',
    });
  });

  it('rejects a session load that was invalidated by clearSession', async () => {
    let release: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );
    const api = new AuraAgentApi();

    const pending = api.listAgents();
    api.clearSession();
    release?.(json({ csrfToken: 'stale' }));

    await expect(pending).rejects.toMatchObject({ name: 'SessionHydrationInvalidatedError' });
  });
});
