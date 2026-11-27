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
import { BriefingOccurrenceComponent, briefingParagraphs } from './briefing-occurrence.component';
import { BriefingStore } from './briefing-store';

vi.mock('@aura/aura/interaction/agents', () => ({ AgentStore: class AgentStore {} }));
vi.mock('@aura/aura/integrations/calendar', () => ({ CalendarStore: class CalendarStore {} }));
vi.mock('@aura/aura/knowledge/documents', () => ({ DocumentsStore: class DocumentsStore {} }));
vi.mock('./briefing-api', () => ({ AuraBriefingApi: class AuraBriefingApi {}, BriefingApiError: class BriefingApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } } }));

@Component({ standalone: true, template: '' })
class EmptyRoute {}

const schedule = { id: 'brs_morning', version: 4, displayName: 'Morning briefing', status: 'active', cadence: { kind: 'daily', localTime: '07:30', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: ['cal-work', 'cal-family'], documentIds: ['doc-plan'] }, agentRevisionId: 'rev-6', executionPolicies: {}, nextDueAt: null, createdAt: '', updatedAt: '', deletedAt: null } as unknown as BriefingSchedule;
const occurrence = (status: string, extra: Partial<BriefingOccurrence> = {}): BriefingOccurrence => ({ id: 'occ_38', scheduleId: 'brs_morning', sequence: 38, status, version: 1, dueAt: '2026-11-26T06:30:00Z', dueLocalDate: '2026-11-26', dueLocalTime: '07:30', timeZone: 'Europe/Berlin', sourceCompleteness: 'complete', runId: 'run_1', resultId: 'res_38', createdAt: '', updatedAt: '', startedAt: '2026-11-26T06:30:10Z', finishedAt: '2026-11-26T06:31:00Z', ...extra } as unknown as BriefingOccurrence);
const result = (extra: Partial<BriefingResult> = {}): BriefingResult => ({ id: 'res_38', scheduleId: 'brs_morning', occurrenceId: 'occ_38', runId: 'run_1', status: 'completed', version: 2, sourceCompleteness: 'complete', content: 'Good morning. You have 4 events today.\n\nCall the plumber at 16:00.', createdAt: '', updatedAt: '', deletedAt: null, ...extra } as unknown as BriefingResult);
const statusError = (status: number): { readonly status: number } => ({ status });

beforeAll(async () => {
  getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  await resolveComponentResources((url) => Promise.resolve(readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8')));
});

async function setup(options: { readonly api?: Partial<BriefingApi>; readonly url?: string; readonly calendarConnected?: boolean } = {}) {
  const calendar = { connection: signal({ status: 'connected' }), connected: signal(options.calendarConnected !== false), calendarsComplete: signal(true), requestState: signal('idle'), error: signal(null), calendars: signal([{ id: 'cal-work', displayName: 'Work' }, { id: 'cal-family', displayName: 'Family' }]), load: vi.fn(async () => undefined) };
  const documents = { loading: signal(false), error: signal(null), authRequired: signal(false), permissionDenied: signal(false), documents: signal({ items: [{ id: 'doc-plan', filename: 'Project plan.docx', status: 'ready' }], nextCursor: null }), load: vi.fn(async () => undefined) };
  const agents = { activeAgents: () => [], load: vi.fn(async () => undefined) };
  const api: BriefingApi = {
    capabilities: vi.fn(async () => ({ cadenceKind: 'daily', memoryEnabled: false, toolsEnabled: false }) as never),
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    get: vi.fn(async () => schedule),
    create: vi.fn(async () => schedule), pause: vi.fn(async () => schedule), resume: vi.fn(async () => schedule),
    deleteSchedule: vi.fn(async () => ({}) as never), requestNow: vi.fn(async () => occurrence('scheduled')),
    occurrences: vi.fn(async () => ({ items: [], nextCursor: null })),
    occurrence: vi.fn(async () => occurrence('completed')),
    deleteHistory: vi.fn(async () => ({}) as never),
    result: vi.fn(async () => result()),
    deleteResult: vi.fn(async () => ({}) as never),
    ...options.api,
  };
  TestBed.configureTestingModule({
    imports: [BriefingOccurrenceComponent],
    providers: [provideRouter([{ path: '**', component: EmptyRoute }]), { provide: BRIEFING_API, useValue: api }, { provide: AgentStore, useValue: agents }, { provide: CalendarStore, useValue: calendar }, { provide: DocumentsStore, useValue: documents }],
  });
  await TestBed.inject(Router).navigateByUrl(options.url ?? '/briefings/brs_morning/occurrences/occ_38');
  const show = vi.spyOn(TestBed.inject(AuraToastService), 'show');
  const fixture = TestBed.createComponent(BriefingOccurrenceComponent);
  fixture.componentRef.setInput('scheduleId', 'brs_morning');
  fixture.componentRef.setInput('occurrenceId', 'occ_38');
  await settle(fixture);
  return { fixture, api, show, store: TestBed.inject(BriefingStore), router: TestBed.inject(Router), el: fixture.nativeElement as HTMLElement };
}
async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 6; i += 1) { fixture.detectChanges(); await fixture.whenStable(); await Promise.resolve(); }
  fixture.detectChanges();
}
const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ');
const button = (el: HTMLElement, label: string): HTMLButtonElement => { const found = [...el.querySelectorAll('button')].find((item) => text(item).trim() === label); if (!found) throw new Error(`No button "${label}"`); return found as HTMLButtonElement; };

describe('BriefingOccurrenceComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  it('splits text into paragraphs', () => {
    expect(briefingParagraphs('One.\n\n Two\nlines \n\n\n')).toEqual(['One.', 'Two\nlines']);
  });

  it('reads a delivered briefing: title, plain status, text, sources used and Advanced (BRF-11, BRF-16)', async () => {
    const { el } = await setup();
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Automations');
    expect(el.querySelector('.item-name h2')?.textContent).toContain('Briefing from Thu 26 Nov');
    expect(text(el.querySelector('.item-head') as HTMLElement)).toContain('Morning briefing');
    expect(text(el.querySelector('.item-actions') as HTMLElement)).toContain("Delete this one's text…");
    expect(text(el)).toContain('Back to Morning briefing');
    expect(text(el)).toContain('Delivered');
    expect(text(el)).toContain('Ready at 07:31');
    expect(el.querySelectorAll('.prose p')).toHaveLength(2);
    const used = el.querySelector('.used') as HTMLElement;
    expect(text(used)).toContain('Work');
    expect(text(used)).toContain('Family');
    expect(text(used)).toContain('Project plan.docx');
    expect(text(used)).toContain('Your reminders');
    expect(text(used)).toContain('All the calendars and files you picked were available.');
    const advanced = el.querySelector('details.advanced') as HTMLElement;
    expect(advanced.hasAttribute('open')).toBe(false);
    expect(text(advanced)).toContain('Past briefing IDocc_38');
    expect(text(advanced)).toContain('Briefing IDbrs_morning');
    expect(text(advanced)).toContain('run_1');
    expect(text(advanced)).toContain('completed');
  });

  it('explains a partly delivered briefing and keeps the text', async () => {
    const { el } = await setup({ api: { occurrence: vi.fn(async () => occurrence('partial', { sourceCompleteness: 'partial' } as Partial<BriefingOccurrence>)), result: vi.fn(async () => result({ status: 'partial', sourceCompleteness: 'partial' } as Partial<BriefingResult>)) } });
    expect(text(el)).toContain('Partly delivered');
    expect(text(el)).toContain('Some sources were missing');
    expect(el.querySelectorAll('.prose p').length).toBeGreaterThan(0);
  });

  it("says it didn't arrive, why, and offers Reconnect calendar", async () => {
    const { el } = await setup({ calendarConnected: false, api: { occurrence: vi.fn(async () => occurrence('failed', { resultId: null, finishedAt: null } as Partial<BriefingOccurrence>)) } });
    expect(text(el)).toContain("Didn't arrive");
    expect(text(el)).toContain("This briefing didn't arrive");
    expect(text(el)).toContain("Aura couldn't read your calendar");
    expect(el.querySelector('a[href="/integrations/calendar"]')).not.toBeNull();
    expect(text(el)).not.toContain("Delete this one's text…");
  });

  it('shows the text-removed state', async () => {
    const { el } = await setup({ api: { result: vi.fn(async () => result({ status: 'deleted', content: null } as Partial<BriefingResult>)) } });
    expect(text(el)).toContain('Text removed');
    expect(text(el)).toContain('The text was removed');
    expect(text(el)).toContain('Ran at 07:31');
    expect(el.querySelector('.prose')).toBeNull();
  });

  it('deletes this briefing\'s text after confirming (BRF-12)', async () => {
    const { el, api, show, fixture } = await setup();
    const trigger = button(el, "Delete this one's text…");
    expect(trigger.classList.contains('variant-secondary')).toBe(true);
    trigger.click(); await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(text(dialog)).toContain('Delete the text of this briefing?');
    expect(text(dialog)).toContain("The briefing from Thu 26 Nov stays in Past briefings with its date, but the text is gone for good. Aura can't write it again.");
    const confirm = el.querySelector('[data-testid="confirm-delete-text"]') as HTMLButtonElement;
    expect(confirm.classList.contains('variant-danger')).toBe(true);
    confirm.click(); await settle(fixture);
    expect(api.deleteResult).toHaveBeenCalledWith('res_38', 2, expect.any(String));
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Text deleted. The date is kept.' }));
    expect(text(el)).toContain('The text was removed');
  });

  it('keeps the dialog open with an error when the text cannot be deleted', async () => {
    const { el, fixture } = await setup({ api: { deleteResult: vi.fn(async () => { throw statusError(503); }) } });
    button(el, "Delete this one's text…").click(); await settle(fixture);
    (el.querySelector('[data-testid="confirm-delete-text"]') as HTMLButtonElement).click(); await settle(fixture);
    expect(text(el.querySelector('dialog') as HTMLElement)).toContain("The text couldn't be deleted");
    expect(text(el.querySelector('dialog') as HTMLElement)).toContain('Nothing changed.');
  });

  it('opens the confirm straight away from ?action=delete-text', async () => {
    const { el } = await setup({ url: '/briefings/brs_morning/occurrences/occ_38?action=delete-text' });
    expect((el.querySelector('dialog') as HTMLDialogElement).hasAttribute('open')).toBe(true);
  });

  it.each([[404, "We can't find this briefing"], [422, "We can't find this briefing"], [403, "You can't see this briefing"], [401, 'Your session ended']])('renders the %s page state', async (status, message) => {
    const { el } = await setup({ api: { occurrence: vi.fn(async () => { throw statusError(status); }) } });
    expect(text(el)).toContain(message);
  });

  it('keeps the text-removed state from the store even if the server still returns the text', async () => {
    const { el, store, fixture } = await setup();
    store.removedResultIds.set(new Set(['res_38']));
    await settle(fixture);
    expect(text(el)).toContain('The text was removed');
    expect(el.querySelector('.prose')).toBeNull();
    expect([...el.querySelectorAll('button')].some((item) => text(item).includes("Delete this one's text"))).toBe(false);
  });

  it('opens ?action=delete-text again after the route moves to another past briefing', async () => {
    const other = { ...occurrence('completed'), id: 'occ_39', resultId: 'res_39' } as BriefingOccurrence;
    const { fixture, router, api } = await setup({ url: '/briefings/brs_morning/occurrences/occ_38?action=delete-text' });
    expect((fixture.nativeElement.querySelector('dialog') as HTMLDialogElement).hasAttribute('open')).toBe(true);
    fixture.componentInstance.closeDelete(); await settle(fixture);
    vi.mocked(api.occurrence).mockResolvedValue(other);
    vi.mocked(api.result).mockResolvedValue(result({ id: 'res_39', occurrenceId: 'occ_39' } as Partial<BriefingResult>));
    await router.navigateByUrl('/briefings/brs_morning/occurrences/occ_39?action=delete-text');
    fixture.componentRef.setInput('occurrenceId', 'occ_39'); await settle(fixture);
    expect(fixture.componentInstance.deleteOpen()).toBe(true);
  });
});
