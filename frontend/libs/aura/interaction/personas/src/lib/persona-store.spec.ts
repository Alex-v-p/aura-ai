import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryPersonaApi, PERSONA_API, type PersonaDraft } from './persona-models';
import { PersonaStore } from './persona-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const NEUTRAL = '6d4b7f6c-7b25-4866-a1f0-3be2d0b4c7ab';
const DRAFT: PersonaDraft = { displayName: 'Warm but brief', description: 'Friendly and short.', behavioralInstructions: 'Keep it short.' };

function httpError(status: number): Error { return Object.assign(new Error(`HTTP ${status}`), { status }); }

async function setup(api = new InMemoryPersonaApi()) {
  TestBed.configureTestingModule({ providers: [{ provide: PERSONA_API, useValue: api }] });
  const store = TestBed.inject(PersonaStore);
  await settle();
  return { store, api };
}

describe('PersonaStore status signals', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('records the list load failure status and clears it on the next success', async () => {
    const api = new InMemoryPersonaApi();
    const list = vi.spyOn(api, 'listPersonas').mockRejectedValueOnce(httpError(503));
    const { store } = await setup(api);
    expect(store.errorStatus()).toBe(503);
    list.mockRestore();
    await store.load();
    expect(store.errorStatus()).toBeNull();
    expect(store.personas().length).toBe(1);
  });

  it('records a 404 detail failure and clears it when the detail loads', async () => {
    const { store, api } = await setup();
    const get = vi.spyOn(api, 'getPersona').mockRejectedValueOnce(httpError(404));
    await store.loadDetail('missing');
    expect(store.detailErrorStatus()).toBe(404);
    get.mockRestore();
    await store.loadDetail(NEUTRAL);
    expect(store.detailErrorStatus()).toBeNull();
  });

  it('adds a freshly loaded detail profile that the list does not have yet', async () => {
    const api = new InMemoryPersonaApi();
    vi.spyOn(api, 'listPersonas').mockRejectedValueOnce(httpError(500));
    const { store } = await setup(api);
    expect(store.personas()).toEqual([]);
    await store.loadDetail(NEUTRAL);
    expect(store.personas().map((persona) => persona.id)).toEqual([NEUTRAL]);
    await store.loadDetail(NEUTRAL);
    expect(store.personas().length).toBe(1);
  });

  it('remembers the created persona and keeps the boolean return', async () => {
    const { store, api } = await setup();
    const create = vi.spyOn(api, 'createPersona').mockRejectedValueOnce(httpError(409));
    await expect(store.create(DRAFT)).resolves.toBe(false);
    expect(store.lastFailureStatus()).toBe(409);
    expect(store.lastCreated()).toBeNull();
    create.mockRestore();
    await expect(store.create(DRAFT)).resolves.toBe(true);
    expect(store.lastFailureStatus()).toBeNull();
    expect(store.lastCreated()?.displayName).toBe('Warm but brief');
    expect(store.find(store.lastCreated()?.id ?? '')).toBeDefined();
  });

  it('exposes a 409 from revise and setStatus and clears it on success', async () => {
    const { store, api } = await setup();
    const revise = vi.spyOn(api, 'createRevision').mockRejectedValueOnce(httpError(409));
    await expect(store.revise(NEUTRAL, DRAFT)).resolves.toBe(false);
    expect(store.lastFailureStatus()).toBe(409);
    revise.mockRestore();
    await expect(store.revise(NEUTRAL, DRAFT)).resolves.toBe(true);
    expect(store.lastFailureStatus()).toBeNull();

    const status = vi.spyOn(api, 'setStatus').mockRejectedValueOnce(httpError(409));
    await expect(store.setStatus(NEUTRAL, 'disabled')).resolves.toBe(false);
    expect(store.lastFailureStatus()).toBe(409);
    status.mockRestore();
    await expect(store.setStatus(NEUTRAL, 'disabled')).resolves.toBe(true);
    expect(store.lastFailureStatus()).toBeNull();
  });

  it('records preview failures and clears them on a successful preview', async () => {
    const { store, api } = await setup();
    const request = { modelId: 'fixture-model', prompt: 'Hello', draft: DRAFT };
    const preview = vi.spyOn(api, 'preview').mockRejectedValueOnce(httpError(502));
    await store.preview(request);
    expect(store.lastFailureStatus()).toBe(502);
    expect(store.notice()).toBe('Preview is unavailable right now. Check the model and try again.');
    preview.mockRestore();
    await store.preview(request);
    expect(store.lastFailureStatus()).toBeNull();
    expect(store.previewResult()?.content).toContain('Hello');
  });

  it('keeps 401/403 visible after the session reset and clears everything on reset', async () => {
    const { store, api } = await setup();
    await store.create(DRAFT);
    const onReset = vi.fn(() => store.resetSessionState()); // like main.ts
    store.registerSessionResetHandler(onReset);
    vi.spyOn(api, 'createRevision').mockRejectedValueOnce(httpError(401));
    await store.revise(NEUTRAL, DRAFT);
    expect(onReset).toHaveBeenCalledWith(401);
    expect(store.personas()).toEqual([]);
    expect(store.lastCreated()).toBeNull();
    expect(store.lastFailureStatus()).toBe(401);
    expect(store.notice()).toBe('Your session has expired. Sign in again to view your personas.');

    vi.spyOn(api, 'getPersona').mockRejectedValueOnce(httpError(403));
    await store.loadDetail(NEUTRAL);
    expect(store.detailErrorStatus()).toBe(403);
    expect(store.lastFailureStatus()).toBeNull();

    store.errorStatus.set(500);
    store.resetSessionState();
    expect([store.errorStatus(), store.detailErrorStatus(), store.lastFailureStatus(), store.lastCreated()]).toEqual([null, null, null, null]);
  });
});
