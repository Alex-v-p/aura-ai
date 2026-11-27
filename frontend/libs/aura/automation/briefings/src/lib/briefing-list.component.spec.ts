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
import { BRIEFING_API, type BriefingApi, type BriefingOccurrence, type BriefingSchedule } from './briefing-models';
import { BriefingListComponent } from './briefing-list.component';
import { BriefingStore } from './briefing-store';

vi.mock('@aura/aura/interaction/agents', () => ({ AgentStore: class AgentStore {}, isBuiltInAuraAgent: () => false }));
vi.mock('@aura/aura/integrations/calendar', () => ({ CalendarStore: class CalendarStore {} }));
vi.mock('@aura/aura/knowledge/documents', () => ({ DocumentsStore: class DocumentsStore {}, documentTypeLabel: () => 'PDF', formatDocumentSize: () => '1 KB' }));
vi.mock('./briefing-api', () => ({ AuraBriefingApi: class AuraBriefingApi {}, BriefingApiError: class BriefingApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } } }));

@Component({ standalone: true, template: '' })
class EmptyRoute {}

const morning = { id: 'brs_morning', version: 4, displayName: 'Morning briefing', status: 'active', cadence: { kind: 'daily', localTime: '07:30', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: ['cal-work', 'cal-family'], documentIds: ['doc-1', 'doc-2'] }, agentRevisionId: 'rev', executionPolicies: {}, nextDueAt: '2099-01-02T06:30:00Z', createdAt: '', updatedAt: '', deletedAt: null } as unknown as BriefingSchedule;
const evening = { ...morning, id: 'brs_evening', displayName: 'Evening wrap-up', status: 'paused', cadence: { kind: 'daily', localTime: '21:00', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: ['cal-family'], documentIds: ['doc-1'] } } as unknown as BriefingSchedule;
const delivered = { id: 'occ_1', scheduleId: 'brs_morning', sequence: 1, status: 'completed', version: 1, dueAt: '2026-11-25T06:30:00Z', dueLocalDate: '2026-11-25', dueLocalTime: '07:30', timeZone: 'Europe/Berlin', sourceCompleteness: 'complete', runId: null, resultId: 'res_1', createdAt: '', updatedAt: '', startedAt: null, finishedAt: '2026-11-25T06:31:00Z' } as unknown as BriefingOccurrence;
const statusError = (status: number): { readonly status: number } => ({ status });

beforeAll(async () => {
  getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  await resolveComponentResources((url) => Promise.resolve(readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8')));
});

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 5; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
}

async function setup(api: Partial<BriefingApi> = {}) {
  const calendar = { connected: signal(true), calendarsComplete: signal(true), requestState: signal('idle'), error: signal(null), calendars: signal([{ id: 'cal-work', displayName: 'Work', selected: true }, { id: 'cal-family', displayName: 'Family', selected: true }]), load: vi.fn(async () => undefined) };
  const documents = { loading: signal(false), error: signal(null), authRequired: signal(false), permissionDenied: signal(false), documents: signal({ items: [], nextCursor: null }), load: vi.fn(async () => undefined) };
  const agents = { activeAgents: () => [], load: vi.fn(async () => undefined) };
  const fullApi: BriefingApi = {
    capabilities: vi.fn(async () => ({ cadenceKind: 'daily', memoryEnabled: false, toolsEnabled: false }) as never),
    list: vi.fn(async () => ({ items: [morning, evening], nextCursor: null })),
    get: vi.fn(async () => morning), create: vi.fn(async () => morning),
    pause: vi.fn(async () => ({ ...morning, status: 'paused', version: 5 }) as BriefingSchedule),
    resume: vi.fn(async () => ({ ...morning, status: 'active', version: 6 }) as BriefingSchedule),
    deleteSchedule: vi.fn(async () => ({}) as never), requestNow: vi.fn(async () => delivered),
    occurrences: vi.fn(async (id: string) => ({ items: id === 'brs_morning' ? [delivered] : [], nextCursor: null })),
    occurrence: vi.fn(async () => delivered), deleteHistory: vi.fn(async () => ({}) as never), result: vi.fn(async () => ({}) as never), deleteResult: vi.fn(async () => ({}) as never),
    ...api,
  };
  TestBed.configureTestingModule({
    imports: [BriefingListComponent],
    providers: [provideRouter([{ path: '**', component: EmptyRoute }]), { provide: BRIEFING_API, useValue: fullApi }, { provide: AgentStore, useValue: agents }, { provide: CalendarStore, useValue: calendar }, { provide: DocumentsStore, useValue: documents }],
  });
  const router = TestBed.inject(Router);
  await router.navigateByUrl('/briefings');
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show'); const undo = vi.spyOn(toast, 'undo');
  const fixture = TestBed.createComponent(BriefingListComponent);
  document.body.appendChild(fixture.nativeElement);
  await settle(fixture);
  return { fixture, api: fullApi, router, show, undo, store: TestBed.inject(BriefingStore), el: fixture.nativeElement as HTMLElement };
}

function menuItem(label: string): HTMLButtonElement {
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[auraMenuItem], .cdk-menu-item')).find((button) => button.textContent?.trim() === label);
  if (!item) throw new Error(`No menu item "${label}"`);
  return item;
}

describe('BriefingListComponent', () => {
  afterEach(() => { document.body.innerHTML = ''; TestBed.resetTestingModule(); });

  it('shows cards with name, status, time, sources and the last result', async () => {
    const { el } = await setup();
    const cards = Array.from(el.querySelectorAll('.cards > li'));
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Morning briefing');
    expect(cards[0].textContent).toContain('Active');
    expect(cards[0].textContent).toContain('Every day at 07:30');
    expect(cards[0].textContent).toContain('Work and Family calendars · 2 files · your reminders');
    expect(cards[0].textContent).toContain('The last one arrived');
    expect(cards[1].textContent).toContain('Paused');
    expect(cards[1].textContent).toContain('Paused · none until you resume');
    expect(el.querySelector('.cards a')?.getAttribute('href')).toBe('/briefings/brs_morning');
    expect(el.textContent).toContain('2 briefings');
  });

  it('shows the empty state with New briefing', async () => {
    const { el } = await setup({ list: vi.fn(async () => ({ items: [], nextCursor: null })) });
    expect(el.textContent).toContain('Get a morning summary');
    const link = Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.includes('New briefing'));
    expect(link?.getAttribute('href')).toBe('/briefings/new');
  });

  it('shows card skeletons while loading', async () => {
    let release!: () => void;
    const { el, fixture } = await setup({ list: vi.fn(() => new Promise<{ readonly items: ReadonlyArray<BriefingSchedule>; readonly nextCursor: string | null }>((resolve) => { release = () => resolve({ items: [morning], nextCursor: null }); })) });
    expect(el.querySelector('aura-loading-state')).not.toBeNull();
    expect(el.textContent).toContain('Loading your briefings');
    release(); await settle(fixture);
    expect(el.querySelector('aura-loading-state')).toBeNull();
  });

  it('shows the error banner with Refresh, which reloads', async () => {
    let calls = 0;
    const { el, fixture, api } = await setup({ list: vi.fn(async () => { calls += 1; if (calls === 1) throw statusError(503); return { items: [morning], nextCursor: null }; }) });
    expect(el.textContent).toContain('Briefings are temporarily unavailable');
    const refresh = Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Refresh'));
    refresh?.click(); await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(el.textContent).not.toContain('temporarily unavailable');
    expect(el.textContent).toContain('Morning briefing');
  });

  it('shows the session-ended banner on 401 and no permission on 403', async () => {
    const ended = await setup({ list: vi.fn(async () => { throw statusError(401); }) });
    expect(ended.el.textContent).toContain('Your session ended');
    expect(ended.el.textContent).toContain('Nothing was changed.');
    expect(ended.el.textContent).toContain('Sign in again');
    document.body.innerHTML = ''; TestBed.resetTestingModule();
    const forbidden = await setup({ list: vi.fn(async () => { throw statusError(403); }) });
    expect(forbidden.el.querySelector('aura-no-permission')).not.toBeNull();
  });

  it('pauses from the card menu with an Undo toast, and Delete… opens the briefing page with the delete action', async () => {
    const { el, fixture, api, undo, router } = await setup();
    const trigger = el.querySelector<HTMLButtonElement>('button[aria-label="More options for Morning briefing"]');
    expect(trigger).not.toBeNull();
    trigger?.click(); await settle(fixture);
    expect(menuItem('Open')).toBeTruthy();
    expect(() => menuItem('Edit')).toThrow();
    menuItem('Pause').click(); await settle(fixture);
    expect(api.pause).toHaveBeenCalledWith('brs_morning', 4, expect.any(String));
    expect(undo).toHaveBeenCalledWith('Morning briefing paused.', expect.any(Function));
    const onUndo = undo.mock.calls[0][1] as () => void;
    onUndo(); await settle(fixture);
    expect(api.resume).toHaveBeenCalledWith('brs_morning', 5, expect.any(String));

    el.querySelector<HTMLButtonElement>('button[aria-label="More options for Evening wrap-up"]')?.click(); await settle(fixture);
    expect(menuItem('Resume')).toBeTruthy();
    menuItem('Delete…').click(); await settle(fixture);
    expect(router.url).toBe('/briefings/brs_evening?action=delete');
  });

  it('uses the newest started briefing for the last result, not the next scheduled slot, and asks for a small page', async () => {
    const upcoming = { ...delivered, id: 'occ_9', sequence: 9, status: 'scheduled', dueAt: '2099-01-02T06:30:00Z', finishedAt: null, resultId: null } as unknown as BriefingOccurrence;
    const { el, api } = await setup({ occurrences: vi.fn(async (id: string) => ({ items: id === 'brs_morning' ? [upcoming, delivered] : [], nextCursor: null })) });
    const card = el.querySelector('.cards > li') as HTMLElement;
    expect(card.textContent).toContain('The last one arrived');
    expect(card.textContent).not.toContain('coming up');
    expect(api.occurrences).toHaveBeenCalledWith('brs_morning', { limit: 5 });
  });

  it('shows a failed pause next to the list, not as a list failure', async () => {
    const { el, fixture } = await setup({ pause: vi.fn(async () => { throw statusError(409); }) });
    el.querySelector<HTMLButtonElement>('button[aria-label="More options for Morning briefing"]')?.click(); await settle(fixture);
    menuItem('Pause').click(); await settle(fixture);
    expect(el.textContent).toContain("Couldn't pause Morning briefing");
    expect(el.textContent).toContain('It changed somewhere else.');
    expect(el.textContent).not.toContain('Briefings are temporarily unavailable');
    expect(el.querySelectorAll('.cards > li')).toHaveLength(2);
  });

  it('says the outcome is unknown when a pause gets no answer', async () => {
    const { el, fixture } = await setup({ pause: vi.fn(async () => { throw statusError(503); }) });
    el.querySelector<HTMLButtonElement>('button[aria-label="More options for Morning briefing"]')?.click(); await settle(fixture);
    menuItem('Pause').click(); await settle(fixture);
    expect(el.textContent).toContain("We're not sure Morning briefing paused");
    expect(el.textContent).not.toContain('Briefings are temporarily unavailable');
  });
});
