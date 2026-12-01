import type { DocumentDetail, DocumentPage, DocumentUploadReceipt, DocumentUploadSession } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentApi } from './documents-models';
import { DocumentsStoreState } from './documents-store-state';

const detail = (id: string, status: DocumentDetail['status'] = 'processing'): DocumentDetail => ({ id, filename: `${id}.txt`, mediaType: 'text/plain', byteCount: 12, status, failure: null, version: 1, extractedTextLength: 0, chunkCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' });
const page = (...items: DocumentDetail[]): DocumentPage => ({ items, nextCursor: null });
const session = (): DocumentUploadSession => ({ id: 'upload-1', documentId: 'doc-1', filename: 'notes.txt', mediaType: 'text/plain', byteCount: 5, status: 'uploading', version: 1, createdAt: '2026-01-01T00:00:00Z', expiresAt: '2026-01-01T01:00:00Z' });
const receipt = (document = detail('doc-1', 'queued')): DocumentUploadReceipt => ({ document, duplicate: false });
function deferred<T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void } { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; }
function fakeApi(overrides: Partial<DocumentApi> = {}): DocumentApi {
  return { list: vi.fn().mockResolvedValue(page()), search: vi.fn().mockResolvedValue({ items: [], nextCursor: null }), get: vi.fn().mockResolvedValue(detail('doc-1')), preview: vi.fn().mockResolvedValue({ documentId: 'doc-1', text: 'preview', truncated: false, totalCharacters: 7 }), createUpload: vi.fn().mockResolvedValue(session()), uploadContent: vi.fn().mockResolvedValue(receipt()), download: vi.fn(), retry: vi.fn().mockResolvedValue(detail('doc-1', 'queued')), delete: vi.fn().mockResolvedValue({ documentId: 'doc-1', status: 'deleting', version: 2, acceptedAt: '2026-01-01T00:00:00Z' }), ...overrides } as DocumentApi;
}
const authFailure = { status: 401, message: 'expired' };

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('DocumentsStoreState async ownership guards', () => {
  it('cancels a delayed create session before content upload starts', async () => {
    const create = deferred<DocumentUploadSession>();
    const api = fakeApi({ createUpload: vi.fn((_body, _key, signal) => { signal?.addEventListener('abort', () => create.reject({ status: 0, message: 'Upload canceled.' }), { once: true }); return create.promise; }), uploadContent: vi.fn() });
    const state = new DocumentsStoreState(api); const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const pending = state.upload(file, 'upload-operation');
    await Promise.resolve();
    state.cancelUpload('upload-operation');
    expect(await pending).toBe(false);
    expect(api.uploadContent).not.toHaveBeenCalled();
    expect(state.uploads()[0]).toMatchObject({ state: 'canceled', message: 'upload canceled' });
  });

  it('reconciles an accepted upload through processing and failure, then retries with the current version', async () => {
    const processing = { ...detail('doc-1', 'processing'), version: 2 };
    const failed = { ...detail('doc-1', 'failed'), version: 3, failure: { code: 'parse_failed', retryable: true } };
    const ready = { ...detail('doc-1', 'ready'), version: 4 };
    const get = vi.fn().mockResolvedValueOnce(processing).mockResolvedValueOnce(failed);
    const retry = vi.fn().mockResolvedValue(ready);
    const state = new DocumentsStoreState(fakeApi({ get, retry }));
    expect(await state.upload(new File(['hello'], 'notes.txt', { type: 'text/plain' }), 'upload-operation')).toBe(true);
    expect(state.uploads()[0]?.state).toBe('queued');
    await (state as unknown as { poll(id: string): Promise<void> }).poll('doc-1');
    expect(state.uploads()[0]?.state).toBe('processing');
    await (state as unknown as { poll(id: string): Promise<void> }).poll('doc-1');
    expect(state.uploads()[0]).toMatchObject({ state: 'failed', documentId: 'doc-1', documentVersion: 3, retryable: true });
    state.retryUpload('upload-operation');
    await Promise.resolve();
    await Promise.resolve();
    expect(retry).toHaveBeenCalledWith('doc-1', { expectedVersion: 3 }, expect.any(String));
    expect(state.uploads()[0]).toMatchObject({ state: 'ready', documentVersion: 4, retryable: false });
  });

  it.each([401, 403] as const)('resets private state and flags auth when preview loses the session (%s)', async (status) => {
    const api = fakeApi({ get: vi.fn().mockResolvedValue(detail('doc-1', 'ready')), preview: vi.fn().mockRejectedValue({ ...authFailure, status }) });
    const state = new DocumentsStoreState(api);
    await state.loadDetail('doc-1');
    await Promise.resolve(); await Promise.resolve();
    expect(state.selected()).toBeNull();
    expect(state.authRequired()).toBe(status === 401);
    expect(state.permissionDenied()).toBe(status === 403);
    expect(state.documents().items).toHaveLength(0);
  });

  it.each([401, 403] as const)('does not reschedule polling after a %s reset', async (status) => {
    vi.useFakeTimers();
    const api = fakeApi({ get: vi.fn().mockRejectedValue({ ...authFailure, status }) }); const state = new DocumentsStoreState(api);
    state.documents.set(page(detail('doc-1', 'processing')));
    await (state as unknown as { poll(id: string): Promise<void> }).poll('doc-1');
    expect(state.authRequired()).toBe(status === 401);
    expect(state.permissionDenied()).toBe(status === 403);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a newer collection result when an older request rejects', async () => {
    const old = deferred<DocumentPage>(); const current = deferred<DocumentPage>();
    const api = fakeApi({ list: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise) }); const state = new DocumentsStoreState(api);
    const first = state.load(); const second = state.load(); current.resolve(page(detail('current'))); await second; old.reject(new Error('stale failure')); await first;
    expect(state.documents().items[0]?.id).toBe('current');
    expect(state.error()).toBeNull();
  });

  it('keeps a newer detail result when an older request rejects', async () => {
    const old = deferred<DocumentDetail>(); const current = deferred<DocumentDetail>();
    const api = fakeApi({ get: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise) }); const state = new DocumentsStoreState(api);
    const first = state.loadDetail('old'); const second = state.loadDetail('current'); current.resolve(detail('current', 'processing')); await second; old.reject(new Error('stale failure')); await first;
    expect(state.selected()?.id).toBe('current');
    expect(state.detailError()).toBeNull();
  });

  it('ignores an old collection 401 after a session reset', async () => {
    const pending = deferred<DocumentPage>(); const api = fakeApi({ list: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    const request = state.load(); await Promise.resolve(); state.resetSessionState(); state.documents.set(page(detail('replacement'))); pending.reject({ status: 401, message: 'old session' }); await request;
    expect(state.documents().items[0]?.id).toBe('replacement');
    expect(state.authRequired()).toBe(false);
  });

  it('ignores an old detail 403 after a session reset', async () => {
    const pending = deferred<DocumentDetail>(); const api = fakeApi({ get: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    const request = state.loadDetail('old'); await Promise.resolve(); state.resetSessionState(); state.selected.set(detail('replacement')); pending.reject({ status: 403, message: 'old principal' }); await request;
    expect(state.selected()?.id).toBe('replacement');
    expect(state.permissionDenied()).toBe(false);
  });

  it('ignores an old preview 401 after a session reset', async () => {
    const pending = deferred<{ documentId: string; text: string; truncated: boolean; totalCharacters: number }>(); const api = fakeApi({ preview: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    state.selected.set(detail('old', 'ready')); const request = state.loadPreview('old'); await Promise.resolve(); state.resetSessionState(); state.selected.set(detail('replacement')); pending.reject({ status: 401, message: 'old session' }); await request;
    expect(state.selected()?.id).toBe('replacement');
    expect(state.authRequired()).toBe(false);
  });

  it('ignores an old poll 403 after a session reset', async () => {
    const pending = deferred<DocumentDetail>(); const api = fakeApi({ get: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    state.documents.set(page(detail('old', 'processing'))); const request = (state as unknown as { poll(id: string): Promise<void> }).poll('old'); await Promise.resolve(); state.resetSessionState(); state.documents.set(page(detail('replacement'))); pending.reject({ status: 403, message: 'old principal' }); await request;
    expect(state.documents().items[0]?.id).toBe('replacement');
    expect(state.permissionDenied()).toBe(false);
  });

  it('ignores a stale load-more rejection after the session generation changes', async () => {
    const pending = deferred<DocumentPage>(); const api = fakeApi({ list: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    state.documents.set({ items: [detail('old')], nextCursor: 'next' });
    const request = state.loadMore(); await Promise.resolve(); state.resetSessionState(); state.documents.set(page(detail('new'))); pending.reject(new Error('stale failure')); await request;
    expect(state.documents().items[0]?.id).toBe('new');
    expect(state.error()).toBeNull();
  });

  it('does not apply a retry response from a pre-reset principal', async () => {
    const pending = deferred<DocumentDetail>(); const api = fakeApi({ retry: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    const request = state.retry('old', 1); await Promise.resolve(); state.resetSessionState(); state.selected.set(detail('new')); pending.resolve(detail('old', 'queued'));
    expect(await request).toBe(false);
    expect(state.selected()?.id).toBe('new');
  });

  it('does not apply a delete response from a pre-reset principal', async () => {
    const pending = deferred<{ readonly documentId: string; readonly status: 'deleting'; readonly version: number; readonly acceptedAt: string }>(); const api = fakeApi({ delete: vi.fn().mockReturnValue(pending.promise) }); const state = new DocumentsStoreState(api);
    state.documents.set(page(detail('old'))); const request = state.remove('old', 1); await Promise.resolve(); state.resetSessionState(); state.documents.set(page(detail('new'))); pending.resolve({ documentId: 'old', status: 'deleting', version: 2, acceptedAt: '2026-01-01T00:00:00Z' });
    expect(await request).toBe(false);
    expect(state.documents().items[0]?.id).toBe('new');
  });

  it('does not create or click a download after session reset', async () => {
    const body = new ReadableStream<Uint8Array>({ start() { /* reset cancels this reader */ } }); const api = fakeApi({ download: vi.fn().mockResolvedValue({ body, contentType: 'text/plain', contentLength: 5, contentDisposition: '' }) }); const state = new DocumentsStoreState(api);
    const createObjectUrl = vi.fn().mockReturnValue('blob:stale'); const revokeObjectUrl = vi.fn(); vi.stubGlobal('URL', { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });
    const request = state.download('old', 'old.txt'); await Promise.resolve(); state.resetSessionState();
    expect(await request).toBe(false);
    expect(createObjectUrl).not.toHaveBeenCalled();
  });
});

type Pollable = { poll(id: string): Promise<void> };
const poll = (state: DocumentsStoreState, id: string): Promise<void> => (state as unknown as Pollable).poll(id);
async function flush(rounds = 10): Promise<void> { for (let i = 0; i < rounds; i++) await Promise.resolve(); }

describe('DocumentsStoreState library behaviour', () => {
  it('keeps loaded rows and flags loadMoreError when the next page fails', async () => {
    const state = new DocumentsStoreState(fakeApi({ list: vi.fn().mockRejectedValue({ status: 500, message: 'boom' }) }));
    state.documents.set({ items: [detail('a', 'ready')], nextCursor: 'next' });
    await state.loadMore();
    expect(state.loadMoreError()).toBe(true);
    expect(state.documents().items.map((item) => item.id)).toEqual(['a']);
    expect(state.error()).toBeNull();
    expect(state.loading()).toBe(false);
  });

  it('flags searchError when search fails', async () => {
    const state = new DocumentsStoreState(fakeApi({ search: vi.fn().mockRejectedValue({ status: 503, message: 'down' }) }));
    await state.search('deposit');
    expect(state.searchError()).toBe(true);
    expect(state.query()).toBe('deposit');
    expect(state.authRequired()).toBe(false);
  });

  it('flags previewError (not notice) when the preview fails', async () => {
    const state = new DocumentsStoreState(fakeApi({ get: vi.fn().mockResolvedValue(detail('doc-1', 'ready')), preview: vi.fn().mockRejectedValue({ status: 500, message: 'boom' }) }));
    await state.loadDetail('doc-1');
    await flush();
    expect(state.previewError()).toBe(true);
    expect(state.notice()).toBeNull();
    expect(state.selected()?.id).toBe('doc-1');
    expect(state.previewLoading()).toBe(false);
  });

  it('treats a malformed id (422) as not found', async () => {
    const state = new DocumentsStoreState(fakeApi({ get: vi.fn().mockRejectedValue({ status: 422, message: 'invalid id' }) }));
    await state.loadDetail('not-a-real-file');
    expect(state.detailNotFound()).toBe(true);
    expect(state.detailError()).toBeNull();
  });

  it('sets detailNotFound when the detail answers 404', async () => {
    const state = new DocumentsStoreState(fakeApi({ get: vi.fn().mockRejectedValue({ status: 404, message: 'missing' }) }));
    await state.loadDetail('nope');
    expect(state.detailNotFound()).toBe(true);
    expect(state.detailError()).toBeNull();
    expect(state.selected()).toBeNull();
  });

  it('marks a duplicate receipt as duplicate pointing at the existing file, and polling never overwrites it', async () => {
    vi.useFakeTimers();
    const existing = { ...detail('doc-9', 'processing'), filename: 'notes.txt' };
    const get = vi.fn().mockResolvedValue({ ...existing, status: 'ready', version: 2 });
    const state = new DocumentsStoreState(fakeApi({ get, uploadContent: vi.fn().mockResolvedValue({ document: existing, duplicate: true }) }));
    expect(await state.upload(new File(['hello'], 'notes.txt', { type: 'text/plain' }), 'dup')).toBe(true);
    expect(state.uploads()[0]).toMatchObject({ state: 'duplicate', documentId: 'doc-9', message: 'you already have this file, so nothing new was added' });
    await poll(state, 'doc-9');
    expect(state.uploads()[0]).toMatchObject({ state: 'duplicate', documentId: 'doc-9' });
    state.stopPolling();
  });

  it('adds a rejected row for a file the browser refuses, without calling the server', async () => {
    const api = fakeApi();
    const state = new DocumentsStoreState(api);
    expect(await state.upload(new File(['movie'], 'clip.mov', { type: 'video/quicktime' }), 'mov')).toBe(false);
    expect(await state.upload(new File([], 'empty.txt', { type: 'text/plain' }), 'empty')).toBe(false);
    expect(state.uploads()).toMatchObject([
      { key: 'mov', filename: 'clip.mov', state: 'failed', rejection: 'type' },
      { key: 'empty', filename: 'empty.txt', state: 'failed', rejection: 'empty' },
    ]);
    expect(state.uploads()[0]?.file).toBeUndefined();
    expect(api.createUpload).not.toHaveBeenCalled();
  });

  it('records the reading failure on the upload row when processing fails after upload', async () => {
    vi.useFakeTimers();
    const failure = { code: 'parse_failed', retryable: false };
    const get = vi.fn().mockResolvedValue({ ...detail('doc-1', 'failed'), version: 2, failure });
    const state = new DocumentsStoreState(fakeApi({ get }));
    expect(await state.upload(new File(['hello'], 'notes.txt', { type: 'text/plain' }), 'up')).toBe(true);
    expect(state.uploads()[0]).toMatchObject({ state: 'queued', failure: null, message: 'uploaded, waiting its turn to be read' });
    await poll(state, 'doc-1');
    expect(state.uploads()[0]).toMatchObject({ state: 'failed', failure, retryable: false, message: "uploaded, but Aura couldn't read the text" });
    state.stopPolling();
  });

  it('records the reading failure straight from a failed receipt', async () => {
    const failure = { code: 'timeout', retryable: true };
    const state = new DocumentsStoreState(fakeApi({ uploadContent: vi.fn().mockResolvedValue({ document: { ...detail('doc-1', 'failed'), failure }, duplicate: false }) }));
    await state.upload(new File(['hello'], 'notes.txt', { type: 'text/plain' }), 'up');
    expect(state.uploads()[0]).toMatchObject({ state: 'failed', failure, retryable: true });
  });

  it('reports download progress and resets it when done', async () => {
    const reads = [deferred<ReadableStreamReadResult<Uint8Array>>(), deferred<ReadableStreamReadResult<Uint8Array>>(), deferred<ReadableStreamReadResult<Uint8Array>>()];
    let index = 0;
    const reader = { read: vi.fn(() => reads[index++]!.promise), cancel: vi.fn().mockResolvedValue(undefined) };
    const body = { getReader: () => reader } as unknown as ReadableStream<Uint8Array>;
    const state = new DocumentsStoreState(fakeApi({ download: vi.fn().mockResolvedValue({ body, contentType: 'text/plain', contentLength: 10, contentDisposition: '' }) }));
    vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValue('blob:file'), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const request = state.download('doc-1', 'doc-1.txt');
    await flush();
    expect(state.downloadProgress()).toBe(0);
    reads[0]!.resolve({ done: false, value: new Uint8Array(4) });
    await flush();
    expect(state.downloadProgress()).toBe(40);
    reads[1]!.resolve({ done: false, value: new Uint8Array(6) });
    await flush();
    expect(state.downloadProgress()).toBe(100);
    reads[2]!.resolve({ done: true, value: undefined });
    expect(await request).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(state.downloadProgress()).toBeNull();
    expect(state.downloadError()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('flags downloadError when the download fails', async () => {
    const state = new DocumentsStoreState(fakeApi({ download: vi.fn().mockRejectedValue({ status: 503, message: 'down' }) }));
    expect(await state.download('doc-1', 'doc-1.txt')).toBe(false);
    expect(state.downloadError()).toBe(true);
    expect(state.downloadProgress()).toBeNull();
  });

  it('keeps the row as deleting until the poll answers 404, then removes it and fires lastDeleted', async () => {
    vi.useFakeTimers();
    const get = vi.fn().mockRejectedValue({ status: 404, message: 'gone' });
    const state = new DocumentsStoreState(fakeApi({ get }));
    state.documents.set(page(detail('doc-1', 'ready'), detail('doc-2', 'ready')));
    expect(await state.remove('doc-1', 1)).toBe(true);
    expect(state.documents().items.find((item) => item.id === 'doc-1')).toMatchObject({ status: 'deleting', version: 2 });
    expect(state.lastDeleted()).toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    await poll(state, 'doc-1');
    expect(state.documents().items.map((item) => item.id)).toEqual(['doc-2']);
    expect(state.lastDeleted()).toMatchObject({ id: 'doc-1', filename: 'doc-1.txt' });
    state.stopPolling();
  });

  it.each([
    [409, 'This file changed in another tab. Close this and try again.'],
    [503, "The file service isn't available right now. Nothing was deleted. Try again shortly."],
  ] as const)('shows the exact delete dialog error for %s and keeps the row', async (status, copy) => {
    const state = new DocumentsStoreState(fakeApi({ delete: vi.fn().mockRejectedValue({ status, message: 'nope' }) }));
    state.documents.set(page(detail('doc-1', 'ready')));
    expect(await state.remove('doc-1', 1)).toBe(false);
    expect(state.deleteError()).toBe(copy);
    expect(state.documents().items[0]?.status).toBe('ready');
    expect(state.notice()).toBeNull();
  });

  it.each([
    [409, 'This file changed in another tab. Close this and try again.'],
    [500, "Aura couldn't start reading this file again. Try again in a moment."],
  ] as const)('sets retryError when Try reading again fails (%s)', async (status, copy) => {
    const state = new DocumentsStoreState(fakeApi({ retry: vi.fn().mockRejectedValue({ status, message: 'nope' }) }));
    expect(await state.retry('doc-1', 3)).toBe(false);
    expect(state.retryError()).toBe(copy);
    expect(state.notice()).toBeNull();
  });

  it('filters loaded rows by type chip', () => {
    const state = new DocumentsStoreState(fakeApi());
    state.documents.set(page({ ...detail('pdf-1', 'ready'), mediaType: 'application/pdf' }, detail('txt-1', 'ready'), { ...detail('md-1', 'ready'), mediaType: 'text/markdown' }));
    expect(state.filteredDocuments().map((item) => item.id)).toEqual(['pdf-1', 'txt-1', 'md-1']);
    state.setTypeFilter('pdf');
    expect(state.filteredDocuments().map((item) => item.id)).toEqual(['pdf-1']);
    state.setTypeFilter('word');
    expect(state.filteredDocuments()).toEqual([]);
    state.setTypeFilter('all');
    expect(state.filteredDocuments()).toHaveLength(3);
  });

  it('clears every library signal on session reset', () => {
    const state = new DocumentsStoreState(fakeApi());
    state.loadMoreError.set(true); state.searchError.set(true); state.previewError.set(true); state.downloadProgress.set(40); state.downloadError.set(true);
    state.deleteError.set('x'); state.retryError.set('y'); state.typeFilter.set('pdf'); state.lastDeleted.set({ id: 'doc-1', filename: 'a.txt', seq: 1 }); state.detailNotFound.set(true);
    const epoch = state.resetEpoch();
    state.resetSessionState();
    expect({
      loadMoreError: state.loadMoreError(), searchError: state.searchError(), previewError: state.previewError(), downloadProgress: state.downloadProgress(), downloadError: state.downloadError(),
      deleteError: state.deleteError(), retryError: state.retryError(), typeFilter: state.typeFilter(), lastDeleted: state.lastDeleted(), detailNotFound: state.detailNotFound(),
    }).toEqual({ loadMoreError: false, searchError: false, previewError: false, downloadProgress: null, downloadError: false, deleteError: null, retryError: null, typeFilter: 'all', lastDeleted: null, detailNotFound: false });
    expect(state.resetEpoch()).toBe(epoch + 1);
  });
});

describe('DocumentsStoreState collection filter', () => {
  it('reloads the first page for the chosen collection and back to all files', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [detail('doc-1', 'ready')], nextCursor: 'all-next' }).mockResolvedValueOnce(page(detail('doc-2', 'ready'))).mockResolvedValueOnce(page(detail('doc-1', 'ready')));
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.load();
    state.loadMoreError.set(true);
    await state.setCollectionFilter('col-1');
    expect(list).toHaveBeenLastCalledWith(undefined, 'col-1');
    expect(state.collectionFilter()).toBe('col-1');
    expect(state.documents()).toEqual(page(detail('doc-2', 'ready')));
    expect(state.loadMoreError()).toBe(false);
    await state.setCollectionFilter(null);
    expect(list.mock.calls.at(-1)).toEqual([]);
    expect(state.documents().items[0]?.id).toBe('doc-1');
  });

  it('pages within the collection', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [detail('doc-1', 'ready')], nextCursor: 'next' }).mockResolvedValueOnce(page(detail('doc-2', 'ready')));
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.setCollectionFilter('col-1');
    await state.loadMore();
    expect(list).toHaveBeenLastCalledWith('next', 'col-1');
    expect(state.documents().items.map((item) => item.id)).toEqual(['doc-1', 'doc-2']);
  });

  it('ignores a response for the previous collection', async () => {
    const old = deferred<DocumentPage>(); const current = deferred<DocumentPage>();
    const state = new DocumentsStoreState(fakeApi({ list: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise) }));
    const first = state.setCollectionFilter('col-old'); const second = state.setCollectionFilter('col-new');
    current.resolve(page(detail('new-doc', 'ready'))); await second;
    old.resolve(page(detail('old-doc', 'ready'))); await first;
    expect(state.documents().items.map((item) => item.id)).toEqual(['new-doc']);
    expect(state.loading()).toBe(false);
  });

  it('flags a missing collection on 404 without a generic error, and clears it on the next filter', async () => {
    const list = vi.fn().mockRejectedValueOnce({ status: 404, message: 'collection not found' }).mockResolvedValueOnce(page(detail('doc-1', 'ready')));
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.setCollectionFilter('gone');
    expect(state.collectionMissing()).toBe(true);
    expect(state.error()).toBeNull();
    expect(state.documents().items).toEqual([]);
    await state.setCollectionFilter(null);
    expect(state.collectionMissing()).toBe(false);
    expect(state.documents().items).toHaveLength(1);
  });

  it('flags a missing collection when load more answers 404', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [detail('doc-1', 'ready')], nextCursor: 'next' }).mockRejectedValueOnce({ status: 404, message: 'collection not found' });
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.setCollectionFilter('col-1');
    await state.loadMore();
    expect(state.collectionMissing()).toBe(true);
    expect(state.loadMoreError()).toBe(false);
  });

  it('keeps a 404 without a filter as the generic error', async () => {
    const state = new DocumentsStoreState(fakeApi({ list: vi.fn().mockRejectedValue({ status: 404, message: 'x' }) }));
    await state.load();
    expect(state.collectionMissing()).toBe(false);
    expect(state.error()).not.toBeNull();
  });

  it('does not add new uploads to a collection view', async () => {
    const state = new DocumentsStoreState(fakeApi({ list: vi.fn().mockResolvedValue(page(detail('member', 'ready'))) }));
    await state.setCollectionFilter('col-1');
    expect(await state.upload(new File(['hello'], 'notes.txt', { type: 'text/plain' }), 'upload-operation')).toBe(true);
    expect(state.documents().items.map((item) => item.id)).toEqual(['member']);
    state.stopPolling();
  });

  it('forgetLoaded drops collection rows and their cursor, so load more never sends a collection cursor unfiltered', async () => {
    const list = vi.fn().mockResolvedValueOnce({ items: [detail('member', 'ready')], nextCursor: 'collection-cursor' }).mockResolvedValue(page(detail('doc-1', 'ready')));
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.setCollectionFilter('col-1');
    state.forgetLoaded();
    expect(state.documents()).toEqual({ items: [], nextCursor: null });
    await state.loadMore();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('forgetLoaded keeps unfiltered rows as before', async () => {
    const state = new DocumentsStoreState(fakeApi({ list: vi.fn().mockResolvedValue({ items: [detail('doc-1', 'ready')], nextCursor: 'next' }) }));
    await state.load();
    state.forgetLoaded();
    expect(state.documents().nextCursor).toBe('next');
  });

  it('ensureLoaded reloads when the filter changed since the last load; forgetLoaded and reset clear the filter', async () => {
    const list = vi.fn().mockResolvedValue(page(detail('doc-1', 'ready')));
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.setCollectionFilter('col-1');
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(1);
    state.collectionFilter.set('col-2');
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(2);
    state.forgetLoaded();
    expect(state.collectionFilter()).toBeNull();
    state.collectionFilter.set('col-3'); state.collectionMissing.set(true);
    state.resetSessionState();
    expect(state.collectionFilter()).toBeNull();
    expect(state.collectionMissing()).toBe(false);
  });
});

describe('DocumentsStoreState page rebuilds and polling', () => {
  it('ensureLoaded reuses rows already loaded for the same query and resumes polling', async () => {
    vi.useFakeTimers();
    const list = vi.fn().mockResolvedValue({ items: [detail('doc-1', 'processing')], nextCursor: 'next' });
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(1);
    state.stopPolling();
    expect(vi.getTimerCount()).toBe(0);
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(1);
    expect(state.documents().nextCursor).toBe('next');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('ensureLoaded loads again after a failed load or a session reset', async () => {
    const list = vi.fn().mockRejectedValueOnce({ status: 503, message: 'down' }).mockResolvedValue(page(detail('doc-1', 'ready')));
    const state = new DocumentsStoreState(fakeApi({ list }));
    await state.ensureLoaded();
    expect(state.error()).not.toBeNull();
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(2);
    state.resetSessionState();
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('forgetLoaded makes the next ensureLoaded load fresh without the old search or filter', async () => {
    const list = vi.fn().mockResolvedValue(page(detail('doc-1', 'ready')));
    const search = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    const state = new DocumentsStoreState(fakeApi({ list, search }));
    await state.search('deposit');
    state.setTypeFilter('pdf');
    await state.ensureLoaded();
    expect(search).toHaveBeenCalledTimes(1);
    state.forgetLoaded();
    expect(state.query()).toBe('');
    expect(state.typeFilter()).toBe('all');
    await state.ensureLoaded();
    expect(list).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('consumeDeleted returns the deleted event once', () => {
    const state = new DocumentsStoreState(fakeApi());
    state.lastDeleted.set({ id: 'doc-1', filename: 'doc-1.txt', seq: 1 });
    expect(state.consumeDeleted()?.id).toBe('doc-1');
    expect(state.consumeDeleted()).toBeNull();
    expect(state.lastDeleted()).toBeNull();
  });

  it('backs off the status poll on server or network errors (doubling, max 30 s) and resets on success', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const get = vi.fn()
      .mockRejectedValueOnce({ status: 503, message: 'down' })
      .mockRejectedValueOnce({ status: 0, message: 'offline' })
      .mockResolvedValueOnce(detail('doc-1', 'processing'));
    const state = new DocumentsStoreState(fakeApi({ get }));
    state.documents.set(page(detail('doc-1', 'processing')));
    const poll = (state as unknown as { poll(id: string): Promise<void> }).poll.bind(state);
    await poll('doc-1');
    await poll('doc-1');
    await poll('doc-1');
    const delays = setTimeoutSpy.mock.calls.map((call) => call[1]);
    expect(delays).toEqual([3600, 7200, 1800]);
    state.stopPolling();
  });

  it('caps the poll backoff at 30 seconds', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const state = new DocumentsStoreState(fakeApi({ get: vi.fn().mockRejectedValue({ status: 503, message: 'down' }) }));
    const poll = (state as unknown as { poll(id: string): Promise<void> }).poll.bind(state);
    for (let attempt = 0; attempt < 8; attempt += 1) await poll('doc-1');
    expect(setTimeoutSpy.mock.calls.at(-1)?.[1]).toBe(30_000);
    state.stopPolling();
  });
});
