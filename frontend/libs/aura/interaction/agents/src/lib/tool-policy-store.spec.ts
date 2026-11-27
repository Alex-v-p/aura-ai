import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentToolPolicy, ToolGrant } from '@aura/aura-api-client';
import { InMemoryToolPolicyApi, TOOL_POLICY_API, type ToolPolicyApi } from './tool-policy-models';
import { ToolPolicyStore } from './tool-policy-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const AGENT = '7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540';
const MEMORY: ToolGrant = { toolId: 'memory.search', toolVersion: 1 };

function setup(api: ToolPolicyApi = new InMemoryToolPolicyApi()) {
  TestBed.configureTestingModule({ providers: [{ provide: TOOL_POLICY_API, useValue: api }] });
  return { store: TestBed.inject(ToolPolicyStore), api };
}

function httpError(status: number): Error { return Object.assign(new Error(`HTTP ${status}`), { status }); }

describe('ToolPolicyStore', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('loads the catalog on its own for the New assistant form', async () => {
    const { store } = setup();
    const pending = store.loadCatalog();
    expect(store.catalogLoading()).toBe(true);
    await pending;
    expect(store.catalogLoading()).toBe(false);
    expect(store.catalogError()).toBeNull();
    expect(store.catalog().map((tool) => tool.id)).toEqual(['memory.search', 'document.search']);
  });

  it('reports a catalog error without touching policies', async () => {
    const api = new InMemoryToolPolicyApi();
    vi.spyOn(api, 'listCatalog').mockRejectedValue(new Error('Registry offline'));
    const { store } = setup(api);
    await store.loadCatalog();
    expect(store.catalogError()).toBe('Registry offline');
    expect(store.policies()).toEqual([]);
  });

  it('loads policies for one assistant and remembers which one', async () => {
    const { store } = setup();
    expect(await store.load(AGENT)).toBe(true);
    expect(store.policiesAgentId()).toBe(AGENT);
    expect(store.attachedPolicyRevisionId()).toBe('aura-tool-policy-r2');
    expect(store.loading()).toBe(false);
  });

  it('creates and attaches a new version, then refreshes quietly', async () => {
    const { store } = setup();
    await store.load(AGENT);
    const ok = await store.createAndAttach(AGENT, [MEMORY]);
    expect(ok).toBe(true);
    expect(store.policies()).toHaveLength(2);
    expect(store.attachedPolicyRevisionId()).toBe(`tool-policy-${AGENT}-3`);
    expect(store.saveError()).toBeNull();
  });

  it('sets saveError and refreshes after a failed save, without a load error', async () => {
    const api = new InMemoryToolPolicyApi();
    const { store } = setup(api);
    await store.load(AGENT);
    vi.spyOn(api, 'attachPolicy').mockRejectedValueOnce(new Error('This agent changed elsewhere. Refresh and try again.'));
    const listPolicies = vi.spyOn(api, 'listPolicies');
    expect(await store.createAndAttach(AGENT, [MEMORY])).toBe(false);
    expect(store.saveError()).toContain('changed elsewhere');
    expect(store.loadError()).toBeNull();
    expect(listPolicies).toHaveBeenCalledTimes(1);
    // The created-but-unattached version is now known, so a retry uses the latest revision.
    expect(store.policies().map((policy: AgentToolPolicy) => policy.revision)).toEqual([2, 3]);
    expect(await store.createAndAttach(AGENT, [MEMORY])).toBe(true);
  });

  it('resets the session and reports the status on 401/403', async () => {
    const api = new InMemoryToolPolicyApi();
    const { store } = setup(api);
    await store.load(AGENT);
    const handler = vi.fn();
    store.registerSessionResetHandler(handler);
    vi.spyOn(api, 'createPolicy').mockRejectedValueOnce(httpError(403));
    const epoch = store.resetEpoch();
    expect(await store.createAndAttach(AGENT, [MEMORY])).toBe(false);
    expect(handler).toHaveBeenCalledWith(403);
    expect(store.authStatus()).toBe(403);
    expect(store.policies()).toEqual([]);
    expect(store.policiesAgentId()).toBeNull();
    expect(store.saveError()).toBeNull();
    expect(store.resetEpoch()).toBeGreaterThan(epoch);

    vi.spyOn(api, 'listPolicies').mockRejectedValueOnce(httpError(401));
    await store.load(AGENT);
    expect(store.authStatus()).toBe(401);
    expect(store.loadError()).toBeNull();
    expect(handler).toHaveBeenLastCalledWith(401);
  });

  it('a quiet refresh after saving never strands a full load for another assistant', async () => {
    const api = new InMemoryToolPolicyApi();
    const { store } = setup(api);
    await store.load(AGENT);
    let releaseOther: () => void = () => undefined;
    const original = api.listPolicies.bind(api);
    vi.spyOn(api, 'listPolicies').mockImplementation((id: string) => id === 'other'
      ? new Promise((resolve) => { releaseOther = () => resolve({ items: [], attachedPolicyRevisionId: '', agentVersion: 1 }); })
      : original(id));
    let releaseAttach: () => void = () => undefined;
    const attach = api.attachPolicy.bind(api);
    vi.spyOn(api, 'attachPolicy').mockImplementation((id, policyId, version) => new Promise((resolve, reject) => {
      releaseAttach = () => { attach(id, policyId, version).then(resolve, reject); };
    }));
    const saving = store.createAndAttach(AGENT, [MEMORY]);
    await new Promise((resolve) => setTimeout(resolve));
    const other = store.load('other');
    releaseAttach();
    expect(await saving).toBe(true);
    expect(store.loading()).toBe(true);
    releaseOther();
    expect(await other).toBe(true);
    expect(store.loading()).toBe(false);
    expect(store.policiesAgentId()).toBe('other');
  });

  it('drops a quiet refresh when the store moved to another assistant', async () => {
    const api = new InMemoryToolPolicyApi();
    const { store } = setup(api);
    await store.load(AGENT);
    await store.load('other');
    expect(await store.load(AGENT, { quiet: true })).toBe(false);
    expect(store.policiesAgentId()).toBe('other');
  });

  it('sets loadError for other load failures and ignores stale responses after a reset', async () => {
    const api = new InMemoryToolPolicyApi();
    const { store } = setup(api);
    vi.spyOn(api, 'listPolicies').mockRejectedValueOnce(httpError(500));
    await store.load(AGENT);
    expect(store.loadError()).toBe('HTTP 500');
    const pending = store.load(AGENT);
    store.resetSessionState();
    expect(await pending).toBe(false);
    expect(store.policies()).toEqual([]);
    expect(store.loadError()).toBeNull();
  });
});
