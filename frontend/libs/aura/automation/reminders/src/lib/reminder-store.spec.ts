import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { Reminder } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RemindersApi, ReminderSeries } from './reminder-models';
import { AuraRemindersApi } from './reminders-api';
import { ReminderStore } from './reminder-store';

function reminder(id: string, dueAt: string, overrides: Partial<Reminder> = {}): Reminder {
  return { id, content: `Reminder ${id}`, dueAt, status: 'scheduled', version: 1, createdAt: '2026-11-26T08:00:00Z', updatedAt: '2026-11-26T08:00:00Z', firedAt: null, completedAt: null, canceledAt: null, ...overrides };
}

const statusError = (status: number): { readonly status: number } => ({ status });

function harness(overrides: Partial<RemindersApi> = {}) {
  const api = {
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    listSeries: vi.fn(async () => ({ items: [], nextCursor: null })),
    get: vi.fn(),
    create: vi.fn(),
    complete: vi.fn(async (id: string) => reminder(id, '2026-11-27T09:00:00Z', { status: 'completed', version: 2 })),
    cancel: vi.fn(async (id: string) => reminder(id, '2026-11-27T09:00:00Z', { status: 'canceled', version: 2 })),
    update: vi.fn(async (id: string, body: { expectedVersion: number; content?: string; dueAt?: string }) => reminder(id, body.dueAt ?? '2026-11-27T09:00:00Z', { content: body.content ?? `Reminder ${id}`, version: body.expectedVersion + 1 })),
    pauseSeries: vi.fn(async () => ({ id: 's1', status: 'paused', version: 4 }) as unknown as ReminderSeries),
    ...overrides,
  } as unknown as RemindersApi;
  TestBed.configureTestingModule({ providers: [{ provide: AuraRemindersApi, useValue: api }, ReminderStore] });
  const store = TestBed.inject(ReminderStore);
  return { store, api };
}

describe('ReminderStore row changes', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('updateReminder sends the expected version, replaces the item everywhere and re-sorts Upcoming', async () => {
    const { store, api } = harness();
    const first = reminder('a', '2026-11-27T09:00:00Z');
    const second = reminder('b', '2026-11-28T09:00:00Z');
    store.upcoming.set({ items: [first, second], nextCursor: 'next' });
    store.selected.set(first);

    const updated = await store.updateReminder(first, { content: 'Call the dentist', dueAt: '2026-11-29T09:00:00Z' });

    expect(api.update).toHaveBeenCalledWith('a', { expectedVersion: 1, content: 'Call the dentist', dueAt: '2026-11-29T09:00:00Z' }, expect.any(String));
    expect(updated?.content).toBe('Call the dentist');
    expect(store.upcoming().items.map((item) => item.id)).toEqual(['b', 'a']);
    expect(store.upcoming().nextCursor).toBe('next');
    expect(store.selected()?.version).toBe(2);
    expect(store.isBusy('a')).toBe(false);
    expect(store.saving()).toBe(false);
  });

  it('snooze moves only the due time', async () => {
    const { store, api } = harness();
    const item = reminder('a', '2026-11-27T09:00:00Z', { status: 'fired' });
    store.upcoming.set({ items: [item], nextCursor: null });

    const snoozed = await store.snooze(item, '2026-11-27T17:00:00Z');

    expect(api.update).toHaveBeenCalledWith('a', { expectedVersion: 1, dueAt: '2026-11-27T17:00:00Z' }, expect.any(String));
    expect(snoozed?.dueAt).toBe('2026-11-27T17:00:00Z');
    expect(store.upcoming().items[0].dueAt).toBe('2026-11-27T17:00:00Z');
  });

  it.each([
    [409, 'This reminder changed elsewhere, or it is already done or deleted. Refresh and try again.'],
    [422, 'Pick a time in the future.'],
  ])('returns null and sets the conflict/error signals on %s', async (status, message) => {
    const { store } = harness({ update: vi.fn(async () => { throw statusError(status); }) });
    const item = reminder('a', '2026-11-27T09:00:00Z');
    store.upcoming.set({ items: [item], nextCursor: null });

    await expect(store.snooze(item, '2026-11-20T09:00:00Z')).resolves.toBeNull();

    expect(store.errorStatus()).toBe(status);
    expect(store.notice()).toBe(message);
    expect(store.upcoming().items).toEqual([item]);
    expect(store.isBusy('a')).toBe(false);
  });

  it('drops the reminder on 404', async () => {
    const { store } = harness({ update: vi.fn(async () => { throw statusError(404); }) });
    const item = reminder('a', '2026-11-27T09:00:00Z');
    store.upcoming.set({ items: [item], nextCursor: null });

    await expect(store.updateReminder(item, { content: 'New text' })).resolves.toBeNull();

    expect(store.errorStatus()).toBe(404);
    expect(store.notice()).toBe('That reminder is no longer available.');
    expect(store.upcoming().items).toEqual([]);
  });

  it('a 401 resets the session state', async () => {
    const { store } = harness({ update: vi.fn(async () => { throw statusError(401); }) });
    const handler = vi.fn();
    store.registerSessionResetHandler(handler);
    const item = reminder('a', '2026-11-27T09:00:00Z');
    store.upcoming.set({ items: [item], nextCursor: null });

    await store.snooze(item, '2026-11-28T09:00:00Z');

    expect(handler).toHaveBeenCalledWith(401);
    expect(store.upcoming().items).toEqual([]);
    expect(store.busyIds().size).toBe(0);
  });

  it('markDone moves a row from Upcoming to History without an open detail', async () => {
    const { store, api } = harness();
    const item = reminder('a', '2026-11-27T09:00:00Z', { status: 'fired' });
    store.upcoming.set({ items: [item], nextCursor: null });

    const done = await store.markDone(item);

    expect(api.complete).toHaveBeenCalledWith('a', 1);
    expect(done?.status).toBe('completed');
    expect(store.upcoming().items).toEqual([]);
    expect(store.history().items.map((entry) => entry.id)).toEqual(['a']);
  });

  it('discard cancels a row, for example to undo a create', async () => {
    const { store, api } = harness();
    const item = reminder('a', '2026-11-27T09:00:00Z');
    store.upcoming.set({ items: [item], nextCursor: null });

    await store.discard(item);

    expect(api.cancel).toHaveBeenCalledWith('a', 1);
    expect(store.upcoming().items).toEqual([]);
    expect(store.history().items[0].status).toBe('canceled');
  });

  it('ignores a second change while the same reminder is busy', async () => {
    let release!: (value: Reminder) => void;
    const { store, api } = harness({ update: vi.fn(() => new Promise<Reminder>((resolve) => { release = resolve; })) });
    const item = reminder('a', '2026-11-27T09:00:00Z');
    const first = store.snooze(item, '2026-11-28T09:00:00Z');

    await expect(store.snooze(item, '2026-11-29T09:00:00Z')).resolves.toBeNull();
    release(reminder('a', '2026-11-28T09:00:00Z', { version: 2 }));
    await first;

    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('load() unlocks series commands after a row command got no answer', async () => {
    const pauseSeries = vi.fn().mockRejectedValueOnce({ status: null }).mockResolvedValue({ id: 's1', status: 'paused', version: 4 } as unknown as ReminderSeries);
    const { store } = harness({ pauseSeries });
    const listed = { id: 's1', status: 'active', version: 3, nextOccurrence: null } as unknown as ReminderSeries;
    store.series.set({ items: [listed], nextCursor: null });

    await expect(store.pauseSeriesItem(listed)).resolves.toBe(false);
    expect(store.seriesMutationOutcome()).toBe('unconfirmed');
    await expect(store.pauseSeriesItem(listed)).resolves.toBe(false);
    expect(pauseSeries).toHaveBeenCalledTimes(1);

    await store.load();
    expect(store.seriesMutationOutcome()).toBe('idle');
    expect(store.seriesRecovery()).toBe('idle');
    await expect(store.pauseSeriesItem(listed)).resolves.toBe(true);
    expect(pauseSeries).toHaveBeenCalledTimes(2);
  });

  it('pauses a listed series without changing the selected series', async () => {
    const { store } = harness();
    const listed = { id: 's1', status: 'active', version: 3, nextOccurrence: null } as unknown as ReminderSeries;
    const other = { id: 's2', status: 'active', version: 1 } as unknown as ReminderSeries;
    store.series.set({ items: [listed], nextCursor: null });
    store.selectedSeries.set(other);

    await expect(store.pauseSeriesItem(listed)).resolves.toBe(true);

    expect(store.series().items[0].status).toBe('paused');
    expect(store.selectedSeries()).toBe(other);
  });
});
