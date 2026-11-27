import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type {
  ActiveResearchDetail, CreateResearchRequest, DeletedResearchTombstone, GeneratedArtifactDetail, GeneratedArtifactPreview, ResearchAdmission, ResearchBudget, ResearchDetail, ResearchSummary,
} from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStore } from './research-store';

const budget: ResearchBudget = { wallTimeSeconds: 90, fetchedSources: 6, searchRequests: 6, browserPages: 0, modelCalls: 1 };
const request: CreateResearchRequest = { question: 'Compare tools', mode: 'quick', budget };
const admission: ResearchAdmission = { researchId: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'quick', admissionState: 'admitted', admittedBudget: budget, version: 1, createdAt: '2026-10-30T00:00:00Z' };
const settings = { version: 1, presets: [], updatedAt: '2026-10-30T00:00:00Z' };
const ARTIFACT_ID = '33333333-3333-4333-8333-333333333333';
const capabilities = { canCancel: true, canExtend: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false };

function apiHarness(create: ResearchApi['create'], overrides: Partial<ResearchApi> = {}): { readonly store: ResearchStore; readonly api: ResearchApi } {
  const api = { clearSession: vi.fn(), getSettings: vi.fn(async () => { throw new Error('not used'); }), replaceSettings: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), create, get: vi.fn(), evidence: vi.fn(), cancel: vi.fn(), extend: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), subscribe: vi.fn(() => () => undefined), ...overrides } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [{ provide: RESEARCH_API, useValue: api }, ResearchStore] });
  return { store: TestBed.inject(ResearchStore), api };
}

function summary(id: string, overrides: Partial<ResearchSummary> = {}): ResearchSummary {
  return { id, taskRef: { taskId: `task-${id}` }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 1, capabilities, createdAt: '2026-10-30T00:00:00Z', updatedAt: '2026-10-30T00:00:00Z', finishedAt: '2026-10-30T00:05:00Z', ...overrides };
}

function activeDetail(id: string, overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return { ...summary(id), contentState: 'active', question: `Question ${id}`, admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: 2, failureClass: null, artifactRefs: [], citations: [], ...overrides } as ActiveResearchDetail;
}

function artifact(overrides: Partial<GeneratedArtifactDetail> = {}): GeneratedArtifactDetail {
  return {
    id: ARTIFACT_ID, kind: 'research_report', title: 'Heat pumps vs gas boilers · Report', mediaType: 'text/markdown; charset=utf-8', contentState: 'active', currentRevision: 1, version: 1,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false }, createdAt: '2026-10-30T00:00:00Z', updatedAt: '2026-10-30T00:00:00Z',
    lineage: { taskId: 'task-1', runId: null, conversationId: null, workspaceId: null },
    revision: { revision: 1, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount: 64, creatorComponent: 'aura.research', previousRevision: null, createdAt: '2026-10-30T00:00:00Z' },
    ...overrides,
  } as GeneratedArtifactDetail;
}

const failure = (status: number, message = `failed ${status}`) => Object.assign(new Error(message), { status });

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('ResearchStore admission settlement', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('retires saving before handing the admitted ID to the destination route', async () => {
    const { store, api } = apiHarness(vi.fn(async () => admission));
    await expect(store.create(request)).resolves.toBe('research-1');
    expect(api.get).not.toHaveBeenCalled();
    expect(store.saving()).toBe(false);
    expect(store.admissionHandoff()).toBe('research-1');
    expect(store.consumeAdmissionHandoff('other')).toBe(false);
    expect(store.consumeAdmissionHandoff('research-1')).toBe(true);
    expect(store.consumeAdmissionHandoff('research-1')).toBe(false);
  });

  it('retains saving settlement and does not create an admission handoff after failure', async () => {
    const failure = Object.assign(new Error('admission unavailable'), { status: 503 });
    const { store } = apiHarness(vi.fn(async () => { throw failure; }));
    await expect(store.create(request)).resolves.toBeNull();
    expect(store.saving()).toBe(false);
    expect(store.admissionHandoff()).toBeNull();
  });

  it('does not publish a late detail response after the resource generation changes', async () => {
    let resolveA: ((value: ResearchDetail) => void) | undefined;
    let resolveB: ((value: ResearchDetail) => void) | undefined;
    const detail = (id: string): ResearchDetail => ({ id, taskRef: { taskId: `task-${id}` }, mode: 'quick', stage: 'queued', outcome: null, contentState: 'active', version: 1, capabilities: { canCancel: true, canExtend: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false }, createdAt: '2026-10-30T00:00:00Z', updatedAt: '2026-10-30T00:00:00Z', finishedAt: null, question: id, admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: 0, failureClass: null, artifactRefs: [], citations: [] });
    const { store } = apiHarness(vi.fn(async () => admission), { get: vi.fn((id: string) => id === 'a' ? new Promise<ResearchDetail>(resolve => { resolveA = resolve; }) : new Promise<ResearchDetail>(resolve => { resolveB = resolve; })), evidence: vi.fn(async () => ({ items: [], nextCursor: null })), getSettings: vi.fn(async () => ({ version: 1, presets: [], updatedAt: '2026-10-30T00:00:00Z' })) });
    const first = store.loadDetail('a');
    const second = store.loadDetail('b');
    resolveB?.(detail('b'));
    await second;
    resolveA?.(detail('a'));
    await first;
    expect(store.selected()?.id).toBe('b');
  });

  it('sends cleanup recovery with the current version and one stable idempotency key', async () => {
    const tombstone: DeletedResearchTombstone = { id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'quick', stage: 'terminal', outcome: 'completed', contentState: 'deletion_failed', version: 7, capabilities: { canCancel: false, canExtend: false, canDelete: false, canRetryCleanup: true, canReconcileCleanup: false }, createdAt: '2026-10-30T00:00:00Z', updatedAt: '2026-10-30T00:00:00Z', finishedAt: '2026-10-30T00:01:00Z', tombstoneLabel: 'Research source deleted' };
    const api = { get: vi.fn(async () => tombstone), list: vi.fn(async () => ({ items: [], nextCursor: null })), retryCleanup: vi.fn(async (_id: string, _version: number, _key: string) => tombstone), getSettings: vi.fn(async () => ({ version: 1, presets: [], updatedAt: '2026-10-30T00:00:00Z' })), evidence: vi.fn(async () => ({ items: [], nextCursor: null })), subscribe: vi.fn(() => () => undefined) };
    const harness = apiHarness(vi.fn(async () => admission), api);
    await harness.store.loadDetail('research-1');
    await harness.store.retryCleanup();
    await harness.store.retryCleanup();
    expect(api.retryCleanup).toHaveBeenCalledTimes(2);
    expect(api.retryCleanup.mock.calls[0]?.[1]).toBe(7);
    expect(api.retryCleanup.mock.calls[0]?.[2]).toMatch(/^[0-9a-f]{32}$/);
    expect(api.retryCleanup.mock.calls[1]?.[2]).not.toBe(api.retryCleanup.mock.calls[0]?.[2]);
  });
});

describe('ResearchStore list, errors and row details', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('loads the first page with a page size of 20', async () => {
    const { store, api } = apiHarness(vi.fn(async () => admission));
    await store.load();
    expect(api.list).toHaveBeenCalledWith({ limit: 20 }, expect.any(AbortSignal));
    expect(store.listLoaded()).toBe(true);
    expect(store.loading()).toBe(false);
    expect(store.hasMore()).toBe(false);
  });

  it('puts each error in its own context', async () => {
    const { store } = apiHarness(vi.fn(async () => { throw failure(503, 'start down'); }), {
      list: vi.fn(async () => { throw failure(503, 'list down'); }),
      getSettings: vi.fn(async () => { throw failure(500, 'settings down'); }),
    });
    await store.load();
    expect(store.errorFor('list')).toBe('list down');
    expect(store.errorFor('settings')).toBeNull();
    await store.loadSettings();
    expect(store.errorFor('settings')).toBe('settings down');
    expect(store.errorFor('list')).toBe('list down');
    expect(store.errorFor('create')).toBeNull();
    await store.create(request);
    expect(store.errorFor('create')).toBe('start down');
    expect(store.errorFor('detail')).toBeNull();
    expect(store.signedOut()).toBe(false);
    store.clearError('list');
    expect(store.errorFor('list')).toBeNull();
    expect(store.errorFor('create')).toBe('start down');
  });

  it('uses the fallback copy when an error has no message', async () => {
    const { store } = apiHarness(vi.fn(async () => admission), { list: vi.fn(async () => { throw failure(500, ''); }) });
    await store.load();
    expect(store.errorFor('list')).toBe('Research is temporarily unavailable.');
  });

  it('appends the next page on loadMore and drops duplicates', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ items: [summary('a'), summary('b')], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: [summary('b'), summary('c')], nextCursor: null });
    const { store, api } = apiHarness(vi.fn(async () => admission), { list, get: vi.fn(async (id: string) => activeDetail(id)) });
    await store.load();
    expect(store.hasMore()).toBe(true);
    await store.loadMore();
    expect(api.list).toHaveBeenLastCalledWith({ limit: 20, cursor: 'cursor-1' });
    expect(store.page().items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(store.hasMore()).toBe(false);
    expect(store.loadingMore()).toBe(false);
    await store.loadMore();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('keeps the list and reports the error when loading more fails', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ items: [summary('a')], nextCursor: 'cursor-1' })
      .mockRejectedValueOnce(failure(503, 'older down'));
    const { store } = apiHarness(vi.fn(async () => admission), { list, get: vi.fn(async (id: string) => activeDetail(id)) });
    await store.load();
    await store.loadMore();
    expect(store.page().items.map((item) => item.id)).toEqual(['a']);
    expect(store.hasMore()).toBe(true);
    expect(store.errorFor('list')).toBe('older down');
    expect(store.loadingMore()).toBe(false);
  });

  it('fetches each active row detail once per version', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ items: [summary('a'), summary('gone', { contentState: 'deleted' })], nextCursor: null })
      .mockResolvedValueOnce({ items: [summary('a')], nextCursor: null })
      .mockResolvedValueOnce({ items: [summary('a', { version: 2 })], nextCursor: null });
    const get = vi.fn().mockResolvedValueOnce(activeDetail('a', { version: 1 })).mockResolvedValueOnce(activeDetail('a', { version: 2 }));
    const { store } = apiHarness(vi.fn(async () => admission), { list, get });
    await store.load();
    await vi.waitFor(() => expect(store.rowDetails()['a']?.question).toBe('Question a'));
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalledWith('gone');
    await store.load();
    await Promise.resolve();
    expect(get).toHaveBeenCalledTimes(1);
    await store.load();
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.rowDetails()['a']?.version).toBe(2));
  });

  it('retries a row detail on the next load after it failed', async () => {
    const get = vi.fn().mockRejectedValueOnce(failure(503)).mockResolvedValue(activeDetail('a'));
    const { store } = apiHarness(vi.fn(async () => admission), { list: vi.fn(async () => ({ items: [summary('a')], nextCursor: null })), get });
    await store.load();
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(store.rowDetails()['a']).toBeUndefined();
    expect(store.errorFor('list')).toBeNull();
    await store.load();
    await vi.waitFor(() => expect(store.rowDetails()['a']).toBeDefined());
  });

  it('signs out on 401 and remembers the status', async () => {
    const list = vi.fn().mockRejectedValueOnce(failure(401)).mockResolvedValueOnce({ items: [], nextCursor: null });
    const { store, api } = apiHarness(vi.fn(async () => admission), { list });
    const epoch = store.resetEpoch();
    await store.load();
    expect(store.signedOut()).toBe(true);
    expect(store.lastAuthStatus()).toBe(401);
    expect(api.clearSession).toHaveBeenCalled();
    expect(store.resetEpoch()).toBe(epoch + 1);
    expect(store.errors()).toEqual({});
    await store.load();
    expect(store.signedOut()).toBe(false);
    expect(store.lastAuthStatus()).toBeNull();
  });

  it('remembers 403 separately from 401', async () => {
    const { store } = apiHarness(vi.fn(async () => admission), { list: vi.fn(async () => { throw failure(403); }) });
    await store.load();
    expect(store.signedOut()).toBe(true);
    expect(store.lastAuthStatus()).toBe(403);
  });

  it('treats a stream 401 as signed out', async () => {
    type StreamState = 'connected' | 'disconnected' | 'unauthorized' | 'malformed' | 'gap';
    let onState: ((state: StreamState) => void) | undefined;
    const { store, api } = apiHarness(vi.fn(async () => admission), {
      get: vi.fn(async () => activeDetail('a', { outcome: null, stage: 'fetching' })), evidence: vi.fn(async () => ({ items: [], nextCursor: null })), getSettings: vi.fn(async () => settings),
      subscribe: vi.fn((_task: string, _last: string | null, _event: unknown, state: (value: StreamState) => void) => { onState = state; return () => undefined; }),
    });
    await store.loadDetail('a');
    expect(api.subscribe).toHaveBeenCalledWith('task-a', null, expect.any(Function), expect.any(Function));
    onState?.('unauthorized');
    expect(store.signedOut()).toBe(true);
    expect(store.lastAuthStatus()).toBe(401);
    expect(store.selectedId()).toBeNull();
    expect(api.clearSession).toHaveBeenCalled();
  });
});

describe('ResearchStore detail and report', () => {
  afterEach(() => TestBed.resetTestingModule());

  function detailHarness(detail: ResearchDetail, overrides: Partial<ResearchApi> = {}) {
    return apiHarness(vi.fn(async () => admission), {
      get: vi.fn(async () => detail), evidence: vi.fn(async () => ({ items: [], nextCursor: null })), getSettings: vi.fn(async () => settings), ...overrides,
    });
  }

  it('treats a malformed id (422) on the detail as not found', async () => {
    const { store } = detailHarness(activeDetail('a'), { get: vi.fn(async () => { throw failure(422, 'invalid id'); }) });
    await store.loadDetail('a');
    expect(store.detailErrorStatus()).toBe(404);
  });

  it('remembers a 404 on the detail and keeps it in the detail context', async () => {
    const { store } = detailHarness(activeDetail('a'), { get: vi.fn(async () => { throw failure(404, 'not here'); }) });
    await store.loadDetail('a');
    expect(store.detailErrorStatus()).toBe(404);
    expect(store.errorFor('detail')).toBe('not here');
    expect(store.errorFor('list')).toBeNull();
    expect(store.loading()).toBe(false);
  });

  it('loads the summary and key findings from the linked report preview', async () => {
    const preview: GeneratedArtifactPreview = { artifactId: ARTIFACT_ID, revision: 1, mediaType: 'text/markdown; charset=utf-8', text: '# Research report\n\nQuestion a\n\n- Running costs are lower [source:s1]\n', truncated: false };
    const artifactFn = vi.fn(async () => artifact());
    const previewFn = vi.fn(async () => preview);
    const { store } = detailHarness(activeDetail('a', { artifactRefs: [{ artifactId: ARTIFACT_ID }] }), { artifact: artifactFn, artifactPreview: previewFn });
    await store.loadDetail('a');
    await vi.waitFor(() => expect(store.report()?.parsed).not.toBeNull());
    expect(store.report()).toEqual({
      artifactId: ARTIFACT_ID, available: true, title: 'Heat pumps vs gas boilers · Report',
      parsed: { summary: [], findings: [{ text: 'Running costs are lower', sourceIds: ['s1'] }] },
    });
    expect(artifactFn).toHaveBeenCalledWith(ARTIFACT_ID, expect.any(AbortSignal));
    expect(previewFn).toHaveBeenCalledWith(ARTIFACT_ID, expect.any(AbortSignal));
    expect(store.reportLoading()).toBe(false);
  });

  it('marks the report unavailable when the artifact was deleted', async () => {
    const tombstone = artifact({ title: null, mediaType: null, contentState: 'deleted', capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false } } as never);
    const previewFn = vi.fn();
    const { store } = detailHarness(activeDetail('a', { artifactRefs: [{ artifactId: ARTIFACT_ID }] }), { artifact: vi.fn(async () => tombstone), artifactPreview: previewFn });
    await store.loadDetail('a');
    await vi.waitFor(() => expect(store.report()).toEqual({ artifactId: ARTIFACT_ID, available: false, title: null, parsed: null }));
    expect(previewFn).not.toHaveBeenCalled();
  });

  it('marks the report unavailable on 404 but keeps it available on other errors', async () => {
    const missing = detailHarness(activeDetail('a', { artifactRefs: [{ artifactId: ARTIFACT_ID }] }), { artifact: vi.fn(async () => { throw failure(404); }), artifactPreview: vi.fn() });
    await missing.store.loadDetail('a');
    await vi.waitFor(() => expect(missing.store.report()?.available).toBe(false));
    TestBed.resetTestingModule();
    const flaky = detailHarness(activeDetail('a', { artifactRefs: [{ artifactId: ARTIFACT_ID }] }), { artifact: vi.fn(async () => { throw failure(503); }), artifactPreview: vi.fn() });
    await flaky.store.loadDetail('a');
    await vi.waitFor(() => expect(flaky.store.report()).toEqual({ artifactId: ARTIFACT_ID, available: true, title: null, parsed: null }));
  });

  it('keeps the title when the preview fails', async () => {
    const { store } = detailHarness(activeDetail('a', { artifactRefs: [{ artifactId: ARTIFACT_ID }] }), { artifact: vi.fn(async () => artifact()), artifactPreview: vi.fn(async () => { throw failure(500); }) });
    await store.loadDetail('a');
    await vi.waitFor(() => expect(store.report()).toEqual({ artifactId: ARTIFACT_ID, available: true, title: 'Heat pumps vs gas boilers · Report', parsed: null }));
  });

  it('shows the report link without text when the API has no artifact reads, and ignores unsafe ids', async () => {
    const { store } = detailHarness(activeDetail('a', { artifactRefs: [{ artifactId: '../x' }, { artifactId: ARTIFACT_ID }] }));
    await store.loadDetail('a');
    expect(store.report()).toEqual({ artifactId: ARTIFACT_ID, available: true, title: null, parsed: null });
  });

  it('does not read the report while the research is running', async () => {
    const artifactFn = vi.fn();
    const { store } = detailHarness(activeDetail('a', { outcome: null, stage: 'fetching', artifactRefs: [{ artifactId: ARTIFACT_ID }] }), { artifact: artifactFn, artifactPreview: vi.fn() });
    await store.loadDetail('a');
    expect(store.report()).toBeNull();
    expect(artifactFn).not.toHaveBeenCalled();
  });

  it('stores the selected detail as a row detail too', async () => {
    const { store } = detailHarness(activeDetail('a'));
    await store.loadDetail('a');
    expect(store.rowDetails()['a']?.question).toBe('Question a');
    await expect(store.detailFor('a')).resolves.toMatchObject({ id: 'a' });
  });
});

describe('ResearchStore commands from the list', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('stops a row that is not open, then reloads the list', async () => {
    const cancel = vi.fn(async () => activeDetail('row-1', { outcome: 'canceled' }));
    const { store, api } = apiHarness(vi.fn(async () => admission), { cancel });
    await expect(store.cancelResearch({ id: 'row-1', version: 3, capabilities: { canCancel: true } })).resolves.toBe(true);
    expect(cancel).toHaveBeenCalledWith('row-1', 3, expect.stringMatching(/^[0-9a-f]{32}$/));
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(store.saving()).toBe(false);
    expect(store.errorFor('action')).toBeNull();
  });

  it('does not stop a row the API does not allow to stop', async () => {
    const { store, api } = apiHarness(vi.fn(async () => admission));
    await expect(store.cancelResearch({ id: 'row-1', version: 3, capabilities: { canCancel: false } })).resolves.toBe(false);
    expect(api.cancel).not.toHaveBeenCalled();
  });

  it('reports a rejected stop in the action context', async () => {
    const { store } = apiHarness(vi.fn(async () => admission), { cancel: vi.fn(async () => { throw failure(409, 'already finished'); }) });
    await expect(store.cancelResearch({ id: 'row-1', version: 3, capabilities: { canCancel: true } })).resolves.toBe(false);
    expect(store.errorFor('action')).toBe('already finished');
    expect(store.saving()).toBe(false);
  });

  it('stops the open research through the selected detail', async () => {
    const cancel = vi.fn(async () => activeDetail('a', { outcome: 'canceled', version: 3 }));
    const { store } = apiHarness(vi.fn(async () => admission), {
      get: vi.fn(async () => activeDetail('a', { outcome: null, stage: 'fetching', version: 2 })), evidence: vi.fn(async () => ({ items: [], nextCursor: null })), getSettings: vi.fn(async () => settings), cancel,
    });
    await store.loadDetail('a');
    await expect(store.cancelResearch({ id: 'a', version: 2, capabilities: { canCancel: true } })).resolves.toBe(true);
    expect(cancel).toHaveBeenCalledWith('a', 2, expect.stringMatching(/^[0-9a-f]{32}$/), expect.any(AbortSignal));
    expect(store.selected()).toMatchObject({ outcome: 'canceled', version: 3 });
  });

  it('loads a row detail for Try again only when it is not known yet', async () => {
    const get = vi.fn(async (id: string) => activeDetail(id));
    const { store } = apiHarness(vi.fn(async () => admission), { get });
    await expect(store.detailFor('x')).resolves.toMatchObject({ question: 'Question x' });
    expect(get).toHaveBeenCalledWith('x');
    TestBed.resetTestingModule();
    const failing = apiHarness(vi.fn(async () => admission), { get: vi.fn(async () => { throw failure(500, 'no detail'); }) });
    await expect(failing.store.detailFor('x')).resolves.toBeNull();
    expect(failing.store.errorFor('action')).toBe('no detail');
  });

  it('hands a pending row action to the drawer once', () => {
    const { store } = apiHarness(vi.fn(async () => admission));
    store.pendingAction.set({ id: 'a', action: 'delete' });
    expect(store.consumePendingAction('a', 'extend')).toBe(false);
    expect(store.consumePendingAction('b', 'delete')).toBe(false);
    expect(store.consumePendingAction('a', 'delete')).toBe(true);
    expect(store.pendingAction()).toBeNull();
    expect(store.consumePendingAction('a', 'delete')).toBe(false);
  });

  it('remembers dismissed banners until the session resets', () => {
    const { store } = apiHarness(vi.fn(async () => admission));
    store.dismissBanner('a');
    store.dismissBanner('b');
    expect([...store.dismissedBanners()]).toEqual(['a', 'b']);
    store.clearRouteState();
    expect(store.dismissedBanners().has('a')).toBe(true);
    store.resetSessionState();
    expect(store.dismissedBanners().size).toBe(0);
  });

  it('bumps the reset epoch when a start is admitted', async () => {
    const { store } = apiHarness(vi.fn(async () => admission));
    const epoch = store.resetEpoch();
    await store.create(request);
    expect(store.resetEpoch()).toBe(epoch + 1);
  });
});

describe('ResearchStore review fixes', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('keeps loading settings when a report opens or closes, and never loads them from loadDetail', async () => {
    let resolve: ((value: typeof settings) => void) | undefined;
    const getSettings = vi.fn(() => new Promise<typeof settings>((done) => { resolve = done; }));
    const { store } = apiHarness(vi.fn(async () => admission), { getSettings, get: vi.fn(async () => activeDetail('a')), evidence: vi.fn(async () => ({ items: [], nextCursor: null })) });
    const pending = store.loadSettings();
    await store.loadDetail('a');
    store.clearSelection();
    expect(store.loadSettings()).toBe(pending);
    resolve?.(settings);
    await pending;
    expect(getSettings).toHaveBeenCalledTimes(1);
    expect(store.settings()).toEqual(settings);
    expect(store.settingsLoading()).toBe(false);
  });

  it('keeps the report and resumes live updates when a delete fails', async () => {
    const detail = activeDetail('a', { outcome: 'completed', artifactRefs: [{ artifactId: ARTIFACT_ID }] });
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const remove = vi.fn(async () => { throw failure(500, 'Deleting failed'); });
    const evidence = { items: [{ sourceId: 's1', label: 'Source', url: 'https://example.test/a', publisher: null, retrievedAt: '2026-10-30T00:00:00Z', mediaType: 'text/html' as const, extractionMethod: 'static' as const, freshnessAt: null, locators: [] }], nextCursor: null };
    const { store } = apiHarness(vi.fn(async () => admission), {
      get: vi.fn(async () => detail), evidence: vi.fn(async () => evidence), subscribe, delete: remove,
      artifact: vi.fn(async () => artifact()), artifactPreview: vi.fn(async () => ({ artifactId: ARTIFACT_ID, revision: 1, mediaType: 'text/markdown; charset=utf-8', text: '- Finding [source:s1]', truncated: false }) as GeneratedArtifactPreview),
    });
    await store.loadDetail('a');
    await vi.waitFor(() => expect(store.report()?.parsed).not.toBeNull());
    await expect(store.delete(false)).resolves.toBe(false);
    expect(store.report()?.title).toBe('Heat pumps vs gas boilers · Report');
    expect(store.evidencePage()?.items).toHaveLength(1);
    expect(store.selected()?.contentState).toBe('active');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(store.errorFor('action')).toBe('Deleting failed');
  });

  it('clears the report and evidence only after a delete succeeds', async () => {
    const detail = activeDetail('a', { outcome: 'completed' });
    const tombstone: DeletedResearchTombstone = { id: 'a', taskRef: { taskId: 'task-a' }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'deletion_pending', version: 3, capabilities: { canCancel: false, canExtend: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false }, createdAt: '2026-10-30T00:00:00Z', updatedAt: '2026-10-30T00:00:00Z', finishedAt: null, tombstoneLabel: 'Research source deleted' };
    const { store } = apiHarness(vi.fn(async () => admission), { get: vi.fn(async () => detail), evidence: vi.fn(async () => ({ items: [], nextCursor: null })), delete: vi.fn(async () => tombstone) });
    await store.loadDetail('a');
    await expect(store.delete(true)).resolves.toBe(true);
    expect(store.selected()?.contentState).toBe('deletion_pending');
    expect(store.evidencePage()).toBeNull();
    expect(store.report()).toBeNull();
  });

  it('treats a 403 on one research as no access, not as a sign-out', async () => {
    const { store, api } = apiHarness(vi.fn(async () => admission), { list: vi.fn(async () => ({ items: [summary('x')], nextCursor: null })), get: vi.fn(async (id: string) => { if (id === 'a') throw failure(403, 'denied'); return activeDetail(id); }) });
    await store.load();
    await store.loadDetail('a');
    expect(store.detailErrorStatus()).toBe(403);
    expect(store.errorFor('detail')).toBe("You don't have access to this research.");
    expect(store.signedOut()).toBe(false);
    expect(store.page().items).toHaveLength(1);
    expect(api.clearSession).not.toHaveBeenCalled();
  });

  it('pages through every evidence page for a running research', async () => {
    const item = (sourceId: string) => ({ sourceId, label: sourceId, url: `https://example.test/${sourceId}`, publisher: null, retrievedAt: '2026-10-30T00:00:00Z', mediaType: 'text/html' as const, extractionMethod: 'static' as const, freshnessAt: null, locators: [] });
    const evidence = vi.fn(async (_id: string, _signal?: AbortSignal, cursor?: string) => cursor ? { items: [item('s2')], nextCursor: null } : { items: [item('s1')], nextCursor: 'next' });
    const { store } = apiHarness(vi.fn(async () => admission), { get: vi.fn(async () => activeDetail('a', { outcome: null, stage: 'fetching' })), evidence });
    await store.loadDetail('a');
    expect(store.evidencePage()?.items.map((source) => source.sourceId)).toEqual(['s1', 's2']);
    expect(evidence.mock.calls[1]?.[2]).toBe('next');
  });

  it('polls only running rows every 10 seconds and patches their summary', async () => {
    vi.useFakeTimers();
    const running = summary('run', { outcome: null, stage: 'searching' });
    const get = vi.fn(async (id: string) => id === 'run' ? activeDetail('run', { outcome: null, stage: 'fetching', version: 2 }) : activeDetail(id));
    const { store } = apiHarness(vi.fn(async () => admission), { list: vi.fn(async () => ({ items: [running, summary('done')], nextCursor: null })), get });
    await store.load();
    get.mockClear();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(get.mock.calls.map(([id]) => id)).toEqual(['run']);
    expect(store.page().items[0]?.stage).toBe('fetching');
    expect(store.rowDetails()['run']?.version).toBe(2);
    get.mockImplementation(async (id: string) => activeDetail(id, { outcome: 'completed', version: 3 }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.page().items[0]?.outcome).toBe('completed');
    get.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(get).not.toHaveBeenCalled();
  });

  it('stops polling running rows when leaving Research', async () => {
    vi.useFakeTimers();
    const get = vi.fn(async () => activeDetail('run', { outcome: null }));
    const { store } = apiHarness(vi.fn(async () => admission), { list: vi.fn(async () => ({ items: [summary('run', { outcome: null })], nextCursor: null })), get });
    await store.load();
    store.clearRouteState();
    get.mockClear();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('ResearchStore 403 on single-research actions', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  function openHarness(overrides: Partial<ResearchApi>) {
    return apiHarness(vi.fn(async () => admission), {
      list: vi.fn(async () => ({ items: [summary('a'), summary('row-1', { outcome: null })], nextCursor: null })),
      get: vi.fn(async (id: string) => activeDetail(id, { outcome: id === 'a' ? 'budget_exhausted' : null })),
      evidence: vi.fn(async () => ({ items: [], nextCursor: null })),
      ...overrides,
    });
  }

  it.each([
    ['Keep going', (store: ResearchStore) => store.extend(budget)],
    ['Delete', (store: ResearchStore) => store.delete(false)],
    ['Stop a list row', (store: ResearchStore) => store.cancelResearch({ id: 'row-1', version: 1, capabilities: { canCancel: true } })],
  ] as const)('%s: a 403 shows an inline no-access error and keeps the session', async (_name, run) => {
    const denied = vi.fn(async () => { throw failure(403, 'denied'); });
    const { store, api } = openHarness({ extend: denied, delete: denied, cancel: denied });
    await store.load();
    await store.loadDetail('a');
    await expect(run(store)).resolves.toBe(false);
    expect(store.errorFor('action')).toBe("You don't have access to this research.");
    expect(store.signedOut()).toBe(false);
    expect(store.lastAuthStatus()).toBeNull();
    expect(store.page().items).toHaveLength(2);
    expect(api.clearSession).not.toHaveBeenCalled();
  });

  it('a 401 on an action still signs out', async () => {
    const { store, api } = openHarness({ extend: vi.fn(async () => { throw failure(401, 'expired'); }) });
    await store.load();
    await store.loadDetail('a');
    await expect(store.extend(budget)).resolves.toBe(false);
    expect(store.signedOut()).toBe(true);
    expect(store.lastAuthStatus()).toBe(401);
    expect(api.clearSession).toHaveBeenCalled();
  });

  it('does not poll the research open in the drawer, and polls it again once closed', async () => {
    vi.useFakeTimers();
    const get = vi.fn(async (id: string) => activeDetail(id, { outcome: null }));
    const { store } = apiHarness(vi.fn(async () => admission), {
      list: vi.fn(async () => ({ items: [summary('open', { outcome: null }), summary('other', { outcome: null })], nextCursor: null })),
      get, evidence: vi.fn(async () => ({ items: [], nextCursor: null })),
    });
    await store.load();
    await store.loadDetail('open');
    get.mockClear();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(get.mock.calls.map(([id]) => id)).toEqual(['other']);
    store.clearSelection();
    get.mockClear();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(get.mock.calls.map(([id]) => id).sort()).toEqual(['open', 'other']);
  });
});
