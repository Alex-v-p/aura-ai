import { createHash, webcrypto } from 'node:crypto';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type {
  ActiveGeneratedArtifactDetail,
  ActiveGeneratedArtifactSummary,
  DeletedGeneratedArtifactTombstone,
  GeneratedArtifactDetail,
  GeneratedArtifactKind,
  GeneratedArtifactPage,
  GeneratedArtifactPreview,
  GeneratedArtifactRevision,
} from '@aura/aura-api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARTIFACTS_API, type ArtifactBinary, type ArtifactsApi } from './artifacts-models';
import { ArtifactsStore } from './artifacts-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const DAY = 24 * 60 * 60 * 1000;
const LINEAGE = { taskId: null, runId: null, conversationId: null, workspaceId: null };
const MARKDOWN = 'text/markdown; charset=utf-8' as const;
const BODY = '# Heat pumps\n\nShort answer.';

function ascii(text: string): Uint8Array { return Uint8Array.from(text, (character) => character.charCodeAt(0)); }
function sha(text: string): string { return createHash('sha256').update(text, 'latin1').digest('hex'); }
function daysAgo(days: number): string { return new Date(Date.now() - days * DAY).toISOString(); }

function revision(number: number, overrides: Partial<GeneratedArtifactRevision> = {}): GeneratedArtifactRevision {
  return { revision: number, mediaType: MARKDOWN, sha256: sha(BODY), byteCount: BODY.length, creatorComponent: 'research', previousRevision: number > 1 ? number - 1 : null, createdAt: daysAgo(1), ...overrides };
}

function active(id: string, overrides: Partial<ActiveGeneratedArtifactDetail> = {}): ActiveGeneratedArtifactDetail {
  return {
    id, kind: 'research_report', title: `Report ${id}`, mediaType: MARKDOWN, contentState: 'active', currentRevision: 2, version: 4,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: daysAgo(2), updatedAt: daysAgo(1), lineage: LINEAGE, revision: revision(2), ...overrides,
  };
}

function card(id: string, kind: GeneratedArtifactKind = 'research_report', updatedAt = daysAgo(1)): ActiveGeneratedArtifactSummary {
  const detail = active(id, { kind, updatedAt });
  return {
    id: detail.id, kind: detail.kind, title: detail.title, mediaType: detail.mediaType, contentState: 'active', currentRevision: detail.currentRevision,
    version: detail.version, capabilities: detail.capabilities, createdAt: detail.createdAt, updatedAt: detail.updatedAt,
  };
}

function tombstone(id: string, contentState: DeletedGeneratedArtifactTombstone['contentState'], overrides: Partial<DeletedGeneratedArtifactTombstone> = {}): DeletedGeneratedArtifactTombstone {
  return {
    id, kind: 'research_report', title: null, mediaType: null, contentState, currentRevision: 2, version: 5,
    capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: contentState === 'deletion_failed', canReconcileCleanup: contentState === 'cleanup_unknown' },
    createdAt: daysAgo(2), updatedAt: daysAgo(0), lineage: LINEAGE,
    integrity: { revision: 2, sha256: sha(BODY), byteCount: BODY.length, createdAt: daysAgo(1) }, deletionAuditId: 'audit-1', ...overrides,
  };
}

function preview(id: string, rev = 2, text = BODY): GeneratedArtifactPreview {
  return { artifactId: id, revision: rev, mediaType: MARKDOWN, text, truncated: false };
}

function binary(text: string, contentLength = text.length): ArtifactBinary {
  const bytes = ascii(text);
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  return { body, contentType: MARKDOWN, contentLength, contentDisposition: 'attachment' };
}

function failure(status: number | null, text = 'request failed'): Error {
  return status === null ? new Error(text) : Object.assign(new Error(text), { status });
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

/** Mocks by method name; tests only hand them to `expect`, so the loose type is enough. */
type FakeApi = Record<keyof ArtifactsApi, unknown>;

function setup(overrides: Partial<FakeApi> = {}): { store: ArtifactsStore; api: FakeApi } {
  const api: FakeApi = {
    clearSession: vi.fn(),
    list: vi.fn(async (): Promise<GeneratedArtifactPage> => ({ items: [], nextCursor: null })),
    get: vi.fn(async (id: string): Promise<GeneratedArtifactDetail> => active(id)),
    revisions: vi.fn(async (): Promise<GeneratedArtifactRevision[]> => [revision(2), revision(1, { sha256: sha('old'), byteCount: 3 })]),
    preview: vi.fn(async (id: string, rev?: number): Promise<GeneratedArtifactPreview> => preview(id, rev ?? 2)),
    download: vi.fn(async (): Promise<ArtifactBinary> => binary(BODY)),
    delete: vi.fn(async (id: string): Promise<GeneratedArtifactDetail> => tombstone(id, 'deletion_pending')),
    retryCleanup: vi.fn(async (id: string): Promise<GeneratedArtifactDetail> => tombstone(id, 'deleted')),
    reconcileCleanup: vi.fn(async (id: string): Promise<GeneratedArtifactDetail> => tombstone(id, 'deleted')),
    restore: vi.fn(async (id: string): Promise<GeneratedArtifactDetail> => active(id, { currentRevision: 3, version: 5, revision: revision(3, { creatorComponent: 'aura.artifacts.restore@1', sha256: sha('old') }) })),
    ...overrides,
  };
  TestBed.configureTestingModule({ providers: [{ provide: ARTIFACTS_API, useValue: api }] });
  return { store: TestBed.inject(ArtifactsStore), api };
}

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ArtifactsStore list', () => {
  it('loads the first page and keeps its cursor', async () => {
    const { store, api } = setup({ list: vi.fn(async () => ({ items: [card('a'), card('b')], nextCursor: 'c1' })) });
    const pending = store.load();
    expect(store.loading()).toBe(true);
    await pending;
    expect(store.loading()).toBe(false);
    expect(store.listLoaded()).toBe(true);
    expect(store.items().map((item) => item.id)).toEqual(['a', 'b']);
    expect(store.page().nextCursor).toBe('c1');
    expect(api.list).toHaveBeenCalledWith(undefined, undefined, expect.any(AbortSignal));
  });

  it('keeps the cards on screen during a quiet refresh', async () => {
    const next = deferred<GeneratedArtifactPage>();
    const list = vi.fn().mockResolvedValueOnce({ items: [card('a')], nextCursor: null }).mockReturnValueOnce(next.promise);
    const { store } = setup({ list });
    await store.ensureList();
    const refresh = store.ensureList();
    expect(store.loading()).toBe(false);
    expect(store.items().map((item) => item.id)).toEqual(['a']);
    next.resolve({ items: [card('b'), card('a')], nextCursor: null });
    await refresh;
    expect(store.items().map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('keeps pages added with Load more when the drawer route refreshes the list', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ items: [card('a'), card('b')], nextCursor: 'c1' })
      .mockResolvedValueOnce({ items: [card('c')], nextCursor: 'c2' })
      .mockResolvedValueOnce({ items: [card('new'), card('a'), card('b')], nextCursor: 'c1' });
    const { store } = setup({ list });
    await store.ensureList();
    await store.loadMore();
    await store.ensureList();
    expect(store.items().map((item) => item.id)).toEqual(['new', 'a', 'b', 'c']);
    expect(store.page().nextCursor).toBe('c2');
  });

  it("doesn't abort a Load more in flight when the list is ensured again", async () => {
    const more = deferred<GeneratedArtifactPage>();
    const list = vi.fn().mockResolvedValueOnce({ items: [card('a')], nextCursor: 'c1' }).mockReturnValueOnce(more.promise);
    const { store } = setup({ list });
    await store.ensureList();
    const loading = store.loadMore();
    await store.ensureList();
    expect(list).toHaveBeenCalledTimes(2);
    expect((list.mock.calls[1]?.[2] as AbortSignal).aborted).toBe(false);
    more.resolve({ items: [card('b')], nextCursor: null });
    await loading;
    expect(store.items().map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('clears the cards for a non-quiet load', async () => {
    const next = deferred<GeneratedArtifactPage>();
    const list = vi.fn().mockResolvedValueOnce({ items: [card('a')], nextCursor: null }).mockReturnValueOnce(next.promise);
    const { store } = setup({ list });
    await store.load();
    const reload = store.load();
    expect(store.items()).toEqual([]);
    expect(store.loading()).toBe(true);
    next.resolve({ items: [card('a')], nextCursor: null });
    await reload;
  });

  it('appends the next page without duplicates and follows the cursor', async () => {
    const list = vi.fn(async (_media?: string, cursor?: string) =>
      cursor === 'c1' ? { items: [card('b'), card('c')], nextCursor: 'c2' } : cursor === 'c2' ? { items: [card('d')], nextCursor: null } : { items: [card('a'), card('b')], nextCursor: 'c1' });
    const { store } = setup({ list });
    await store.load();
    await store.loadMore();
    expect(store.items().map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(store.page().nextCursor).toBe('c2');
    expect(list.mock.calls[1]?.[1]).toBe('c1');
    await store.loadMore();
    expect(store.items().map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(store.page().nextCursor).toBeNull();
    await store.loadMore();
    expect(list).toHaveBeenCalledTimes(3);
    expect(store.loadingMore()).toBe(false);
  });

  it('ignores a late first-page response after a newer load', async () => {
    const first = deferred<GeneratedArtifactPage>();
    const list = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce({ items: [card('new')], nextCursor: null });
    const { store } = setup({ list });
    const stale = store.load();
    await store.load();
    first.resolve({ items: [card('old')], nextCursor: null });
    await stale;
    expect(store.items().map((item) => item.id)).toEqual(['new']);
    expect((list.mock.calls[0]?.[2] as AbortSignal).aborted).toBe(true);
  });

  it('shows the error message when the list fails', async () => {
    const { store } = setup({ list: vi.fn(async () => { throw failure(500, 'Aura could not complete that artifact action.'); }) });
    await store.load();
    expect(store.error()).toBe('Aura could not complete that artifact action.');
    expect(store.loading()).toBe(false);
    expect(store.signedOut()).toBe(false);
  });

  it('does not abort the list when a detail is opened', async () => {
    const page = deferred<GeneratedArtifactPage>();
    const list = vi.fn(() => page.promise);
    const { store } = setup({ list });
    const loading = store.load();
    await store.loadDetail('a');
    const listSignal = list.mock.calls[0]?.[2] as AbortSignal;
    expect(listSignal.aborted).toBe(false);
    expect(store.selected()?.id).toBe('a');
    page.resolve({ items: [card('a'), card('b')], nextCursor: null });
    await loading;
    expect(store.items().map((item) => item.id)).toEqual(['a', 'b']);
    store.clearSelection();
    expect(listSignal.aborted).toBe(false);
  });

  it('does not abort an open detail when the list reloads', async () => {
    const detail = deferred<GeneratedArtifactDetail>();
    const get = vi.fn(() => detail.promise);
    const { store } = setup({ get });
    const opening = store.loadDetail('a');
    await store.load();
    expect((get.mock.calls[0]?.[1] as AbortSignal).aborted).toBe(false);
    detail.resolve(active('a'));
    await opening;
    expect(store.selected()?.id).toBe('a');
  });
});

describe('ArtifactsStore filters', () => {
  async function loaded() {
    const items = [card('r1', 'research_report', daysAgo(2)), card('n1', 'generated_text', daysAgo(10)), card('d1', 'generated_data', daysAgo(40)), card('s1', 'research_source_manifest', daysAgo(100))];
    const harness = setup({ list: vi.fn(async () => ({ items, nextCursor: null })) });
    await harness.store.load();
    return harness.store;
  }

  it('shows everything without filters', async () => {
    const store = await loaded();
    expect(store.filtersActive()).toBe(false);
    expect(store.filteredItems().map((item) => item.id)).toEqual(['r1', 'n1', 'd1', 's1']);
  });

  it('filters by kind', async () => {
    const store = await loaded();
    store.setTypeFilter('research_report');
    expect(store.filtersActive()).toBe(true);
    expect(store.filteredItems().map((item) => item.id)).toEqual(['r1']);
    store.setTypeFilter('generated_data');
    expect(store.filteredItems().map((item) => item.id)).toEqual(['d1']);
  });

  it('filters by updated date', async () => {
    const store = await loaded();
    store.setTimeFilter('7d');
    expect(store.filteredItems().map((item) => item.id)).toEqual(['r1']);
    store.setTimeFilter('30d');
    expect(store.filteredItems().map((item) => item.id)).toEqual(['r1', 'n1']);
    store.setTimeFilter('90d');
    expect(store.filteredItems().map((item) => item.id)).toEqual(['r1', 'n1', 'd1']);
    expect(store.filtersActive()).toBe(true);
  });

  it('combines filters and clears them', async () => {
    const store = await loaded();
    store.setTypeFilter('generated_data');
    store.setTimeFilter('30d');
    expect(store.filteredItems()).toEqual([]);
    store.clearFilters();
    expect(store.typeFilter()).toBe('all');
    expect(store.timeFilter()).toBe('all');
    expect(store.filtersActive()).toBe(false);
    expect(store.filteredItems()).toHaveLength(4);
  });
});

describe('ArtifactsStore detail and preview', () => {
  it('loads the detail, its versions and the current preview', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    expect(store.selected()?.id).toBe('a');
    expect(store.lastOpenedId()).toBe('a');
    expect(store.revisions().map((entry) => entry.revision)).toEqual([2, 1]);
    expect(store.preview()?.text).toBe(BODY);
    expect(api.preview).toHaveBeenCalledWith('a', 2, expect.any(AbortSignal));
    expect(store.detailLoading()).toBe(false);
    expect(store.previewLoading()).toBe(false);
  });

  it('does not ask for a preview when the item cannot be previewed', async () => {
    const { store, api } = setup({ get: vi.fn(async (id: string) => active(id, { capabilities: { canPreview: false, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false } })) });
    await store.loadDetail('a');
    expect(api.preview).not.toHaveBeenCalled();
    expect(store.preview()).toBeNull();
  });

  it('marks an item this account may not open as no access, without signing out', async () => {
    const { store, api } = setup({ get: vi.fn(async () => { throw failure(403); }) });
    await store.loadDetail('theirs');
    expect(store.noAccess()).toBe(true);
    expect(store.signedOut()).toBe(false);
    expect(store.notFound()).toBe(false);
    expect(store.detailError()).toBeNull();
    expect(api.clearSession).not.toHaveBeenCalled();
    store.clearSelection();
    expect(store.noAccess()).toBe(false);
  });

  it('treats a malformed id (422) as not found', async () => {
    const { store } = setup({ get: vi.fn(async () => { throw failure(422, 'Invalid id'); }) });
    await store.loadDetail('not-a-real-id');
    expect(store.notFound()).toBe(true);
    expect(store.detailError()).toBeNull();
  });

  it('marks a missing item as not found', async () => {
    const { store } = setup({ get: vi.fn(async () => { throw failure(404, 'Not found'); }) });
    await store.loadDetail('missing');
    expect(store.notFound()).toBe(true);
    expect(store.selected()).toBeNull();
    expect(store.detailError()).toBeNull();
    expect(store.detailLoading()).toBe(false);
  });

  it('keeps a detail error separate from not found', async () => {
    const { store } = setup({ get: vi.fn(async () => { throw failure(500, 'Artifact details are unavailable.'); }) });
    await store.loadDetail('a');
    expect(store.notFound()).toBe(false);
    expect(store.detailError()).toBe('Artifact details are unavailable.');
  });

  it('does not publish a late detail response after the id changes', async () => {
    const first = deferred<GeneratedArtifactDetail>();
    const get = vi.fn((id: string) => (id === 'a' ? first.promise : Promise.resolve(active(id))));
    const { store } = setup({ get });
    const stale = store.loadDetail('a');
    await store.loadDetail('b');
    first.resolve(active('a'));
    await stale;
    expect(store.selected()?.id).toBe('b');
    expect((get.mock.calls[0]?.[1] as AbortSignal).aborted).toBe(true);
  });

  it('clearSelection aborts the open request and drops the item', async () => {
    const pending = deferred<GeneratedArtifactDetail>();
    const get = vi.fn(() => pending.promise);
    const { store } = setup({ get });
    const opening = store.loadDetail('a');
    store.clearSelection();
    pending.resolve(active('a'));
    await opening;
    expect((get.mock.calls[0]?.[1] as AbortSignal).aborted).toBe(true);
    expect(store.selected()).toBeNull();
    expect(store.detailLoading()).toBe(false);
  });

  it('updates the list card from the loaded detail', async () => {
    const { store } = setup({
      list: vi.fn(async () => ({ items: [card('a')], nextCursor: null })),
      get: vi.fn(async (id: string) => active(id, { title: 'Renamed' })),
    });
    await store.load();
    await store.loadDetail('a');
    expect(store.items()[0]?.title).toBe('Renamed');
    expect('lineage' in (store.items()[0] ?? {})).toBe(false);
  });

  it('reports a preview error and retries it', async () => {
    const previewMock = vi.fn().mockRejectedValueOnce(failure(503)).mockResolvedValueOnce(preview('a'));
    const { store } = setup({ preview: previewMock });
    await store.loadDetail('a');
    expect(store.selected()?.id).toBe('a');
    expect(store.previewError()).toBe(true);
    expect(store.preview()).toBeNull();
    expect(store.detailError()).toBeNull();
    await store.retryPreview();
    expect(store.previewError()).toBe(false);
    expect(store.preview()?.text).toBe(BODY);
    expect(previewMock).toHaveBeenCalledTimes(2);
  });

  it('opens the reader on the current version from the cached preview', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    await store.openReader();
    expect(store.reader()).toEqual({ revision: 2, current: true, preview: preview('a'), loading: false, error: false });
    expect(api.preview).toHaveBeenCalledTimes(1);
    store.closeReader();
    expect(store.reader()).toBeNull();
  });

  it('loads an older version for the reader', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    const opening = store.openReader(1);
    expect(store.reader()).toMatchObject({ revision: 1, current: false, loading: true });
    await opening;
    expect(api.preview).toHaveBeenLastCalledWith('a', 1, expect.any(AbortSignal));
    expect(store.reader()).toMatchObject({ revision: 1, current: false, loading: false, error: false, preview: { revision: 1 } });
  });

  it('shows a reader error when the older version fails', async () => {
    const previewMock = vi.fn().mockResolvedValueOnce(preview('a')).mockRejectedValueOnce(failure(500));
    const { store } = setup({ preview: previewMock });
    await store.loadDetail('a');
    await store.openReader(1);
    expect(store.reader()).toMatchObject({ revision: 1, loading: false, error: true, preview: null });
  });

  it('does not open the reader for a deleted item', async () => {
    const { store, api } = setup({ get: vi.fn(async (id: string) => tombstone(id, 'deleted')) });
    await store.loadDetail('a');
    await store.openReader();
    expect(store.reader()).toBeNull();
    expect(api.preview).not.toHaveBeenCalled();
  });
});

describe('ArtifactsStore download', () => {
  let created: Blob[];
  let clicked: Array<{ href: string; download: string }>;
  let revoke: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    created = [];
    clicked = [];
    revoke = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn((blob: Blob) => { created.push(blob); return 'blob:made-test'; }) });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revoke });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute('href') ?? '', download: this.download });
    });
  });

  it('saves the checked bytes and records a matching integrity check', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    const result = await store.download();
    expect(result).toEqual({ ok: true, filename: 'Report a.md' });
    expect(api.download).toHaveBeenCalledWith('a', 2, MARKDOWN, BODY.length, expect.any(AbortSignal));
    expect(store.integrity()).toEqual({ status: 'match', revision: 2 });
    expect(store.downloadError()).toBeNull();
    expect(store.downloading()).toBe(false);
    expect(created).toHaveLength(1);
    expect(created[0]?.type).toBe('text/markdown');
    expect(created[0]?.size).toBe(BODY.length);
    expect(clicked).toEqual([{ href: 'blob:made-test', download: 'Report a.md' }]);
    expect(document.body.querySelector('a[download]')).toBeNull();
  });

  it('clicks an anchor attached to the page and revokes the blob URL only after 30 seconds', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    let attached = false;
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(function (this: HTMLAnchorElement) { attached = this.isConnected; });
    const { store } = setup();
    await store.loadDetail('a');
    await store.download();
    expect(attached).toBe(true);
    expect(document.body.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    const revokeTimer = timers.mock.calls.find(([, delay]) => delay === 30_000);
    expect(revokeTimer).toBeDefined();
    (revokeTimer?.[0] as () => void)();
    expect(revoke).toHaveBeenCalledWith('blob:made-test');
  });

  it("saves without the SHA-256 check where Web Crypto is missing, and says it wasn't checked", async () => {
    vi.stubGlobal('crypto', { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) });
    const { store } = setup();
    expect(store.integrityCheckAvailable()).toBe(false);
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: true, filename: 'Report a.md' });
    expect(store.integrity()).toEqual({ status: 'not-checked', revision: 2 });
    expect(created).toHaveLength(1);
  });

  it('names an older version download and checks it against that version', async () => {
    const download = vi.fn(async () => binary('old'));
    const { store } = setup({ download });
    await store.loadDetail('a');
    const result = await store.download(1);
    expect(result).toEqual({ ok: true, filename: 'Report a (version 1).md' });
    expect(download).toHaveBeenCalledWith('a', 1, MARKDOWN, 3, expect.any(AbortSignal));
    expect(store.integrity()).toEqual({ status: 'match', revision: 1 });
  });

  it('saves nothing when the SHA-256 differs', async () => {
    const tampered = 'X'.repeat(BODY.length);
    const { store } = setup({ download: vi.fn(async () => binary(tampered)) });
    await store.loadDetail('a');
    const result = await store.download();
    expect(result).toEqual({ ok: false, filename: null });
    expect(store.downloadError()).toBe('mismatch');
    expect(store.integrity()).toEqual({ status: 'mismatch', revision: 2, expected: sha(BODY), actual: sha(tampered) });
    expect(created).toHaveLength(0);
    expect(clicked).toHaveLength(0);
  });

  it('saves nothing when the length differs', async () => {
    const { store } = setup({ download: vi.fn(async () => binary(BODY.slice(0, 5), 5)) });
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: false, filename: null });
    expect(store.downloadError()).toBe('mismatch');
    expect(created).toHaveLength(0);
  });

  it('saves nothing when the body is longer than authorized', async () => {
    const { store } = setup({ download: vi.fn(async () => binary(`${BODY}extra`)) });
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: false, filename: null });
    expect(store.downloadError()).toBe('mismatch');
    expect(created).toHaveLength(0);
  });

  it('treats a 422 from the API as a mismatch', async () => {
    const { store } = setup({ download: vi.fn(async () => { throw failure(422, 'The artifact download did not match its authorized revision.'); }) });
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: false, filename: null });
    expect(store.downloadError()).toBe('mismatch');
    expect(created).toHaveLength(0);
  });

  it('treats a server error as unavailable', async () => {
    const { store } = setup({ download: vi.fn(async () => { throw failure(500); }) });
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: false, filename: null });
    expect(store.downloadError()).toBe('unavailable');
    expect(store.integrity()).toEqual({ status: 'unchecked' });
    expect(store.downloading()).toBe(false);
  });

  it('does not download an item without the capability', async () => {
    const { store, api } = setup({ get: vi.fn(async (id: string) => active(id, { capabilities: { canPreview: true, canDownload: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false } })) });
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: false, filename: null });
    expect(api.download).not.toHaveBeenCalled();
  });

  it('drops a download that finishes after the item changed', async () => {
    const pending = deferred<ArtifactBinary>();
    const { store } = setup({ download: vi.fn(() => pending.promise) });
    await store.loadDetail('a');
    const downloading = store.download();
    expect(store.downloading()).toBe(true);
    await store.loadDetail('b');
    pending.resolve(binary(BODY));
    expect(await downloading).toEqual({ ok: false, filename: null });
    expect(created).toHaveLength(0);
    expect(store.downloadError()).toBeNull();
  });
});

describe('ArtifactsStore delete', () => {
  async function opened(overrides: Parameters<typeof setup>[0] = {}) {
    const harness = setup({ list: vi.fn(async () => ({ items: [card('a'), card('b')], nextCursor: null })), ...overrides });
    await harness.store.load();
    await harness.store.loadDetail('a');
    return harness;
  }

  it('returns deleted and replaces the list card with the tombstone', async () => {
    const { store, api } = await opened({ delete: vi.fn(async (id: string) => tombstone(id, 'deleted')) });
    expect(await store.delete()).toBe('deleted');
    expect(api.delete).toHaveBeenCalledWith('a', 4, expect.stringMatching(/^[0-9a-f]{32}$/), expect.any(AbortSignal));
    expect(store.selected()?.contentState).toBe('deleted');
    expect(store.items().map((item) => [item.id, item.contentState, item.title])).toEqual([['a', 'deleted', null], ['b', 'active', 'Report b']]);
    expect(store.preview()).toBeNull();
    expect(store.saving()).toBe(false);
  });

  it('returns pending for a deletion still in progress', async () => {
    const { store } = await opened();
    expect(await store.delete()).toBe('pending');
    expect(store.selected()?.contentState).toBe('deletion_pending');
    expect(store.items()[0]?.contentState).toBe('deletion_pending');
  });

  it('returns failed for a conflict and keeps the item', async () => {
    const { store } = await opened({ delete: vi.fn(async () => { throw failure(409, 'Version changed'); }) });
    expect(await store.delete()).toBe('failed');
    expect(store.selected()?.contentState).toBe('active');
    expect(store.items()[0]?.contentState).toBe('active');
    expect(store.saving()).toBe(false);
  });

  it('returns unknown when no answer came back or the server is unavailable', async () => {
    for (const error of [failure(null, 'network down'), failure(503), failure(0)]) {
      TestBed.resetTestingModule();
      const { store } = await opened({ delete: vi.fn(async () => { throw error; }) });
      expect(await store.delete()).toBe('unknown');
      expect(store.selected()?.contentState).toBe('active');
      expect(store.saving()).toBe(false);
    }
  });

  it('reuses the idempotency key after an unknown outcome', async () => {
    const remove = vi.fn().mockRejectedValueOnce(failure(503)).mockResolvedValueOnce(tombstone('a', 'deleted'));
    const { store } = await opened({ delete: remove });
    expect(await store.delete()).toBe('unknown');
    expect(await store.delete()).toBe('deleted');
    expect(remove.mock.calls[1]?.[2]).toBe(remove.mock.calls[0]?.[2]);
  });

  it('drops the idempotency key after a settled outcome', async () => {
    const remove = vi.fn().mockRejectedValueOnce(failure(409)).mockRejectedValueOnce(failure(409));
    const { store } = await opened({ delete: remove });
    expect(await store.delete()).toBe('failed');
    expect(await store.delete()).toBe('failed');
    expect(remove.mock.calls[1]?.[2]).not.toBe(remove.mock.calls[0]?.[2]);
  });

  it('signs out on 401 during delete and clears the lists', async () => {
    const { store, api } = await opened({ delete: vi.fn(async () => { throw failure(401); }) });
    expect(await store.delete()).toBe('failed');
    expect(store.signedOut()).toBe(true);
    expect(store.items()).toEqual([]);
    expect(store.selected()).toBeNull();
    expect(api.clearSession).toHaveBeenCalled();
  });

  it('does nothing without an open item', async () => {
    const { store, api } = setup();
    expect(await store.delete()).toBe('failed');
    expect(api.delete).not.toHaveBeenCalled();
  });
});

describe('ArtifactsStore cleanup', () => {
  async function failedDelete(overrides: Parameters<typeof setup>[0] = {}) {
    const harness = setup({ get: vi.fn(async (id: string) => tombstone(id, 'deletion_failed')), ...overrides });
    await harness.store.loadDetail('a');
    return harness;
  }

  it('retries cleanup with the current version and a stable key', async () => {
    const { store, api } = await failedDelete();
    const running = store.retryCleanup();
    expect(store.cleanupRunning()).toBe('retry');
    expect(store.saving()).toBe(true);
    expect(await running).toBe('ok');
    expect(api.retryCleanup).toHaveBeenCalledWith('a', 5, expect.stringMatching(/^[0-9a-f]{32}$/), expect.any(AbortSignal));
    expect(store.cleanupRunning()).toBeNull();
    expect(store.cleanupError()).toBe(false);
    expect(store.selected()?.contentState).toBe('deleted');
  });

  it('reports a failed retry', async () => {
    const { store } = await failedDelete({ retryCleanup: vi.fn(async () => { throw failure(500); }) });
    expect(await store.retryCleanup()).toBe('failed');
    expect(store.cleanupError()).toBe(true);
    expect(store.cleanupRunning()).toBeNull();
    expect(store.saving()).toBe(false);
  });

  it('reconciles cleanup', async () => {
    const { store, api } = await failedDelete({ get: vi.fn(async (id: string) => tombstone(id, 'cleanup_unknown')) });
    const running = store.reconcileCleanup();
    expect(store.cleanupRunning()).toBe('reconcile');
    expect(await running).toBe('ok');
    expect(api.reconcileCleanup).toHaveBeenCalledWith('a', 5, expect.any(String), expect.any(AbortSignal));
    expect(store.cleanupError()).toBe(false);
  });

  it('reports a failed reconcile', async () => {
    const { store } = await failedDelete({ reconcileCleanup: vi.fn(async () => { throw failure(409); }) });
    expect(await store.reconcileCleanup()).toBe('failed');
    expect(store.cleanupError()).toBe(true);
  });

  it('clears the cleanup error on the next attempt', async () => {
    const retry = vi.fn().mockRejectedValueOnce(failure(503)).mockResolvedValueOnce(tombstone('a', 'deleted'));
    const { store } = await failedDelete({ retryCleanup: retry });
    expect(await store.retryCleanup()).toBe('failed');
    expect(store.cleanupError()).toBe(true);
    expect(await store.retryCleanup()).toBe('ok');
    expect(store.cleanupError()).toBe(false);
    expect(retry.mock.calls[1]?.[2]).toBe(retry.mock.calls[0]?.[2]);
  });

  it('shows no access (not a sign-out) when cleanup answers 403', async () => {
    const { store, api } = await failedDelete({ retryCleanup: vi.fn(async () => { throw failure(403); }) });
    expect(await store.retryCleanup()).toBe('failed');
    expect(store.signedOut()).toBe(false);
    expect(store.noAccess()).toBe(true);
    expect(store.selected()).toBeNull();
    expect(store.cleanupError()).toBe(false);
    expect(api.clearSession).not.toHaveBeenCalled();
  });

  it('signs out when cleanup answers 401', async () => {
    const { store } = await failedDelete({ retryCleanup: vi.fn(async () => { throw failure(401); }) });
    expect(await store.retryCleanup()).toBe('failed');
    expect(store.signedOut()).toBe(true);
    expect(store.cleanupError()).toBe(false);
  });
});

describe('ArtifactsStore session', () => {
  it('signs out when the list returns 401', async () => {
    const { store, api } = setup({ list: vi.fn(async () => { throw failure(401); }) });
    await store.load();
    expect(store.signedOut()).toBe(true);
    expect(store.error()).toBeNull();
    expect(store.items()).toEqual([]);
    expect(store.loading()).toBe(false);
    expect(api.clearSession).toHaveBeenCalledOnce();
  });

  it('signs out when the detail returns 401 and clears pending flags', async () => {
    const { store, api } = setup({ get: vi.fn(async () => { throw failure(401); }) });
    await store.loadDetail('a');
    expect(store.signedOut()).toBe(true);
    expect(store.selected()).toBeNull();
    expect(store.detailLoading()).toBe(false);
    expect(store.saving()).toBe(false);
    expect(api.clearSession).toHaveBeenCalledOnce();
  });

  it('shows no access for the item, keeping the session and the list, when the preview returns 403', async () => {
    const { store, api } = setup({ list: vi.fn(async () => ({ items: [card('a')], nextCursor: null })), preview: vi.fn(async () => { throw failure(403); }) });
    await store.load();
    await store.loadDetail('a');
    expect(store.signedOut()).toBe(false);
    expect(store.noAccess()).toBe(true);
    expect(store.previewError()).toBe(false);
    expect(store.selected()).toBeNull();
    expect(store.items().map((item) => item.id)).toEqual(['a']);
    expect(api.clearSession).not.toHaveBeenCalled();
  });

  it.each(['revisions', 'download', 'delete'] as const)('treats a 403 from %s as no access to the item, not a sign-out', async (method) => {
    vi.stubGlobal('crypto', webcrypto);
    const { store, api } = setup({ [method]: vi.fn(async () => { throw failure(403); }) });
    await store.load();
    await store.loadDetail('a');
    if (method === 'download') expect(await store.download()).toEqual({ ok: false, filename: null });
    if (method === 'delete') expect(await store.delete()).toBe('failed');
    expect(store.noAccess()).toBe(true);
    expect(store.signedOut()).toBe(false);
    expect(store.downloadError()).toBeNull();
    expect(api.clearSession).not.toHaveBeenCalled();
  });

  it('opening the reader on a 403 shows no access', async () => {
    const preview = vi.fn().mockResolvedValueOnce({ artifactId: 'a', revision: 2, mediaType: MARKDOWN, text: 'x', truncated: false }).mockRejectedValueOnce(failure(403));
    const { store } = setup({ preview });
    await store.loadDetail('a');
    await store.openReader(1);
    expect(store.noAccess()).toBe(true);
    expect(store.reader()).toBeNull();
    expect(store.signedOut()).toBe(false);
  });

  it('signs out when the download returns 401', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const { store } = setup({ list: vi.fn(async () => ({ items: [card('a')], nextCursor: null })), download: vi.fn(async () => { throw failure(401); }) });
    await store.load();
    await store.loadDetail('a');
    expect(await store.download()).toEqual({ ok: false, filename: null });
    expect(store.signedOut()).toBe(true);
    expect(store.downloadError()).toBeNull();
    expect(store.items()).toEqual([]);
  });

  it('a successful load clears signed out', async () => {
    const list = vi.fn().mockRejectedValueOnce(failure(401)).mockResolvedValueOnce({ items: [card('a')], nextCursor: null });
    const { store } = setup({ list });
    await store.load();
    expect(store.signedOut()).toBe(true);
    await store.load();
    expect(store.signedOut()).toBe(false);
    expect(store.items()).toHaveLength(1);
  });

  it('resetSessionState forgets the list, the filters and the open item', async () => {
    const page = deferred<GeneratedArtifactPage>();
    const list = vi.fn().mockResolvedValueOnce({ items: [card('a')], nextCursor: 'c1' }).mockReturnValueOnce(page.promise);
    const { store, api } = setup({ list });
    await store.load();
    await store.loadDetail('a');
    store.setTypeFilter('research_report');
    store.setTimeFilter('7d');
    const refresh = store.load({ quiet: true });
    store.resetSessionState();
    expect((list.mock.calls[1]?.[2] as AbortSignal).aborted).toBe(true);
    page.resolve({ items: [card('late')], nextCursor: null });
    await refresh;
    expect(store.items()).toEqual([]);
    expect(store.page().nextCursor).toBeNull();
    expect(store.listLoaded()).toBe(false);
    expect(store.typeFilter()).toBe('all');
    expect(store.timeFilter()).toBe('all');
    expect(store.selected()).toBeNull();
    expect(store.lastOpenedId()).toBeNull();
    expect(store.resetEpoch()).toBe(1);
    expect(api.clearSession).toHaveBeenCalledOnce();
  });

  it('clearRouteState keeps the list and filters', async () => {
    const { store } = setup({ list: vi.fn(async () => ({ items: [card('a')], nextCursor: null })) });
    await store.load();
    await store.loadDetail('a');
    store.setTypeFilter('research_report');
    store.clearRouteState();
    expect(store.selected()).toBeNull();
    expect(store.items()).toHaveLength(1);
    expect(store.typeFilter()).toBe('research_report');
  });
});

describe('ArtifactsStore versions', () => {
  const mock = (value: unknown) => value as ReturnType<typeof vi.fn>;

  it('restores an earlier version with the item version and a stable key, then reloads', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    const restored = active('a', { currentRevision: 3, version: 5, revision: revision(3, { creatorComponent: 'aura.artifacts.restore@1' }) });
    mock(api.get).mockResolvedValueOnce(restored);
    mock(api.revisions).mockResolvedValueOnce([revision(3), revision(2), revision(1)]);
    const outcome = await store.restore(1);
    expect(outcome).toEqual({ status: 'restored', revision: 3 });
    expect(api.restore).toHaveBeenCalledWith('a', 1, 4, expect.stringMatching(/^[0-9a-f]{32}$/), expect.any(AbortSignal));
    expect(store.revisions().map((entry) => entry.revision)).toEqual([3, 2, 1]);
    expect(store.saving()).toBe(false);
  });

  it('never restores the current version', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    expect(await store.restore(2)).toEqual({ status: 'failed' });
    expect(api.restore).not.toHaveBeenCalled();
  });

  it('keeps the same idempotency key after an unanswered restore', async () => {
    const restore = vi.fn()
      .mockRejectedValueOnce(failure(null))
      .mockResolvedValueOnce(active('a', { currentRevision: 3, version: 5, revision: revision(3) }));
    const { store } = setup({ restore });
    await store.loadDetail('a');
    expect(await store.restore(1)).toEqual({ status: 'unknown' });
    expect((await store.restore(1)).status).toBe('restored');
    expect(restore.mock.calls[0][3]).toBe(restore.mock.calls[1][3]);
  });

  it('reloads the item on a version conflict', async () => {
    const { store, api } = setup({ restore: vi.fn(async () => { throw failure(409); }) });
    await store.loadDetail('a');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(await store.restore(1)).toEqual({ status: 'conflict' });
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(store.selected()?.contentState).toBe('active');
  });

  it('reloads the item when the version is gone (404)', async () => {
    const { store, api } = setup({ restore: vi.fn(async () => { throw failure(404); }) });
    await store.loadDetail('a');
    expect(await store.restore(1)).toEqual({ status: 'conflict' });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('does not reuse the loaded preview for a newer current version', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    store.selected.set(active('a', { currentRevision: 3, version: 5, revision: revision(3) }));
    expect((await store.revisionPreview(3))?.revision).toBe(3);
    expect(api.preview).toHaveBeenLastCalledWith('a', 3, expect.any(AbortSignal));
  });

  it('says failed when the server refuses, and signs out on 401', async () => {
    const refused = setup({ restore: vi.fn(async () => { throw failure(422); }) });
    await refused.store.loadDetail('a');
    expect(await refused.store.restore(1)).toEqual({ status: 'failed' });
    TestBed.resetTestingModule();
    const expired = setup({ restore: vi.fn(async () => { throw failure(401); }) });
    await expired.store.loadDetail('a');
    expect(await expired.store.restore(1)).toEqual({ status: 'failed' });
    expect(expired.store.signedOut()).toBe(true);
  });

  it('caches version previews for Compare and reuses the loaded current preview', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    const before = mock(api.preview).mock.calls.length;
    expect((await store.revisionPreview(2))?.revision).toBe(2);
    expect((await store.revisionPreview(1))?.revision).toBe(1);
    expect((await store.revisionPreview(1))?.revision).toBe(1);
    expect(mock(api.preview).mock.calls.length).toBe(before + 1);
  });

  it('returns null when a version preview fails, and forgets the cache with the selection', async () => {
    const { store, api } = setup();
    await store.loadDetail('a');
    mock(api.preview).mockRejectedValueOnce(failure(503));
    expect(await store.revisionPreview(1)).toBeNull();
    expect((await store.revisionPreview(1))?.revision).toBe(1);
    store.clearSelection();
    expect(await store.revisionPreview(1)).toBeNull();
  });
});
