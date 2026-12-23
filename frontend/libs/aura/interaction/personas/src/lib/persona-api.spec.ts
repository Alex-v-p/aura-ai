import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@aura/aura-http';
import { AuraPersonaApi, PersonaApiError } from './persona-api';
import type { PersonaDraft, PersonaPreviewRequest } from './persona-models';

const revision = {
  id: 'persona-rev-1',
  profileId: 'persona-1',
  revision: 1,
  displayName: 'Calm',
  description: 'Calm voice',
  instructions: 'Speak calmly',
  createdAt: '2026-11-26T09:00:00.000Z',
};
const detail = {
  id: 'persona-1',
  status: 'active',
  version: 2,
  currentRevision: revision,
  revisions: [revision],
  assignedAgentCount: 0,
  assignedAgents: [],
  assignedAgentsTruncated: false,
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
  displayName: 'Calm',
  description: 'Calm voice',
  behavioralInstructions: 'Speak calmly',
} as PersonaDraft;

describe('AuraPersonaApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists selectable models without loading a session', async () => {
    const fetchMock = stubFetch(() =>
      json({
        models: [
          { id: 'm1', displayName: 'One', selectable: true, availability: 'available' },
          { id: 'm2', displayName: 'Two', selectable: false, availability: 'available' },
          { id: 'm3', displayName: 'Three', selectable: true, availability: 'unavailable' },
        ],
      }),
    );

    await expect(new AuraPersonaApi().listModels()).resolves.toEqual([
      { id: 'm1', displayName: 'One', isDefault: false },
    ]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/v1/models']);
  });

  it('lists the default model first and marks it', async () => {
    stubFetch(() =>
      json({
        defaultModelId: 'm2',
        models: [
          { id: 'm1', displayName: 'One', selectable: true, availability: 'available' },
          { id: 'm2', displayName: 'Two', selectable: true, availability: 'available' },
        ],
      }),
    );

    await expect(new AuraPersonaApi().listModels()).resolves.toEqual([
      { id: 'm2', displayName: 'Two', isDefault: true },
      { id: 'm1', displayName: 'One', isDefault: false },
    ]);
  });

  it('creates a persona with CSRF and idempotency headers, loading the session once', async () => {
    const fetchMock = stubFetch(() => json(detail));
    const api = new AuraPersonaApi();

    const profile = await api.createPersona(draft);
    await api.getPersona('persona-1');

    expect(profile).toMatchObject({ id: 'persona-1', currentRevisionId: 'persona-rev-1' });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('/api/v1/personas');
    expect(init.method).toBe('POST');
    expect(headers['X-CSRF-Token']).toBe('csrf-1');
    expect(headers['Idempotency-Key']).toMatch(/\S+/);
    expect(JSON.parse(init.body as string)).toEqual({
      displayName: 'Calm',
      description: 'Calm voice',
      instructions: 'Speak calmly',
    });
    const urls = fetchMock.mock.calls.map(([called]) => called);
    expect(urls.filter((called) => called === '/api/v1/auth/session')).toHaveLength(1);
  });

  it('previews with a CSRF token and no idempotency key', async () => {
    const fetchMock = stubFetch(() => json({ text: 'Hello' }));

    await new AuraPersonaApi().preview({
      modelId: 'm1',
      prompt: 'Hi',
      personaRevisionId: 'persona-rev-1',
    } as PersonaPreviewRequest);

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('/api/v1/personas/preview');
    expect(headers['X-CSRF-Token']).toBe('csrf-1');
    expect(headers['Idempotency-Key']).toBeUndefined();
    expect(JSON.parse(init.body as string)).toEqual({
      modelId: 'm1',
      prompt: 'Hi',
      personaRevisionId: 'persona-rev-1',
    });
  });

  it('maps failures to PersonaApiError', async () => {
    stubFetch(() => json({}, 401));
    const error = await new AuraPersonaApi().listPersonas().catch((caught) => caught);

    expect(error).toBeInstanceOf(PersonaApiError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      name: 'PersonaApiError',
      status: 401,
      message: 'Sign in to manage personas.',
    });
  });
});
