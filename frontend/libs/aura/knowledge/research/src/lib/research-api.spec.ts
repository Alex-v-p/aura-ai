import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraResearchApi, ResearchApiError, ResearchTransport } from './research-api';

function event(taskId: string, eventId: string, sourceVersion: number): string {
  return `id: ${eventId}\ndata: ${JSON.stringify({ eventId, taskId, sourceKind: 'research', sourceId: taskId, sourceVersion, occurredAt: new Date().toISOString() })}\n\n`;
}

describe('ResearchTransport stream recovery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('drops an expired Last-Event-ID before reconnecting after a gap', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(event('task-1', 'event-1', 2), {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 410 }))
      .mockResolvedValueOnce(
        new Response(event('task-1', 'event-2', 3), {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const received: string[] = [];
    const transport = new ResearchTransport();
    const stop = transport.stream(
      'task-1',
      null,
      (value) => received.push(value.eventId),
      () => undefined,
    );
    await vi.waitFor(() => expect(received).toContain('event-2'), { timeout: 3_000 });
    expect(fetchMock.mock.calls[1][1].headers['Last-Event-ID']).toBe('event-1');
    expect(fetchMock.mock.calls[2][1].headers['Last-Event-ID']).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    stop();
  });

  it('opens the stream with no-store, credentials and the resume cursor, and stops on 403', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const states: string[] = [];
    new ResearchTransport().stream(
      'task 1',
      'event-5',
      () => undefined,
      (state) => states.push(state),
    );
    await vi.waitFor(() => expect(states).toEqual(['unauthorized']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/tasks/task%201/events');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/event-stream', 'Last-Event-ID': 'event-5' },
    });
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sessionThen(...responses: Response[]): ReturnType<typeof vi.fn> {
  const queue = [...responses];
  return vi.fn((url: string) =>
    Promise.resolve(
      url === '/api/v1/auth/session' ? json({ csrfToken: 'csrf-1' }) : (queue.shift() ?? json({})),
    ),
  );
}

describe('AuraResearchApi requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and drops empty query values', async () => {
    const fetchMock = sessionThen(json({ items: [] }), json({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraResearchApi();

    await api.list({ cursor: '', status: null } as never);
    await api.list();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/auth/session',
      '/api/v1/research?limit=50',
      '/api/v1/research?limit=50',
    ]);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
  });

  it('sends CSRF with a generated key on create and the caller key on cancel', async () => {
    const fetchMock = sessionThen(json({ id: 'r1' }), json({ id: 'r1' }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraResearchApi();

    await api.create({ question: 'q' } as never);
    await api.cancel('r/1', 2, 'key-9');

    const [createUrl, createInit] = fetchMock.mock.calls[1];
    expect(createUrl).toBe('/api/v1/research');
    expect(createInit.method).toBe('POST');
    expect(createInit.body).toBe('{"question":"q"}');
    expect(createInit.headers['X-CSRF-Token']).toBe('csrf-1');
    expect(createInit.headers['Idempotency-Key']).toMatch(/^[0-9a-f]{32}$/);
    const [cancelUrl, cancelInit] = fetchMock.mock.calls[2];
    expect(cancelUrl).toBe('/api/v1/research/r%2F1/cancel');
    expect(cancelInit.body).toBe('{"expectedVersion":2}');
    expect(cancelInit.headers).toMatchObject({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-CSRF-Token': 'csrf-1',
      'Idempotency-Key': 'key-9',
    });
  });

  it('maps statuses to research messages', async () => {
    vi.stubGlobal('fetch', sessionThen(json({}, 403), json({}, 500)));
    const api = new AuraResearchApi();

    const denied = await api.get('r1').catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(ResearchApiError);
    expect(denied).toBeInstanceOf(ApiError);
    expect(denied).toMatchObject({
      name: 'ResearchApiError',
      status: 403,
      message: 'You do not have permission to access research.',
    });
    await expect(api.get('r1')).rejects.toMatchObject({
      status: 500,
      message: 'Aura could not complete that research action.',
    });
  });

  it('clears the cached session after a 401 so the next call reloads it', async () => {
    const fetchMock = sessionThen(json({}, 401), json({ id: 'r1' }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraResearchApi();

    await expect(api.get('r1')).rejects.toMatchObject({
      status: 401,
      message: 'Your session has expired.',
    });
    await api.get('r1');

    const sessionCalls = fetchMock.mock.calls.filter(([url]) => url === '/api/v1/auth/session');
    expect(sessionCalls).toHaveLength(2);
  });
});
