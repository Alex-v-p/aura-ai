import { Component, EventEmitter, Input, Output } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryPage, MemoryScope } from '@aura/aura-api-client';
import { AGENT_API, type AgentApi } from '@aura/aura/interaction/agents';
import { AuraToastService } from '@aura/shared/ui';
import { MemoryAddDialogComponent } from './memory-add-dialog.component';
import { MemoryDetailComponent } from './memory-detail.component';
import { MEMORY_API, type MemoryApi } from './memory-models';
import { MemoryStore } from './memory-store';
import { MemoryPageComponent } from './memory-saved-page.component';
import { fakeMemory, fakeMemoryDetail } from './memory-saved-testing';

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

function fakeApi(overrides: Partial<MemoryApi> = {}) {
  return {
    listMemories: vi.fn(async (): Promise<MemoryPage> => ({ items: [trains, rental], nextCursor: null })),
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

describe('MemoryPageComponent (Saved)', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('renders the hub header, the chip row and rows under Status: Active', async () => {
    const { el, api } = await render('/memory');
    expect(el.querySelector('h1')?.textContent).toContain('Assistants');
    expect(el.textContent).toContain('Add memory');
    expect(el.querySelector('nav[aria-label="Memory"]')).not.toBeNull();
    expect(el.textContent).toContain('Prefers trains over short flights');
    expect(el.textContent).toContain('Home helper');
    expect(el.textContent).toContain('2 memories');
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
    listMemories.mockImplementation(async () => ({ items: [trains], nextCursor: null }));
    (Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    await settle(harness);
    expect(api.listMemories).toHaveBeenCalledTimes(2);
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
    expect(api.listMemories).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await settle(harness);
    expect(api.listMemories).toHaveBeenCalledTimes(2);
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
    let finish: (page: MemoryPage) => void = () => undefined;
    const listMemories = vi.fn(() => new Promise<MemoryPage>((resolve) => { finish = resolve; }));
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
    finish({ items: [trains, rental], nextCursor: null });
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
