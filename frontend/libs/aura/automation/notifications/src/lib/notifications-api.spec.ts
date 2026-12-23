import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationApiError } from './notification-models';
import { AuraNotificationsApi } from './notifications-api';

// Event validity is owned by the models; the transport only frames and forwards payloads.
vi.mock('./notification-models', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./notification-models')>()),
  isValidNotificationEvent: (value: unknown) => (value as { eventId?: unknown }).eventId === 'e1',
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sse(...chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

const session = { csrfToken: 'csrf-1' };

describe('AuraNotificationsApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and lists with the query filters', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockImplementation(() => Promise.resolve(json({ items: [], nextCursor: null })));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraNotificationsApi();

    await api.list('cursor-1', 'delivered');
    await api.list();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/auth/session');
    expect(fetchMock.mock.calls[1][0]).toBe(
      '/api/v1/notifications?limit=50&cursor=cursor-1&status=delivered',
    );
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'GET', credentials: 'include' });
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/notifications?limit=50');
  });

  it('acknowledges with CSRF and Idempotency-Key headers and the expected version', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ id: 'n/1' }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraNotificationsApi().acknowledge('n/1', 4);

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/notifications/n%2F1/acknowledge');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"expectedVersion":4}');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-1');
    expect(headers['Idempotency-Key']).toEqual(expect.any(String));
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('marks all as read through the bulk endpoint, with a new Idempotency-Key per call while hasMore', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ acknowledgedCount: 500, unacknowledgedCount: 3, hasMore: true }))
      .mockResolvedValueOnce(json({ acknowledgedCount: 3, unacknowledgedCount: 0, hasMore: false }));
    vi.stubGlobal('fetch', fetchMock);
    const progress: Array<[number, number]> = [];

    const result = await new AuraNotificationsApi().acknowledgeAllUnread({ deliveredUpTo: '2026-11-26T09:00:00.000Z', onProgress: (done, total) => progress.push([done, total]) });

    expect(result).toMatchObject({ total: 503, acknowledged: 503, failed: 0 });
    expect(progress).toEqual([[500, 503], [503, 503]]);
    const calls = fetchMock.mock.calls.slice(1) as Array<[string, RequestInit]>;
    expect(calls.map(([url]) => url)).toEqual(['/api/v1/notifications/acknowledge-all', '/api/v1/notifications/acknowledge-all']);
    for (const [, init] of calls) {
      expect(init.method).toBe('POST');
      expect(init.body).toBe('{"deliveredUpTo":"2026-11-26T09:00:00.000Z"}');
      expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    }
    const keys = calls.map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('falls back to marking one by one when an older Core has no bulk endpoint', async () => {
    const unread = { id: 'n1', reminderId: 'r1', status: 'delivered', version: 2, createdAt: '2026-11-26T08:00:00.000Z', updatedAt: '2026-11-26T08:00:00.000Z', deliveredAt: '2026-11-26T08:00:00.000Z', acknowledgedAt: null };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ detail: 'Not Found' }, 404))
      .mockResolvedValueOnce(json({ items: [unread], nextCursor: null, unacknowledgedCount: 1 }))
      .mockResolvedValueOnce(json({ ...unread, status: 'acknowledged', version: 3 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(new AuraNotificationsApi().acknowledgeAllUnread()).resolves.toMatchObject({ total: 1, acknowledged: 1, failed: 0 });

    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/notifications/acknowledge-all');
    expect((fetchMock.mock.calls[1][1] as RequestInit).body).toBe('{}');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/notifications?limit=50&status=delivered');
    expect(fetchMock.mock.calls[3][0]).toBe('/api/v1/notifications/n1/acknowledge');
    expect((fetchMock.mock.calls[3][1] as RequestInit).body).toBe('{"expectedVersion":2}');
  });

  it('maps failures to NotificationApiError with the server message and retryability', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(session))
        .mockResolvedValueOnce(json({ detail: 'Changed elsewhere.' }, 409))
        .mockResolvedValueOnce(new Response('oops', { status: 404 })),
    );
    const api = new AuraNotificationsApi();

    const conflict = await api.get('a').catch((error: unknown) => error);
    expect(conflict).toBeInstanceOf(NotificationApiError);
    expect(conflict).toMatchObject({ status: 409, message: 'Changed elsewhere.', retryable: true });

    await expect(api.get('b')).rejects.toMatchObject({
      status: 404,
      message: 'The notification request could not be completed.',
      retryable: false,
    });
  });

  it('streams valid events, skips heartbeats and reports the close', async () => {
    const event = {
      eventId: 'e1',
      notificationId: 'n1',
      eventType: 'notification.created',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(
        sse(
          'event: heartbeat\ndata: {"eventId":"e1"}\n\n',
          'data: {"eventId":"invalid"}\n\ndata: not-json\n\n',
          `id: e1\ndata: ${JSON.stringify(event)}\n\n`,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const received: unknown[] = [];
    const errors: NotificationApiError[] = [];

    new AuraNotificationsApi().stream(
      'e0',
      (value) => received.push(value),
      (error) => errors.push(error),
    );

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/notifications/stream');
    expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toEqual({
      Accept: 'text/event-stream',
      'Last-Event-ID': 'e0',
    });
    expect(errors[0].message).toBe('The notification stream closed.');
    expect(received).toEqual([event]);
  });

  it('reports a 401 stream response as an expired session that is not retryable', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(session))
        .mockResolvedValueOnce(new Response(null, { status: 401 })),
    );
    const errors: NotificationApiError[] = [];

    new AuraNotificationsApi().stream(
      undefined,
      () => undefined,
      (error) => errors.push(error),
    );

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).toMatchObject({
      status: 401,
      message: 'Your session has expired.',
      retryable: false,
    });
  });
});
