import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_API, BUILT_IN_AURA_AGENT_PROFILE_ID, InMemoryAgentApi, type AgentDraft } from './agent-models';
import { AgentStore } from './agent-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const DRAFT: AgentDraft = { displayName: 'Planner', purpose: 'Plans trips.', behavioralInstructions: 'Be brief.', personaRevisionId: '6d4b7f6c-7b25-4866-a1f0-3be2d0b4c7ab' };

function httpError(status: number): Error { return Object.assign(new Error(`HTTP ${status}`), { status }); }

async function setup(api = new InMemoryAgentApi()) {
  TestBed.configureTestingModule({ providers: [{ provide: AGENT_API, useValue: api }] });
  const store = TestBed.inject(AgentStore);
  await settle();
  return { store, api };
}

describe('AgentStore status signals', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('records the list load failure status and clears it on the next success', async () => {
    const api = new InMemoryAgentApi();
    const list = vi.spyOn(api, 'listAgents').mockRejectedValueOnce(httpError(503));
    const { store } = await setup(api);
    expect(store.errorStatus()).toBe(503);
    expect(store.loadFailed()).toBe(true);
    list.mockRestore();
    await store.load();
    expect(store.errorStatus()).toBeNull();
    expect(store.agents().length).toBe(1);
  });

  it('keeps a null status for failures without an HTTP status', async () => {
    const api = new InMemoryAgentApi();
    vi.spyOn(api, 'listAgents').mockRejectedValueOnce(new Error('offline'));
    const { store } = await setup(api);
    expect(store.loadFailed()).toBe(true);
    expect(store.errorStatus()).toBeNull();
  });

  it('records a 404 detail failure and clears it when the detail loads', async () => {
    const { store, api } = await setup();
    const get = vi.spyOn(api, 'getAgent').mockRejectedValueOnce(httpError(404));
    await store.loadDetail('missing');
    expect(store.detailErrorStatus()).toBe(404);
    expect(store.errorStatus()).toBeNull();
    get.mockRestore();
    await store.loadDetail(BUILT_IN_AURA_AGENT_PROFILE_ID);
    expect(store.detailErrorStatus()).toBeNull();
  });

  it('adds a freshly loaded detail profile that the list does not have yet', async () => {
    const api = new InMemoryAgentApi();
    vi.spyOn(api, 'listAgents').mockRejectedValueOnce(httpError(500));
    const { store } = await setup(api);
    expect(store.agents()).toEqual([]);
    await store.loadDetail(BUILT_IN_AURA_AGENT_PROFILE_ID);
    expect(store.agents().map((agent) => agent.id)).toEqual([BUILT_IN_AURA_AGENT_PROFILE_ID]);
    await store.loadDetail(BUILT_IN_AURA_AGENT_PROFILE_ID);
    expect(store.agents().length).toBe(1);
  });

  it('exposes a 409 from create, revise and setStatus and clears it on success', async () => {
    const { store, api } = await setup();
    const create = vi.spyOn(api, 'createAgent').mockRejectedValueOnce(httpError(409));
    await expect(store.create(DRAFT)).resolves.toBe(false);
    expect(store.lastFailureStatus()).toBe(409);
    create.mockRestore();
    await expect(store.create(DRAFT)).resolves.toBe(true);
    expect(store.lastFailureStatus()).toBeNull();

    const revise = vi.spyOn(api, 'createRevision').mockRejectedValueOnce(httpError(409));
    await expect(store.revise(BUILT_IN_AURA_AGENT_PROFILE_ID, DRAFT)).resolves.toBe(false);
    expect(store.lastFailureStatus()).toBe(409);
    revise.mockRestore();
    await expect(store.revise(BUILT_IN_AURA_AGENT_PROFILE_ID, DRAFT)).resolves.toBe(true);
    expect(store.lastFailureStatus()).toBeNull();

    const status = vi.spyOn(api, 'setStatus').mockRejectedValueOnce(httpError(409));
    await expect(store.setStatus(BUILT_IN_AURA_AGENT_PROFILE_ID, 'disabled')).resolves.toBe(false);
    expect(store.lastFailureStatus()).toBe(409);
    expect(store.notice()).toBe('HTTP 409');
    status.mockRestore();
    await expect(store.setStatus(BUILT_IN_AURA_AGENT_PROFILE_ID, 'disabled')).resolves.toBe(true);
    expect(store.lastFailureStatus()).toBeNull();
  });

  it('keeps 401/403 visible after the session reset clears the store', async () => {
    const { store, api } = await setup();
    const onReset = vi.fn(() => store.resetSessionState()); // like main.ts: the app-wide handler resets every store again
    store.registerSessionResetHandler(onReset);
    vi.spyOn(api, 'createAgent').mockRejectedValueOnce(httpError(403));
    await store.create(DRAFT);
    expect(onReset).toHaveBeenCalledWith(403);
    expect(store.agents()).toEqual([]);
    expect(store.lastFailureStatus()).toBe(403);
    expect(store.notice()).toBe('You do not have permission to view these agents.');

    vi.spyOn(api, 'listAgents').mockRejectedValueOnce(httpError(401));
    await store.load();
    expect(store.errorStatus()).toBe(401);
    expect(store.lastFailureStatus()).toBeNull();

    vi.spyOn(api, 'getAgent').mockRejectedValueOnce(httpError(401));
    await store.loadDetail(BUILT_IN_AURA_AGENT_PROFILE_ID);
    expect(store.detailErrorStatus()).toBe(401);
    expect(store.errorStatus()).toBeNull();
  });

  it('clears all three statuses on resetSessionState', async () => {
    const { store } = await setup();
    store.errorStatus.set(500);
    store.detailErrorStatus.set(404);
    store.lastFailureStatus.set(409);
    store.resetSessionState();
    expect([store.errorStatus(), store.detailErrorStatus(), store.lastFailureStatus()]).toEqual([null, null, null]);
  });
});
