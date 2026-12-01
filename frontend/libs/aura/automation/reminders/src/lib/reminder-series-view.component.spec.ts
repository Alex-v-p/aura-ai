import { readFileSync } from 'node:fs';
import { Component, signal, ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ReminderOccurrence, ReminderSeries } from './reminder-models';
import { AuraRemindersApi } from './reminders-api';
import { ReminderStore } from './reminder-store';
import { describeRecurrence } from './reminder-recurrence';
import { ReminderSeriesViewComponent } from './reminder-series-view.component';

const dir = 'libs/aura/automation/reminders/src/lib';
const inHours = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

function series(overrides: Partial<ReminderSeries> = {}): ReminderSeries {
  return {
    id: 's1', content: 'Water the plants', status: 'active', version: 7, timeZone: 'Europe/Berlin', localStart: '2026-09-03T19:00:00',
    recurrence: { frequency: 'weekly', interval: 1, weekdays: [4], monthDay: null, localStart: '2026-09-03T19:00:00', timeZone: 'Europe/Berlin', count: null, endDate: null },
    readableRule: 'Every 1 week on Thursday', nextOccurrence: inHours(50), nextReminderId: 'rem-next', missedCount: 0, occurrenceCount: 12, count: null, endDate: null,
    createdAt: '2026-09-01T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', pausedAt: null, completedAt: null, canceledAt: null, ...overrides,
  } as ReminderSeries;
}

function occurrence(id: string, outcome: ReminderOccurrence['outcome'], dueAt = '2026-11-19T18:00:00Z'): ReminderOccurrence {
  return { id, seriesId: 's1', reminderId: `r-${id}`, sequence: 1, outcome, localDueAt: dueAt, dueAt, occurredAt: null, createdAt: dueAt, updatedAt: dueAt, skippedAt: null, firedAt: null, completedAt: outcome === 'completed' ? '2026-11-19T18:04:00Z' : null };
}
const statusError = (status: number): { readonly status: number } => ({ status });

@Component({ standalone: true, imports: [ReminderSeriesViewComponent], template: '<aura-reminder-series-view [seriesId]="id()" />' })
class HostComponent { readonly id = signal('s1'); }

function setup(apiOverrides: Record<string, unknown> = {}, action: string | null = null) {
  const api = {
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    listSeries: vi.fn(async () => ({ items: [], nextCursor: null })),
    getSeries: vi.fn(async () => series()),
    listOccurrences: vi.fn(async (_id: string, cursor?: string) => cursor ? { items: [occurrence('o3', 'skipped', '2026-11-05T18:00:00Z')], nextCursor: null } : { items: [occurrence('o1', 'completed'), occurrence('o2', 'fired', '2026-11-12T18:00:00Z')], nextCursor: 'c1' }),
    pauseSeries: vi.fn(async () => series({ status: 'paused', version: 8, nextOccurrence: null, pausedAt: new Date().toISOString() })),
    resumeSeries: vi.fn(async () => series({ version: 9 })),
    skipNextSeriesOccurrence: vi.fn(async () => series({ version: 8, nextOccurrence: inHours(218) })),
    cancelSeries: vi.fn(async () => series({ status: 'canceled', version: 8, nextOccurrence: null, canceledAt: new Date().toISOString() })),
    updateSeries: vi.fn(async (_id: string, input: { recurrence: ReminderSeries['recurrence']; content: string }) => series({ version: 8, content: input.content, recurrence: input.recurrence })),
    ...apiOverrides,
  };
  const toast = { show: vi.fn(), undo: vi.fn() };
  const query = new BehaviorSubject<ParamMap>(convertToParamMap(action ? { action } : {}));
  TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      provideRouter([]),
      { provide: AuraRemindersApi, useValue: api },
      { provide: AuraToastService, useValue: toast },
      { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable() } },
    ],
  });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  return { fixture, api, toast, store: TestBed.inject(ReminderStore), root: fixture.nativeElement as HTMLElement };
}

async function settle(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  for (let i = 0; i < 5; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
}
function button(root: ParentNode, label: string): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);
  if (!match) throw new Error(`No button "${label}"`);
  return match as HTMLButtonElement;
}
const openDialog = (root: HTMLElement): HTMLDialogElement | undefined => Array.from(root.querySelectorAll('dialog')).find((d) => d.hasAttribute('open'));
function shownDialog(root: HTMLElement): HTMLDialogElement { const dialog = openDialog(root); if (!dialog) throw new Error('No open dialog'); return dialog; }

describe('ReminderSeriesViewComponent', () => {
  beforeAll(async () => {
    await resolveComponentResources(async (url) => readFileSync(`${dir}/${url.replace(/^\.\//, '')}`, 'utf8'));
    getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
    if (typeof HTMLDialogElement !== 'undefined') {
      HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
      HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
    }
  });
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('describes rules in plain words (one formatter for rows, drawer and this page)', () => {
    const base = series().recurrence;
    expect(describeRecurrence({ ...base, weekdays: [5, 2] })).toBe('Every Tuesday and Friday');
    expect(describeRecurrence({ ...base, interval: 2, weekdays: [3] })).toBe('Every 2 weeks on Wednesday');
    expect(describeRecurrence({ ...base, frequency: 'daily', interval: 1, weekdays: [] })).toBe('Every day');
    expect(describeRecurrence({ ...base, frequency: 'monthly', interval: 2, monthDay: 1, weekdays: [] })).toBe('Every 2 months on the 1st');
    expect(describeRecurrence(base)).toBe('Every Thursday');
    expect(describeRecurrence({ ...base, interval: 2, weekdays: [1, 5] })).toBe('Every 2 weeks on Monday and Friday');
    expect(describeRecurrence({ ...base, frequency: 'selected_weekday', weekdays: [1, 2, 3, 4, 5] })).toBe('Weekdays');
    expect(describeRecurrence({ ...base, frequency: 'monthly', monthDay: 15, weekdays: [] })).toBe('Every month on the 15th');
    expect(describeRecurrence({ ...base, frequency: 'daily', interval: 3, weekdays: [] })).toBe('Every 3 days');
  });

  it('renders the hub header (one h1), then the back link, then the reminder as h2 with its pill', async () => {
    const { fixture, root } = setup();
    await settle(fixture);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('h1')?.textContent).toBe('Automations');
    const heading = root.querySelector('#series-item-heading') as HTMLElement;
    expect(heading.tagName).toBe('H2');
    expect(heading.textContent?.trim()).toBe('Water the plants');
    expect(heading.querySelector('aura-truncate')?.getAttribute('title')).toBe('Water the plants');
    expect(heading.parentElement?.querySelector('aura-pill')?.textContent?.trim()).toBe('Active');
    const header = root.querySelector('aura-page-header') as HTMLElement;
    const back = root.querySelector('a.back-link') as HTMLElement;
    expect(header.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(back.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(Array.from(root.querySelectorAll('nav a')).map((a) => a.textContent?.trim())).toEqual(['Reminders', 'Briefings', 'Workflows']);
    expect(back.getAttribute('href')).toBe('/reminders');
    expect(back.textContent).toContain('Back to Reminders');
    expect(root.textContent).toContain('Active');
    expect(root.textContent).toContain('Every Thursday at 19:00');
    expect(root.textContent).toContain('Not marked done');
    expect(root.textContent).toContain('Marked done at');
    expect(root.textContent).not.toMatch(/Showing \d+ of/);
    expect(root.querySelector('details.advanced')?.textContent).toContain('s1');
  });

  it('shows older past reminders', async () => {
    const { fixture, root, api } = setup();
    await settle(fixture);
    button(root, 'Load more').click();
    await settle(fixture);
    expect(api.listOccurrences).toHaveBeenLastCalledWith('s1', 'c1');
    expect(root.textContent).toContain('You skipped it');
  });

  it('shows a full-page not found for a malformed id (422), like 404', async () => {
    const { fixture, root } = setup({ getSeries: vi.fn(async () => { throw statusError(422); }) });
    await settle(fixture);
    expect(root.textContent).toContain("We can't find this reminder");
    expect(root.textContent).not.toContain('Repeating reminder details are unavailable');
  });

  it('does not list the upcoming (not fired yet) reminder under Past reminders', async () => {
    const listOccurrences = vi.fn(async () => ({ items: [occurrence('next', 'scheduled', '2026-12-03T18:00:00Z'), occurrence('o1', 'completed')], nextCursor: null }));
    const { fixture, root } = setup({ listOccurrences });
    await settle(fixture);
    const rows = root.querySelectorAll('.occurrences .occurrence');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Done');
    expect(root.querySelector('.occurrences')?.textContent).not.toContain('Coming up');
  });

  it('shows the empty past state when only the upcoming reminder exists', async () => {
    const { fixture, root } = setup({ listOccurrences: vi.fn(async () => ({ items: [occurrence('next', 'scheduled', '2026-12-03T18:00:00Z')], nextCursor: null })) });
    await settle(fixture);
    expect(root.textContent).toContain('No past reminders yet');
  });

  it('shows a full-page not found on 404', async () => {
    const { fixture, root } = setup({ getSeries: vi.fn(async () => { throw statusError(404); }) });
    await settle(fixture);
    expect(root.textContent).toContain("We can't find this reminder");
    expect(root.querySelector('h1')?.textContent).toBe('Automations');
    expect(root.querySelector('#series-item-heading')).toBeNull();
  });

  it('pauses with an Undo toast and shows the paused banner', async () => {
    const { fixture, root, api, toast } = setup();
    await settle(fixture);
    button(root, 'Pause').click();
    await settle(fixture);
    expect(api.pauseSeries).toHaveBeenCalledWith('s1', expect.objectContaining({ expectedVersion: 7 }));
    expect(toast.undo).toHaveBeenCalledWith('Paused. No reminders until you resume.', expect.any(Function));
    expect(root.textContent).toContain('Paused since');
    expect(button(root, 'Resume')).toBeTruthy();
  });

  it('confirms skip with the exact date and toasts the next one', async () => {
    const { fixture, root, api, toast } = setup({}, 'skip');
    await settle(fixture);
    const dialog = shownDialog(root);
    expect(dialog.textContent).toMatch(/Aura won't remind you .* at 19:00|Aura won't remind you .* at \d{2}:\d{2}/);
    button(dialog, 'Skip it').click();
    await settle(fixture);
    expect(api.skipNextSeriesOccurrence).toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/Next one: /) }));
    expect(openDialog(root)).toBeUndefined();
  });

  it('stops repeating after the confirm and keeps history', async () => {
    const { fixture, root, toast } = setup({}, 'stop');
    await settle(fixture);
    const dialog = shownDialog(root);
    expect(dialog.textContent).toContain('Stop repeating "Water the plants"?');
    button(dialog, 'Stop repeating').click();
    await settle(fixture);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Stopped repeating. Past reminders are kept.' }));
    expect(root.textContent).toContain('Stopped');
    expect(root.textContent).toContain('No more reminders.');
  });

  it('shows the conflict banner on 409 and Refresh reloads', async () => {
    const { fixture, root, api } = setup({ pauseSeries: vi.fn(async () => { throw statusError(409); }) });
    await settle(fixture);
    button(root, 'Pause').click();
    await settle(fixture);
    expect(root.textContent).toContain('This reminder changed somewhere else');
    button(root, 'Refresh').click();
    await settle(fixture);
    expect(api.getSeries).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain('This reminder changed somewhere else');
  });

  it('after an unknown outcome, Check again re-reads and says whether it went through', async () => {
    const getSeries = vi.fn().mockResolvedValueOnce(series()).mockResolvedValueOnce(series({ status: 'paused', version: 8 }));
    const { fixture, root } = setup({ getSeries, pauseSeries: vi.fn(async () => { throw new Error('network'); }) });
    await settle(fixture);
    button(root, 'Pause').click();
    await settle(fixture);
    expect(root.textContent).toContain("We're not sure your change saved");
    button(root, 'Check again').click();
    await settle(fixture);
    expect(root.textContent).toContain('Checked: your change was saved');
    expect(root.textContent).toContain('Pause went through.');
  });

  it('edits the repeat: read-only frequency, day validation, then saves', async () => {
    const { fixture, root, api, toast } = setup({}, 'edit');
    await settle(fixture);
    const dialog = shownDialog(root);
    expect(dialog.textContent).toContain('Every week');
    expect(dialog.textContent).toContain('To stop it, use Stop repeating.');
    (dialog.querySelector('#series-edit-day-4') as HTMLButtonElement).click();
    fixture.detectChanges();
    button(dialog, 'Save changes').click();
    await settle(fixture);
    expect(dialog.textContent).toContain('Pick at least one day.');
    expect(api.updateSeries).not.toHaveBeenCalled();
    (dialog.querySelector('#series-edit-day-1') as HTMLButtonElement).click();
    const time = dialog.querySelector('#series-edit-time') as HTMLInputElement;
    time.value = '20:00'; time.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(dialog, 'Save changes').click();
    await settle(fixture);
    expect(api.updateSeries).toHaveBeenCalledWith('s1', expect.objectContaining({ expectedVersion: 7, content: 'Water the plants', recurrence: expect.objectContaining({ frequency: 'weekly', weekdays: [1], localStart: '2026-09-03T20:00' }) }));
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Repeat updated: every Monday at 20:00.' }));
  });

  it('discards an unchanged edit straight away and asks first when something changed', async () => {
    const { fixture, root } = setup({}, 'edit');
    await settle(fixture);
    let dialog = shownDialog(root);
    button(dialog, 'Discard changes').click();
    await settle(fixture);
    expect(openDialog(root)).toBeUndefined();
    button(root, 'Edit repeat').click();
    await settle(fixture);
    dialog = shownDialog(root);
    const text = dialog.querySelector('#series-edit-content') as HTMLTextAreaElement;
    text.value = 'Water the plants and the herbs'; text.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(dialog.querySelector('#series-edit-count')?.textContent?.trim()).toBe('30 / 2,000');
    button(dialog.querySelector('[dialogActions]') ?? dialog, 'Discard changes').click();
    await settle(fixture);
    expect(dialog.textContent).toContain('Discard your changes?');
    button(dialog, 'Keep editing').click();
    await settle(fixture);
    expect(openDialog(root)).toBe(dialog);
    expect(text.value).toBe('Water the plants and the herbs');
  });
});
