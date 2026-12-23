import { Component, EventEmitter, Input, Output } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryDetail, MemoryPage, MemoryScope, MemorySummary } from '@aura/aura-api-client';
import { AGENT_API, type AgentApi } from '@aura/aura/interaction/agents';
import { AuraToastService } from '@aura/shared/ui';
import { MemoryAddDialogComponent } from './memory-add-dialog.component';
import { MemoryDetailComponent } from './memory-detail.component';
import { MEMORY_API, type MemoryApi, type MemoryFilters } from './memory-models';
import { MemoryStore } from './memory-store';
import { MemoryPageComponent } from './memory-saved-page.component';
import { fakeMemory, fakeMemoryDetail, fakeSavedBulkApi } from './memory-saved-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({ selector: 'aura-memory-detail', standalone: true, template: '<p class="stub-detail">{{ memoryId }} {{ action }} {{ scope?.type }}</p>' })
class StubDetailComponent {
  @Input() memoryId = '';
  @Input() scope?: MemoryScope;
  @Input() action: string | null = null;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly changed = new EventEmitter<void>();
  @Output() readonly navigate = new EventEmitter<{ id: string; scope?: MemoryScope }>();
}

@Component({ selector: 'aura-memory-add-dialog', standalone: true, template: '@if (open) { <p class="stub-add">Add open</p> }' })
class StubAddComponent {
  @Input() open = false;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly created = new EventEmitter<{ id: string; scope: MemoryScope }>();
}

const trains = fakeMemory('m-trains', 'Prefers trains over short flights', { pinned: true });
const rental = fakeMemory('m-rental', 'Rental contract ends in August', { scope: { type: 'agent', agentProfileId: 'home' } });

/** Search status as Core returns it: no generation at all means memory isn't set up. */
function reindexStatus(configured: boolean) {
  const generation = configured ? { id: 'g1' } : null;
  return { phase: 'idle', activeGeneration: generation, replacementGeneration: null, processedRevisionCount: 0, totalRevisionCount: 0, startedAt: null, updatedAt: null, completedAt: null, retryable: false };
}

/** A list page as Core answers it: `pinned` true/false narrows to pinned or unpinned memories. */
function pageOf(items: ReadonlyArray<MemorySummary>, filters?: MemoryFilters): MemoryPage {
  return { items: items.filter((item) => typeof filters?.pinned !== 'boolean' || item.pinned === filters.pinned), nextCursor: null };
}

/** List calls for the main (not only-pinned) list, whether or not the store loads Pinned separately. */
function mainListCalls(api: { readonly listMemories: unknown }): number {
  const calls = (api.listMemories as { readonly mock: { readonly calls: ReadonlyArray<ReadonlyArray<unknown>> } }).mock.calls;
  return calls.filter((call) => (call[1] as MemoryFilters | undefined)?.pinned !== true).length;
}

function fakeApi(overrides: Partial<MemoryApi> = {}) {
  return {
    listMemories: vi.fn(async (_cursor?: string, filters?: MemoryFilters): Promise<MemoryPage> => pageOf([trains, rental], filters)),
    listCandidates: vi.fn(async () => ({ items: [], nextCursor: null })),
    getModelConfiguration: vi.fn(async () => ({ version: 1 })),
    getReindexStatus: vi.fn(async () => reindexStatus(true)),
    getMemory: vi.fn(async (id: string) => fakeMemoryDetail(id === rental.id ? rental : trains)),
    updatePin: vi.fn(async (_id: string, pinned: boolean) => fakeMemoryDetail({ ...trains, pinned, version: 2 })),
    ...overrides,
  };
}

async function render(url: string, api = fakeApi()) {
  const agentApi = { listAgents: async () => [{ id: 'home' }], getAgent: async () => ({ id: 'home', displayName: 'Home helper', status: 'active', version: 1, revisions: [] }) } as unknown as AgentApi;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'memory', component: MemoryPageComponent }, { path: 'memory/:id', component: MemoryPageComponent }]),
      { provide: MEMORY_API, useValue: api },
      { provide: AGENT_API, useValue: agentApi },
    ],
  });
  TestBed.overrideComponent(MemoryPageComponent, { remove: { imports: [MemoryDetailComponent, MemoryAddDialogComponent] }, add: { imports: [StubDetailComponent, StubAddComponent] } });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(url, MemoryPageComponent);
  await settle(harness);
  return { harness, page, api, el: harness.routeNativeElement as HTMLElement, router: TestBed.inject(Router) };
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  for (let i = 0; i < 4; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); harness.detectChanges(); }
  await harness.fixture.whenStable();
}

/** The page API on top of the in-memory Core from the testing helpers, so lists reload with real changes. */
function bulkApi(core: ReturnType<typeof fakeSavedBulkApi>) {
  return fakeApi({
    listMemories: vi.fn(core.listMemories), getMemory: vi.fn(core.getMemory), updatePin: vi.fn(core.updatePin),
    updateStatus: vi.fn(core.updateStatus), purge: vi.fn(core.purge),
  });
}

function checkbox(el: HTMLElement, text: string): HTMLInputElement | null {
  const label = Array.from(el.querySelectorAll('aura-memory-saved-row label')).find((item) => item.textContent?.includes(`Select "${text}`));
  return label?.querySelector('input') ?? null;
}

function selectAll(el: HTMLElement): HTMLInputElement | null {
  return el.querySelector<HTMLInputElement>('aura-memory-saved-list .select-all input');
}

function bar(el: HTMLElement): HTMLElement | null { return el.querySelector('aura-memory-saved-bulk-bar [role="group"]'); }

function barButton(el: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(el.querySelectorAll<HTMLButtonElement>('aura-memory-saved-bulk-bar [role="group"] button')).find((item) => item.textContent?.trim() === text);
}

describe('MemoryPageComponent (Saved)', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('renders the hub header, the chip row and rows under Status: Active', async () => {
    const { el, api } = await render('/memory');
    expect(el.querySelector('h1')?.textContent).toContain('Assistants');
    expect(el.textContent).toContain('Add memory');
    expect(el.querySelector('nav[aria-label="Memory"]')).not.toBeNull();
    expect(el.textContent).toContain('Prefers trains over short flights');
    expect(el.textContent).toContain('Home helper');
    expect(el.textContent).toContain('1 pinned · 1 other memory');
    expect(el.textContent).toContain('Status: Active');
    expect(api.listMemories).toHaveBeenCalledWith(undefined, expect.objectContaining({ status: 'active', scopeType: 'all' }));
  });

  it('says nothing is saved yet with Add memory when the list is empty', async () => {
    const { el } = await render('/memory', fakeApi({ listMemories: vi.fn(async () => ({ items: [], nextCursor: null })) }));
    expect(el.textContent).toContain("Aura hasn't saved anything yet");
    expect(el.textContent).not.toContain('Let Aura remember what matters');
  });

  it('shows the first-use banner when memory is not set up', async () => {
    const { el } = await render('/memory', fakeApi({ listMemories: vi.fn(async () => ({ items: [], nextCursor: null })), getReindexStatus: vi.fn(async () => reindexStatus(false)) }));
    expect(el.textContent).toContain('Let Aura remember what matters');
    expect(el.querySelector('.first-use a[href="/memory/settings"]')?.textContent).toContain('Turn on memory');
  });

  it('reads setup from the search status, never the model configuration that answers 404 before setup', async () => {
    const api = fakeApi({ getReindexStatus: vi.fn(async () => reindexStatus(false)) });
    const { el } = await render('/memory', api);
    expect(api.getReindexStatus).toHaveBeenCalled();
    expect(api.getModelConfiguration).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Automatic memory is off.');
  });

  it('shows no setup prompt when a search generation exists', async () => {
    const { el } = await render('/memory', fakeApi());
    expect(el.textContent).not.toContain('Automatic memory is off.');
    expect(el.textContent).not.toContain('Let Aura remember what matters');
  });

  it('keeps the slim setup line once a memory exists without setup', async () => {
    const { el } = await render('/memory', fakeApi({ getReindexStatus: vi.fn(async () => reindexStatus(false)) }));
    expect(el.textContent).toContain('Automatic memory is off.');
    expect(el.textContent).not.toContain('Let Aura remember what matters');
  });

  it('shows the load error with Try again and reloads', async () => {
    const listMemories = vi.fn(async (): Promise<MemoryPage> => { throw { status: 500 }; });
    const { el, harness, api } = await render('/memory', fakeApi({ listMemories }));
    expect(el.textContent).toContain("We couldn't load your memories");
    listMemories.mockImplementation(async (_cursor?: string, filters?: MemoryFilters) => pageOf([trains], filters));
    (Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    await settle(harness);
    expect(mainListCalls(api)).toBe(2);
    expect(el.textContent).toContain('Prefers trains over short flights');
  });

  it('shows the session ended card on 401 and hides Add memory', async () => {
    const { el } = await render('/memory', fakeApi({ listMemories: vi.fn(async (): Promise<MemoryPage> => { throw { status: 401 }; }) }));
    expect(el.textContent).toContain('Your session ended');
    expect(el.textContent).toContain('Sign in again');
    expect(el.textContent).not.toContain('Add memory');
  });

  it('names the action without a retry when the list is refused (403)', async () => {
    const { el } = await render('/memory', fakeApi({ listMemories: vi.fn(async (): Promise<MemoryPage> => { throw { status: 403 }; }) }));
    expect(el.textContent).toContain("You can't see these memories");
    expect(el.textContent).not.toContain('Try again');
  });

  it('reloads with a new status and keeps it in the URL', async () => {
    const { page, harness, api, router } = await render('/memory');
    page.setStatus('disabled');
    await settle(harness);
    expect(api.listMemories).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ status: 'disabled' }));
    expect(router.url).toBe('/memory?status=disabled');
  });

  it('debounces search', async () => {
    const { page, api, harness, router } = await render('/memory');
    page.onSearch('tr');
    page.onSearch('train');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(mainListCalls(api)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await settle(harness);
    expect(mainListCalls(api)).toBe(2);
    expect(api.listMemories).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ q: 'train' }));
    expect(router.url).toBe('/memory?q=train');
  });

  it('pins from the row menu with an Undo toast', async () => {
    const { page, harness, api } = await render('/memory');
    page.onRowAction(trains, 'unpin');
    await settle(harness);
    expect(api.updatePin).toHaveBeenCalledWith('m-trains', false, 1, { type: 'user' });
    const toast = TestBed.inject(AuraToastService).toasts().at(-1);
    expect(toast?.message).toBe('Unpinned "Prefers trains over short flights".');
    expect(toast?.actionLabel).toBe('Undo');
  });

  it('opens the detail drawer with the scope and action from a row menu, and closes back to the list', async () => {
    const { page, harness, router } = await render('/memory?q=rent');
    page.onRowAction(rental, 'correct');
    await settle(harness);
    // The action is handed to the detail once and then removed from the URL.
    expect(router.url).toBe('/memory/m-rental?scopeType=agent&agentProfileId=home&q=rent');
    const next = harness.routeDebugElement?.componentInstance as MemoryPageComponent;
    const stub = document.querySelector('.stub-detail');
    expect(stub?.textContent).toContain('m-rental correct agent');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Memory');
    next.closeDetail();
    await settle(harness);
    expect(router.url).toBe('/memory?q=rent');
  });

  it('keeps deep links working: scope and action from the URL', async () => {
    const { router } = await render('/memory/m-trains?scopeType=user&action=archive');
    expect(document.querySelector('.stub-detail')?.textContent).toContain('m-trains archive user');
    expect(router.url).toBe('/memory/m-trains?scopeType=user');
  });

  it('drops a handled action when another memory is shown, so coming back does not repeat it', async () => {
    const { harness, router } = await render('/memory/m-trains?scopeType=user&action=archive');
    expect(document.querySelector('.stub-detail')?.textContent).toContain('m-trains archive user');
    await router.navigateByUrl('/memory/m-rental?scopeType=agent&agentProfileId=home');
    await settle(harness);
    await router.navigateByUrl('/memory/m-trains?scopeType=user');
    await settle(harness);
    expect(document.querySelector('.stub-detail')?.textContent?.trim()).toBe('m-trains  user');
  });

  it('offers Sign in again as a link back to this page', async () => {
    const { el } = await render('/memory', fakeApi({ listMemories: vi.fn(async (): Promise<MemoryPage> => { throw { status: 401 }; }) }));
    const link = Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.includes('Sign in again'));
    expect(link?.getAttribute('href')).toMatch(/^\/api\/v1\/auth\/login\?return_to=/);
  });

  it('never hands Pin to the detail from a link', async () => {
    await render('/memory/m-trains?action=pin');
    expect(document.querySelector('.stub-detail')?.textContent?.trim()).toBe('m-trains  user');
  });

  it('mounts the detail only after the first list load and takes the scope from the row', async () => {
    const waiting: Array<() => void> = [];
    const finish = () => { for (const resolve of waiting.splice(0)) resolve(); };
    const listMemories = vi.fn((_cursor?: string, filters?: MemoryFilters) => new Promise<MemoryPage>((resolve) => { waiting.push(() => resolve(pageOf([trains, rental], filters))); }));
    const agentApi = { listAgents: async () => [], getAgent: async () => ({}) } as unknown as AgentApi;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'memory', component: MemoryPageComponent }, { path: 'memory/:id', component: MemoryPageComponent }]),
        { provide: MEMORY_API, useValue: fakeApi({ listMemories }) },
        { provide: AGENT_API, useValue: agentApi },
      ],
    });
    TestBed.overrideComponent(MemoryPageComponent, { remove: { imports: [MemoryDetailComponent, MemoryAddDialogComponent] }, add: { imports: [StubDetailComponent, StubAddComponent] } });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/memory/m-rental', MemoryPageComponent);
    await settle(harness);
    expect(document.querySelector('.stub-detail')).toBeNull();
    finish();
    await settle(harness);
    expect(document.querySelector('.stub-detail')?.textContent).toContain('m-rental  agent');
  });

  it('keeps the page when a refused request is not the list', async () => {
    const { page, harness, el } = await render('/memory');
    TestBed.inject(MemoryStore).reportAuthFailure({ status: 403 });
    await settle(harness);
    expect(el.textContent).not.toContain("You can't see these memories");
    expect(page.forbidden()).toBe(false);
  });

  it('explains a refused or signed-out pin', async () => {
    const updatePin = vi.fn(async (): Promise<never> => { throw { status: 403 }; });
    const { page, harness } = await render('/memory', fakeApi({ updatePin }));
    page.onRowAction(trains, 'unpin');
    await settle(harness);
    const toasts = TestBed.inject(AuraToastService);
    expect(toasts.toasts().at(-1)?.message).toBe("You don't have permission to unpin this memory.");
    updatePin.mockImplementation(async () => { throw { status: 401 }; });
    page.onRowAction(trains, 'unpin');
    await settle(harness);
    expect(toasts.toasts().at(-1)?.message).toContain("your change wasn't saved");
    expect(page.signedOut()).toBe(true);
  });

  it('shows Pinned memories first under their own heading, then Other memories', async () => {
    const { el } = await render('/memory');
    const headings = Array.from(el.querySelectorAll('aura-memory-saved-list h2')).map((h) => h.textContent?.replace(/\s+/g, ' ').trim());
    expect(headings[0]).toContain('Pinned');
    expect(headings[0]).toContain('1');
    expect(headings[1]).toBe('Other memories');
    const lists = el.querySelectorAll('aura-memory-saved-list ul');
    expect(lists).toHaveLength(2);
    expect(lists[0].textContent).toContain('Prefers trains over short flights');
    expect(lists[1].textContent).toContain('Rental contract ends in August');
  });

  it('shows one list without headings when nothing is pinned', async () => {
    const { el } = await render('/memory', fakeApi({ listMemories: vi.fn(async (_cursor?: string, filters?: MemoryFilters) => pageOf([rental], filters)) }));
    expect(el.querySelectorAll('aura-memory-saved-list h2')).toHaveLength(0);
    expect(el.querySelectorAll('aura-memory-saved-list ul')).toHaveLength(1);
    expect(el.textContent).toContain('1 memory');
  });

  it('selects rows, offers Unpin only when all are pinned, and turns several off', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    const { el, harness } = await render('/memory', bulkApi(core));
    checkbox(el, 'Prefers trains')?.click();
    await settle(harness);
    expect(bar(el)?.textContent).toContain('1 selected');
    expect(barButton(el, 'Unpin')).toBeDefined();
    expect(barButton(el, 'Pin')).toBeUndefined();
    expect(selectAll(el)?.indeterminate).toBe(true);
    checkbox(el, 'Rental contract')?.click();
    await settle(harness);
    expect(bar(el)?.textContent).toContain('2 selected');
    expect(barButton(el, 'Pin')).toBeDefined();
    expect(barButton(el, 'Unpin')).toBeUndefined();
    expect(selectAll(el)?.checked).toBe(true);
    barButton(el, 'Turn off')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.map((call) => [call.op, call.id, call.version, call.value])).toEqual([['status', 'm-trains', 1, 'disabled'], ['status', 'm-rental', 1, 'disabled']]);
    expect(el.textContent).toContain('Turned off 2 memories.');
    expect(bar(el)).toBeNull();
    // The list reloaded: both are off now, so Active shows nothing.
    expect(el.textContent).toContain("Aura hasn't saved anything yet");
  });

  it('skips memories that are already pinned and says so', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    const { el, harness } = await render('/memory', bulkApi(core));
    selectAll(el)?.click();
    await settle(harness);
    barButton(el, 'Pin')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.map((call) => call.id)).toEqual(['m-rental']);
    // The one already pinned is not counted as a failure.
    expect(el.textContent).toContain('Pinned 1 memory.');
    expect(el.textContent).toContain('1 was already pinned.');
    expect(el.textContent).not.toContain('1 of 2');
    expect(el.querySelector('aura-memory-saved-bulk-outcome .status-success')).not.toBeNull();
  });

  it('asks before forgetting, then forgets the selected memories for good', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    const { el, harness } = await render('/memory', bulkApi(core));
    selectAll(el)?.click();
    await settle(harness);
    barButton(el, 'Forget…')?.click();
    await settle(harness);
    const dialog = el.querySelector('aura-memory-saved-forget-dialog dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('Forget 2 memories?');
    expect(dialog.textContent).toContain("You can't undo this.");
    expect(core.calls).toHaveLength(0);
    Array.from(dialog.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Forget 2 memories')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.map((call) => [call.op, call.id, call.value])).toEqual([['purge', 'm-trains', 'PURGE MEMORY'], ['purge', 'm-rental', 'PURGE MEMORY']]);
    expect(el.textContent).toContain('Forgot 2 memories.');
    expect(core.memories).toHaveLength(0);
    // The Forget… button is gone; focus lands on the result, not on the page body.
    expect(document.activeElement?.closest('aura-memory-saved-bulk-outcome')).not.toBeNull();
  });

  it('lists a refused memory (403) and changes the rest, without leaving the page', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    core.failures.set('m-trains', 403);
    const { el, harness, page } = await render('/memory', bulkApi(core));
    selectAll(el)?.click();
    await settle(harness);
    barButton(el, 'Turn off')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.map((call) => call.id)).toEqual(['m-trains', 'm-rental']);
    expect(el.textContent).toContain('Turned off 1 of 2');
    expect(el.textContent).toContain("You can't change this one");
    expect(page.forbidden()).toBe(false);
    expect(page.signedOut()).toBe(false);
    expect(Array.from(el.querySelectorAll('aura-memory-saved-bulk-outcome button')).some((item) => item.textContent?.trim() === 'Try again')).toBe(true);
  });

  it('patches the memory open in the drawer after a bulk pin, without reloading it', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    const api = bulkApi(core);
    const { el, harness } = await render('/memory/m-rental?scopeType=agent&agentProfileId=home', api);
    const store = TestBed.inject(MemoryStore);
    await store.loadDetail('m-rental', { type: 'agent', agentProfileId: 'home' });
    expect(api.getMemory).toHaveBeenCalledTimes(1);
    checkbox(el, 'Rental contract')?.click();
    await settle(harness);
    barButton(el, 'Pin')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.map((call) => [call.op, call.id])).toEqual([['pin', 'm-rental']]);
    expect(api.getMemory).toHaveBeenCalledTimes(1);
    expect(store.detailLoading()).toBe(false);
    expect(store.selected()).toMatchObject({ id: 'm-rental', pinned: true, version: 2 });
  });

  it('keeps an edit being saved in the drawer successful when a bulk pin finishes meanwhile', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    let finishSave: () => void = () => undefined;
    const correctMemory = vi.fn((_id: string, _scope: MemoryScope, input: { readonly content: string }) => new Promise<MemoryDetail>((resolve) => {
      finishSave = () => resolve(fakeMemoryDetail({ ...rental, pinned: true, version: 3, currentRevision: { ...rental.currentRevision, content: input.content } }));
    }));
    const api = { ...bulkApi(core), correctMemory };
    const { el, harness } = await render('/memory/m-rental?scopeType=agent&agentProfileId=home', api);
    const store = TestBed.inject(MemoryStore);
    await store.loadDetail('m-rental', { type: 'agent', agentProfileId: 'home' });
    const saving = store.correct('m-rental', { content: 'Rental contract ends in September', reason: 'Edited by you', expectedVersion: 1 });
    expect(store.saving()).toBe(true);
    checkbox(el, 'Rental contract')?.click();
    await settle(harness);
    barButton(el, 'Pin')?.click();
    await settle(harness);
    await settle(harness);
    expect(store.selected()).toMatchObject({ id: 'm-rental', pinned: true, version: 2 });
    finishSave();
    expect(await saving).toBe(true);
    expect(store.selected()).toMatchObject({ pinned: true, version: 3, currentRevision: expect.objectContaining({ content: 'Rental contract ends in September' }) });
    expect(api.getMemory).toHaveBeenCalledTimes(1);
  });

  it('turns off instead from the forget dialog', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    const { el, harness } = await render('/memory', bulkApi(core));
    checkbox(el, 'Rental contract')?.click();
    await settle(harness);
    barButton(el, 'Forget…')?.click();
    await settle(harness);
    const dialog = el.querySelector('aura-memory-saved-forget-dialog dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Forget 1 memory?');
    Array.from(dialog.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Turn off instead')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.map((call) => [call.op, call.id])).toEqual([['status', 'm-rental']]);
    expect(el.textContent).toContain('Turned off 1 memory.');
  });

  it('lists a failed memory and retries it with its fresh version', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    core.failures.set('m-rental', 409);
    const { el, harness } = await render('/memory', bulkApi(core));
    selectAll(el)?.click();
    await settle(harness);
    barButton(el, 'Turn off')?.click();
    await settle(harness);
    await settle(harness);
    expect(el.textContent).toContain('Turned off 1 of 2');
    expect(el.textContent).toContain("1 memory couldn't be turned off and is still selected.");
    expect(el.textContent).toContain('It changed somewhere else');
    expect(bar(el)?.textContent).toContain('1 selected');
    core.failures.clear();
    core.memories = core.memories.map((item) => (item.id === 'm-rental' ? { ...item, version: 5 } : item));
    Array.from(el.querySelectorAll<HTMLButtonElement>('aura-memory-saved-bulk-outcome button')).find((item) => item.textContent?.trim() === 'Try again')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls.at(-1)).toMatchObject({ op: 'status', id: 'm-rental', version: 5 });
    expect(el.textContent).toContain('Turned off 1 memory.');
  });

  it('stops on a signed-out session and shows the session card', async () => {
    const core = fakeSavedBulkApi([trains, rental]);
    core.failures.set('m-trains', 401);
    const { el, harness, page } = await render('/memory', bulkApi(core));
    selectAll(el)?.click();
    await settle(harness);
    barButton(el, 'Turn off')?.click();
    await settle(harness);
    await settle(harness);
    expect(core.calls).toHaveLength(1);
    expect(TestBed.inject(AuraToastService).toasts().at(-1)?.message).toContain("the rest weren't changed");
    expect(page.signedOut()).toBe(true);
    expect(el.textContent).toContain('Your session ended');
    expect(page.bulk.selection().size).toBe(0);
  });

  it('clears the selection when the filters change', async () => {
    const { el, harness, page } = await render('/memory');
    checkbox(el, 'Rental contract')?.click();
    await settle(harness);
    expect(page.bulk.selection().size).toBe(1);
    page.setStatus('all');
    await settle(harness);
    expect(page.bulk.selection().size).toBe(0);
    expect(bar(el)).toBeNull();
  });

  it('opens the add dialog and goes to the new memory after it is created', async () => {
    const { page, harness, router, el } = await render('/memory');
    page.openAdd();
    await settle(harness);
    expect(el.querySelector('.stub-add')).not.toBeNull();
    page.onCreated({ id: 'm-new', scope: { type: 'user' } });
    await settle(harness);
    expect(router.url).toBe('/memory/m-new?scopeType=user');
  });
});
