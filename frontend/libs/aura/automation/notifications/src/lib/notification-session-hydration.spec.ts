import { describe, expect, it, vi } from 'vitest';
import { NotificationApiError } from './notification-models';
import { NotificationSessionHydrator } from './notification-session-hydration';

describe('NotificationSessionHydrator session handling', () => {
  const changed = (): Error => new NotificationApiError(401, 'Session changed.');

  it('deduplicates concurrent token loads', async () => {
    const load = vi.fn().mockResolvedValue('token');
    const hydrator = new NotificationSessionHydrator(load, changed);

    await Promise.all([hydrator.ensure(), hydrator.ensure(), hydrator.ensure()]);
    await hydrator.ensure();

    expect(load).toHaveBeenCalledTimes(1);
    expect(hydrator.currentToken()).toBe('token');
  });

  it('surfaces a 401 from the session load and retries on the next ensure', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new NotificationApiError(401, 'Your session has expired.', false))
      .mockResolvedValueOnce('fresh-token');
    const hydrator = new NotificationSessionHydrator(load, changed);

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
    const hydrator = new NotificationSessionHydrator(load, changed);

    const pending = hydrator.ensure();
    hydrator.clearSession();
    resolve?.('stale-token');

    await expect(pending).rejects.toBeInstanceOf(NotificationApiError);
    await expect(pending).rejects.toThrow('Session changed.');
    expect(hydrator.currentToken()).toBe('');

    await hydrator.ensure();
    expect(hydrator.currentToken()).toBe('new-token');
  });

  it('drops the cached token on clearSession', async () => {
    const load = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const hydrator = new NotificationSessionHydrator(load, changed);

    await hydrator.ensure();
    hydrator.clearSession();
    expect(hydrator.currentToken()).toBe('');
    await hydrator.ensure();
    expect(hydrator.currentToken()).toBe('second');
  });
});
