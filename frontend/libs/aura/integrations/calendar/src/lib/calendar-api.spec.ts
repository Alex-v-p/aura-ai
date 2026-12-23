import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuraCalendarApi } from './calendar-api';
import { CalendarClientError } from './calendar-models';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const session = { csrfToken: 'csrf-c' };

describe('AuraCalendarApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads without a session and lists calendars with paging', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({ items: [] })));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraCalendarApi();

    await api.getConnection();
    await api.listCalendars('c1', 20);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/integrations/calendar/connection',
      '/api/v1/integrations/calendar/calendars?limit=20&cursor=c1',
    ]);
  });

  it('loads the session once for mutations and sends CSRF and Idempotency-Key', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(session))
      .mockImplementation(() => Promise.resolve(json({ version: 2 })));
    vi.stubGlobal('fetch', fetchMock);
    const api = new AuraCalendarApi();

    await api.replaceSelection(['cal-1'], 1);
    await api.startConnection();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/auth/session');
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/integrations/calendar/calendars/selection');
    expect(init.method).toBe('PUT');
    expect(init.credentials).toBe('include');
    expect(init.body).toBe('{"calendarIds":["cal-1"],"expectedVersion":1}');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-c');
    expect(headers['Idempotency-Key']).toEqual(expect.any(String));
    expect((fetchMock.mock.calls[2][1] as RequestInit).body).toBeUndefined();
  });

  it('maps problem bodies to CalendarClientError fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json(
          {
            category: 'provider_unavailable',
            detail: 'Google is not responding.',
            retryable: true,
            recoveryAction: 'wait',
          },
          400,
        ),
      ),
    );

    const error = await new AuraCalendarApi().getConnection().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CalendarClientError);
    expect(error).toMatchObject({
      message: 'Google is not responding.',
      status: 400,
      category: 'provider_unavailable',
      retryable: true,
      recovery: 'wait',
    });
  });

  it('falls back by status when the body has no usable fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('', { status: 401 }))
        .mockResolvedValueOnce(json({ recoveryAction: 'unknown' }, 403))
        .mockResolvedValueOnce(new Response('', { status: 503 })),
    );
    const api = new AuraCalendarApi();

    await expect(api.getConnection()).rejects.toMatchObject({
      message: 'Your session has expired. Sign in again.',
      recovery: 'connect',
      retryable: false,
    });
    await expect(api.getConnection()).rejects.toMatchObject({
      message: 'Calendar is temporarily unavailable.',
      recovery: 'contact_administrator',
      category: null,
    });
    await expect(api.getConnection()).rejects.toMatchObject({ status: 503, retryable: true });
  });

  it('maps a network failure to a retryable unavailable error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(new AuraCalendarApi().getConnection()).rejects.toMatchObject({
      name: 'CalendarClientError',
      message: 'Calendar is unavailable right now.',
      retryable: true,
      recovery: 'retry',
    });
  });
});
