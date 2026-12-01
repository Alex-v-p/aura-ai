import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryModelConfiguration, MemoryModelInventory, MemoryReindexStatus } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { MEMORY_API } from './memory-models';
import { MemorySettingsPageComponent } from './memory-settings-page.component';
import { MemoryStore } from './memory-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const model = (id: string, capability: 'structured_output' | 'embedding', extra: Partial<MemoryModelInventory['models'][number]> = {}) => ({
  id, displayName: id, provider: 'ollama', modelRevision: null, modelDigest: `sha256:${id}`, capabilities: [capability], dimension: capability === 'embedding' ? 2560 : null, available: true, disabledReason: null, ...extra,
});
const inventory: MemoryModelInventory = {
  observedAt: '2026-11-26T10:40:00Z',
  models: [model('qwen3:8b', 'structured_output'), model('llama3.1:8b', 'structured_output'), model('qwen3-embedding:4b', 'embedding'), model('nomic-embed-text', 'embedding'), model('phi3:mini', 'structured_output', { available: true, disabledReason: 'No structured output' })],
};
const configuration = (version = 1, embedding = 'qwen3-embedding:4b'): MemoryModelConfiguration => ({
  version, extraction: { modelId: 'qwen3:8b', modelRevision: null, modelDigest: 'sha256:qwen3:8b' }, embedding: { modelId: embedding, modelRevision: null, modelDigest: `sha256:${embedding}` },
  activeGeneration: null, buildingGeneration: null, updatedAt: '2026-11-26T10:00:00Z',
});
const generation = { id: 'gen-2', generation: 2, model: { modelId: 'nomic-embed-text', modelRevision: null, modelDigest: 'x' }, dimension: 768, status: 'building' as const, createdAt: '2026-11-26T10:42:00Z', activatedAt: null };
const reindex = (phase: MemoryReindexStatus['phase'], extra: Partial<MemoryReindexStatus> = {}): MemoryReindexStatus => ({
  phase, activeGeneration: null, replacementGeneration: null, processedRevisionCount: 0, totalRevisionCount: 0, startedAt: null, updatedAt: null, completedAt: null, retryable: false, ...extra,
});

interface FakeState { inventory?: MemoryModelInventory | null; configuration?: MemoryModelConfiguration | null; missing?: boolean; reindex?: MemoryReindexStatus | null; notice?: string | null; status?: number | null }

function fakeStore(state: FakeState) {
  const store = {
    modelInventory: signal<MemoryModelInventory | null>(null),
    modelConfiguration: signal<MemoryModelConfiguration | null>(null),
    modelConfigurationMissing: signal(false),
    reindex: signal<MemoryReindexStatus | null>(null),
    loading: signal(false),
    saving: signal(false),
    notice: signal<string | null>(null),
    lastErrorStatus: signal<number | null>(null),
    resetEpoch: signal(0),
    reportAuthFailure: vi.fn((error: { status: number }) => { store.lastErrorStatus.set(error.status); }),
    saveResult: true,
    loadSettings: vi.fn(async () => {
      store.modelInventory.set(state.inventory === undefined ? inventory : state.inventory);
      store.modelConfiguration.set(state.configuration ?? null);
      store.modelConfigurationMissing.set(!!state.missing);
      store.reindex.set(state.reindex === undefined ? reindex('idle') : state.reindex);
      store.notice.set(state.notice ?? null);
      store.lastErrorStatus.set(state.status ?? null);
    }),
    saveSettings: vi.fn(async (extraction: string, embedding: string) => {
      if (!store.saveResult) { store.notice.set('We could not save that change. Your edit is still here.'); store.lastErrorStatus.set(422); return false; }
      store.modelConfiguration.set({ ...configuration((store.modelConfiguration()?.version ?? 0) + 1, embedding), extraction: { modelId: extraction, modelRevision: null, modelDigest: 'x' } });
      store.modelConfigurationMissing.set(false);
      return true;
    }),
    resumeReindex: vi.fn(async () => { store.reindex.set(reindex('running', { processedRevisionCount: 16, totalRevisionCount: 40, replacementGeneration: generation })); return true; }),
  };
  return store;
}

async function setup(state: FakeState) {
  const store = fakeStore(state);
  const api = { getReindexStatus: vi.fn(async (): Promise<MemoryReindexStatus> => reindex('running', { processedRevisionCount: 30, totalRevisionCount: 40 })) };
  TestBed.configureTestingModule({ imports: [MemorySettingsPageComponent], providers: [provideRouter([]), { provide: MemoryStore, useValue: store }, { provide: MEMORY_API, useValue: api }] });
  const show = vi.spyOn(TestBed.inject(AuraToastService), 'show');
  const fixture = TestBed.createComponent(MemorySettingsPageComponent);
  const refresh = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  await refresh();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === text) as HTMLButtonElement | undefined;
  const submit = async (selector: string) => { (root.querySelector(selector) as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true })); await refresh(); };
  const poll = () => (fixture.componentInstance as unknown as { pollSearchProgress(): Promise<void> }).pollSearchProgress();
  return { fixture, root, store, api, show, refresh, button, submit, poll };
}

describe('MemorySettingsPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the hub header, the Options chip and the options cards', async () => {
    const { root, store } = await setup({ configuration: configuration(), reindex: reindex('idle', { completedAt: '2026-11-26T09:00:00Z' }) });
    expect(store.loadSettings).toHaveBeenCalledTimes(1);
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
    expect(root.querySelector('a[aria-current="page"][href="/memory/settings"]')?.textContent).toContain('Options');
    expect(root.textContent).toContain('Memory from chats');
    const consent = root.querySelector('aura-switch button[role="switch"]') as HTMLButtonElement;
    expect(consent.disabled).toBe(true);
    expect(consent.getAttribute('aria-checked')).toBe('true');
    expect(root.textContent).toContain("A separate switch to turn it off isn't available yet.");
    expect(root.querySelector('.content a[href="/agents"]')?.textContent).toContain('Open assistants');
    expect(root.textContent).toContain('Up to date');
    expect(root.textContent).toContain('Advanced: models');
    expect(root.textContent).toContain('Not compatible');
  });

  it('shows Checking your models… with a busy region while the first load runs', async () => {
    const { root, store, refresh } = await setup({ configuration: configuration() });
    store.modelInventory.set(null); store.modelConfiguration.set(null); store.loading.set(true);
    await refresh();
    expect(root.textContent).toContain('Checking your models…');
    expect(root.querySelector('.loading [aria-busy="true"]')).not.toBeNull();
    expect(root.querySelector('[aria-busy="true"] [role="status"]')).toBeNull();
    expect(root.querySelectorAll('[role="status"]').length).toBeLessThanOrEqual(2);
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
  });

  it('shows Memory settings need attention with Try again when nothing loads', async () => {
    const { root, store, button, refresh } = await setup({ inventory: null, configuration: null, reindex: null, notice: 'Model inventory is unavailable. Model configuration is unavailable.' });
    expect(root.textContent).toContain('Memory settings need attention');
    button('Try again')?.click();
    await refresh();
    expect(store.loadSettings).toHaveBeenCalledTimes(2);
  });

  it('shows a partial-load banner when only the model list failed', async () => {
    const { root } = await setup({ inventory: null, configuration: configuration(), notice: 'Model inventory is unavailable.' });
    expect(root.textContent).toContain("Some options couldn't load");
    expect(root.textContent).toContain("The model list isn't available right now.");
    expect(root.textContent).toContain('Memory from chats');
  });

  it('first-time setup prefills the recommended models and needs the consent tick', async () => {
    const { root, store, show, refresh, submit } = await setup({ missing: true });
    expect(root.textContent).toContain('Turn on memory');
    expect(root.textContent).toContain('Aura will use the recommended models');
    expect(root.textContent).toContain('qwen3:8b for understanding chats · qwen3-embedding:4b for memory search');
    const save = root.querySelector('aura-memory-settings-setup button[type="submit"]') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const tick = root.querySelector('input[type="checkbox"]') as HTMLInputElement;
    tick.checked = true; tick.dispatchEvent(new Event('change'));
    await refresh();
    expect(save.disabled).toBe(false);
    await submit('aura-memory-settings-setup form');
    expect(store.saveSettings).toHaveBeenCalledWith('qwen3:8b', 'qwen3-embedding:4b');
    expect(show).toHaveBeenCalledWith({ message: 'Memory is on.', tone: 'success' });
    expect(root.textContent).toContain('Aura will remember useful things from your next chats.');
    expect(root.textContent).toContain('Memory from chats');
    await refresh();
    expect(document.activeElement?.classList.contains('focus-target')).toBe(true);
  });

  it('keeps setup choices when verifying fails', async () => {
    const { root, store, refresh, submit } = await setup({ missing: true });
    store.saveResult = false;
    const select = root.querySelector('#memory-setup-embedding') as HTMLSelectElement;
    select.value = 'nomic-embed-text'; select.dispatchEvent(new Event('change'));
    const tick = root.querySelector('input[type="checkbox"]') as HTMLInputElement;
    tick.checked = true; tick.dispatchEvent(new Event('change'));
    await refresh();
    await submit('aura-memory-settings-setup form');
    expect(root.textContent).toContain("Aura couldn't turn on memory");
    expect(root.textContent).toContain('Your choices are kept.');
    expect((root.querySelector('#memory-setup-embedding') as HTMLSelectElement).value).toBe('nomic-embed-text');
    expect((root.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
  });

  it('asks to install models first and hides the commands behind a disclosure', async () => {
    const { root, store, button, refresh } = await setup({ missing: true, inventory: { observedAt: '2026-11-26T10:40:00Z', models: [] } });
    expect(root.textContent).toContain('Install a model first');
    expect(root.querySelector('details summary')?.textContent).toContain('Show the install commands');
    expect(root.querySelector('pre')?.textContent).toContain('ollama pull qwen3:8b');
    button('Check again')?.click();
    await refresh();
    expect(store.loadSettings).toHaveBeenCalledTimes(2);
  });

  it('shows rebuild progress from the reported counts, and Resume when stopped', async () => {
    const { root, store, show, button, refresh } = await setup({ configuration: configuration(), reindex: reindex('failed', { processedRevisionCount: 16, totalRevisionCount: 40, retryable: true, replacementGeneration: generation, activeGeneration: generation }) });
    expect(root.textContent).toContain('Stopped');
    expect(root.textContent).toContain('16 of 40');
    expect(root.textContent).toContain('Search still works the old way.');
    expect(root.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('16');
    button('Resume')?.click();
    await refresh();
    expect(store.resumeReindex).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith({ message: 'Memory search is updating again.', tone: 'success' });
    expect(root.textContent).toContain('Updating');
  });

  it('shows no numbers when the rebuild has no total', async () => {
    const { root } = await setup({ configuration: configuration(), reindex: reindex('running') });
    expect(root.textContent).toContain('Updating memory search…');
    expect(root.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('warns before saving a new search model, then saves with a toast', async () => {
    const { root, store, show, refresh, submit } = await setup({ configuration: configuration(3) });
    const select = root.querySelector('#memory-models-embedding') as HTMLSelectElement;
    select.value = 'nomic-embed-text'; select.dispatchEvent(new Event('change'));
    await refresh();
    expect(root.textContent).toContain('Changing the search model rebuilds memory search');
    await submit('aura-memory-settings-models form');
    expect(store.saveSettings).toHaveBeenCalledWith('qwen3:8b', 'nomic-embed-text');
    expect(show).toHaveBeenCalledWith({ message: 'Saved. Memory search is updating.', tone: 'success' });
  });

  it('keeps Save models off until a choice differs', async () => {
    const { root, refresh } = await setup({ configuration: configuration(3) });
    const save = () => Array.from(root.querySelectorAll('aura-memory-settings-models button[type="submit"]'))[0] as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    const select = root.querySelector('#memory-models-extraction') as HTMLSelectElement;
    select.value = 'llama3.1:8b'; select.dispatchEvent(new Event('change'));
    await refresh();
    expect(save().disabled).toBe(false);
    expect(root.querySelector('aura-memory-settings-models summary h2')?.textContent).toContain('Advanced: models');
  });

  it('shows a model save failure next to the models and opens the section', async () => {
    const { root, store, submit, refresh } = await setup({ configuration: configuration(3) });
    store.saveResult = false;
    const select = root.querySelector('#memory-models-extraction') as HTMLSelectElement;
    select.value = 'llama3.1:8b'; select.dispatchEvent(new Event('change'));
    await refresh();
    await submit('aura-memory-settings-models form');
    expect((root.querySelector('aura-memory-settings-models details') as HTMLDetailsElement).open).toBe(true);
    expect(root.querySelector('aura-memory-settings-models')?.textContent).toContain("Couldn't save the models");
    expect(root.textContent).not.toContain("Some options couldn't load");
  });

  it('polls only the rebuild status while it runs', async () => {
    const { root, store, api, poll, refresh } = await setup({ configuration: configuration(), reindex: reindex('running', { processedRevisionCount: 16, totalRevisionCount: 40 }) });
    expect(root.textContent).toContain('16 of 40');
    await poll();
    await refresh();
    expect(api.getReindexStatus).toHaveBeenCalledTimes(1);
    expect(store.loadSettings).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('30 of 40');
    expect(root.querySelector('aura-memory-settings-search [role="status"]')?.textContent).toBe('Memory search: Updating');
  });

  it('names the action on 403 and asks to sign in on 401', async () => {
    const denied = await setup({ configuration: null, inventory: null, reindex: null, notice: 'You do not have permission to view this memory.', status: 403 });
    expect(denied.root.textContent).toContain("You can't change memory options");
    expect(denied.root.querySelector('select')).toBeNull();
    expect(denied.button('Try again')).toBeUndefined();
    TestBed.resetTestingModule();
    const expired = await setup({ configuration: null, inventory: null, reindex: null, notice: 'Your session has expired. Sign in again to view memory.', status: 401 });
    expect(expired.root.textContent).toContain('Your session ended');
    expect(expired.root.querySelector('a[href^="/api/v1/auth/login?return_to="]')?.textContent?.trim()).toBe('Sign in again');
    expect(expired.root.querySelector('select')).toBeNull();
  });
});
