import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Component, signal, ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentStore } from '@aura/aura/interaction/agents';
import { CalendarStore } from '@aura/aura/integrations/calendar';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { AuraToastService } from '@aura/shared/ui';
import { BRIEFING_API, type BriefingApi, type BriefingOccurrence, type BriefingResult, type BriefingSchedule } from './briefing-models';
import { BriefingStore } from './briefing-store';
import { BriefingDetailComponent, briefingDeleteLabel } from './briefing-detail.component';

vi.mock('@aura/aura/interaction/agents', () => ({ AgentStore: class AgentStore {} }));
vi.mock('@aura/aura/integrations/calendar', () => ({ CalendarStore: class CalendarStore {} }));
vi.mock('@aura/aura/knowledge/documents', () => ({ DocumentsStore: class DocumentsStore {} }));
vi.mock('./briefing-api', () => ({ AuraBriefingApi: class AuraBriefingApi {}, BriefingApiError: class BriefingApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } } }));

@Component({ standalone: true, template: '' })
class EmptyRoute {}

const schedule = { id: 'brs_morning', version: 4, displayName: 'Morning briefing', status: 'active', cadence: { kind: 'daily', localTime: '07:30', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: ['cal-work'], documentIds: ['doc-plan'] }, agentRevisionId: 'rev-6', executionPolicies: {}, nextDueAt: '2099-01-02T06:30:00Z', createdAt: '2026-11-01T07:00:00Z', updatedAt: '2026-11-01T07:00:00Z', deletedAt: null } as unknown as BriefingSchedule;
const base = { scheduleId: 'brs_morning', version: 1, dueLocalTime: '07:30', timeZone: 'Europe/Berlin', sourceCompleteness: 'complete', runId: 'run_1', createdAt: '', updatedAt: '', startedAt: null } as const;
const occ = (id: string, status: string, dueAt: string, extra: Partial<BriefingOccurrence> = {}): BriefingOccurrence => ({ ...base, id, sequence: Number(id.replace(/\D/g, '')) || 1, status, dueAt, dueLocalDate: dueAt.slice(0, 10), finishedAt: dueAt, resultId: `res_${id}`, ...extra } as unknown as BriefingOccurrence);
const delivered = occ('occ_2', 'completed', '2026-11-25T06:31:00Z');
const failed = occ('occ_3', 'failed', '2026-11-26T06:30:00Z', { resultId: null, sourceCompleteness: 'unavailable' } as Partial<BriefingOccurrence>);
const upcoming = occ('occ_9', 'scheduled', '2099-01-02T06:30:00Z', { finishedAt: null, resultId: null } as Partial<BriefingOccurrence>);
const statusError = (status: number): { readonly status: number } => ({ status });

beforeAll(async () => {
  getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  await resolveComponentResources((url) => Promise.resolve(readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8')));
});

async function setup(options: { readonly api?: Partial<BriefingApi>; readonly occurrences?: ReadonlyArray<BriefingOccurrence>; readonly url?: string; readonly calendarConnected?: boolean } = {}) {
  const calendar = { connection: signal(options.calendarConnected === false ? { status: 'disconnected' } : { status: 'connected' }), connected: signal(options.calendarConnected !== false), calendarsComplete: signal(true), requestState: signal('idle'), error: signal(null), calendars: signal([{ id: 'cal-work', displayName: 'Work', selected: true }]), load: vi.fn(async () => undefined) };
  const documents = { loading: signal(false), error: signal(null), authRequired: signal(false), permissionDenied: signal(false), documents: signal({ items: [{ id: 'doc-plan', filename: 'Project plan.docx', status: 'ready' }], nextCursor: null }), load: vi.fn(async () => undefined) };
  const agents = { activeAgents: () => [{ id: 'aura', displayName: 'Aura', status: 'active', currentRevisionId: 'rev-6', revisions: [{ revisionId: 'rev-6', revision: 6, displayName: 'Aura', toolPolicyRevisionId: 'tool' }] }], load: vi.fn(async () => undefined) };
  const api: BriefingApi = {
    capabilities: vi.fn(async () => ({ cadenceKind: 'daily', memoryEnabled: false, toolsEnabled: false }) as never),
    list: vi.fn(async () => ({ items: [schedule], nextCursor: null })),
    get: vi.fn(async () => schedule),
    create: vi.fn(async () => schedule),
    pause: vi.fn(async () => ({ ...schedule, status: 'paused', version: 5 }) as BriefingSchedule),
    resume: vi.fn(async () => ({ ...schedule, version: 6 }) as BriefingSchedule),
    deleteSchedule: vi.fn(async () => ({}) as never),
    requestNow: vi.fn(async () => occ('occ_10', 'scheduled', '2026-11-26T13:00:00Z', { finishedAt: null, resultId: null } as Partial<BriefingOccurrence>)),
    occurrences: vi.fn(async () => ({ items: options.occurrences ?? [delivered], nextCursor: null })),
    occurrence: vi.fn(async () => delivered),
    deleteHistory: vi.fn(async () => ({}) as never),
    result: vi.fn(async (id: string) => ({ id, version: 1, status: 'completed', content: 'Good morning.', sourceCompleteness: 'complete' }) as unknown as BriefingResult),
    deleteResult: vi.fn(async () => ({}) as never),
    ...options.api,
  };
  TestBed.configureTestingModule({
    imports: [BriefingDetailComponent],
    providers: [provideRouter([{ path: '**', component: EmptyRoute }]), { provide: BRIEFING_API, useValue: api }, { provide: AgentStore, useValue: agents }, { provide: CalendarStore, useValue: calendar }, { provide: DocumentsStore, useValue: documents }],
  });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(options.url ?? '/briefings/brs_morning');
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show'); const undo = vi.spyOn(toast, 'undo');
  const store = TestBed.inject(BriefingStore);
  const fixture = TestBed.createComponent(BriefingDetailComponent);
  fixture.componentRef.setInput('scheduleId', 'brs_morning');
  await settle(fixture);
  return { fixture, api, store, router, show, undo, el: fixture.nativeElement as HTMLElement };
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 6; i += 1) { fixture.detectChanges(); await fixture.whenStable(); await Promise.resolve(); }
  fixture.detectChanges();
}
const text = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ');
const button = (el: HTMLElement, label: string): HTMLButtonElement => { const found = [...el.querySelectorAll('button')].find((item) => text(item).trim() === label); if (!found) throw new Error(`No button "${label}"`); return found as HTMLButtonElement; };

describe('BriefingDetailComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  it('shows the schedule, plain past-briefing statuses, sources and Advanced without an Edit action', async () => {
    const { el } = await setup({ occurrences: [delivered, failed, upcoming] });
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Automations');
    expect(el.querySelector('nav a[href="/briefings"]')).not.toBeNull();
    expect(el.querySelector('.item-name h2')?.textContent).toContain('Morning briefing');
    expect(text(el.querySelector('.item-name') as HTMLElement)).toContain('Active');
    expect(el.querySelector('.item-actions [data-testid="get-one-now"]')).not.toBeNull();
    const order = [...el.querySelectorAll('h1, .back-link, .item-name h2')].map((node) => node.tagName === 'A' ? 'back' : node.tagName.toLowerCase());
    expect(order).toEqual(['h1', 'back', 'h2']);
    expect(text(el)).toContain('Back to Briefings');
    expect(text(el)).toContain('Every day at 07:30 · next');
    expect(text(el)).toContain('Delivered');
    expect(text(el)).toContain("Didn't arrive");
    expect(text(el)).not.toContain('Coming up');
    expect(el.querySelectorAll('.past-row')).toHaveLength(2);
    expect(text(el)).toContain('Work calendar');
    expect(text(el)).toContain('Project plan.docx');
    expect(text(el)).toContain('Written by Aura');
    expect(el.querySelector('details.advanced')?.hasAttribute('open')).toBe(false);
    expect(text(el.querySelector('details.advanced') as HTMLElement)).toContain('brs_morning');
    expect(text(el.querySelector('details.advanced') as HTMLElement)).toContain('Aura, version 6');
    expect([...el.querySelectorAll('button')].some((item) => text(item).trim() === 'Edit')).toBe(false);
  });

  it('shows the empty past-briefings state', async () => {
    const { el } = await setup({ occurrences: [] });
    expect(text(el)).toContain('No past briefings yet');
    expect(text(el)).toContain('Use Get one now');
  });

  it('shows the failed-delivery banner with Reconnect calendar and Try again (BRF-14)', async () => {
    const { el, api, fixture } = await setup({ occurrences: [failed, delivered], calendarConnected: false });
    const banner = el.querySelector('[data-testid="failed-banner"]') as HTMLElement;
    expect(text(banner)).toContain("Aura couldn't read your calendar");
    expect(banner.querySelector('a[href="/integrations/calendar"]')).not.toBeNull();
    expect(text(el)).toContain('Not connected');
    button(banner, 'Try again').click(); await settle(fixture);
    expect(api.requestNow).toHaveBeenCalledOnce();
  });

  it.each([[404, "We can't find this briefing"], [403, "You can't see this briefing"], [401, 'Your session ended'], [503, "This briefing didn't load"]])('renders the %s page state', async (status, message) => {
    const { el } = await setup({ api: { get: vi.fn(async () => { throw statusError(status); }) } });
    expect(text(el)).toContain(message);
    expect(el.querySelectorAll('h1')).toHaveLength(1);
  });

  it('pauses with an Undo toast and resumes from Undo (BRF-07)', async () => {
    const { el, api, undo, show, fixture } = await setup();
    button(el, 'Pause').click(); await settle(fixture);
    expect(api.pause).toHaveBeenCalledWith('brs_morning', 4, expect.any(String));
    expect(undo).toHaveBeenCalledWith('Paused. No briefings until you resume.', expect.any(Function));
    expect(text(el)).toContain('paused, none until you resume');
    (undo.mock.calls[0][1] as () => void)(); await settle(fixture);
    expect(api.resume).toHaveBeenCalledWith('brs_morning', 5, expect.any(String));
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Resumed. Next one:') }));
  });

  it('shows a conflict banner with Refresh when pause hits a version change', async () => {
    const { el, api, fixture } = await setup({ api: { pause: vi.fn(async () => { throw statusError(409); }) } });
    button(el, 'Pause').click(); await settle(fixture);
    expect(text(el)).toContain("Couldn't pause this briefing");
    expect(text(el)).toContain('It changed somewhere else. Refresh and try again.');
    button(el, 'Refresh').click(); await settle(fixture);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('gets one now: preparing row, then a "Read it" toast that opens the past briefing (BRF-09)', async () => {
    const { el, store, show, router, fixture } = await setup();
    let finish!: (value: BriefingOccurrence) => void;
    const poll = vi.spyOn(store, 'pollOccurrence').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    (el.querySelector('[data-testid="get-one-now"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(text(el)).toContain('Preparing your briefing…');
    expect(text(el.querySelector('[data-testid="get-one-now"]') as HTMLElement)).toContain('Preparing…');
    expect(poll).toHaveBeenCalledWith('brs_morning', 'occ_10', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    finish(occ('occ_10', 'completed', '2026-11-26T13:00:00Z')); await settle(fixture);
    const toastCall = show.mock.calls.find(([options]) => options.message === 'Your briefing is ready.');
    expect(toastCall?.[0].actionLabel).toBe('Read it');
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    toastCall?.[0].action?.();
    expect(navigate).toHaveBeenCalledWith(['/briefings', 'brs_morning', 'occurrences', 'occ_10'], {});
  });

  it('reports a failed briefing with Try again, and a plain message when one is already running', async () => {
    const { el, store, fixture, api } = await setup();
    vi.spyOn(store, 'pollOccurrence').mockResolvedValue(occ('occ_10', 'failed', '2026-11-26T13:00:00Z'));
    (el.querySelector('[data-testid="get-one-now"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(text(el)).toContain("Your briefing couldn't be made");
    vi.mocked(api.requestNow).mockRejectedValueOnce(statusError(409));
    button(el, 'Try again').click(); await settle(fixture);
    expect(text(el)).toContain('A briefing is already on its way');
    expect(text(el)).not.toContain("Your briefing couldn't be made");
  });

  it('ends a stuck "Get one now" with "taking longer than usual", Refresh re-reads and Try again is allowed', async () => {
    const { el, store, fixture, api } = await setup();
    vi.spyOn(store, 'pollOccurrence').mockResolvedValue(occ('occ_10', 'running', '2026-11-26T13:00:00Z', { finishedAt: null } as Partial<BriefingOccurrence>));
    (el.querySelector('[data-testid="get-one-now"]') as HTMLButtonElement).click(); await settle(fixture);
    const slow = el.querySelector('[data-testid="now-slow"]') as HTMLElement;
    expect(text(slow)).toContain('This is taking longer than usual');
    expect(slow.querySelector('.banner-actions')).not.toBeNull();
    expect(text(el)).not.toContain('Preparing your briefing…');
    const getOneNow = el.querySelector('[data-testid="get-one-now"]') as HTMLButtonElement;
    expect(getOneNow.disabled).toBe(false);
    button(slow, 'Try again').click(); await settle(fixture);
    expect(api.requestNow).toHaveBeenCalledTimes(2);
    button(el.querySelector('[data-testid="now-slow"]') as HTMLElement, 'Refresh').click(); await settle(fixture);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.occurrences).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[data-testid="now-slow"]')).toBeNull();
  });

  it('offers Refresh, spaced in its own actions row, when a briefing is already on its way (409)', async () => {
    const { el, fixture, api } = await setup({ api: { requestNow: vi.fn(async () => { throw statusError(409); }) } });
    (el.querySelector('[data-testid="get-one-now"]') as HTMLButtonElement).click(); await settle(fixture);
    const busy = el.querySelector('[data-testid="now-busy"]') as HTMLElement;
    expect(text(busy)).toContain('A briefing is already on its way');
    expect(busy.querySelector('.banner-actions button')).not.toBeNull();
    button(busy, 'Refresh').click(); await settle(fixture);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('shows the not-found page for a malformed briefing id (422)', async () => {
    const { el } = await setup({ api: { get: vi.fn(async () => { throw statusError(422); }) } });
    expect(text(el)).toContain("We can't find this briefing");
    expect(text(el)).not.toContain("This briefing didn't load");
  });

  it('shows schedule times as HH:mm even when the API sends seconds', async () => {
    const withSeconds = { ...schedule, cadence: { ...schedule.cadence, localTime: '07:30:00' } } as BriefingSchedule;
    const { el } = await setup({ api: { get: vi.fn(async () => withSeconds) } });
    expect(text(el)).toContain('Every day at 07:30 · next');
    expect(text(el)).not.toContain('07:30:00');
  });

  it('stops polling when the page is destroyed', async () => {
    const { el, store, fixture } = await setup();
    let seen: AbortSignal | undefined;
    vi.spyOn(store, 'pollOccurrence').mockImplementation((_s, _o, options) => { seen = options?.signal; return new Promise(() => undefined); });
    (el.querySelector('[data-testid="get-one-now"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(seen?.aborted).toBe(false);
    fixture.destroy();
    expect(seen?.aborted).toBe(true);
  });

  it('names what is ticked on the delete button', () => {
    expect(briefingDeleteLabel({ stop: true, past: false, text: false })).toBe('Delete briefing');
    expect(briefingDeleteLabel({ stop: true, past: true, text: false })).toBe('Delete briefing and past briefings');
    expect(briefingDeleteLabel({ stop: false, past: true, text: false })).toBe('Delete past briefings');
    expect(briefingDeleteLabel({ stop: false, past: false, text: true })).toBe('Remove the text');
  });

  it('opens the delete dialog from ?action=delete and removes only the text when only the third box is ticked (BRF-10)', async () => {
    const { el, api, show, fixture } = await setup({ url: '/briefings/brs_morning?action=delete' });
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(text(dialog)).toContain('Delete Morning briefing?');
    const box = (name: string): HTMLInputElement => dialog.querySelector(`input[name="${name}"]`) as HTMLInputElement;
    box('stop').click(); await settle(fixture); box('text').click(); await settle(fixture);
    expect(text(el.querySelector('[data-testid="confirm-delete"]') as HTMLElement).trim()).toBe('Remove the text');
    box('past').click(); await settle(fixture);
    expect(box('text').disabled).toBe(true);
    expect(text(el.querySelector('[data-testid="confirm-delete"]') as HTMLElement).trim()).toBe('Delete past briefings');
    box('past').click(); await settle(fixture); box('text').click(); await settle(fixture);
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(api.result).toHaveBeenCalledWith('res_occ_2');
    expect(api.deleteResult).toHaveBeenCalledWith('res_occ_2', 1, expect.any(String));
    expect(api.deleteSchedule).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Text removed from 1 past briefing. The dates are kept.' }));
    expect(text(el)).toContain('Text removed');
  });

  it('shows "Only partly done" and retries just the remaining step, then returns to the list', async () => {
    const deleteSchedule = vi.fn().mockRejectedValueOnce(statusError(503)).mockResolvedValue({});
    const { el, api, router, show, fixture } = await setup({ api: { deleteSchedule } });
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture.componentInstance.openDelete(); await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    (dialog.querySelector('input[name="past"]') as HTMLInputElement).click(); await settle(fixture);
    expect(text(el.querySelector('[data-testid="confirm-delete"]') as HTMLElement).trim()).toBe('Delete briefing and past briefings');
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(text(dialog)).toContain('Only partly done');
    expect(text(el.querySelector('[data-testid="confirm-delete"]') as HTMLElement).trim()).toBe('Try again');
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(api.deleteHistory).toHaveBeenCalledTimes(1);
    expect(deleteSchedule).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledWith(['/briefings']);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Morning briefing and its past briefings deleted.' }));
  });

  it('says nothing was removed when the first step fails', async () => {
    const { el, fixture } = await setup({ api: { deleteSchedule: vi.fn(async () => { throw statusError(503); }) } });
    fixture.componentInstance.openDelete(); await settle(fixture);
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(text(el.querySelector('dialog') as HTMLElement)).toContain("Delete didn't work");
    expect(text(el.querySelector('dialog') as HTMLElement)).toContain('Nothing was removed.');
  });

  it('offers only "Delete past briefings…" for a deleted schedule with kept history', async () => {
    const deleted = { ...schedule, status: 'deleted', deletedAt: '2026-11-26T09:00:00Z' } as BriefingSchedule;
    const { el } = await setup({ api: { get: vi.fn(async () => deleted) } });
    expect(text(el)).toContain('Deleted');
    expect(text(el)).toContain('Stopped on Thu 26 Nov · past briefings are kept');
    expect(el.querySelector('[data-testid="get-one-now"]')).toBeNull();
    expect(text(el)).toContain('Delete past briefings…');
  });

  it('removes every past briefing\'s text before deleting the past briefings, then stops the schedule', async () => {
    const { el, api, fixture } = await setup({ occurrences: [delivered, failed] });
    fixture.componentInstance.openDelete(); await settle(fixture);
    (el.querySelector('dialog input[name="past"]') as HTMLInputElement).click(); await settle(fixture);
    expect(el.querySelector('dialog')?.getAttribute('role')).toBeNull();
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(api.deleteResult).toHaveBeenCalledWith('res_occ_2', 1, expect.any(String));
    const order = (fn: unknown): number => vi.mocked(fn as (...args: never[]) => unknown).mock.invocationCallOrder[0];
    expect(order(api.deleteResult)).toBeLessThan(order(api.deleteHistory));
    expect(order(api.deleteHistory)).toBeLessThan(order(api.deleteSchedule));
  });

  it('says exactly what is left when the text step fails part-way', async () => {
    const second = occ('occ_4', 'completed', '2026-11-24T06:31:00Z');
    const deleteResult = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(statusError(503)).mockResolvedValue({});
    const { el, api, fixture } = await setup({ occurrences: [delivered, second], api: { deleteResult } });
    fixture.componentInstance.openDelete(); await settle(fixture);
    (el.querySelector('dialog input[name="past"]') as HTMLInputElement).click(); await settle(fixture);
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLElement;
    expect(text(dialog)).toContain('Only partly done');
    expect(text(dialog)).toContain("The text of 1 past briefing is removed, but 1 past briefing couldn't be changed. Nothing else was deleted.");
    expect(api.deleteHistory).not.toHaveBeenCalled();
    expect(api.deleteSchedule).not.toHaveBeenCalled();
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(deleteResult).toHaveBeenCalledTimes(3);
    expect(api.deleteHistory).toHaveBeenCalledOnce();
    expect(api.deleteSchedule).toHaveBeenCalledOnce();
  });

  it('keeps "Text removed" from the store after coming back to the page', async () => {
    const { el, store, fixture } = await setup({ occurrences: [delivered] });
    store.removedResultIds.set(new Set(['res_occ_2']));
    await fixture.componentInstance.load(); await settle(fixture);
    const row = el.querySelector('.past-row') as HTMLElement;
    expect(text(row)).toContain('Text removed');
    expect(fixture.componentInstance.canDeleteText(delivered)).toBe(false);
  });

  it('pages older briefings from the server when Show older runs past the loaded ones', async () => {
    const page = Array.from({ length: 20 }, (_, index) => occ(`occ_${index + 10}`, 'completed', `2026-11-${String(25 - (index % 20)).padStart(2, '0')}T06:3${index % 10}:00Z`));
    const occurrences = vi.fn()
      .mockResolvedValueOnce({ items: page, nextCursor: 'page-2' })
      .mockResolvedValueOnce({ items: [occ('occ_99', 'completed', '2026-10-01T06:31:00Z')], nextCursor: null });
    const { el, fixture } = await setup({ api: { occurrences } });
    expect(el.querySelectorAll('.past-row')).toHaveLength(20);
    await fixture.componentInstance.showOlder(); await settle(fixture);
    expect(occurrences).toHaveBeenLastCalledWith('brs_morning', { cursor: 'page-2' });
    expect(el.querySelectorAll('.past-row')).toHaveLength(21);
  });

  it('stops before deleting history when a full page of 100 may hide older past briefings', async () => {
    const hundred = Array.from({ length: 100 }, (_, index) => occ(`occ_${index + 100}`, 'completed', new Date(Date.UTC(2026, 7, 1) + index * 86_400_000).toISOString()));
    const { el, api, fixture } = await setup({ occurrences: hundred });
    fixture.componentInstance.openDelete(); await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLElement;
    expect(text(dialog)).toContain('Removes at least 100 past briefings, dates and text.');
    (dialog.querySelector('input[name="past"]') as HTMLInputElement).click(); await settle(fixture);
    (el.querySelector('[data-testid="confirm-delete"]') as HTMLButtonElement).click();
    // 100 sequential read-then-delete calls: flush until the run leaves 'working'.
    for (let i = 0; i < 2000 && fixture.componentInstance.deleteStage() !== 'blocked'; i += 1) { await fixture.whenStable(); await Promise.resolve(); }
    await settle(fixture);
    expect(fixture.componentInstance.deleteStage()).toBe('blocked');
    expect(api.deleteResult).toHaveBeenCalledTimes(100);
    expect(api.deleteHistory).not.toHaveBeenCalled();
    expect(api.deleteSchedule).not.toHaveBeenCalled();
    expect(text(el.querySelector('[data-testid="delete-blocked"]') as HTMLElement)).toContain("Aura removed the text of the latest 100 past briefings but couldn't reach older ones, so nothing else was deleted.");
    expect(el.querySelector('[data-testid="confirm-delete"]')).toBeNull();
    expect([...dialog.querySelectorAll('button')].some((item) => text(item).trim() === 'Close')).toBe(true);
  });

  it('opens ?action=delete again after the route moves to another briefing', async () => {
    const { fixture, router, api } = await setup({ url: '/briefings/brs_morning?action=delete' });
    vi.mocked(api.get).mockImplementation(async (id: string) => ({ ...schedule, id, displayName: 'Evening wrap-up' }) as BriefingSchedule);
    expect(fixture.componentInstance.deleteOpen()).toBe(true);
    fixture.componentInstance.closeDelete(); await settle(fixture);
    await router.navigateByUrl('/briefings/brs_evening?action=delete');
    fixture.componentRef.setInput('scheduleId', 'brs_evening'); await settle(fixture);
    expect(fixture.componentInstance.deleteOpen()).toBe(true);
    expect(text(fixture.nativeElement.querySelector('dialog') as HTMLElement)).toContain('Delete Evening wrap-up?');
  });
});
