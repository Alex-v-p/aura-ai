import { describe, expect, it, vi } from 'vitest';
import { CalendarClientError } from './calendar-models';
import { CalendarSessionHydrator } from './calendar-session-hydration';

describe('CalendarSessionHydrator', () => {
  it('deduplicates token loads and invalidates an in-flight session when reset', async () => {
    let resolve: ((token: string) => void) | undefined;
    let calls = 0;
    const hydrator = new CalendarSessionHydrator(
      () => {
        calls += 1;
        return new Promise<string>((done) => {
          resolve = done;
        });
      },
      () => new Error('session changed'),
    );
    const first = hydrator.ensure();
    const second = hydrator.ensure();
    expect(calls).toBe(1);
    hydrator.clearSession();
    resolve?.('stale-token');
    await expect(first).rejects.toThrow('session changed');
    await expect(second).rejects.toThrow('session changed');
    expect(hydrator.currentToken()).toBe('');
  });
});

describe('CalendarSessionHydrator session handling', () => {
  const changed = (): Error =>
    new CalendarClientError('Session changed.', { status: 401, recovery: 'connect' });

  it('deduplicates concurrent token loads', async () => {
    const load = vi.fn().mockResolvedValue('token');
    const hydrator = new CalendarSessionHydrator(load, changed);

    await Promise.all([hydrator.ensure(), hydrator.ensure(), hydrator.ensure()]);
    await hydrator.ensure();

    expect(load).toHaveBeenCalledTimes(1);
    expect(hydrator.currentToken()).toBe('token');
  });

  it('surfaces a 401 from the session load and retries on the next ensure', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(
        new CalendarClientError('Your session has expired. Sign in again.', {
          status: 401,
          recovery: 'connect',
        }),
      )
      .mockResolvedValueOnce('fresh-token');
    const hydrator = new CalendarSessionHydrator(load, changed);

    await expect(hydrator.ensure()).rejects.toMatchObject({ status: 401 });
    expect(hydrator.currentToken()).toBe('');

    await hydrator.ensure();
    expect(load).toHaveBeenCalledTimes(2);
    expect(hydrator.currentToken()).toBe('fresh-token');
  });

  it('rejects a stale in-flight session after clearSession and loads a new one', async () => {
    let resolve: ((token: string) => void) | undefined;
    const load = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string>((done) => (resolve = done)))
      .mockResolvedValueOnce('new-token');
    const hydrator = new CalendarSessionHydrator(load, changed);

    const pending = hydrator.ensure();
    hydrator.clearSession();
    resolve?.('stale-token');

    await expect(pending).rejects.toBeInstanceOf(CalendarClientError);
    await expect(pending).rejects.toThrow('Session changed.');
    expect(hydrator.currentToken()).toBe('');

    await hydrator.ensure();
    expect(hydrator.currentToken()).toBe('new-token');
  });

  it('drops the cached token on clearSession', async () => {
    const load = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const hydrator = new CalendarSessionHydrator(load, changed);

    await hydrator.ensure();
    hydrator.clearSession();
    expect(hydrator.currentToken()).toBe('');
    await hydrator.ensure();
    expect(hydrator.currentToken()).toBe('second');
  });
});
