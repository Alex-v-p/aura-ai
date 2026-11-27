import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraTasksApi, TasksApiError, TaskTransport } from './tasks-api';

function event(taskId: string, eventId: string, sourceVersion: number): string {
  return `id: ${eventId}\ndata: ${JSON.stringify({ eventId, taskId, sourceKind: 'research', sourceId: taskId, sourceVersion, occurredAt: new Date().toISOString() })}\n\n`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sse(body: string): Response {
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

describe('TaskTransport stream recovery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('clears an expired cursor after a 410 and resumes from the baseline', async () => {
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
    const transport = new TaskTransport();
    const stop = transport.stream('task-1', null, (value) => received.push(value.eventId));
    await vi.waitFor(() => expect(received).toContain('event-2'), { timeout: 3_000 });
    expect(fetchMock.mock.calls[1][1].headers['Last-Event-ID']).toBe('event-1');
    expect(fetchMock.mock.calls[2][1].headers['Last-Event-ID']).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    stop();
  });

  it('opens the task event stream with credentials, no-store and the resume cursor', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(sse(event('task-1', 'event-2', 2))));
    vi.stubGlobal('fetch', fetchMock);
    const received: string[] = [];
    const stop = new TaskTransport().stream('task/1', 'event-1', (value) =>
      received.push(value.eventId),
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    stop();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/tasks/task%2F1/events');
    expect(init).toMatchObject({
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/event-stream', 'Last-Event-ID': 'event-1' },
    });
  });

  it('reports malformed and foreign events, skips duplicates and reconnects after EOF', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sse(
          `${event('task-1', 'event-1', 1)}${event('task-1', 'event-1', 1)}${event('other', 'event-x', 1)}id: bad\ndata: {\n\n`,
        ),
      )
      .mockImplementation(() => Promise.resolve(sse(event('task-1', 'event-2', 2))));
    vi.stubGlobal('fetch', fetchMock);
    const received: string[] = [];
    const states: string[] = [];
    const stop = new TaskTransport().stream(
      'task-1',
      null,
      (value) => received.push(value.eventId),
      (state) => states.push(state),
    );
    await vi.waitFor(() => expect(received).toContain('event-2'), { timeout: 3_000 });
    stop();
    expect(received.slice(0, 2)).toEqual(['event-1', 'event-2']);
    expect(states.slice(0, 4)).toEqual(['connected', 'malformed', 'disconnected', 'connected']);
  });

  it('stops on 401 with an unauthorized state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const states: string[] = [];
    new TaskTransport().stream(
      'task-1',
      null,
      () => undefined,
      (state) => states.push(state),
    );
    await vi.waitFor(() => expect(states).toEqual(['unauthorized']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('AuraTasksApi requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and sends CSRF and idempotency headers on commands', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        url === '/api/v1/auth/session' ? json({ csrfToken: 'csrf-1' }) : json({ ok: true }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraTasksApi();

    await api.list();
    await api.cancel('task-1', 3, 'key-1');
    await api.retry('task-1', 4, 'key-2');

    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls.filter((url) => url === '/api/v1/auth/session')).toHaveLength(1);
    expect(urls).toContain('/api/v1/tasks?limit=50');
    const cancel = fetchMock.mock.calls.find(([url]) => url === '/api/v1/tasks/task-1/cancel');
    expect(cancel?.[1]).toMatchObject({
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      body: '{"expectedSourceVersion":3}',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-1',
        'Idempotency-Key': 'key-1',
      },
    });
    const retry = fetchMock.mock.calls.find(([url]) => url === '/api/v1/tasks/task-1/retry');
    expect(retry?.[1]).toMatchObject({ method: 'POST', body: '{"expectedSourceVersion":4}' });
  });

  it('maps statuses to plain task messages', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json({ csrfToken: 'csrf-1' }))
        .mockResolvedValueOnce(json({}, 403))
        .mockResolvedValueOnce(json({}, 500)),
    );
    const api = new AuraTasksApi();

    const denied = await api.get('task-1').catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(TasksApiError);
    expect(denied).toBeInstanceOf(ApiError);
    expect(denied).toMatchObject({
      name: 'TasksApiError',
      status: 403,
      message: 'Your session ended. Sign in again to see your tasks.',
    });
    await expect(api.get('task-1')).rejects.toMatchObject({
      status: 500,
      message: "Aura couldn't load your tasks.",
    });
  });

  it('retries the session load after a failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json({ csrfToken: 'csrf-2' }))
      .mockResolvedValueOnce(json({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraTasksApi();

    await expect(api.list()).rejects.toMatchObject({ status: 401 });
    await expect(api.list()).resolves.toEqual({ items: [] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
