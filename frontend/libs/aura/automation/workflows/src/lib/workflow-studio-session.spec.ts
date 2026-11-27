import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, RouterLink } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ButtonComponent, PageComponent, PageHeaderComponent, StatePanelComponent } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowInstance } from '@aura/aura-api-client';
import { WORKFLOW_STUDIO_API, type WorkflowStudioApi } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WorkflowStudioComponent } from './workflow-studio.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

const statusError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
const deferred = <T>() => { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; };

function fakeApi(patch: Partial<WorkflowStudioApi> = {}) {
  const stop = vi.fn();
  const api = {
    establishSession: vi.fn(async () => undefined),
    listAgents: vi.fn(async () => ({ items: [] })),
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    stream: vi.fn(() => stop),
    getInstance: vi.fn(),
    ...patch,
  } as unknown as WorkflowStudioApi & { readonly stream: ReturnType<typeof vi.fn>; readonly list: ReturnType<typeof vi.fn> };
  return { api, stop };
}

function configure(api: WorkflowStudioApi): void {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'workflows', component: WorkflowStudioComponent }]), { provide: WORKFLOW_STUDIO_API, useValue: api }] });
  // The list, editor and run view are covered by their own specs; render the host frame only.
  TestBed.overrideComponent(WorkflowStudioComponent, { set: { imports: [RouterLink, ButtonComponent, StatePanelComponent, PageComponent, PageHeaderComponent], schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
}

async function openStudio() {
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/workflows', WorkflowStudioComponent);
  harness.detectChanges();
  await harness.fixture.whenStable();
  return harness;
}

describe('Workflow studio live-update lifecycle', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('starts live updates when the page opens', async () => {
    const { api } = fakeApi();
    configure(api);
    await openStudio();
    expect(api.stream).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(WorkflowStore).connectionState()).toBe('connecting');
  });

  it('keeps live updates running when the page opens after an earlier session reset', async () => {
    const { api, stop } = fakeApi();
    configure(api);
    TestBed.inject(WorkflowStore).resetSessionState();
    await openStudio();
    expect(api.stream).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect(TestBed.inject(WorkflowStore).connectionState()).toBe('connecting');
  });

  it('stops live updates on a session reset after the page opened', async () => {
    const { api, stop } = fakeApi();
    configure(api);
    const harness = await openStudio();
    TestBed.inject(WorkflowStore).resetSessionState();
    harness.detectChanges();
    expect(stop).toHaveBeenCalled();
    expect(TestBed.inject(WorkflowStore).connectionState()).toBe('paused');
  });

  it('shows no access after a 403 and restarts live updates after Check again', async () => {
    const { api } = fakeApi();
    configure(api);
    const harness = await openStudio();
    const store = TestBed.inject(WorkflowStore);
    api.list.mockRejectedValueOnce(statusError(403));
    await store.load();
    harness.detectChanges();
    const el = harness.routeNativeElement as HTMLElement;
    expect(el.textContent).toContain("You don't have access to workflows");
    expect(store.connectionState()).toBe('paused');
    const streamsBefore = api.stream.mock.calls.length;
    (Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Check again')) as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    await vi.waitFor(() => expect(api.stream.mock.calls.length).toBe(streamsBefore + 1));
    harness.detectChanges();
    expect(store.errorStatus()).toBeNull();
    expect(el.textContent).not.toContain("You don't have access to workflows");
  });
});

describe('WorkflowStore assistants and run peeks', () => {
  afterEach(() => TestBed.resetTestingModule());
  const storeWith = (patch: Partial<WorkflowStudioApi>) => { TestBed.configureTestingModule({ providers: [{ provide: WORKFLOW_STUDIO_API, useValue: fakeApi(patch).api }] }); return TestBed.inject(WorkflowStore); };

  it('flags assistants as loading, then loaded', async () => {
    const pending = deferred<{ items: [] }>();
    const store = storeWith({ listAgents: () => pending.promise });
    const load = store.loadAgents();
    await vi.waitFor(() => expect(store.agentsLoading()).toBe(true));
    pending.resolve({ items: [] });
    await load;
    expect(store.agentsLoading()).toBe(false);
    expect(store.agentsFailed()).toBe(false);
  });

  it('keeps an assistant-list failure local to the picker', async () => {
    const store = storeWith({ listAgents: async () => { throw statusError(503); } });
    await store.loadAgents();
    expect(store.agentsFailed()).toBe(true);
    expect(store.agentsLoading()).toBe(false);
    expect(store.status()).toBe('idle');
    expect(store.errorStatus()).toBeNull();
    expect(store.notice()).toBeNull();
  });

  it('still ends the session when the assistant list answers 401', async () => {
    const store = storeWith({ listAgents: async () => { throw statusError(401); } });
    await store.loadAgents();
    expect(store.errorStatus()).toBe(401);
    expect(store.agentsLoading()).toBe(false);
    expect(store.agentsFailed()).toBe(false);
  });

  it('drops a run peek that resolves after the session was reset', async () => {
    const pending = deferred<WorkflowInstance>();
    const store = storeWith({ getInstance: () => pending.promise });
    const peek = store.peekInstance('workflow-1', 'run-1');
    store.resetSessionState();
    pending.resolve({ id: 'run-1' } as WorkflowInstance);
    await expect(peek).resolves.toBeNull();
  });

  it('returns a run peek from the same session without selecting it', async () => {
    const run = { id: 'run-1' } as WorkflowInstance;
    const store = storeWith({ getInstance: async () => run });
    await expect(store.peekInstance('workflow-1', 'run-1')).resolves.toBe(run);
    expect(store.selectedInstance()).toBeNull();
  });
});
