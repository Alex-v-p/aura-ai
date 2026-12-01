import { ApiError } from '@aura/aura-http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraBriefingApi, BriefingApiError } from './briefing-api';

const SESSION_URL = '/api/v1/auth/session';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn((url: string, init: RequestInit) =>
    url === SESSION_URL ? Promise.resolve(json({ csrfToken: 'csrf-1' })) : handler(url, init),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('AuraBriefingApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads without a session, drops empty query values and bypasses the cache', async () => {
    const fetchMock = stubFetch(() => json({ items: [] }));

    await new AuraBriefingApi().list();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/briefing-schedules?limit=50');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
  });

  it('loads the CSRF token once and sends it with the idempotency key', async () => {
    const fetchMock = stubFetch(() => json({ id: 's1' }));
    const api = new AuraBriefingApi();

    await api.pause('s1', 3, 'key-1');
    await api.resume('s1', 4);

    expect(fetchMock.mock.calls.filter(([url]) => url === SESSION_URL)).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/briefing-schedules/s1/pause');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-1', 'Idempotency-Key': 'key-1' });
    expect(JSON.parse(init.body as string)).toEqual({ expectedVersion: 3 });
    const generatedKey = (fetchMock.mock.calls[2][1].headers as Record<string, string>)[
      'Idempotency-Key'
    ];
    expect(generatedKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('requests a briefing now with the expected version, CSRF token and idempotency key', async () => {
    const occurrence = { id: 'o1', scheduleId: 's1', status: 'scheduled' };
    const fetchMock = stubFetch(() => json(occurrence, 202));

    const result = await new AuraBriefingApi().requestNow('s1', { expectedVersion: 7 }, 'key-now');

    expect(result).toEqual(occurrence);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/v1/briefing-schedules/s1/manual-occurrences');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-1', 'Idempotency-Key': 'key-now' });
    expect(JSON.parse(init.body as string)).toEqual({ expectedVersion: 7 });
  });

  it('surfaces a 409 when a briefing is already being prepared', async () => {
    stubFetch(() => json({ detail: 'An occurrence is already queued.' }, 409));
    await expect(new AuraBriefingApi().requestNow('s1', { expectedVersion: 1 })).rejects.toMatchObject({
      status: 409,
      message: 'An occurrence is already queued.',
    });
  });

  it('uses message, then detail, then the fallback for failures', async () => {
    stubFetch(() => json({ message: 'Schedule is paused.', detail: 'ignored' }, 409));
    const error = await new AuraBriefingApi().get('s1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BriefingApiError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: 'Schedule is paused.' });

    stubFetch(() => json({ detail: 'Not found.' }, 404));
    await expect(new AuraBriefingApi().get('s1')).rejects.toMatchObject({ message: 'Not found.' });

    stubFetch(() => new Response('oops', { status: 500 }));
    await expect(new AuraBriefingApi().get('s1')).rejects.toMatchObject({
      status: 500,
      message: 'Aura could not complete that briefing action.',
    });
  });

  it('reports offline when the request cannot be sent', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(new AuraBriefingApi().capabilities()).rejects.toMatchObject({
      name: 'BriefingApiError',
      status: 0,
      message: 'Briefings are unavailable while you are offline.',
    });
  });

  it('rejects a session that changed while it was loading', async () => {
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
    const api = new AuraBriefingApi();
    const pending = api.deleteResult('r1', 1, 'k');
    await vi.waitFor(() => expect(release).toBeDefined());
    api.clearSession();
    release?.();
    await expect(pending).rejects.toMatchObject({
      status: 401,
      message: 'Your session changed. Sign in again.',
    });
  });
});
