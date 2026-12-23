import { readFileSync } from 'node:fs';
import { Component, signal, ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import type { Reminder } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReminderActions } from './reminder-actions';
import type { RemindersApi, ReminderSeries } from './reminder-models';
import { AuraRemindersApi } from './reminders-api';
import { ReminderStore } from './reminder-store';
import { ReminderDetailDrawerComponent } from './reminder-detail-drawer.component';

const dir = 'libs/aura/automation/reminders/src/lib';
const inFuture = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return { id: 'r1', content: 'Call the landlord', dueAt: inFuture(30), status: 'scheduled', version: 3, createdAt: '2026-11-23T19:14:00Z', updatedAt: '2026-11-23T19:14:00Z', firedAt: null, completedAt: null, canceledAt: null, ...overrides };
}
const statusError = (status: number): { readonly status: number } => ({ status });
function series(overrides: Partial<ReminderSeries> = {}): ReminderSeries {
  return {
    id: 's1', content: 'Call the landlord', status: 'active', version: 2, timeZone: 'Europe/Berlin', localStart: '2026-09-03T19:00:00',
    recurrence: { frequency: 'weekly', interval: 1, weekdays: [4], monthDay: null, localStart: '2026-09-03T19:00:00', timeZone: 'Europe/Berlin', count: null, endDate: null },
    readableRule: 'Every 1 week on Thursday', nextOccurrence: inFuture(30), nextReminderId: 'r1', missedCount: 0, occurrenceCount: 3, count: null, endDate: null,
    createdAt: '2026-09-01T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', pausedAt: null, completedAt: null, canceledAt: null, ...overrides,
  } as ReminderSeries;
}

@Component({
  standalone: true,
  imports: [ReminderDetailDrawerComponent],
  template: '<aura-reminder-detail-drawer [reminderId]="id()" (closed)="onClosed()" />',
})
class HostComponent {
  readonly id = signal<string | null>(null);
  closes = 0;
  onClosed(): void { this.closes += 1; this.id.set(null); }
}

function setup(apiOverrides: Partial<Record<keyof RemindersApi, unknown>> = {}, action: string | null = null) {
  const api = {
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    listSeries: vi.fn(async () => ({ items: [], nextCursor: null })),
    get: vi.fn(async () => reminder()),
    complete: vi.fn(async () => reminder({ status: 'completed', version: 4, completedAt: new Date().toISOString() })),
    cancel: vi.fn(async () => reminder({ status: 'canceled', version: 4, canceledAt: new Date().toISOString() })),
    update: vi.fn(async (_id: string, body: { expectedVersion: number; content?: string; dueAt?: string }) => reminder({ content: body.content ?? 'Call the landlord', dueAt: body.dueAt ?? reminder().dueAt, version: body.expectedVersion + 1 })),
    ...apiOverrides,
  };
  const toast = { show: vi.fn(), undo: vi.fn() };
  const actions = { markDone: vi.fn(), isPendingDone: () => false, isSnoozing: () => false, snooze: vi.fn() };
  const query = new BehaviorSubject<ParamMap>(convertToParamMap(action ? { action } : {}));
  TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      provideRouter([]),
      { provide: AuraRemindersApi, useValue: api },
      { provide: AuraToastService, useValue: toast },
      { provide: ReminderActions, useValue: actions },
      { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable() } },
    ],
  });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const store = TestBed.inject(ReminderStore);
  return { fixture, api, toast, actions, store, root: fixture.nativeElement as HTMLElement };
}

async function open(fixture: ReturnType<typeof setup>['fixture'], id = 'r1'): Promise<void> {
  fixture.componentInstance.id.set(id);
  fixture.detectChanges();
  await settle(fixture);
}

async function settle(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  for (let i = 0; i < 4; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);
  if (!match) throw new Error(`No button "${label}"`);
  return match as HTMLButtonElement;
}

const deleteDialog = (root: HTMLElement): HTMLDialogElement => Array.from(root.querySelectorAll('dialog')).find((d) => d.textContent?.includes('Delete this reminder?')) as HTMLDialogElement;

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  element.value = value; element.dispatchEvent(new Event('input'));
}

describe('ReminderDetailDrawerComponent', () => {
  beforeAll(async () => {
    // templateUrl/styleUrl need resolving in JIT tests; read them from disk.
    await resolveComponentResources(async (url) => readFileSync(`${dir}/${url.replace(/^\.\//, '')}`, 'utf8'));
    getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
    if (typeof HTMLDialogElement !== 'undefined') {
      HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
      HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
    }
  });
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('stays closed without an id, then shows the message, Coming up status and Advanced', async () => {
    const { fixture, root, api } = setup();
    expect(root.querySelector('aside[role="dialog"]')).toBeNull();
    await open(fixture);
    expect(api.get).toHaveBeenCalledWith('r1');
    expect(root.querySelector('#reminder-detail-message')?.textContent).toContain('Call the landlord');
    expect(root.textContent).toContain('Coming up');
    expect(root.textContent).toContain("Doesn't repeat");
    const advanced = root.querySelector('details.advanced') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(advanced.textContent).toContain('Reminder ID');
    expect(advanced.textContent).toContain('r1');
    for (const label of ['Mark done', 'Edit', 'Snooze', 'Delete reminder']) expect(button(root, label)).toBeTruthy();
  });

  it('shows the read-only Done variant without actions', async () => {
    const { fixture, root } = setup({ get: vi.fn(async () => reminder({ status: 'completed', completedAt: '2026-11-25T16:40:00Z' })) });
    await open(fixture);
    expect(root.textContent).toContain('Done');
    expect(root.textContent).toContain("This reminder is in History and can't be changed.");
    expect(root.textContent).toContain('Was due');
    expect(Array.from(root.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Mark done')).toBe(false);
  });

  it('shows not found inside the drawer on 404 and Back to Reminders closes it', async () => {
    const { fixture, root } = setup({ get: vi.fn(async () => { throw statusError(404); }) });
    await open(fixture);
    expect(root.textContent).toContain("We can't find this reminder");
    expect(root.textContent).toContain('It may have been deleted, or the link is wrong.');
    button(root, 'Back to Reminders').click();
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('shows not found for a malformed id (422), like 404', async () => {
    const { fixture, root } = setup({ get: vi.fn(async () => { throw statusError(422); }) });
    await open(fixture, 'not-a-real-id');
    expect(root.textContent).toContain("We can't find this reminder");
    expect(root.textContent).not.toContain('Reminder details are unavailable');
  });

  it('shows a retryable error when loading fails', async () => {
    const get = vi.fn().mockRejectedValueOnce(statusError(503)).mockResolvedValueOnce(reminder());
    const { fixture, root } = setup({ get });
    await open(fixture);
    expect(root.textContent).toContain('Reminder details are unavailable');
    button(root, 'Try again').click();
    await settle(fixture);
    expect(get).toHaveBeenCalledTimes(2);
    expect(root.querySelector('#reminder-detail-message')?.textContent).toContain('Call the landlord');
  });

  it('marks done through the shared 5-second Undo action and closes', async () => {
    const { fixture, root, actions } = setup();
    await open(fixture);
    button(root, 'Mark done').click();
    await settle(fixture);
    expect(actions.markDone).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1', version: 3 }));
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('edits the text and time, shows the counter and toasts the new time', async () => {
    const { fixture, root, api, toast } = setup();
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    expect(root.querySelector('#reminder-drawer-title')?.textContent).toBe('Edit reminder');
    const text = root.querySelector('#reminder-edit-content') as HTMLTextAreaElement;
    expect(root.querySelector('#reminder-edit-count')?.textContent?.trim()).toBe('17 / 2,000');
    type(text, 'Call the landlord at 09:30');
    fixture.detectChanges();
    const time = root.querySelector('#reminder-edit-time') as HTMLInputElement;
    type(time, '09:30');
    fixture.detectChanges();
    expect(root.querySelector('#reminder-edit-count')?.textContent?.trim()).toBe('26 / 2,000');
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenCalledTimes(1);
    const [id, body, key] = (api.update as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(id).toBe('r1');
    expect(body).toMatchObject({ expectedVersion: 3, content: 'Call the landlord at 09:30' });
    expect(new Date(body.dueAt).getMinutes()).toBe(30);
    expect(typeof key).toBe('string');
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/^Reminder updated for .*09:30\.$/) }));
    expect(root.querySelector('#reminder-drawer-title')?.textContent).toBe('Reminder');
  });

  it('validates empty text and a past time without calling the API', async () => {
    const { fixture, root, api } = setup();
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    type(root.querySelector('#reminder-edit-content') as HTMLTextAreaElement, '   ');
    type(root.querySelector('#reminder-edit-date') as HTMLInputElement, '2020-01-01');
    fixture.detectChanges();
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.update).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Write what Aura should remind you about.');
    expect(root.textContent).toContain('Pick a time in the future.');
  });

  it('keeps edits on 409 and Refresh reloads the reminder', async () => {
    const get = vi.fn().mockResolvedValueOnce(reminder()).mockResolvedValueOnce(reminder({ version: 4 }));
    const { fixture, root, api } = setup({ get, update: vi.fn(async () => { throw statusError(409); }) });
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    type(root.querySelector('#reminder-edit-content') as HTMLTextAreaElement, 'New words');
    fixture.detectChanges();
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.textContent).toContain('This reminder changed somewhere else');
    button(root, 'Refresh').click();
    await settle(fixture);
    expect(get).toHaveBeenCalledTimes(2);
    expect((root.querySelector('#reminder-edit-content') as HTMLTextAreaElement).value).toBe('New words');
    expect(root.textContent).not.toContain('This reminder changed somewhere else');
    (api.update as ReturnType<typeof vi.fn>).mockResolvedValueOnce(reminder({ content: 'New words', version: 5 }));
    button(root, 'Save').click();
    await settle(fixture);
    expect((api.update as ReturnType<typeof vi.fn>).mock.calls[1][1]).toMatchObject({ expectedVersion: 4, content: 'New words' });
  });

  it('on Refresh after a 409, takes the latest value into untouched fields and does not send them back', async () => {
    const newerDue = new Date(Date.now() + 2 * 86_400_000); newerDue.setSeconds(0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    const get = vi.fn().mockResolvedValueOnce(reminder()).mockResolvedValueOnce(reminder({ version: 4, content: 'Changed elsewhere', dueAt: newerDue.toISOString() }));
    const { fixture, root, api } = setup({ get, update: vi.fn(async () => { throw statusError(409); }) });
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    const mine = new Date(Date.now() + 5 * 86_400_000);
    type(root.querySelector('#reminder-edit-date') as HTMLInputElement, `${mine.getFullYear()}-${pad(mine.getMonth() + 1)}-${pad(mine.getDate())}`);
    type(root.querySelector('#reminder-edit-time') as HTMLInputElement, '23:45');
    fixture.detectChanges();
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.textContent).toContain('This reminder changed somewhere else');
    button(root, 'Refresh').click();
    await settle(fixture);
    // Text was untouched: it now shows the other tab's newer text; the time keeps the person's edit.
    expect((root.querySelector('#reminder-edit-content') as HTMLTextAreaElement).value).toBe('Changed elsewhere');
    expect((root.querySelector('#reminder-edit-time') as HTMLInputElement).value).toBe('23:45');
    expect((root.querySelector('#reminder-edit-date') as HTMLInputElement).value).not.toBe(`${newerDue.getFullYear()}-${pad(newerDue.getMonth() + 1)}-${pad(newerDue.getDate())}`);
    (api.update as ReturnType<typeof vi.fn>).mockResolvedValueOnce(reminder({ content: 'Changed elsewhere', version: 5 }));
    button(root, 'Save').click();
    await settle(fixture);
    const body = (api.update as ReturnType<typeof vi.fn>).mock.calls[1][1];
    expect(body).toMatchObject({ expectedVersion: 4 });
    expect(body.content).toBeUndefined();
    expect(body.dueAt).toBeDefined();
  });

  it('on Refresh after a 409, moves an untouched date and time to the latest due time', async () => {
    const newerDue = new Date(Date.now() + 2 * 86_400_000); newerDue.setSeconds(0, 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    const get = vi.fn().mockResolvedValueOnce(reminder()).mockResolvedValueOnce(reminder({ version: 4, dueAt: newerDue.toISOString() }));
    const { fixture, root, api } = setup({ get, update: vi.fn(async () => { throw statusError(409); }) });
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    type(root.querySelector('#reminder-edit-content') as HTMLTextAreaElement, 'New words');
    fixture.detectChanges();
    button(root, 'Save').click();
    await settle(fixture);
    button(root, 'Refresh').click();
    await settle(fixture);
    expect((root.querySelector('#reminder-edit-time') as HTMLInputElement).value).toBe(`${pad(newerDue.getHours())}:${pad(newerDue.getMinutes())}`);
    (api.update as ReturnType<typeof vi.fn>).mockResolvedValueOnce(reminder({ content: 'New words', version: 5 }));
    button(root, 'Save').click();
    await settle(fixture);
    const body = (api.update as ReturnType<typeof vi.fn>).mock.calls[1][1];
    expect(body).toMatchObject({ expectedVersion: 4, content: 'New words' });
    expect(body.dueAt).toBeUndefined();
  });

  it('replays the same request after an unknown outcome', async () => {
    const update = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(reminder({ content: 'Again', version: 4 }));
    const { fixture, root } = setup({ update });
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    type(root.querySelector('#reminder-edit-content') as HTMLTextAreaElement, 'Again');
    fixture.detectChanges();
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.textContent).toContain("We're not sure your change saved");
    button(root, 'Check again').click();
    await settle(fixture);
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][2]).toBe(update.mock.calls[0][2]);
  });

  it('asks before discarding only when something changed', async () => {
    const { fixture, root } = setup();
    await open(fixture);
    button(root, 'Edit').click();
    await settle(fixture);
    button(root, 'Discard changes').click();
    fixture.detectChanges();
    expect(root.querySelector('#reminder-drawer-title')?.textContent).toBe('Reminder');
    button(root, 'Edit').click();
    await settle(fixture);
    type(root.querySelector('#reminder-edit-content') as HTMLTextAreaElement, 'Changed');
    fixture.detectChanges();
    button(root, 'Discard changes').click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Discard your changes?');
    button(root, 'Keep editing').click();
    fixture.detectChanges();
    expect((root.querySelector('#reminder-edit-content') as HTMLTextAreaElement).value).toBe('Changed');
  });

  it('opens straight into Edit with ?action=edit', async () => {
    const { fixture, root } = setup({}, 'edit');
    await open(fixture);
    expect(root.querySelector('#reminder-edit-content')).not.toBeNull();
  });

  it('opens the delete confirm with ?action=delete, deletes via cancel and closes with a toast', async () => {
    const { fixture, root, api, toast } = setup({}, 'delete');
    await open(fixture);
    const dialog = deleteDialog(root);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('Delete this reminder?');
    expect(dialog.textContent).toContain("You can't undo this.");
    button(dialog, 'Delete reminder').click();
    await settle(fixture);
    expect(api.cancel).toHaveBeenCalledWith('r1', 3);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Reminder deleted. You can still find it in History.' }));
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('says it is not sure the delete went through and Check again re-reads it', async () => {
    const get = vi.fn().mockResolvedValueOnce(reminder()).mockResolvedValueOnce(reminder({ status: 'canceled', version: 4 }));
    const { fixture, root, toast } = setup({ get, cancel: vi.fn(async () => { throw new Error('network'); }) });
    await open(fixture);
    button(root, 'Delete reminder').click();
    fixture.detectChanges();
    const dialog = deleteDialog(root);
    button(dialog, 'Delete reminder').click();
    await settle(fixture);
    expect(dialog.textContent).toContain("We're not sure it was deleted");
    button(dialog, 'Check again').click();
    await settle(fixture);
    expect(get).toHaveBeenCalledTimes(2);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Reminder deleted. You can still find it in History.' }));
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('treats the pending reminder of a repeating reminder as part of it: rule, link, no Snooze', async () => {
    const { fixture, root, api } = setup({ listSeries: vi.fn(async () => ({ items: [series()], nextCursor: null })) });
    await open(fixture);
    expect(api.listSeries).toHaveBeenCalled();
    expect(root.textContent).toContain('Every Thursday at 19:00');
    expect(root.textContent).not.toContain('Every 1 week');
    expect(root.textContent).not.toContain("Doesn't repeat");
    const link = Array.from(root.querySelectorAll('a')).find((a) => a.textContent?.includes('Open repeating reminder'));
    expect(link?.getAttribute('href')).toBe('/reminders/series/s1');
    expect(Array.from(root.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Snooze')).toBe(false);
    expect(button(root, 'Edit text')).toBeTruthy();
  });

  it('lets the pending reminder of a repeating reminder change only its text', async () => {
    const { fixture, root, api } = setup({ listSeries: vi.fn(async () => ({ items: [series()], nextCursor: null })) });
    await open(fixture);
    button(root, 'Edit text').click();
    await settle(fixture);
    expect(root.querySelector('#reminder-edit-date')).toBeNull();
    expect(root.querySelector('#reminder-edit-time')).toBeNull();
    expect(root.querySelector('#reminder-edit-series-hint')?.textContent).toContain('The time follows the repeating reminder');
    type(root.querySelector('#reminder-edit-content') as HTMLTextAreaElement, 'Call the landlord about rent');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    const body = (api.update as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(body).toEqual({ expectedVersion: 3, content: 'Call the landlord about rent' });
  });

  it('finds the repeating reminder on a later page when the loaded list does not hold it', async () => {
    const listSeries = vi.fn()
      .mockResolvedValueOnce({ items: [series({ id: 's0', nextReminderId: 'other' })], nextCursor: 'c2' })
      .mockResolvedValueOnce({ items: [series()], nextCursor: null });
    const { fixture, root } = setup({ listSeries });
    await open(fixture);
    await settle(fixture);
    expect(listSeries).toHaveBeenLastCalledWith('c2');
    expect(root.textContent).toContain('Open repeating reminder');
  });

  it('keeps the one-off behaviour when no repeating reminder points at it', async () => {
    const { fixture, root } = setup({ listSeries: vi.fn(async () => ({ items: [series({ nextReminderId: 'someone-else' })], nextCursor: null })) });
    await open(fixture);
    expect(root.textContent).toContain("Doesn't repeat");
    expect(button(root, 'Snooze')).toBeTruthy();
    expect(button(root, 'Edit')).toBeTruthy();
  });

  it('waits for the repeating-reminder check before showing actions or applying ?action=edit', async () => {
    let resolveSeries!: (page: { items: ReminderSeries[]; nextCursor: null }) => void;
    const listSeries = vi.fn(() => new Promise<{ items: ReminderSeries[]; nextCursor: null }>((resolve) => { resolveSeries = resolve; }));
    const { fixture, root } = setup({ listSeries }, 'edit');
    await open(fixture);
    expect(Array.from(root.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Snooze')).toBe(false);
    expect(root.querySelector('#reminder-edit-content')).toBeNull();
    expect(root.textContent).toContain('Loading reminder…');
    resolveSeries({ items: [series()], nextCursor: null });
    await settle(fixture);
    expect(root.querySelector('#reminder-edit-content')).not.toBeNull();
    expect(root.querySelector('#reminder-edit-time')).toBeNull();
    expect(root.querySelector('#reminder-edit-series-hint')).not.toBeNull();
  });

  it('skips the series read when the full list is already loaded and holds no match', async () => {
    const { fixture, root, store, api } = setup();
    store.hasLoaded.set(true);
    store.series.set({ items: [series({ nextReminderId: 'someone-else' })], nextCursor: null });
    await open(fixture);
    expect(api.listSeries).not.toHaveBeenCalled();
    expect(button(root, 'Snooze')).toBeTruthy();
  });
});
