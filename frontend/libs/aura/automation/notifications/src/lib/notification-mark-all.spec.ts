import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Notification } from '@aura/aura-api-client';
import { ReminderStore } from '@aura/aura/automation/reminders';
import { InboxHubTabs } from '@aura/aura/governance/approvals';
import { acknowledgeUnreadInBatches, acknowledgeUnreadOneByOne, NotificationApiError, type AcknowledgeAllOptions, type NotificationPage, type NotificationsApi } from './notification-models';
import { AuraNotificationsApi } from './notifications-api';
import { NotificationStore } from './notification-store';

vi.mock('@aura/aura/automation/reminders', () => ({ ReminderStore: class ReminderStore {} }));
vi.mock('@aura/aura/governance/approvals', () => ({ InboxHubTabs: class InboxHubTabs {} }));
vi.mock('./notifications-api', () => ({ AuraNotificationsApi: class AuraNotificationsApi {} }));

const at = '2026-11-26T09:00:00.000Z';
function unread(id: string, version = 1): Notification { return { id, reminderId: `reminder-${id}`, status: 'delivered', version, createdAt: at, updatedAt: at, deliveredAt: at, acknowledgedAt: null }; }
function read(item: Notification): Notification { return { ...item, status: 'acknowledged', version: item.version + 1, acknowledgedAt: at }; }

/** In-memory Core: list(status) pages by `pageSize`, acknowledge flips the status. */
function fakeApi(initial: Notification[], options: { pageSize?: number; fail?: (id: string, attempt: number) => number | null } = {}) {
  const items = new Map(initial.map((item) => [item.id, item]));
  const attempts = new Map<string, number>();
  const pageSize = options.pageSize ?? 50;
  const api: NotificationsApi & { items: Map<string, Notification> } = {
    items,
    list: vi.fn(async (cursor?: string, status?: Notification['status']): Promise<NotificationPage> => {
      const all = [...items.values()].filter((item) => !status || item.status === status);
      const start = cursor ? Number(cursor) : 0;
      const page = all.slice(start, start + pageSize);
      const unreadCount = [...items.values()].filter((item) => item.status === 'delivered').length;
      return { items: page, nextCursor: start + pageSize < all.length ? String(start + pageSize) : null, unacknowledgedCount: unreadCount };
    }),
    get: vi.fn(async (id: string) => items.get(id) as Notification),
    acknowledge: vi.fn(async (id: string) => {
      const attempt = (attempts.get(id) ?? 0) + 1; attempts.set(id, attempt);
      const status = options.fail?.(id, attempt) ?? null;
      if (status !== null) throw new NotificationApiError(status, 'failed');
      const current = items.get(id) as Notification;
      if (current.status === 'acknowledged') throw new NotificationApiError(409, 'Changed elsewhere.');
      const updated = read(current); items.set(id, updated); return updated;
    }),
    stream: vi.fn(() => ({ close: vi.fn() })),
  };
  return api;
}

describe('acknowledgeUnreadOneByOne', () => {
  it('pages through every unread update and acknowledges each one with bounded concurrency', async () => {
    const api = fakeApi(Array.from({ length: 7 }, (_, index) => unread(`n${index}`)), { pageSize: 3 });
    let inFlight = 0; let peak = 0;
    const acknowledge = api.acknowledge;
    api.acknowledge = vi.fn(async (id: string, version: number) => { inFlight += 1; peak = Math.max(peak, inFlight); await Promise.resolve(); try { return await acknowledge(id, version); } finally { inFlight -= 1; } });
    const progress: Array<[number, number]> = [];

    const result = await acknowledgeUnreadOneByOne(api, { concurrency: 2, onProgress: (done, total) => progress.push([done, total]) });

    expect(result).toMatchObject({ total: 7, acknowledged: 7, skipped: 0, failed: 0, aborted: false });
    expect(api.list).toHaveBeenCalledWith(undefined, 'delivered');
    expect(api.list).toHaveBeenCalledWith('3', 'delivered');
    expect(peak).toBeLessThanOrEqual(2);
    expect(progress.at(-1)).toEqual([7, 7]);
    expect([...api.items.values()].every((item) => item.status === 'acknowledged')).toBe(true);
  });

  it('counts 409 and 404 as already read and other errors as still unread', async () => {
    const api = fakeApi([unread('a'), unread('b'), unread('c')], { fail: (id) => (id === 'a' ? 409 : id === 'b' ? 503 : null) });
    const result = await acknowledgeUnreadOneByOne(api);
    expect(result).toMatchObject({ total: 3, acknowledged: 1, skipped: 1, failed: 1, firstErrorStatus: 503 });
  });

  it('stops early when the session is gone', async () => {
    const api = fakeApi([unread('a'), unread('b'), unread('c'), unread('d'), unread('e')], { fail: () => 401 });
    const result = await acknowledgeUnreadOneByOne(api, { concurrency: 1 });
    expect(api.acknowledge).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ total: 5, acknowledged: 0, failed: 5, firstErrorStatus: 401 });
  });

  it('leaves updates delivered after the cutoff unread', async () => {
    const later = { ...unread('late'), deliveredAt: '2026-11-26T10:00:00.000Z' };
    const api = fakeApi([unread('early'), later]);
    const result = await acknowledgeUnreadOneByOne(api, { deliveredUpTo: '2026-11-26T09:30:00.000Z' });
    expect(result).toMatchObject({ total: 1, acknowledged: 1 });
    expect(api.items.get('late')?.status).toBe('delivered');
  });

  it('flags a request that failed without an answer as an unknown outcome', async () => {
    const api = fakeApi([unread('a')]);
    api.acknowledge = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(acknowledgeUnreadOneByOne(api)).resolves.toMatchObject({ failed: 1, firstErrorStatus: null, outcomeUnknown: true });
  });
});

describe('acknowledgeUnreadInBatches (Core bulk call)', () => {
  const answer = (acknowledgedCount: number, unacknowledgedCount: number, hasMore: boolean) => ({ acknowledgedCount, unacknowledgedCount, hasMore });

  it('repeats while hasMore, sends the cutoff and reports progress from the counts', async () => {
    const bulk = vi.fn().mockResolvedValueOnce(answer(500, 120, true)).mockResolvedValueOnce(answer(120, 0, false));
    const fallback = vi.fn();
    const progress: Array<[number, number]> = [];
    const result = await acknowledgeUnreadInBatches(bulk, fallback, { deliveredUpTo: at, onProgress: (done, total) => progress.push([done, total]) });
    expect(bulk).toHaveBeenCalledTimes(2);
    expect(bulk).toHaveBeenNthCalledWith(1, { deliveredUpTo: at });
    expect(progress).toEqual([[500, 620], [620, 620]]);
    expect(result).toMatchObject({ total: 620, acknowledged: 620, failed: 0, aborted: false });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('sends an empty body without a cutoff', async () => {
    const bulk = vi.fn().mockResolvedValue(answer(2, 0, false));
    await acknowledgeUnreadInBatches(bulk, vi.fn());
    expect(bulk).toHaveBeenCalledWith({});
  });

  it.each([404, 405])('falls back to the per-item loop when the endpoint is missing (%i)', async (status) => {
    const fallbackResult = { total: 1, acknowledged: 1, skipped: 0, failed: 0, aborted: false, firstErrorStatus: null };
    const fallback = vi.fn(async () => fallbackResult);
    await expect(acknowledgeUnreadInBatches(vi.fn().mockRejectedValue(new NotificationApiError(status, 'missing')), fallback)).resolves.toBe(fallbackResult);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('throws when the first call fails for another reason, so nothing is claimed', async () => {
    const fallback = vi.fn();
    await expect(acknowledgeUnreadInBatches(vi.fn().mockRejectedValue(new NotificationApiError(503, 'down')), fallback)).rejects.toMatchObject({ status: 503 });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('reports what is left when a later call fails', async () => {
    const bulk = vi.fn().mockResolvedValueOnce(answer(500, 40, true)).mockRejectedValueOnce(new NotificationApiError(503, 'down'));
    await expect(acknowledgeUnreadInBatches(bulk, vi.fn())).resolves.toMatchObject({ total: 540, acknowledged: 500, failed: 40, firstErrorStatus: 503, outcomeUnknown: false });
  });

  it('marks the outcome unknown when a later call gets no answer', async () => {
    const bulk = vi.fn().mockResolvedValueOnce(answer(500, 40, true)).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(acknowledgeUnreadInBatches(bulk, vi.fn())).resolves.toMatchObject({ failed: 40, firstErrorStatus: null, outcomeUnknown: true });
  });

  it('checks the abort signal before every call', async () => {
    const controller = new AbortController();
    const bulk = vi.fn(async () => { controller.abort(); return answer(500, 10, true); });
    await expect(acknowledgeUnreadInBatches(bulk, vi.fn(), { signal: controller.signal })).resolves.toMatchObject({ acknowledged: 500, failed: 10, aborted: true });
    expect(bulk).toHaveBeenCalledTimes(1);
  });

  it('stops when a call makes no progress', async () => {
    const bulk = vi.fn().mockResolvedValue(answer(0, 3, true));
    await expect(acknowledgeUnreadInBatches(bulk, vi.fn())).resolves.toMatchObject({ acknowledged: 0, failed: 3 });
    expect(bulk).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationStore mark all as read', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function harness(api: NotificationsApi) {
    const hub = { connectUnreadCount: vi.fn() };
    TestBed.configureTestingModule({ providers: [
      { provide: AuraNotificationsApi, useValue: api },
      { provide: ReminderStore, useValue: { load: vi.fn(async () => undefined), selected: signal(null) } },
      { provide: InboxHubTabs, useValue: hub },
      NotificationStore,
    ] });
    return { store: TestBed.inject(NotificationStore), hub };
  }

  it('connects the unread count to the Inbox tab and drops it after a single acknowledgement', async () => {
    const api = fakeApi([unread('a'), unread('b')]);
    const { store, hub } = harness(api);
    expect(hub.connectUnreadCount).toHaveBeenCalledWith(store.unreadTabCount);
    await store.refresh();
    expect(store.unreadTabCount()).toBe(2);
    await store.acknowledge(store.collection().items[0]);
    expect(store.unreadTabCount()).toBe(1);
  });

  it('keeps the tab count right when a single update is marked read from the All view', async () => {
    const api = fakeApi([unread('a'), unread('b')]);
    const { store } = harness(api);
    await store.refresh();
    await store.setView('history');
    expect(api.list).toHaveBeenLastCalledWith(undefined, undefined);
    await store.acknowledge(store.collection().items[0]);
    expect(store.unreadTabCount()).toBe(1);
    expect(store.collection().items.map((item) => item.status)).toEqual(['acknowledged', 'delivered']);
  });

  it('marks every unread update, empties Unread and drops the tab count to zero', async () => {
    const api = fakeApi(Array.from({ length: 6 }, (_, index) => unread(`n${index}`)), { pageSize: 4 });
    const { store } = harness(api);
    await store.refresh();
    expect(store.unreadTabCount()).toBe(6);

    const running = store.markAllRead();
    expect(store.markAllRunning()).toBe(true);
    const result = await running;

    expect(result).toMatchObject({ total: 6, acknowledged: 6, failed: 0 });
    expect(store.markAllRunning()).toBe(false);
    expect(store.collection().items).toEqual([]);
    expect(store.unreadTabCount()).toBe(0);
  });

  it('reports a partial failure and retries only the ones still unread', async () => {
    const api = fakeApi([unread('a'), unread('b'), unread('c')], { fail: (id, attempt) => (id === 'b' && attempt === 1 ? 503 : null) });
    const { store } = harness(api);
    await store.refresh();

    await store.markAllRead();
    expect(store.markAllResult()).toMatchObject({ total: 3, acknowledged: 2, failed: 1 });
    expect(store.unreadTabCount()).toBe(1);

    vi.mocked(api.acknowledge).mockClear();
    await store.markAllRead();
    expect(api.acknowledge).toHaveBeenCalledTimes(1);
    expect(api.acknowledge).toHaveBeenCalledWith('b', 1);
    expect(store.markAllResult()).toMatchObject({ total: 1, acknowledged: 1, failed: 0 });
    expect(store.unreadTabCount()).toBe(0);
  });

  it('drops a run that a session reset overtook', async () => {
    const api = fakeApi([unread('a'), unread('b')]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const acknowledge = api.acknowledge;
    api.acknowledge = vi.fn(async (id: string, version: number) => { await gate; return acknowledge(id, version); });
    const { store } = harness(api);
    await store.refresh();

    const running = store.markAllRead();
    await Promise.resolve(); await Promise.resolve();
    store.resetSessionState();
    release();

    await expect(running).resolves.toBeNull();
    expect(store.markAllRunning()).toBe(false);
    expect(store.markAllResult()).toBeNull();
    expect(store.unreadTabCount()).toBeNull();
  });

  it('ends the session instead of reporting a partial failure when Core answers 401', async () => {
    const api = fakeApi([unread('a')], { fail: () => 401 });
    const { store } = harness(api);
    const onReset = vi.fn();
    store.registerSessionResetHandler(onReset);
    await store.refresh();

    await expect(store.markAllRead()).resolves.toBeNull();
    expect(onReset).toHaveBeenCalledWith(401);
    expect(store.markAllResult()).toBeNull();
  });

  /** A fake whose `acknowledgeAllUnread` behaves like Core's bulk call (no per-item callbacks). */
  function withBulk(api: ReturnType<typeof fakeApi>, run?: (options: AcknowledgeAllOptions) => Promise<unknown>) {
    api.acknowledgeAllUnread = vi.fn(async (options: AcknowledgeAllOptions = {}) => {
      if (run) await run(options);
      const cutoff = options.deliveredUpTo ? Date.parse(options.deliveredUpTo) : Infinity;
      let acknowledged = 0;
      for (const item of api.items.values()) if (item.status === 'delivered' && Date.parse(item.deliveredAt ?? at) <= cutoff) { api.items.set(item.id, read(item)); acknowledged += 1; }
      options.onProgress?.(acknowledged, acknowledged);
      return { total: acknowledged, acknowledged, skipped: 0, failed: 0, aborted: false, firstErrorStatus: null };
    });
    return api;
  }

  it('uses the bulk call with the newest loaded deliveredAt, unchanged, as the cutoff, and the tab count drops to zero', async () => {
    const newest = '2026-11-26T09:00:00.123456Z';
    const api = withBulk(fakeApi([{ ...unread('a'), deliveredAt: '2026-11-26T08:00:00Z' }, { ...unread('b'), deliveredAt: newest }]));
    const { store } = harness(api);
    await store.refresh();
    await expect(store.markAllRead()).resolves.toMatchObject({ acknowledged: 2, failed: 0 });
    // The server's own string (microseconds kept), never the browser clock.
    expect(vi.mocked(api.acknowledgeAllUnread!).mock.calls[0][0]?.deliveredUpTo).toBe(newest);
    expect(api.acknowledge).not.toHaveBeenCalled();
    expect(store.unreadTabCount()).toBe(0);
    expect(store.collection().items).toEqual([]);
  });

  it('sends no cutoff when no unread list is loaded', async () => {
    const api = withBulk(fakeApi([unread('a')]));
    const { store } = harness(api);
    await store.markAllRead();
    expect(vi.mocked(api.acknowledgeAllUnread!).mock.calls[0][0]).not.toHaveProperty('deliveredUpTo');
  });

  it('gives the per-item fallback the same cutoff, so newer arrivals stay unread', async () => {
    const api = fakeApi([unread('seen')]);
    const { store } = harness(api);
    await store.refresh();
    // Arrives after the list was loaded, so the person has not seen it.
    api.items.set('new', { ...unread('new'), deliveredAt: '2026-11-26T09:05:00.000Z' });
    await store.markAllRead();
    expect(api.acknowledge).toHaveBeenCalledTimes(1);
    expect(api.acknowledge).toHaveBeenCalledWith('seen', 1);
    expect(api.items.get('new')?.status).toBe('delivered');
  });

  it('reloads an open panel so it no longer shows Unread after a bulk run', async () => {
    const api = withBulk(fakeApi([unread('a')]));
    const { store } = harness(api);
    await store.refresh();
    await store.inspect('a');
    expect(store.selected()?.status).toBe('delivered');
    await store.markAllRead();
    expect(store.selected()).toMatchObject({ id: 'a', status: 'acknowledged', version: 2 });
  });

  it('keeps the open panel on the new version when the per-item loop marks it', async () => {
    const api = fakeApi([unread('a'), unread('b')]);
    const { store } = harness(api);
    await store.refresh();
    await store.inspect('b');
    vi.mocked(api.get).mockClear();
    await store.markAllRead();
    expect(store.selected()).toMatchObject({ id: 'b', status: 'acknowledged', version: 2 });
    // Updated from the per-item result, so no extra reload of the panel was needed.
    expect(api.get).not.toHaveBeenCalled();
  });

  it('routes a whole-run failure into markAllResult so the banner and its retry are used', async () => {
    const api = withBulk(fakeApi([unread('a'), unread('b')]), async () => { throw new NotificationApiError(503, 'down'); });
    const { store } = harness(api);
    await store.refresh();
    await expect(store.markAllRead()).resolves.toMatchObject({ total: 2, acknowledged: 0, failed: 2, firstErrorStatus: 503, outcomeUnknown: false });
    expect(store.markAllResult()).toMatchObject({ failed: 2 });
    expect(store.notice()).toBeNull();
    expect(store.unreadTabCount()).toBe(2);
  });

  it('calls an unanswered run an unknown outcome and drops the banner when nothing is left unread', async () => {
    // The request reached Core and succeeded, but the answer never came back.
    const api = withBulk(fakeApi([unread('a')]), async () => { for (const item of api.items.values()) api.items.set(item.id, read(item)); throw new TypeError('Failed to fetch'); });
    const { store } = harness(api);
    await store.refresh();
    await expect(store.markAllRead()).resolves.toMatchObject({ firstErrorStatus: null, outcomeUnknown: true });
    expect(store.unreadTabCount()).toBe(0);
    expect(store.markAllResult()).toBeNull();
  });
});
