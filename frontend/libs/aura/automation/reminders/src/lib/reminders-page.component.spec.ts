import { readFileSync } from 'node:fs';
import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Reminder } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReminderActions } from './reminder-actions';
import type { ReminderSeries } from './reminder-models';
import { AuraRemindersApi } from './reminders-api';
import { RemindersPageComponent } from './reminders-page.component';
import { ReminderStore } from './reminder-store';

const dir = 'libs/aura/automation/reminders/src/lib';
const hoursFromNow = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();
const tomorrowAt = (hour: number): string => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(hour, 0, 0, 0); return d.toISOString(); };

function reminder(id: string, content: string, dueAt: string, overrides: Partial<Reminder> = {}): Reminder {
  return { id, content, dueAt, status: 'scheduled', version: 1, createdAt: '2026-11-20T08:00:00Z', updatedAt: '2026-11-20T08:00:00Z', firedAt: null, completedAt: null, canceledAt: null, ...overrides };
}
function series(id: string, content: string, overrides: Partial<ReminderSeries> = {}): ReminderSeries {
  return { id, content, status: 'active', version: 2, readableRule: 'Every Friday', nextOccurrence: tomorrowAt(7), nextReminderId: null, localStart: '2026-11-20T07:00', timeZone: 'UTC', createdAt: '2026-11-20T08:00:00Z', recurrence: { frequency: 'weekly', interval: 1, weekdays: [5], monthDay: null, localStart: '2026-11-20T07:00', timeZone: 'UTC', count: null, endDate: null }, ...overrides } as unknown as ReminderSeries;
}

const statusError = (status: number | null): { readonly status: number | null } => ({ status });

function setup(overrides: Record<string, unknown> = {}) {
  const upcoming = [
    reminder('late', 'Send the board minutes to Marie', hoursFromNow(-3), { status: 'fired', firedAt: hoursFromNow(-3) }),
    reminder('landlord', 'Call the landlord about the rent', tomorrowAt(9)),
  ];
  const api = {
    list: vi.fn(async (view: string) => ({ items: view === 'upcoming' ? upcoming : [reminder('done', 'Pick up the dry cleaning', hoursFromNow(-30), { status: 'completed', completedAt: hoursFromNow(-29) })], nextCursor: null })),
    listSeries: vi.fn(async () => ({ items: [series('bins', 'Put the bins out'), series('stretch', 'Stretch for 10 minutes', { status: 'paused', nextOccurrence: null, readableRule: 'Weekdays at 08:00' })], nextCursor: null })),
    get: vi.fn(async (id: string) => upcoming.find((item) => item.id === id) ?? upcoming[0]),
    create: vi.fn(async (content: string, dueAt: string) => reminder('new', content, dueAt, { createdAt: new Date().toISOString() })),
    complete: vi.fn(async (id: string) => reminder(id, 'done', hoursFromNow(-3), { status: 'completed', version: 2, completedAt: new Date().toISOString() })),
    cancel: vi.fn(async (id: string) => reminder(id, 'gone', hoursFromNow(5), { status: 'canceled', version: 2, canceledAt: new Date().toISOString() })),
    update: vi.fn(async (id: string, body: { expectedVersion: number; dueAt?: string }) => reminder(id, 'Call the landlord about the rent', body.dueAt ?? tomorrowAt(9), { version: body.expectedVersion + 1 })),
    pauseSeries: vi.fn(async () => series('bins', 'Put the bins out', { status: 'paused', version: 3 })),
    resumeSeries: vi.fn(async () => series('bins', 'Put the bins out', { version: 4 })),
    cancelSeries: vi.fn(),
    getSeries: vi.fn(async () => series('bins', 'Put the bins out')),
    listOccurrences: vi.fn(async () => ({ items: [], nextCursor: null })),
    createSeries: vi.fn(),
    ...overrides,
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: AuraRemindersApi, useValue: api },
      provideRouter([
        { path: 'reminders', component: RemindersPageComponent },
        { path: 'reminders/series/:seriesId', component: RemindersPageComponent },
        { path: 'reminders/:id', component: RemindersPageComponent },
      ]),
    ],
  });
  return { api, toasts: TestBed.inject(AuraToastService), store: TestBed.inject(ReminderStore), actions: TestBed.inject(ReminderActions) };
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  for (let i = 0; i < 5; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); harness.detectChanges(); }
}

function buttonNamed(root: ParentNode, label: string): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.replace(/\s+/g, ' ').trim() === label);
  if (!match) throw new Error(`No button "${label}"`);
  return match as HTMLButtonElement;
}

function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  element.value = value; element.dispatchEvent(new Event('input'));
}

describe('RemindersPageComponent', () => {
  beforeAll(async () => {
    await resolveComponentResources(async (url) => readFileSync(`${dir}/${url.replace(/^\.\//, '')}`, 'utf8'));
    getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
    if (typeof HTMLDialogElement !== 'undefined') {
      HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
      HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
    }
  });
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('renders the Automations header with hub tabs and the day-grouped agenda', async () => {
    setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    expect(root.querySelector('h1')?.textContent).toContain('Automations');
    expect(Array.from(root.querySelectorAll('nav a')).map((link) => link.textContent?.trim())).toEqual(['Reminders', 'Briefings', 'Workflows']);
    const headings = Array.from(root.querySelectorAll('h3.day')).map((heading) => heading.textContent?.trim() ?? '');
    expect(headings[0]).toMatch(/^Today · /);
    expect(headings[1]).toMatch(/^Tomorrow · /);
    expect(headings).toContain('Paused');
    expect(root.textContent).toContain('Due');
    expect(root.textContent).toContain('no reminders until you resume');
    expect(root.querySelector('input[aria-label="Mark done: Call the landlord about the rent"]')).not.toBeNull();
    expect(root.querySelector('a#reminder-landlord')?.getAttribute('href')).toBe('/reminders/landlord');
    expect(root.querySelector('a#series-bins')?.getAttribute('href')).toBe('/reminders/series/bins');
  });

  it('marks done after the Undo window, and Undo sends nothing', async () => {
    const { api, toasts } = setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    (root.querySelector('input[aria-label="Mark done: Call the landlord about the rent"]') as HTMLInputElement).click();
    await settle(harness);
    expect(toasts.toasts()[0].message).toBe('Marked done. Moved to History.');
    toasts.runAction(toasts.toasts()[0].id);
    await settle(harness);
    expect(api.complete).not.toHaveBeenCalled();

    (root.querySelector('input[aria-label="Mark done: Call the landlord about the rent"]') as HTMLInputElement).click();
    await settle(harness);
    toasts.dismiss(toasts.toasts()[0].id);
    await settle(harness);
    expect(api.complete).toHaveBeenCalledWith('landlord', 1);
    expect(root.querySelector('a#reminder-landlord')).toBeNull();
  });

  it('switches to History with Done rows', async () => {
    setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    buttonNamed(root, 'History').click();
    await settle(harness);
    expect(root.textContent).toContain('Pick up the dry cleaning');
    expect(root.textContent).toMatch(/Done .* · was due /);
  });

  it('opens the row menu with the one-off actions', async () => {
    setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    (root.querySelector('button[aria-label="More options for Call the landlord about the rent"]') as HTMLButtonElement).click();
    await settle(harness);
    const items = Array.from(document.querySelectorAll('[role="menuitem"]')).map((item) => item.textContent?.trim());
    expect(items).toEqual(['Mark done', 'Edit', 'Snooze', 'Delete reminder…']);
  });

  it('saves a new reminder from the composer and offers Undo', async () => {
    const { api, toasts } = setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    buttonNamed(root, 'New reminder').click();
    await settle(harness);
    typeInto(root.querySelector('#reminder-content') as HTMLTextAreaElement, 'Water the plants');
    await settle(harness);
    expect(root.textContent).toContain('16 / 2,000');
    buttonNamed(root, 'Save reminder').click();
    await settle(harness);

    expect(api.create).toHaveBeenCalledWith('Water the plants', expect.stringMatching(/Z$/), expect.any(String));
    expect(toasts.toasts()[0].message).toMatch(/^Reminder set for .+\.$/);
    expect(toasts.toasts()[0].actionLabel).toBe('Undo');
    expect(root.querySelector('aura-reminder-composer')).toBeNull();
  });

  it('asks before discarding typed text and validates the message', async () => {
    setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    buttonNamed(root, 'New reminder').click();
    await settle(harness);
    buttonNamed(root, 'Save reminder').click();
    await settle(harness);
    expect(root.textContent).toContain('Enter what Aura should remind you about.');

    typeInto(root.querySelector('#reminder-content') as HTMLTextAreaElement, 'Something');
    await settle(harness);
    buttonNamed(root, 'Cancel').click();
    await settle(harness);
    expect(root.textContent).toContain('Discard this reminder?');
    buttonNamed(root, 'Discard').click();
    await settle(harness);
    expect(root.querySelector('aura-reminder-composer')).toBeNull();
  });

  it('checks an unknown save automatically, then retries with the same request', async () => {
    const create = vi.fn().mockRejectedValueOnce(statusError(null)).mockImplementation(async (content: string, dueAt: string) => reminder('new', content, dueAt, { createdAt: new Date().toISOString() }));
    const { api } = setup({ create });
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    buttonNamed(root, 'New reminder').click();
    await settle(harness);
    typeInto(root.querySelector('#reminder-content') as HTMLTextAreaElement, 'Call the bank');
    await settle(harness);
    buttonNamed(root, 'Save reminder').click();
    await settle(harness);

    expect(root.textContent).toContain("We're not sure your reminder saved");
    expect(api.list).toHaveBeenCalledTimes(4); // initial load + automatic check
    buttonNamed(root, 'Try again').click();
    await settle(harness);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][2]).toBe(create.mock.calls[0][2]);
    expect(root.querySelector('aura-reminder-composer')).toBeNull();
  });

  it('shows the session banner and clears the list on 401', async () => {
    setup({ list: vi.fn(async () => { throw statusError(401); }) });
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    expect(root.textContent).toContain('Your session ended');
    expect(root.textContent).toContain('Sign in again to see your reminders. Nothing was changed.');
    expect(root.textContent).toContain('Your reminders will show here once you are signed in.');
    expect(root.textContent).not.toContain('Try again');
  });

  it('snoozes with a toast whose Undo moves the reminder back', async () => {
    const { api, actions, toasts, store } = setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const target = store.upcoming().items.find((item) => item.id === 'landlord') as Reminder;
    const later = new Date(new Date(target.dueAt).getTime() + 2 * 3_600_000);

    await actions.snooze(target, later);
    expect(api.update).toHaveBeenCalledWith('landlord', { expectedVersion: 1, dueAt: later.toISOString() }, expect.any(String));
    expect(toasts.toasts().at(-1)?.message).toMatch(/^Snoozed until .+\.$/);

    toasts.runAction(toasts.toasts().at(-1)?.id ?? '');
    await settle(harness);
    expect(api.update).toHaveBeenLastCalledWith('landlord', { expectedVersion: 2, dueAt: target.dueAt }, expect.any(String));
  });

  it('offers no Undo when snoozing a reminder whose old time has passed', async () => {
    const { api, actions, toasts, store } = setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const fired = store.upcoming().items.find((item) => item.id === 'late') as Reminder;
    const later = new Date(Date.now() + 3_600_000);

    await actions.snooze(fired, later);
    expect(api.update).toHaveBeenCalledWith('late', expect.objectContaining({ dueAt: later.toISOString() }), expect.any(String));
    const toast = toasts.toasts().at(-1);
    expect(toast?.message).toMatch(/^Snoozed until .+\.$/);
    expect(toast?.actionLabel).toBeUndefined();
  });

  it('says "not sure" with Refresh, never "Nothing changed", when a snooze gets no answer', async () => {
    const { api, actions, toasts, store } = setup({ update: vi.fn(async () => { throw statusError(null); }) });
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const target = store.upcoming().items.find((item) => item.id === 'landlord') as Reminder;
    const listCalls = api.list.mock.calls.length;

    await expect(actions.snooze(target, new Date(Date.now() + 7_200_000), 'hour')).resolves.toBeNull();

    const toast = toasts.toasts().at(-1);
    expect(toast?.message).toBe("We're not sure it went through. Refresh to see the latest before trying again.");
    expect(toast?.message).not.toContain('Nothing changed');
    expect(toast?.actionLabel).toBe('Refresh');
    expect(store.notice()).toBeNull();
    toasts.runAction(toast?.id ?? '');
    await settle(harness);
    expect(api.list.mock.calls.length).toBeGreaterThan(listCalls);
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('shows the conflict text without a retry on 409, and retries a 503 with the latest version', async () => {
    const update = vi.fn().mockRejectedValueOnce(statusError(409)).mockRejectedValueOnce(statusError(503)).mockImplementation(async (id: string, body: { expectedVersion: number; dueAt?: string }) => reminder(id, 'Call the landlord about the rent', body.dueAt ?? tomorrowAt(9), { version: body.expectedVersion + 1 }));
    const { actions, toasts, store } = setup({ update });
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const target = store.upcoming().items.find((item) => item.id === 'landlord') as Reminder;

    await actions.snooze(target, new Date(Date.now() + 7_200_000), 'hour');
    expect(toasts.toasts().at(-1)?.message).toBe('This reminder changed elsewhere, or it is already done or deleted. Refresh and try again.');
    expect(toasts.toasts().at(-1)?.actionLabel).toBeUndefined();

    await actions.snooze(target, new Date(Date.now() + 7_200_000), 'hour');
    const failure = toasts.toasts().at(-1);
    expect(failure?.message).toBe('Couldn\'t snooze "Call the landlord about the rent". Nothing changed.');
    expect(failure?.actionLabel).toBe('Try again');
    store.upcoming.update((page) => ({ ...page, items: page.items.map((item) => (item.id === 'landlord' ? { ...item, version: 5 } : item)) }));
    const before = Date.now();
    toasts.runAction(failure?.id ?? '');
    await settle(harness);
    const [, body] = update.mock.calls[2] as [string, { expectedVersion: number; dueAt: string }];
    expect(body.expectedVersion).toBe(5);
    expect(new Date(body.dueAt).getTime()).toBeGreaterThanOrEqual(before + 3_600_000 - 60_000);
  });

  it('pauses a repeating reminder from its row menu, and Undo resumes it', async () => {
    const { api, toasts } = setup();
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    (root.querySelector('button[aria-label="More options for Put the bins out"]') as HTMLButtonElement).click();
    await settle(harness);
    const items = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Skip next', 'Pause', 'Edit repeat', 'Open reminder page', 'Stop repeating…'].map((label, index) => (index === 0 ? expect.stringMatching(/^Skip next/) : label)));
    items.find((item) => item.textContent?.trim() === 'Pause')?.click();
    await settle(harness);

    expect(api.pauseSeries).toHaveBeenCalledWith('bins', expect.objectContaining({ expectedVersion: 2 }));
    const toast = toasts.toasts().at(-1);
    expect(toast?.message).toBe('Paused. No reminders until you resume.');
    toasts.runAction(toast?.id ?? '');
    await settle(harness);
    expect(api.resumeSeries).toHaveBeenCalledWith('bins', expect.objectContaining({ expectedVersion: 3 }));
    expect(toasts.toasts().at(-1)?.message).toBe('Resumed.');
  });

  it('appends the next page on Load more upcoming', async () => {
    const first = [reminder('a', 'First reminder', tomorrowAt(9))];
    const second = [reminder('b', 'Second reminder', new Date(Date.now() + 10 * 86_400_000).toISOString())];
    const list = vi.fn(async (view: string, cursor?: string) => view === 'history' ? { items: [], nextCursor: null } : cursor === 'c2' ? { items: second, nextCursor: null } : { items: first, nextCursor: 'c2' });
    const { api } = setup({ list, listSeries: vi.fn(async () => ({ items: [], nextCursor: null })) });
    const harness = await RouterTestingHarness.create('/reminders');
    await settle(harness);
    const root = harness.routeNativeElement as HTMLElement;

    expect(root.textContent).toMatch(/Showing reminders up to /);
    buttonNamed(root, 'Load more upcoming').click();
    await settle(harness);

    expect(api.list).toHaveBeenCalledWith('upcoming', 'c2');
    expect(root.querySelector('a#reminder-a')).not.toBeNull();
    expect(root.querySelector('a#reminder-b')).not.toBeNull();
    expect(Array.from(root.querySelectorAll('button')).some((item) => item.textContent?.includes('Load more upcoming'))).toBe(false);
  });

  it('keeps History and its loaded pages across a drawer round trip', async () => {
    const { api } = setup();
    const harness = await RouterTestingHarness.create('/reminders?view=history');
    await settle(harness);
    let root = harness.routeNativeElement as HTMLElement;
    expect(root.querySelector('a#reminder-done')?.getAttribute('href')).toBe('/reminders/done?view=history');
    const loads = api.list.mock.calls.length;

    await harness.navigateByUrl('/reminders/done?view=history');
    await settle(harness);
    const page = harness.routeDebugElement?.componentInstance as RemindersPageComponent;
    expect(page.view()).toBe('history');
    page.closeDetail();
    await settle(harness);

    root = harness.routeNativeElement as HTMLElement;
    expect(TestBed.inject(Router).url).toBe('/reminders?view=history');
    expect(root.querySelector('a#reminder-done')).not.toBeNull();
    expect(api.list.mock.calls.length).toBe(loads);
  });
});
