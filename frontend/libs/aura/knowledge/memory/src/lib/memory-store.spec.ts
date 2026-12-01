import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryPage } from '@aura/aura-api-client';
import { FakeApiError, fakeDetail, fakeMemoryApi, fakeSummary } from './memory-detail-testing';
import { type MemoryFilters, canSaveMemoryConfiguration, defaultMemoryPolicySettings, expectedMemoryConfigurationVersion, hasMemoryAdvancedFilters, hydratedMemoryModelIds, hydratedMemoryPolicySettings, isActionableReviewCandidate, isMissingMemoryConfiguration, isSelectableMemoryModel, loadMemorySettings, MEMORY_API, memoryAgentFilterChange, memoryScopeFilterChange, normalizeMemoryFilters, recommendedMemoryModelId, reconcileMemorySettingsRequests, saveMemorySettings } from './memory-models';
import { MemoryStore } from './memory-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('MemoryStore', () => {
  it('bounds literal filters and keeps them in feature state', () => {
    expect(normalizeMemoryFilters({ q: `  ${'x'.repeat(240)}  `, confidenceMin: -1, confidenceMax: 4, includeHistorical: true })).toEqual({ q: 'x'.repeat(200), confidenceMin: 0, confidenceMax: 1, includeHistorical: true });
  });
  it('makes an agent selector an explicit agent scope and clears stale agent ids for user scope', () => {
    expect(normalizeMemoryFilters({ scopeType: 'all' })).toEqual({ scopeType: 'all' });
    expect(normalizeMemoryFilters({ scopeType: 'agent' })).toEqual({ scopeType: 'agent' });
    expect(normalizeMemoryFilters({ scopeType: 'agent', agentProfileId: 'agent-1' })).toEqual({ scopeType: 'agent', agentProfileId: 'agent-1' });
    expect(normalizeMemoryFilters({ agentProfileId: 'agent-1' })).toEqual({ scopeType: 'agent', agentProfileId: 'agent-1' });
    expect(normalizeMemoryFilters({ scopeType: 'user', agentProfileId: 'stale-agent' })).toEqual({ scopeType: 'user' });
    expect(normalizeMemoryFilters({ scopeType: 'all', agentProfileId: 'stale-agent' })).toEqual({ scopeType: 'all' });
    expect(normalizeMemoryFilters({})).toEqual({});
  });
  it('filters model inventory on effective availability and selectability', () => {
    const base = { id: 'model', displayName: 'Model', provider: 'ollama', modelRevision: null, modelDigest: 'a'.repeat(64), capabilities: ['structured_output'] as const, dimension: null, available: true, disabledReason: null };
    expect(isSelectableMemoryModel(base)).toBe(true);
    expect(isSelectableMemoryModel({ ...base, available: false })).toBe(false);
    expect(isSelectableMemoryModel({ ...base, disabledReason: 'provider unavailable' })).toBe(false);
    expect(isSelectableMemoryModel({ ...base, selectable: false })).toBe(false);
  });
  it('keeps scope transitions explicit and valid', () => {
    const all = memoryScopeFilterChange({ scopeType: 'all' }, 'all');
    const allAgents = memoryScopeFilterChange(all, 'agent');
    const oneAgent = memoryAgentFilterChange(allAgents, 'agent-1');
    const cleared = memoryAgentFilterChange(oneAgent, '');
    expect(all).toEqual({ scopeType: 'all' });
    expect(allAgents).toEqual({ scopeType: 'agent' });
    expect(oneAgent).toEqual({ scopeType: 'agent', agentProfileId: 'agent-1' });
    expect(cleared).toEqual({ scopeType: 'all' });
  });
  it('recognizes only the configuration 404 as the expected first-run state', () => {
    expect(isMissingMemoryConfiguration({ status: 404 })).toBe(true);
    expect(isMissingMemoryConfiguration({ status: 500 })).toBe(false);
    expect(isMissingMemoryConfiguration(new Error('not configured'))).toBe(false);
    expect(canSaveMemoryConfiguration(true, false)).toBe(false);
    expect(canSaveMemoryConfiguration(true, true)).toBe(true);
    expect(canSaveMemoryConfiguration(false, false)).toBe(true);
  });
  it('uses version one for the first explicit model configuration save', () => {
    expect(expectedMemoryConfigurationVersion(null)).toBe(1);
    expect(expectedMemoryConfigurationVersion({ version: 4 } as never)).toBe(4);
  });
  it('hydrates configured selections and recommends compatible first-run models', () => {
    const models = [
      { id: 'qwen3:8b', displayName: 'qwen3:8b', provider: 'ollama', modelRevision: null, modelDigest: 'a'.repeat(64), capabilities: ['structured_output'] as const, dimension: null, available: true, disabledReason: null },
      { id: 'qwen3-embedding:4b', displayName: 'qwen3-embedding:4b', provider: 'ollama', modelRevision: null, modelDigest: 'b'.repeat(64), capabilities: ['embedding'] as const, dimension: 2560, available: true, disabledReason: null },
    ];
    expect(recommendedMemoryModelId('structured_output', models)).toBe('qwen3:8b');
    expect(recommendedMemoryModelId('embedding', models)).toBe('qwen3-embedding:4b');
    expect(hydratedMemoryModelIds(null, models)).toEqual({ extractionModelId: 'qwen3:8b', embeddingModelId: 'qwen3-embedding:4b' });
    expect(hydratedMemoryModelIds({ extraction: { modelId: 'custom-extractor' }, embedding: { modelId: 'custom-embedder' } } as never, models)).toEqual({ extractionModelId: 'custom-extractor', embeddingModelId: 'custom-embedder' });
  });
  it('marks advanced filters without changing the quick-filter contract', () => {
    expect(hasMemoryAdvancedFilters({ scopeType: 'all' })).toBe(false);
    expect(hasMemoryAdvancedFilters({ scopeType: 'all', kind: 'preference' })).toBe(true);
    expect(hasMemoryAdvancedFilters({ scopeType: 'all', includeHistorical: true })).toBe(true);
  });
  it('keeps incomplete provider diagnostics out of the actionable review queue', () => {
    const base = { id: 'candidate', jobId: 'job', runId: 'run', version: 1, action: 'review', state: 'review', content: null, kind: null, scope: null, confidence: .7, importance: null, halfLifeDays: null, validTo: null, sensitivity: 'unknown_risk', relatedMemoryId: null, memoryId: null, decisionReason: 'invalid_provider_output', createdAt: '2026-10-08T09:00:00Z', decidedAt: null } as never;
    expect(isActionableReviewCandidate(base)).toBe(false);
    expect(isActionableReviewCandidate({ ...base, content: 'The owner prefers tea.', kind: 'preference', scope: { type: 'user' }, importance: .7, halfLifeDays: 365 })).toBe(true);
  });
  it('reconciles independent settings requests without discarding successful results', () => {
    const result = reconcileMemorySettingsRequests({
      inventory: { status: 'fulfilled', value: { models: [] } },
      configuration: { status: 'rejected', reason: { status: 404 } },
      reindex: { status: 'fulfilled', value: { phase: 'idle' } },
    });
    expect(result.configurationMissing).toBe(true);
    expect(result.failed).toEqual(['configuration']);
    const retry = reconcileMemorySettingsRequests({
      inventory: { status: 'fulfilled', value: { models: [] } },
      configuration: { status: 'fulfilled', value: { version: 1 } },
      reindex: { status: 'rejected', reason: { status: 503 } },
    });
    expect(retry.configurationMissing).toBe(false);
    expect(retry.failed).toEqual(['reindex']);
  });
  it('loads settings through a fake API while retaining successful responses across retryable failures', async () => {
    const inventory = { models: [], observedAt: '2026-10-08T10:00:00Z' };
    const reindex = { phase: 'idle', activeGeneration: null, replacementGeneration: null, processedRevisionCount: 0, totalRevisionCount: 0, startedAt: null, updatedAt: null, completedAt: null, retryable: false };
    let reindexAvailable = false;
    const api = { getModelInventory: async () => inventory, getModelConfiguration: async () => { throw { status: 404 }; }, getReindexStatus: async () => reindexAvailable ? reindex : Promise.reject({ status: 503 }) };
    const first = await loadMemorySettings(api);
    expect(first.inventory).toBe(inventory);
    expect(first.reindex).toBeNull();
    expect(first.configurationMissing).toBe(true);
    expect(first.errors.map(({ key }) => key)).toEqual(['reindex']);
    reindexAvailable = true;
    const retry = await loadMemorySettings(api);
    expect(retry.inventory).toBe(inventory);
    expect(retry.reindex).toBe(reindex);
    expect(retry.configurationMissing).toBe(true);
  });
  it('calls the fake configuration API with expected version one on first save', async () => {
    const calls: unknown[][] = [];
    const configuration = { version: 1 } as never;
    const api = { updateModelConfiguration: async (...args: unknown[]) => { calls.push(args); return configuration; } };
    await expect(saveMemorySettings(api, 'qwen3:8b', 'qwen3-embedding:4b', null)).resolves.toBe(configuration);
    expect(calls).toEqual([['qwen3:8b', 'qwen3-embedding:4b', 1]]);
  });
  it('starts policy drafts conservatively and hydrates an attached immutable revision', () => {
    expect(defaultMemoryPolicySettings()).toMatchObject({ recallMode: 'off', automaticRecallThreshold: .70, maxMemories: 2, contextBudgetFraction: .05 });
    expect(hydratedMemoryPolicySettings({ recallMode: 'automatic', automaticRecallThreshold: .82, maxMemories: 1, contextBudgetFraction: .03, fallbackAgentProfileIds: ['agent-2'] } as never)).toMatchObject({ recallMode: 'automatic', automaticRecallThreshold: .82, maxMemories: 1, contextBudgetFraction: .03, fallbackAgentProfileIds: ['agent-2'] });
  });
});

const AGENT = 'agent-1';

function storeWith(api: object): MemoryStore {
  TestBed.configureTestingModule({ providers: [{ provide: MEMORY_API, useValue: api }] });
  return TestBed.inject(MemoryStore);
}

function policyApi() {
  return {
    listAgentPolicies: vi.fn(async () => ({ items: [], attachedPolicyRevisionId: 'policy-0', agentVersion: 4 })),
    attachAgentPolicy: vi.fn(async (_agent: string, _policy: string, expected: number) => ({ id: AGENT, version: expected + 1 })),
  };
}

describe('MemoryStore state', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('reports a successful purge as success', async () => {
    const api = fakeMemoryApi(fakeDetail());
    const store = storeWith(api);
    await store.loadDetail('memory-1');
    await expect(store.purgeSelected('PURGE MEMORY')).resolves.toBe(true);
    expect(api.purge).toHaveBeenCalledWith('memory-1', { type: 'user' }, 'PURGE MEMORY', 3);
    expect(store.selected()).toBeNull();
    expect(store.notice()).toBeNull();
  });

  it('still reports false when the detail changed while the purge was in flight', async () => {
    const api = fakeMemoryApi(fakeDetail());
    const store = storeWith(api);
    await store.loadDetail('memory-1');
    const pending = store.purgeSelected('PURGE MEMORY');
    store.clearDetail();
    await expect(pending).resolves.toBe(false);
  });

  it('shows the failure notice and status when a purge fails', async () => {
    const api = fakeMemoryApi(fakeDetail());
    api.purge.mockRejectedValueOnce(new FakeApiError(409));
    const store = storeWith(api);
    await store.loadDetail('memory-1');
    await expect(store.purgeSelected('PURGE MEMORY')).resolves.toBe(false);
    expect(store.notice()).toBe('This memory changed elsewhere. Refresh and try again.');
    expect(store.lastErrorStatus()).toBe(409);
    expect(store.selected()?.id).toBe('memory-1');
  });

  it('sends the agent version returned by the previous attach', async () => {
    const api = policyApi();
    const store = storeWith(api);
    await store.loadPolicies(AGENT);
    await expect(store.attachPolicy(AGENT, 'policy-1')).resolves.toBe(true);
    await expect(store.attachPolicy(AGENT, 'policy-2')).resolves.toBe(true);
    expect(api.attachAgentPolicy.mock.calls).toEqual([[AGENT, 'policy-1', 4], [AGENT, 'policy-2', 5]]);
    expect(store.agentVersion()).toBe(6);
    expect(store.attachedPolicyRevisionId()).toBe('policy-2');
  });

  it('keeps the loaded agent version when the attach response has none', async () => {
    const api = { ...policyApi(), attachAgentPolicy: vi.fn(async () => undefined) };
    const store = storeWith(api);
    await store.loadPolicies(AGENT);
    await store.attachPolicy(AGENT, 'policy-1');
    expect(store.agentVersion()).toBe(4);
  });

  it('records the last failure status and clears it on the next success', async () => {
    const api = fakeMemoryApi(fakeDetail());
    api.listMemories.mockRejectedValueOnce(new FakeApiError(503));
    const store = storeWith(api);
    await store.load();
    expect(store.lastErrorStatus()).toBe(503);
    await store.load();
    expect(store.lastErrorStatus()).toBeNull();
    await store.loadDetail('missing');
    expect(store.lastErrorStatus()).toBe(404);
    await store.loadDetail('memory-1');
    expect(store.lastErrorStatus()).toBeNull();
    api.listMemories.mockRejectedValueOnce(new Error('offline'));
    await store.load();
    expect(store.lastErrorStatus()).toBeNull();
  });

  it('records a settings failure status', async () => {
    const store = storeWith({ getModelInventory: async () => ({ models: [] }), getModelConfiguration: async () => ({ version: 1 }), getReindexStatus: async () => { throw new FakeApiError(503); } });
    await store.loadSettings();
    expect(store.lastErrorStatus()).toBe(503);
  });

  it('keeps a 401/403 status after the session reset', async () => {
    const api = fakeMemoryApi(fakeDetail());
    api.listMemories.mockRejectedValueOnce(new FakeApiError(401));
    const store = storeWith(api);
    const onReset = vi.fn(() => store.resetSessionState()); // like main.ts
    store.registerSessionResetHandler(onReset);
    await store.load();
    expect(onReset).toHaveBeenCalledWith(401);
    expect(store.lastErrorStatus()).toBe(401);
    expect(store.notice()).toBe('Your session has expired. Sign in again to view memory.');
    store.resetSessionState();
    expect(store.lastErrorStatus()).toBeNull();
  });

  it('runs the session-reset handling for an auth failure a page reports', async () => {
    const api = fakeMemoryApi(fakeDetail());
    const store = storeWith(api);
    await store.loadDetail('memory-1');
    const onReset = vi.fn();
    store.registerSessionResetHandler(onReset);
    store.reportAuthFailure(new FakeApiError(500));
    expect(onReset).not.toHaveBeenCalled();
    expect(store.selected()?.id).toBe('memory-1');
    store.reportAuthFailure(new FakeApiError(403));
    expect(onReset).toHaveBeenCalledWith(403);
    expect(store.selected()).toBeNull();
    expect(store.lastErrorStatus()).toBe(403);
    expect(store.notice()).toBe('You do not have permission to view this memory.');
  });
});

/** A list API that answers the main list and the Pinned section separately (fictional content). */
function pinnedListApi() {
  const fail = { main: null as FakeApiError | null, shelf: null as FakeApiError | null };
  const api = {
    fail,
    listMemories: vi.fn(async (cursor?: string, filters: MemoryFilters = {}): Promise<MemoryPage> => {
      if (filters.pinned === true) {
        if (fail.shelf) throw fail.shelf;
        return cursor ? { items: [fakeSummary('pinned-3', 'Waters the plants on Sundays', { pinned: true })], nextCursor: null } : { items: [fakeSummary('pinned-1', 'Prefers window seats', { pinned: true }), fakeSummary('pinned-2', 'Likes oat milk', { pinned: true })], nextCursor: 'pinned-next' };
      }
      if (fail.main) throw fail.main;
      return cursor ? { items: [fakeSummary('memory-3', 'Reads before bed')], nextCursor: null } : { items: [fakeSummary('memory-1', 'Takes the early train'), fakeSummary('memory-2', 'Plays chess on Fridays')], nextCursor: 'main-next' };
    }),
  };
  return api;
}

const ids = (page: MemoryPage) => page.items.map((item) => item.id);

describe('MemoryStore pinned section', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('splits the default view into unpinned memories and a Pinned section', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', status: 'active' });
    expect(api.listMemories).toHaveBeenCalledTimes(2);
    expect(api.listMemories).toHaveBeenCalledWith(undefined, { scopeType: 'all', status: 'active', pinned: false });
    expect(api.listMemories).toHaveBeenCalledWith(undefined, { scopeType: 'all', status: 'active', pinned: true });
    expect(ids(store.memories())).toEqual(['memory-1', 'memory-2']);
    expect(ids(store.pinnedMemories())).toEqual(['pinned-1', 'pinned-2']);
    expect(store.pinnedHasMore()).toBe(true);
    // The user's own filters never carry the implicit `pinned: false`.
    expect(store.filters()).toEqual({ scopeType: 'all', status: 'active' });
    expect(store.loading()).toBe(false);
  });

  it('loads one list and clears the Pinned section when filtering on Pinned', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', status: 'active' });
    api.listMemories.mockClear();
    await store.load({ scopeType: 'all', status: 'active', pinned: true });
    expect(api.listMemories).toHaveBeenCalledTimes(1);
    expect(api.listMemories).toHaveBeenCalledWith(undefined, { scopeType: 'all', status: 'active', pinned: true });
    expect(ids(store.memories())).toEqual(['pinned-1', 'pinned-2']);
    expect(store.pinnedMemories()).toEqual({ items: [], nextCursor: null });
    expect(store.filters()).toEqual({ scopeType: 'all', status: 'active', pinned: true });
  });

  it('loads one list for an explicit unpinned filter', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', pinned: false });
    expect(api.listMemories).toHaveBeenCalledTimes(1);
    expect(api.listMemories).toHaveBeenCalledWith(undefined, { scopeType: 'all', pinned: false });
    expect(store.pinnedMemories().items).toEqual([]);
  });

  it('keeps both lists when either request fails and reports the failure', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', status: 'active' });
    const memories = store.memories();
    const pinned = store.pinnedMemories();

    api.fail.shelf = new FakeApiError(503);
    await store.load({ scopeType: 'all', status: 'active', q: 'train' });
    expect(store.memories()).toBe(memories);
    expect(store.pinnedMemories()).toBe(pinned);
    expect(store.notice()).toBe('Memory service is temporarily unavailable. Your draft is still here.');
    expect(store.lastErrorStatus()).toBe(503);
    expect(store.loading()).toBe(false);

    api.fail.shelf = null;
    api.fail.main = new FakeApiError(500);
    await store.load({ scopeType: 'all', status: 'active' });
    expect(store.memories()).toBe(memories);
    expect(store.pinnedMemories()).toBe(pinned);
    expect(store.notice()).toBe('We could not load your memories.');
    expect(store.lastErrorStatus()).toBe(500);
  });

  it('continues the main list as unpinned and the Pinned section with its own cursor', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', status: 'active' });
    api.listMemories.mockClear();
    await store.loadMore();
    expect(api.listMemories).toHaveBeenCalledWith('main-next', { scopeType: 'all', status: 'active', pinned: false });
    expect(ids(store.memories())).toEqual(['memory-1', 'memory-2', 'memory-3']);
    await store.loadMorePinned();
    expect(api.listMemories).toHaveBeenLastCalledWith('pinned-next', { scopeType: 'all', status: 'active', pinned: true });
    expect(ids(store.pinnedMemories())).toEqual(['pinned-1', 'pinned-2', 'pinned-3']);
    expect(store.pinnedHasMore()).toBe(false);
    expect(store.pinnedLoadingMore()).toBe(false);
  });

  it('continues a Pinned-filtered list with the same filter', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', pinned: true });
    api.listMemories.mockClear();
    await store.loadMore();
    expect(api.listMemories).toHaveBeenCalledWith('pinned-next', { scopeType: 'all', pinned: true });
    await store.loadMorePinned();
    expect(api.listMemories).toHaveBeenCalledTimes(1);
  });

  it('clears the Pinned section on a session reset', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    await store.load({ scopeType: 'all', status: 'active' });
    store.resetSessionState();
    expect(store.memories()).toEqual({ items: [], nextCursor: null });
    expect(store.pinnedMemories()).toEqual({ items: [], nextCursor: null });
    expect(store.pinnedHasMore()).toBe(false);
  });

  it('drops a split load that finishes after a session reset', async () => {
    const api = pinnedListApi();
    const store = storeWith(api);
    const pending = store.load({ scopeType: 'all', status: 'active' });
    store.resetSessionState();
    await pending;
    expect(store.memories().items).toEqual([]);
    expect(store.pinnedMemories().items).toEqual([]);
  });

  it('keeps pinned when normalizing filters and does not count it as a More filter', () => {
    expect(normalizeMemoryFilters({ scopeType: 'all', pinned: true })).toEqual({ scopeType: 'all', pinned: true });
    expect(normalizeMemoryFilters({ scopeType: 'all', pinned: false })).toEqual({ scopeType: 'all', pinned: false });
    expect(normalizeMemoryFilters({ scopeType: 'all', pinned: undefined })).toEqual({ scopeType: 'all' });
    expect(hasMemoryAdvancedFilters({ scopeType: 'all', pinned: true })).toBe(false);
  });
});
