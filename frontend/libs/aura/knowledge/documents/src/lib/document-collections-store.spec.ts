import { Injector, runInInjectionContext } from '@angular/core';
import type { DocumentCollectionList } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentCollectionsStore, DocumentCollectionsStoreState } from './document-collections-store';
import { FakeDocumentCollectionsApi, collectionDocumentFixture, collectionFixture, provideFakeDocumentCollections } from './document-collections-testing';

function seeded(): FakeDocumentCollectionsApi {
  return new FakeDocumentCollectionsApi({
    collections: [collectionFixture({ id: 'c-trip', name: 'Trip planning' }), collectionFixture({ id: 'c-food', name: 'recipes' })],
    documents: [collectionDocumentFixture('d1'), collectionDocumentFixture('d2', { status: 'processing' }), collectionDocumentFixture('d3'), collectionDocumentFixture('d4', { status: 'deleting' })],
    members: { 'c-trip': ['d1', 'd2', 'd4'] },
  });
}
function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } { let resolve!: (value: T) => void; const promise = new Promise<T>((res) => { resolve = res; }); return { promise, resolve }; }

afterEach(() => vi.restoreAllMocks());

describe('DocumentCollectionsStoreState load', () => {
  it('loads collections sorted by name with counts', async () => {
    const store = new DocumentCollectionsStoreState(seeded());
    expect(store.loaded()).toBe(false);
    const pending = store.load();
    expect(store.loading()).toBe(true);
    await pending;
    expect(store.loading()).toBe(false);
    expect(store.loaded()).toBe(true);
    expect(store.collections().map((item) => [item.name, item.documentCount, item.readyDocumentCount])).toEqual([['recipes', 0, 0], ['Trip planning', 2, 1]]);
    expect(store.byId('c-trip')?.name).toBe('Trip planning');
    expect(store.byId('missing')).toBeUndefined();
  });

  it('shows friendly text when the list fails, and clears it on the next success', async () => {
    const api = seeded(); api.failNext('list', 503, 'document repository unavailable');
    const store = new DocumentCollectionsStoreState(api);
    await store.load();
    expect(store.error()).toBe("Aura couldn't load your collections. Try again.");
    expect(store.loaded()).toBe(false);
    await store.load();
    expect(store.error()).toBeNull();
    expect(store.collections()).toHaveLength(2);
  });

  it('clears the cached session on 401', async () => {
    const api = seeded(); api.failNext('list', 401);
    const store = new DocumentCollectionsStoreState(api);
    await store.load();
    expect(store.error()).toBe('Your session has expired. Sign in again.');
    expect(api.clearSessionCalls).toBe(1);
  });

  it('keeps the newest list when an older request answers last', async () => {
    const old = deferred<DocumentCollectionList>(); const current = deferred<DocumentCollectionList>();
    const api = seeded(); vi.spyOn(api, 'list').mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const store = new DocumentCollectionsStoreState(api);
    const first = store.load(); const second = store.load();
    current.resolve({ items: [collectionFixture({ id: 'new' })] }); await second;
    old.resolve({ items: [collectionFixture({ id: 'old' })] }); await first;
    expect(store.collections().map((item) => item.id)).toEqual(['new']);
    expect(store.loading()).toBe(false);
  });
});

describe('DocumentCollectionsStoreState changes', () => {
  it('creates a collection, trims the name and keeps the list sorted', async () => {
    const store = new DocumentCollectionsStoreState(seeded()); await store.load();
    const pending = store.create('  Archive  ');
    expect(store.saving()).toBe(true);
    const created = await pending;
    expect(store.saving()).toBe(false);
    expect(created?.name).toBe('Archive');
    expect(store.collections().map((item) => item.name)).toEqual(['Archive', 'recipes', 'Trip planning']);
  });

  it('refuses invalid names before calling the API', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.create('  ')).toBeNull();
    expect(store.dialogError()).toBe('Give the collection a name.');
    expect(await store.create('TRIP planning')).toBeNull();
    expect(store.dialogError()).toBe('You already have a collection with this name.');
    expect(await store.rename('c-food', 'x'.repeat(81))).toBe(false);
    expect(store.dialogError()).toBe('Use 80 characters or fewer.');
    expect(api.calls.filter((call) => call.method !== 'list')).toEqual([]);
    store.clearDialogError();
    expect(store.dialogError()).toBeNull();
  });

  it.each([
    ['collection name already used', 'You already have a collection with this name.'],
    ['collection limit reached', 'You can have up to 100 collections. Delete one to make room.'],
  ])('shows the server conflict (%s) as dialog text', async (detail, message) => {
    const api = seeded(); api.failNext('create', 409, detail);
    const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.create('Archive')).toBeNull();
    expect(store.dialogError()).toBe(message);
    expect(store.saving()).toBe(false);
  });

  it('shows the save-failed text on a network error and clears it when the next change starts', async () => {
    const api = seeded(); api.failNext('rename', null);
    const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.rename('c-trip', 'Trips')).toBe(false);
    expect(store.dialogError()).toBe("Aura couldn't save that. Try again.");
    expect(await store.rename('c-trip', 'Trips')).toBe(true);
    expect(store.dialogError()).toBeNull();
    expect(store.byId('c-trip')?.name).toBe('Trips');
  });

  it('renames and re-sorts', async () => {
    const store = new DocumentCollectionsStoreState(seeded()); await store.load();
    expect(await store.rename('c-trip', 'Alps trip')).toBe(true);
    expect(store.collections().map((item) => item.name)).toEqual(['Alps trip', 'recipes']);
  });

  it('drops a collection that answers 404 and says it no longer exists', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    await api.delete('c-trip');
    expect(await store.rename('c-trip', 'Trips')).toBe(false);
    expect(store.dialogError()).toBe('This collection no longer exists.');
    expect(store.byId('c-trip')).toBeUndefined();
  });

  it('deletes only the collection; a collection already gone also counts as deleted', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.remove('c-trip')).toBe(true);
    expect(store.collections().map((item) => item.id)).toEqual(['c-food']);
    await api.delete('c-food');
    expect(await store.remove('c-food')).toBe(true);
    expect(store.dialogError()).toBeNull();
    expect(store.collections()).toEqual([]);
  });

  it('keeps the collection and shows an error when delete fails', async () => {
    const api = seeded(); api.failNext('delete', 503);
    const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.remove('c-trip')).toBe(false);
    expect(store.byId('c-trip')).toBeDefined();
    expect(store.dialogError()).toBe("Aura couldn't save that. Try again.");
  });

  it('adds files (deduplicated) and updates counts from the response', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.addDocuments('c-food', ['d1', 'd3', 'd1'])).toBe(true);
    expect(api.calls.find((call) => call.method === 'addDocuments')?.args).toEqual(['c-food', ['d1', 'd3']]);
    expect(store.byId('c-food')).toMatchObject({ documentCount: 2, readyDocumentCount: 2 });
    expect(await store.addDocuments('c-food', [])).toBe(true);
  });

  it('adds nothing when one file is gone, and says so', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    expect(await store.addDocuments('c-food', ['d1', 'gone'])).toBe(false);
    expect(store.dialogError()).toBe('One of those files is no longer in your library. Refresh and try again.');
    expect(store.byId('c-food')?.documentCount).toBe(0);
    expect(api.memberIdsOf('c-food')).toEqual([]);
  });

  it('removes a file from a collection', async () => {
    const store = new DocumentCollectionsStoreState(seeded()); await store.load();
    expect(await store.removeDocument('c-trip', 'd1')).toBe(true);
    expect(store.byId('c-trip')).toMatchObject({ documentCount: 1, readyDocumentCount: 0 });
  });

  it('reloads when a change finishes while an older list load is still in flight', async () => {
    const api = seeded(); const stale = deferred<DocumentCollectionList>();
    const list = vi.spyOn(api, 'list').mockReturnValueOnce(stale.promise);
    const store = new DocumentCollectionsStoreState(api);
    const loading = store.load();
    await store.create('Archive');
    stale.resolve({ items: [collectionFixture({ id: 'stale', name: 'Stale' })] }); await loading;
    await vi.waitFor(() => expect(store.loading()).toBe(false));
    expect(store.collections().map((item) => item.name)).toEqual(['Archive', 'recipes', 'Trip planning']);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('drops results that arrive after a reset', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    const release = api.pause();
    const creating = store.create('Archive');
    store.resetSessionState();
    release();
    expect(await creating).toBeNull();
    expect(store.collections()).toEqual([]);
    expect(store.loaded()).toBe(false);
    expect(store.saving()).toBe(false);
    expect(store.dialogError()).toBeNull();
  });
});

describe('DocumentCollectionsStoreState session reset', () => {
  it('forgets the previous owner collections and CSRF token, then loads the new owner list', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    api.failNext('rename', 503); await store.rename('c-trip', 'Trips');
    store.resetSessionState();
    expect({ collections: store.collections(), loaded: store.loaded(), loading: store.loading(), error: store.error(), dialogError: store.dialogError(), saving: store.saving() })
      .toEqual({ collections: [], loaded: false, loading: false, error: null, dialogError: null, saving: false });
    expect(api.clearSessionCalls).toBe(1);
    api.seed({ collections: [collectionFixture({ id: 'other-owner', name: 'Garden' })] });
    await store.load();
    expect(store.collections().map((item) => item.id)).toEqual(['other-owner']);
  });

  it.each([[401, 'Your session has expired. Sign in again.'], [403, 'You do not have permission to change collections.']] as const)('resets itself and calls the session reset handler on %s', async (status, message) => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    const handler = vi.fn(); store.registerSessionResetHandler(handler);
    api.failNext('rename', status);
    expect(await store.rename('c-trip', 'Trips')).toBe(false);
    expect(handler).toHaveBeenCalledWith(status);
    expect(store.collections()).toEqual([]);
    expect(store.loaded()).toBe(false);
    expect(store.saving()).toBe(false);
    expect(store.dialogError()).toBe(message);
    expect(api.clearSessionCalls).toBe(1);
    store.registerSessionResetHandler(null);
    api.failNext('list', 401); await store.load();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('drops a list response that started before the reset', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api);
    const release = api.pause(); const loading = store.load();
    store.resetSessionState(); release(); await loading;
    expect(store.collections()).toEqual([]);
    expect(store.loaded()).toBe(false);
  });
});

describe('DocumentCollectionsStoreState member reads', () => {
  it('pages through every member id', async () => {
    const documents = Array.from({ length: 230 }, (_, index) => collectionDocumentFixture(`m${index}`));
    const api = new FakeDocumentCollectionsApi({ collections: [collectionFixture({ id: 'big' })], documents, members: { big: documents.map((item) => item.id) } });
    const store = new DocumentCollectionsStoreState(api);
    const ids = await store.memberIds('big');
    expect(ids).toHaveLength(230);
    expect(api.calls.filter((call) => call.method === 'listDocuments').map((call) => call.args[1])).toEqual([{ limit: 100 }, { limit: 100, cursor: '100' }, { limit: 100, cursor: '200' }]);
  });

  it('stops paging when the server repeats a cursor', async () => {
    const api = seeded();
    const listDocuments = vi.spyOn(api, 'listDocuments').mockResolvedValue({ items: [collectionDocumentFixture('d1')], nextCursor: 'same' });
    const store = new DocumentCollectionsStoreState(api);
    expect(await store.memberIds('c-trip')).toEqual(['d1']);
    expect(listDocuments).toHaveBeenCalledTimes(2);
  });

  it('caps paging at 50 pages', async () => {
    const api = seeded(); let page = 0;
    const listDocuments = vi.spyOn(api, 'listDocuments').mockImplementation(async () => { page += 1; return { items: [collectionDocumentFixture(`p${page}`)], nextCursor: `cursor-${page}` }; });
    const store = new DocumentCollectionsStoreState(api);
    expect(await store.memberIds('c-trip')).toHaveLength(50);
    expect(listDocuments).toHaveBeenCalledTimes(50);
  });

  it('reads ready ids with status=ready and the limit', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api);
    expect(await store.readyDocumentIds('c-trip', 8)).toEqual(['d1']);
    expect(api.calls.at(-1)?.args).toEqual(['c-trip', { status: 'ready', limit: 8 }]);
  });

  it('returns no ids and a friendly error when the collection is gone', async () => {
    const api = seeded(); const store = new DocumentCollectionsStoreState(api); await store.load();
    await api.delete('c-trip');
    expect(await store.memberIds('c-trip')).toEqual([]);
    expect(store.dialogError()).toBe('This collection no longer exists.');
    expect(store.byId('c-trip')).toBeUndefined();
    expect(await store.readyDocumentIds('c-trip', 8)).toEqual([]);
  });
});

describe('DocumentCollectionsStore DI', () => {
  it('uses the DOCUMENT_COLLECTION_API provider when present', async () => {
    const api = seeded();
    const injector = Injector.create({ providers: [provideFakeDocumentCollections(api)] });
    const store = runInInjectionContext(injector, () => new DocumentCollectionsStore());
    await store.load();
    expect(store.collections()).toHaveLength(2);
  });
});
