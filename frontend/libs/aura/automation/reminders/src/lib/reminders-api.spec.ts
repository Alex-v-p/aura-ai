import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraRemindersApi, ReminderApiError } from './reminders-api';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const session = { csrfToken: 'csrf-r' };

describe('AuraRemindersApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the session once and lists the requested view', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockImplementation(() => Promise.resolve(json({ items: [], nextCursor: null })));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraRemindersApi();

    await api.list('history', 'c1');
    await api.list();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/auth/session');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/reminders?view=history&limit=50&cursor=c1');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/reminders?view=upcoming&limit=50');
  });

  it('creates with the caller request id as Idempotency-Key and the CSRF token', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ id: 'r1' }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraRemindersApi().create('Call', '2026-11-27T09:00:00Z', 'request-1');

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/reminders');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"content":"Call","dueAt":"2026-11-27T09:00:00Z"}');
    expect(init.headers).toMatchObject({
      'X-CSRF-Token': 'csrf-r',
      'Idempotency-Key': 'request-1',
      'Content-Type': 'application/json',
    });
  });

  it('sends series commands with the expected version only', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ id: 's1' }));
    vi.stubGlobal('fetch', fetchMock);

    await new AuraRemindersApi().pauseSeries('s1', { expectedVersion: 3, idempotencyKey: 'k-3' });

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/reminder-series/s1/pause');
    expect(init.body).toBe('{"expectedVersion":3}');
    expect(init.headers).toMatchObject({ 'Idempotency-Key': 'k-3' });
  });

  it('maps failures to ReminderApiError with server text or the status fallback', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(session))
        .mockResolvedValueOnce(json({ message: 'Due date is in the past.' }, 422))
        .mockResolvedValueOnce(new Response('', { status: 409 }))
        .mockResolvedValueOnce(new Response('', { status: 500 })),
    );
    const api = new AuraRemindersApi();

    const invalid = await api.get('a').catch((error: unknown) => error);
    expect(invalid).toBeInstanceOf(ReminderApiError);
    expect(invalid).toBeInstanceOf(ApiError);
    expect(invalid).toMatchObject({
      name: 'ReminderApiError',
      status: 422,
      message: 'Due date is in the past.',
    });
    await expect(api.get('b')).rejects.toThrow(
      'This reminder changed elsewhere. Refresh and try again.',
    );
    await expect(api.get('c')).rejects.toThrow('We could not complete that reminder request.');
  });

  it('retries the session after a 401 session load', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ id: 'r1' }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraRemindersApi();

    await expect(api.get('r1')).rejects.toMatchObject({ status: 401 });
    await expect(api.get('r1')).resolves.toEqual({ id: 'r1' });
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/auth/session');
  });
});
