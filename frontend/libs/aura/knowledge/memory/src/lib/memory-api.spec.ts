import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraMemoryApi, MemoryApiError } from './memory-api';
import { CreateRequestIdempotency, publicMemoryError } from './memory-api-support';

const draft = {
  content: 'The owner prefers quiet mornings.',
  kind: 'preference',
  scope: { type: 'user' },
  confidence: 0.9,
  importance: 0.6,
  halfLifeDays: 180,
};

describe('Memory API safety helpers', () => {
  it('maps status errors to bounded copy and never echoes secret or HTML bodies', () => {
    const copy = publicMemoryError(500);
    expect(copy).not.toContain('secret-provider-token');
    expect(copy).not.toContain('<script>');
    expect(copy).toContain('draft is still here');
    expect(publicMemoryError(401)).toContain('session has expired');
    expect(publicMemoryError(403)).toContain('permission');
  });

  it('reuses uncertain create idempotency and resets after success, cancel, or session reset', () => {
    const idempotency = new CreateRequestIdempotency();
    const first = idempotency.next(draft);
    expect(idempotency.next(draft)).toBe(first);
    expect(idempotency.next({ ...draft, content: 'A changed draft.' })).not.toBe(first);

    idempotency.clear();
    const afterSuccess = idempotency.next(draft);
    expect(afterSuccess).not.toBe(first);
    idempotency.clear();
    expect(idempotency.next(draft)).not.toBe(afterSuccess);
  });
});

describe('AuraMemoryApi transport', () => {
  const SESSION_URL = '/api/v1/auth/session';
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const stubFetch = (handler: (url: string, init: RequestInit) => Response) => {
    const fetchMock = vi.fn((url: string, init: RequestInit) =>
      Promise.resolve(url === SESSION_URL ? json({ csrfToken: 'csrf-1' }) : handler(url, init)),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and lists with the expected query', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));
    const api = new AuraMemoryApi();

    await api.listMemories('c1', { status: 'active' } as never);
    await api.listMemories();

    expect(fetchMock.mock.calls.filter(([url]) => url === SESSION_URL)).toHaveLength(1);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/memories?cursor=c1&limit=30&status=active');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'GET', credentials: 'include' });
    expect('cache' in fetchMock.mock.calls[1][1]).toBe(false);
  });

  it('searches with a bounded query and the CSRF token', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));

    await new AuraMemoryApi().listMemories(undefined, { q: `  ${'a'.repeat(250)} ` });

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/memories/search');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-1' });
    expect(JSON.parse(init.body as string).query).toHaveLength(200);
  });

  it('sends the Pinned filter on list and search only when it is set', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));
    const api = new AuraMemoryApi();

    await api.listMemories(undefined, { status: 'active', pinned: false });
    await api.listMemories(undefined, { status: 'active', pinned: true });
    await api.listMemories(undefined, { status: 'active', pinned: undefined });
    await api.listMemories(undefined, { q: 'train', pinned: true });
    await api.listMemories(undefined, { q: 'train', pinned: undefined });

    const calls = fetchMock.mock.calls.filter(([url]) => url !== SESSION_URL);
    expect(calls.map(([url]) => url).slice(0, 3)).toEqual([
      '/api/v1/memories?limit=30&status=active&pinned=false',
      '/api/v1/memories?limit=30&status=active&pinned=true',
      '/api/v1/memories?limit=30&status=active',
    ]);
    expect(JSON.parse(calls[3][1].body as string)).toMatchObject({ query: 'train', pinned: true });
    expect('pinned' in JSON.parse(calls[4][1].body as string)).toBe(false);
  });

  it('reuses the create idempotency key after an uncertain failure', async () => {
    let attempts = 0;
    const fetchMock = stubFetch(() => (++attempts === 1 ? json({}, 503) : json({ id: 'm1' })));
    const api = new AuraMemoryApi();

    await expect(api.createMemory(draft as never)).rejects.toMatchObject({
      name: 'MemoryApiError',
      status: 503,
      message: publicMemoryError(503),
    });
    await api.createMemory(draft as never);

    const keys = fetchMock.mock.calls
      .filter(([url]) => url === '/api/v1/memories')
      .map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('sends scope query, CSRF and an idempotency key on updates', async () => {
    const fetchMock = stubFetch(() => json({ id: 'm1' }));

    await new AuraMemoryApi().updatePin('m 1', true, 2, {
      type: 'agent',
      agentProfileId: 'a1',
    } as never);

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/memories/m%201/pin?scopeType=agent&agentProfileId=a1');
    expect(init.method).toBe('PATCH');
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-1' });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
  });

  it('maps statuses to public copy and is an ApiError', async () => {
    stubFetch(() => json({ detail: 'secret-provider-token' }, 403));
    const error = await new AuraMemoryApi().getMemory('m1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MemoryApiError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, message: publicMemoryError(403) });
  });

  it('rejects a session cleared while loading', async () => {
    let release: (() => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = () => resolve(json({ csrfToken: 'stale' }));
          }),
      ),
    );
    const api = new AuraMemoryApi();
    const pending = api.getCandidate('c1');
    await vi.waitFor(() => expect(release).toBeDefined());
    api.clearSession();
    release?.();
    await expect(pending).rejects.toMatchObject({ status: 401, message: 'Session expired.' });
  });
});
