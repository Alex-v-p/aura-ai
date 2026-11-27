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
import { BRIEFING_API, type BriefingApi, type BriefingSchedule } from './briefing-models';
import { BriefingNewFormComponent } from './briefing-new-form.component';
import { BriefingStore } from './briefing-store';
import { deviceTimeZone } from './briefing-format';

vi.mock('@aura/aura/interaction/agents', () => ({ AgentStore: class AgentStore {}, isBuiltInAuraAgent: (profile: { readonly id: string }) => profile.id === 'aura' }));
vi.mock('@aura/aura/integrations/calendar', () => ({ CalendarStore: class CalendarStore {} }));
vi.mock('@aura/aura/knowledge/documents', () => ({ DocumentsStore: class DocumentsStore {}, documentTypeLabel: () => 'PDF', formatDocumentSize: () => '2.4 MB' }));
vi.mock('./briefing-api', () => ({ AuraBriefingApi: class AuraBriefingApi {}, BriefingApiError: class BriefingApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } } }));

@Component({ standalone: true, template: '' })
class EmptyRoute {}

const capability = { executionPolicyRevisionId: 'policy', cadenceKind: 'daily', memoryEnabled: false, toolsEnabled: false } as never;
const created = { id: 'brs_new', version: 1, displayName: 'Morning briefing', status: 'active', cadence: { kind: 'daily', localTime: '07:30', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: ['cal-work'], documentIds: ['doc-1'] }, nextDueAt: null } as unknown as BriefingSchedule;
const profile = (id: string, name: string, revisionId: string, tool: string | undefined) => ({ id, displayName: name, status: 'active', currentRevisionId: revisionId, revisions: [{ revisionId, revision: 6, displayName: name, promptBundleRevisionId: 'p', modelPolicyRevisionId: 'm', toolPolicyRevisionId: tool }] });
const statusError = (status: number): { readonly status: number } => ({ status });

beforeAll(async () => {
  getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  await resolveComponentResources((url) => Promise.resolve(readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8')));
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
  }
});

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 5; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
}

interface Options { readonly api?: Partial<BriefingApi>; readonly calendarConnected?: boolean; readonly documents?: ReadonlyArray<{ id: string; filename: string; status: string }>; readonly nextCursor?: string | null; readonly agents?: ReadonlyArray<ReturnType<typeof profile>> }

async function setup(options: Options = {}) {
  const calendar = { connected: signal(options.calendarConnected ?? true), calendarsComplete: signal(true), requestState: signal('idle'), error: signal(null), calendars: signal([{ id: 'cal-work', displayName: 'Work', selected: true }, { id: 'cal-family', displayName: 'Family', selected: true }]), load: vi.fn(async () => undefined), discoverCalendars: vi.fn(async () => undefined) };
  const page = signal({ items: options.documents ?? [{ id: 'doc-1', filename: 'Rental contract.pdf', mediaType: 'application/pdf', byteCount: 2400000, status: 'ready' }], nextCursor: options.nextCursor ?? null });
  const documents = { loading: signal(false), error: signal(null), authRequired: signal(false), permissionDenied: signal(false), documents: page, load: vi.fn(async () => undefined), loadMore: vi.fn(async () => { page.set({ ...page(), nextCursor: null }); }) };
  const agentList = options.agents ?? [profile('helper', 'Home organiser', 'rev-helper', 'tool'), profile('aura', 'Aura', 'rev-aura', 'tool'), profile('tools', 'Research helper', 'rev-tools', undefined)];
  const agents = { activeAgents: () => agentList, loading: signal(false), load: vi.fn(async () => undefined) };
  const api: BriefingApi = {
    capabilities: vi.fn(async () => capability), list: vi.fn(async () => ({ items: [], nextCursor: null })), get: vi.fn(async () => created),
    create: vi.fn(async () => created), pause: vi.fn(async () => created), resume: vi.fn(async () => created), deleteSchedule: vi.fn(async () => ({}) as never),
    requestNow: vi.fn(async () => ({}) as never), occurrences: vi.fn(async () => ({ items: [], nextCursor: null })), occurrence: vi.fn(async () => ({}) as never),
    deleteHistory: vi.fn(async () => ({}) as never), result: vi.fn(async () => ({}) as never), deleteResult: vi.fn(async () => ({}) as never),
    ...options.api,
  };
  TestBed.configureTestingModule({
    imports: [BriefingNewFormComponent],
    providers: [provideRouter([{ path: '**', component: EmptyRoute }]), { provide: BRIEFING_API, useValue: api }, { provide: AgentStore, useValue: agents }, { provide: CalendarStore, useValue: calendar }, { provide: DocumentsStore, useValue: documents }],
  });
  const router = TestBed.inject(Router);
  await router.navigateByUrl('/briefings/new');
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const store = TestBed.inject(BriefingStore);
  const fixture = TestBed.createComponent(BriefingNewFormComponent);
  document.body.appendChild(fixture.nativeElement);
  await settle(fixture);
  return { fixture, api, store, router, show, documents, el: fixture.nativeElement as HTMLElement };
}

function button(root: ParentNode, label: string): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);
  if (!match) throw new Error(`No button "${label}"`);
  return match;
}
function checkbox(el: HTMLElement, label: string): HTMLInputElement {
  const row = Array.from(el.querySelectorAll('label.check')).find((item) => item.textContent?.includes(label));
  const input = row?.querySelector('input');
  if (!input) throw new Error(`No checkbox "${label}"`);
  return input;
}

describe('BriefingNewFormComponent', () => {
  afterEach(() => { document.body.innerHTML = ''; TestBed.resetTestingModule(); });

  it('starts from the design defaults with the default assistant and the device timezone under Advanced', async () => {
    const { el, store } = await setup();
    expect((el.querySelector('#briefing-display-name') as HTMLInputElement).value).toBe('Morning briefing');
    expect((el.querySelector('#briefing-local-time') as HTMLInputElement).value).toBe('07:30');
    const assistant = el.querySelector('#briefing-agent-revision') as HTMLSelectElement;
    expect(assistant.selectedOptions[0].textContent?.trim()).toBe('Aura (default)');
    expect(Array.from(assistant.options).find((option) => option.textContent?.includes('Research helper'))?.disabled).toBe(true);
    expect(store.draft().timeZone).toBe(deviceTimeZone());
    expect(el.querySelector('details.advanced summary')?.textContent).toContain('Advanced: timezone and assistant version');
    expect(el.textContent).toContain('Assistant version: Aura (default), version 6');
    expect(checkbox(el, 'Your reminders').disabled).toBe(true);
    expect(el.textContent).toContain('First one:');
  });

  it('shows per-field errors and keeps the input', async () => {
    const { el, fixture, api } = await setup();
    const name = el.querySelector('#briefing-display-name') as HTMLInputElement;
    name.value = ''; name.dispatchEvent(new Event('input')); fixture.detectChanges();
    button(el, 'Create briefing').click(); await settle(fixture);
    expect(api.create).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Give this briefing a name.');
    expect(el.textContent).toContain('Pick at least one calendar.');
    expect(el.textContent).toContain('Pick at least one ready file.');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(name);
  });

  it('creates the briefing, shows the toast and opens the briefing page', async () => {
    const { el, fixture, api, show, router } = await setup();
    checkbox(el, 'Work').click(); checkbox(el, 'Rental contract.pdf').click(); fixture.detectChanges();
    button(el, 'Create briefing').click(); await settle(fixture);
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Morning briefing', cadence: expect.objectContaining({ localTime: '07:30' }), agentRevisionId: 'rev-aura', sources: { includeReminders: true, calendarIds: ['cal-work'], documentIds: ['doc-1'] } }), expect.any(String));
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Briefing scheduled for 07:30.' }));
    expect(router.url).toBe('/briefings/brs_new');
  });

  it('shows Creating… while saving', async () => {
    let release!: () => void;
    const { el, fixture } = await setup({ api: { create: vi.fn(() => new Promise<BriefingSchedule>((resolve) => { release = () => resolve(created); })) } });
    checkbox(el, 'Work').click(); checkbox(el, 'Rental contract.pdf').click(); fixture.detectChanges();
    button(el, 'Create briefing').click(); await settle(fixture);
    expect(button(el, 'Creating…').disabled).toBe(true);
    release(); await settle(fixture);
  });

  it('keeps the draft on the page when the session ends', async () => {
    const { el, fixture, store } = await setup({ api: { create: vi.fn(async () => { throw statusError(401); }) } });
    const name = el.querySelector('#briefing-display-name') as HTMLInputElement;
    name.value = 'Work day preview'; name.dispatchEvent(new Event('input'));
    checkbox(el, 'Work').click(); checkbox(el, 'Rental contract.pdf').click(); fixture.detectChanges();
    button(el, 'Create briefing').click(); await settle(fixture);
    expect(el.textContent).toContain('Your session ended');
    expect(el.textContent).toContain('Your draft is kept on this page.');
    expect(store.draft().displayName).toBe('Work day preview');
    expect(store.draft().calendarIds).toEqual(['cal-work']);
  });

  it('shows the capability banner when briefings are unavailable', async () => {
    const { el } = await setup({ api: { capabilities: vi.fn(async () => { throw statusError(503); }) } });
    expect(el.textContent).toContain("Briefings aren't available right now");
    expect(button(el, 'Create briefing').disabled).toBe(true);
  });

  it('offers Connect a calendar and Review file access when nothing can be picked', async () => {
    const { el } = await setup({ calendarConnected: false, documents: [] });
    const links = Array.from(el.querySelectorAll('a'));
    expect(links.find((a) => a.textContent?.includes('Connect a calendar'))?.getAttribute('href')).toBe('/integrations/calendar');
    expect(links.find((a) => a.textContent?.includes('Review file access'))?.getAttribute('href')).toBe('/documents');
  });

  it('loads more files before creation is allowed', async () => {
    const { el, fixture, documents } = await setup({ nextCursor: 'next' });
    expect(button(el, 'Create briefing').disabled).toBe(true);
    const more = Array.from(el.querySelectorAll('aura-load-more button'))[0] as HTMLButtonElement;
    more.click(); await settle(fixture);
    expect(documents.loadMore).toHaveBeenCalledOnce();
    expect(button(el, 'Create briefing').disabled).toBe(false);
  });

  it('says when no assistant can write briefings', async () => {
    const { el } = await setup({ agents: [profile('tools', 'Research helper', 'rev-tools', undefined)] });
    expect(el.textContent).toContain('None of your assistants can write briefings yet.');
    expect(Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.includes('Create an assistant'))?.getAttribute('href')).toBe('/agents');
  });

  it('confirms before discarding a changed draft, then toasts and returns to the list', async () => {
    const { el, fixture, show, router, store } = await setup();
    button(el, 'Discard draft').click(); await settle(fixture);
    expect(router.url).toBe('/briefings');
    await router.navigateByUrl('/briefings/new'); await settle(fixture);
    checkbox(el, 'Work').click(); fixture.detectChanges();
    button(el, 'Discard draft').click(); await settle(fixture);
    const dialog = document.querySelector('dialog[open]') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Discard this briefing?');
    button(dialog, 'Keep draft').click(); await settle(fixture);
    expect(store.draft().calendarIds).toEqual(['cal-work']);
    button(el, 'Discard draft').click(); await settle(fixture);
    button(document.querySelector('dialog[open]') as HTMLDialogElement, 'Discard draft').click(); await settle(fixture);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Draft discarded.' }));
    expect(store.draft().calendarIds).toEqual([]);
    expect(router.url).toBe('/briefings');
  });
});
