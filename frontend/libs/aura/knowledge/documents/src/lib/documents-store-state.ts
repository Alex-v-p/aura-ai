import { computed, signal } from '@angular/core';
import type { DocumentDetail, DocumentPage, DocumentSearchResultPage, DocumentSummary, DocumentUploadSession } from '@aura/aura-api-client';
import { EphemeralDocumentOperationKeys, type DocumentApi, type DocumentPreview, type DocumentTypeFilter, type DocumentUploadItem, documentFileRejection, matchesTypeFilter, mediaTypeForFile, validateDocumentFile } from './documents-models';

/** Emitted once a deleted file is gone from the server (poll answers 404); the page toasts "File deleted.". */
export interface DocumentDeletedEvent { readonly id: string; readonly filename: string; readonly seq: number }

const DOCUMENT_POLL_MS = 1800;
const DOCUMENT_POLL_MAX_MS = 30_000;

type ApiFailure = { readonly status?: number; readonly message?: string };

/** Undecorated state core for fast unit tests; DocumentsStore supplies Angular DI. */
export class DocumentsStoreState {
  private readonly api: DocumentApi;
  private requestGeneration = 0;
  private collectionGeneration = 0;
  private detailGeneration = 0;
  private pollers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pollFailures = new Map<string, number>();
  /** Query of the last successful collection load; null until the first one. */
  private loadedQuery: string | null = null;
  /** Collection filter of the last successful collection load. */
  private loadedFilter: string | null = null;
  private readonly controllers = new Map<string, AbortController>();
  private readonly downloadReaders = new Map<string, ReadableStreamDefaultReader<Uint8Array>>();
  private readonly objectUrls = new Set<string>();
  private downloadSequence = 0;
  private readonly uploadKeys = new EphemeralDocumentOperationKeys();
  private readonly uploadSessions = new Map<string, DocumentUploadSession>();
  private readonly mutationKeys = new EphemeralDocumentOperationKeys();
  private sessionResetHandler: ((status?: 401 | 403) => void) | null = null;
  readonly documents = signal<DocumentPage>({ items: [], nextCursor: null });
  readonly selected = signal<DocumentDetail | null>(null);
  readonly preview = signal<DocumentPreview | null>(null);
  readonly searchResults = signal<DocumentSearchResultPage | null>(null);
  readonly query = signal('');
  readonly loading = signal(false);
  readonly detailLoading = signal(false);
  readonly previewLoading = signal(false);
  readonly actionLoading = signal(false);
  readonly error = signal<string | null>(null);
  readonly authRequired = signal(false);
  readonly permissionDenied = signal(false);
  readonly detailError = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly uploads = signal<ReadonlyArray<DocumentUploadItem>>([]);
  readonly resetEpoch = signal(0);
  /** "We couldn't load more files." under the loaded rows (loaded rows stay). */
  readonly loadMoreError = signal(false);
  /** "Search isn't working right now" banner. */
  readonly searchError = signal(false);
  /** "The preview couldn't be loaded." inside the preview box (FILE-07). */
  readonly previewError = signal(false);
  /** Download progress 0–100 while saving ("Downloading… 40%"), null when idle. */
  readonly downloadProgress = signal<number | null>(null);
  /** "The original file couldn't be downloaded" banner. */
  readonly downloadError = signal(false);
  /** Inline error inside the delete dialog (FILE-08), exact board copy. */
  readonly deleteError = signal<string | null>(null);
  /** Inline error after "Try reading again" failed. */
  readonly retryError = signal<string | null>(null);
  /** File type chip (FILE-05); filters loaded rows only. */
  readonly typeFilter = signal<DocumentTypeFilter>('all');
  readonly lastDeleted = signal<DocumentDeletedEvent | null>(null);
  /** The detail answered 404: "We can't find this file" (FILE-11). */
  readonly detailNotFound = signal(false);
  /** Collection the library list is limited to (`?collection=` on /documents); null for all files. */
  readonly collectionFilter = signal<string | null>(null);
  /** The filtered list answered 404: "This collection no longer exists". */
  readonly collectionMissing = signal(false);
  private deletedSequence = 0;
  readonly hasMore = computed(() => this.documents().nextCursor !== null);
  /** Loaded rows after the type chip (FILE-05). */
  readonly filteredDocuments = computed(() => { const filter = this.typeFilter(); return this.documents().items.filter((item) => matchesTypeFilter(item.mediaType, filter)); });
  readonly visibleDocuments = computed(() => this.searchResults()?.items.length ? [] : this.documents().items);

  constructor(api: DocumentApi) { this.api = api; }
  async load(query = this.query()): Promise<void> {
    const generation = this.requestGeneration; const collectionGeneration = ++this.collectionGeneration;
    const filter = this.collectionFilter();
    this.query.set(query); this.loading.set(true); this.error.set(null); this.searchError.set(false); this.loadMoreError.set(false); this.authRequired.set(false); this.permissionDenied.set(false); this.notice.set(null); this.collectionMissing.set(false);
    try { const page = query.trim() ? await this.api.search(query.trim()) : filter ? await this.api.list(undefined, filter) : await this.api.list(); if (!this.isCurrentCollection(generation, collectionGeneration)) return; this.loadedQuery = query; this.loadedFilter = filter; if (query.trim()) this.searchResults.set(page as DocumentSearchResultPage); else { this.searchResults.set(null); this.documents.set(page as DocumentPage); this.startPolling((page as DocumentPage).items); } }
    catch (error: unknown) { const status = apiStatus(error); const current = this.isCurrentCollection(generation, collectionGeneration); if ((status === 401 || status === 403) && current) { this.handleAuth(error); this.error.set(errorMessage(error, 'Your document library is temporarily unavailable.')); this.authRequired.set(status === 401); this.permissionDenied.set(status === 403); } else if (current && status === 404 && filter && !query.trim()) this.markCollectionMissing(); else if (current) { if (query.trim()) this.searchError.set(true); else this.error.set(errorMessage(error, 'Your document library is temporarily unavailable.')); } }
    finally { if (this.isCurrentCollection(generation, collectionGeneration)) this.loading.set(false); }
  }
  async loadMore(): Promise<void> { const cursor = this.documents().nextCursor; if (!cursor || this.loading()) return; const generation = this.requestGeneration; const collectionGeneration = this.collectionGeneration; const filter = this.collectionFilter(); this.loading.set(true); this.loadMoreError.set(false); try { const page = filter ? await this.api.list(cursor, filter) : await this.api.list(cursor); if (generation !== this.requestGeneration || collectionGeneration !== this.collectionGeneration) return; this.documents.update((current) => ({ items: [...current.items, ...page.items], nextCursor: page.nextCursor })); this.startPolling(page.items); } catch (error: unknown) { const status = apiStatus(error); const current = this.isCurrentCollection(generation, collectionGeneration); if ((status === 401 || status === 403) && current) { this.handleAuth(error); this.error.set(errorMessage(error, 'More documents could not be loaded.')); this.authRequired.set(status === 401); this.permissionDenied.set(status === 403); } else if (current && status === 404 && filter) this.markCollectionMissing(); else if (current) this.loadMoreError.set(true); } finally { if (this.isCurrentCollection(generation, collectionGeneration)) this.loading.set(false); } }
  async loadDetail(id: string): Promise<void> { const generation = this.requestGeneration; this.detailLoading.set(true); this.detailError.set(null); this.preview.set(null); this.previewError.set(false); this.downloadError.set(false); this.deleteError.set(null); this.retryError.set(null); this.detailNotFound.set(false); if (this.selected()?.id !== id) this.selected.set(null); const detailGeneration = ++this.detailGeneration; try { const detail = await this.api.get(id); if (!this.isCurrentDetail(generation, detailGeneration)) return; this.selected.set(detail); this.replaceSummary(detail); if (detail.status === 'ready') void this.loadPreview(id, generation, detailGeneration); } catch (error: unknown) { const status = apiStatus(error); const current = this.isCurrentDetail(generation, detailGeneration); if ((status === 401 || status === 403) && current) { this.handleAuth(error); this.authRequired.set(status === 401); this.permissionDenied.set(status === 403); this.detailError.set(errorMessage(error, 'This document is unavailable.')); } else if (current && (status === 404 || status === 422)) this.detailNotFound.set(true); else if (current) this.detailError.set(errorMessage(error, 'This document is unavailable.')); } finally { if (this.isCurrentDetail(generation, detailGeneration)) this.detailLoading.set(false); } }
  async loadPreview(id: string, generation = this.requestGeneration, detailGeneration = this.detailGeneration): Promise<void> { this.previewLoading.set(true); this.previewError.set(false); try { const preview = await this.api.preview(id); if (this.isCurrentDetail(generation, detailGeneration) && this.selected()?.id === id) this.preview.set(preview); } catch (error: unknown) { const status = apiStatus(error); const current = this.isCurrentDetail(generation, detailGeneration); if ((status === 401 || status === 403) && current) { this.handleAuth(error); this.authRequired.set(status === 401); this.permissionDenied.set(status === 403); } else if (current && status !== 501) this.previewError.set(true); } finally { if (this.isCurrentDetail(generation, detailGeneration)) this.previewLoading.set(false); } }
  async upload(file: File, operationKey = this.key()): Promise<boolean> { const key = operationKey; const mediaType = mediaTypeForFile(file); const validation = validateDocumentFile(file); const rejection = documentFileRejection(file); if (!this.uploads().some((item) => item.key === key)) this.addUpload({ key, filename: file.name, byteCount: file.size, mediaType, progress: 0, state: validation ? 'failed' : 'creating', message: validation, documentId: null, documentVersion: null, retryable: false, rejection, failure: null, ...(validation ? {} : { file }) }); else this.patchUpload(key, { state: 'creating', progress: 0, message: null, failure: null }); if (validation || !mediaType) return false; const idempotencyKey = this.uploadKeys.get(key); const controller = new AbortController(); this.controllers.set(key, controller); const generation = this.requestGeneration; try { const session = this.uploadSessions.get(key) ?? await this.api.createUpload({ filename: file.name, mediaType, byteCount: file.size }, idempotencyKey, controller.signal); if (controller.signal.aborted) { this.uploadSessions.delete(key); return false; } this.uploadSessions.set(key, session); if (generation !== this.requestGeneration) return false; this.patchUpload(key, { state: 'uploading', documentId: session.documentId, documentVersion: session.version }); const receipt = await this.api.uploadContent(session, file, (loaded, total) => { if (generation === this.requestGeneration) this.patchUpload(key, { progress: total ? Math.round(loaded / total * 100) : 0 }); }, idempotencyKey, controller.signal); if (generation !== this.requestGeneration) return false; this.patchUpload(key, { progress: 100, state: receipt.duplicate ? 'duplicate' : uploadState(receipt.document.status), message: receipt.duplicate ? 'you already have this file, so nothing new was added' : uploadStatusMessage(receipt.document), documentId: receipt.document.id, documentVersion: receipt.document.version, retryable: Boolean(receipt.document.failure?.retryable), failure: receipt.document.status === 'failed' ? receipt.document.failure : null, file: undefined }); this.upsert(receipt.document); if (!receipt.duplicate) this.reconcileUpload(receipt.document); this.startPolling([receipt.document]); this.uploadKeys.forget(key); this.uploadSessions.delete(key); return true; } catch (error: unknown) { if (generation === this.requestGeneration) { const canceled = apiStatus(error) === 0 && /canceled/i.test(String((error as Error).message)); const rejected = !canceled && isKnownRejection(error); this.patchUpload(key, { state: canceled ? 'canceled' : 'failed', message: canceled ? 'upload canceled' : rejected ? errorMessage(error, 'Aura could not add this file.') : 'the upload was interrupted. Check your connection and try again.', retryable: false, ...(rejected ? { file: undefined } : {}) }); if (canceled || rejected) { this.uploadKeys.forget(key); this.uploadSessions.delete(key); } this.handleAuth(error); } return false; } finally { this.controllers.delete(key); } }
  retryUpload(key: string): void { const item = this.uploads().find((upload) => upload.key === key); if (!item) return; if (item.documentId && item.documentVersion && item.retryable) { void this.retryProcessingUpload(item); return; } if (item.file) void this.upload(item.file, key); }
  cancelUpload(key: string): void { const controller = this.controllers.get(key); if (!controller) return; controller.abort(); this.patchUpload(key, { state: 'canceled', message: 'upload canceled' }); this.uploadKeys.forget(key); this.uploadSessions.delete(key); }
  removeUpload(key: string): void { this.controllers.get(key)?.abort(); this.controllers.delete(key); this.uploadKeys.forget(key); this.uploadSessions.delete(key); this.uploads.update((items) => items.filter((item) => item.key !== key)); }
  signIn(): void { this.api.startLogin?.(); }
  async retry(id: string, version: number): Promise<boolean> { this.retryError.set(null); const key = `retry:${id}`; const idempotencyKey = this.mutationKeys.get(key); return this.mutate(async (generation) => { const detail = await this.api.retry(id, { expectedVersion: version }, idempotencyKey); if (generation !== this.requestGeneration) return; this.mutationKeys.forget(key); this.selected.set(detail); this.replaceSummary(detail); this.reconcileUpload(detail); this.startPolling([detail]); }, key, (error) => this.retryError.set(apiStatus(error) === 409 ? 'This file changed in another tab. Close this and try again.' : "Aura couldn't start reading this file again. Try again in a moment.")); }
  async download(id: string, filename: string): Promise<boolean> { this.downloadError.set(false); const generation = this.requestGeneration; const key = `download:${++this.downloadSequence}`; const controller = new AbortController(); this.controllers.set(key, controller); let objectUrl: string | null = null; let reader: ReadableStreamDefaultReader<Uint8Array> | null = null; try { const response = await this.api.download(id, controller.signal); if (generation !== this.requestGeneration || controller.signal.aborted) return false; reader = response.body.getReader(); this.downloadReaders.set(key, reader); const chunks: Uint8Array[] = []; let loaded = 0; this.downloadProgress.set(0); while (true) { const part = await reader.read(); if (generation !== this.requestGeneration || controller.signal.aborted) { await reader.cancel().catch(() => undefined); return false; } if (part.done) break; chunks.push(part.value); loaded += part.value.byteLength; if (response.contentLength > 0) this.downloadProgress.set(Math.min(100, Math.round(loaded / response.contentLength * 100))); } this.downloadReaders.delete(key); if (generation !== this.requestGeneration || controller.signal.aborted) return false; objectUrl = URL.createObjectURL(new Blob(chunks.map((chunk) => chunk.slice().buffer as ArrayBuffer), { type: response.contentType })); this.objectUrls.add(objectUrl); if (generation !== this.requestGeneration || controller.signal.aborted) { this.revokeObjectUrl(objectUrl); objectUrl = null; return false; } const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = filename; anchor.click(); const ownedUrl = objectUrl; objectUrl = null; setTimeout(() => this.revokeObjectUrl(ownedUrl), 0); return true; } catch (error: unknown) { if (generation === this.requestGeneration && !controller.signal.aborted) { this.downloadError.set(true); this.handleAuth(error); } return false; } finally { if (generation === this.requestGeneration) this.downloadProgress.set(null); this.downloadReaders.delete(key); this.controllers.delete(key); if (objectUrl) this.revokeObjectUrl(objectUrl); } }
  /** Starts deletion: the row stays dimmed with "Deleting…" until the server finishes (poll 404), then `lastDeleted` fires. */
  async remove(id: string, version: number): Promise<boolean> { this.deleteError.set(null); const key = `delete:${id}`; const idempotencyKey = this.mutationKeys.get(key); return this.mutate(async (generation) => { const receipt = await this.api.delete(id, { expectedVersion: version }, idempotencyKey); if (generation !== this.requestGeneration) return; this.mutationKeys.forget(key); this.documents.update((page) => ({ ...page, items: page.items.map((item) => item.id === id ? { ...item, status: 'deleting' as const, version: receipt.version, updatedAt: receipt.acceptedAt } : item) })); this.searchResults.update((page) => page ? { ...page, items: page.items.filter((item) => item.documentId !== id) } : page); const selected = this.selected(); if (selected?.id === id) this.selected.set({ ...selected, status: 'deleting', version: receipt.version, updatedAt: receipt.acceptedAt }); this.uploads.update((items) => items.filter((item) => item.documentId !== id)); if (!this.pollers.has(id)) this.schedulePoll(id); }, key, (error) => this.deleteError.set(deleteErrorMessage(error))); }
  clearSelection(): void { ++this.detailGeneration; this.selected.set(null); this.preview.set(null); this.detailError.set(null); this.previewLoading.set(false); this.previewError.set(false); this.detailNotFound.set(false); this.downloadError.set(false); this.deleteError.set(null); this.retryError.set(null); this.detailLoading.set(false); }
  /** Search box draft → server search (or the full list when cleared). */
  search(query: string): Promise<void> { return this.load(query); }
  setTypeFilter(filter: DocumentTypeFilter): void { this.typeFilter.set(filter); }
  /**
   * Limits the library list to one collection (null shows all files). Always reloads from the first
   * page, so the cursor and "load more" state start over; responses for the previous filter are dropped.
   * A search in progress keeps running unscoped (search has no collection filter).
   */
  setCollectionFilter(id: string | null): Promise<void> {
    if (id !== this.collectionFilter()) this.documents.set({ items: [], nextCursor: null });
    this.collectionFilter.set(id); this.collectionMissing.set(false); this.loadMoreError.set(false);
    return this.load();
  }
  stopPolling(): void { this.pollers.forEach((timer) => clearTimeout(timer)); this.pollers.clear(); }
  /**
   * Page entry: /documents and /documents/:id are separate routes, so the page is rebuilt on every
   * drawer open/close. Reuse what is already loaded for the current query (keeps paging and search)
   * and only resume polling; load when nothing was loaded yet or the last load failed.
   */
  ensureLoaded(): Promise<void> {
    if (this.loadedQuery !== null && this.loadedQuery === this.query() && this.loadedFilter === this.collectionFilter() && !this.collectionMissing() && !this.error() && !this.searchError() && !this.loading()) {
      this.startPolling(this.documents().items); const selected = this.selected(); if (selected) this.startPolling([selected]);
      return Promise.resolve();
    }
    return this.load();
  }
  /** Leaving Files: the next ensureLoaded() loads fresh (no search, all types) instead of reusing these rows. */
  forgetLoaded(): void { if (this.collectionFilter() !== null || this.loadedFilter !== null) { ++this.collectionGeneration; this.documents.set({ items: [], nextCursor: null }); this.loading.set(false); } this.loadedQuery = null; this.loadedFilter = null; this.query.set(''); this.searchResults.set(null); this.typeFilter.set('all'); this.collectionFilter.set(null); this.collectionMissing.set(false); }
  /** Reads the pending "File deleted." event once and clears it, so a rebuilt page never re-toasts it. */
  consumeDeleted(): DocumentDeletedEvent | null { const deleted = this.lastDeleted(); if (deleted) this.lastDeleted.set(null); return deleted; }
  registerSessionResetHandler(handler: ((status?: 401 | 403) => void) | null): void { this.sessionResetHandler = handler; }
  resetSessionState(): void { this.loadedQuery = null; this.loadedFilter = null; this.pollFailures.clear(); ++this.requestGeneration; ++this.collectionGeneration; ++this.detailGeneration; this.stopPolling(); this.controllers.forEach((controller) => controller.abort()); this.controllers.clear(); this.downloadReaders.forEach((reader) => void reader.cancel().catch(() => undefined)); this.downloadReaders.clear(); this.objectUrls.forEach((url) => this.revokeObjectUrl(url)); this.objectUrls.clear(); this.uploadKeys.clear(); this.uploadSessions.clear(); this.mutationKeys.clear(); this.api.clearSession?.(); this.documents.set({ items: [], nextCursor: null }); this.selected.set(null); this.preview.set(null); this.searchResults.set(null); this.query.set(''); this.uploads.set([]); this.loading.set(false); this.detailLoading.set(false); this.previewLoading.set(false); this.actionLoading.set(false); this.authRequired.set(false); this.permissionDenied.set(false); this.error.set(null); this.detailError.set(null); this.notice.set(null); this.loadMoreError.set(false); this.searchError.set(false); this.previewError.set(false); this.downloadProgress.set(null); this.downloadError.set(false); this.deleteError.set(null); this.retryError.set(null); this.typeFilter.set('all'); this.lastDeleted.set(null); this.detailNotFound.set(false); this.collectionFilter.set(null); this.collectionMissing.set(false); this.resetEpoch.update((value) => value + 1); }
  private async mutate(action: (generation: number) => Promise<void>, operationKey?: string, onError?: (error: unknown) => void): Promise<boolean> { const generation = this.requestGeneration; this.actionLoading.set(true); this.notice.set(null); try { await action(generation); return generation === this.requestGeneration; } catch (error: unknown) { const status = apiStatus(error); if (generation === this.requestGeneration) { if (status === 401 || status === 403) { this.handleAuth(error); this.authRequired.set(status === 401); this.permissionDenied.set(status === 403); this.detailError.set(errorMessage(error, 'That document action could not be completed.')); } else { if (onError) onError(error); else this.notice.set(errorMessage(error, 'That document action could not be completed.')); if (operationKey && isKnownRejection(error)) this.mutationKeys.forget(operationKey); } } return false; } finally { if (generation === this.requestGeneration) this.actionLoading.set(false); } }
  private startPolling(items: ReadonlyArray<DocumentSummary | DocumentDetail>): void { items.filter((item) => item.status === 'uploading' || item.status === 'queued' || item.status === 'processing' || item.status === 'deleting').forEach((item) => { if (!this.pollers.has(item.id)) this.schedulePoll(item.id); }); }
  /** Poll delay: 1.8 s, doubled after each failed poll (5xx/network) up to 30 s, reset on success. */
  private schedulePoll(id: string): void { const failures = this.pollFailures.get(id) ?? 0; const delay = Math.min(DOCUMENT_POLL_MAX_MS, DOCUMENT_POLL_MS * 2 ** failures); this.pollers.set(id, setTimeout(() => void this.poll(id), delay)); }
  private async poll(id: string): Promise<void> { this.pollers.delete(id); const generation = this.requestGeneration; try { const detail = await this.api.get(id); if (generation !== this.requestGeneration) return; this.pollFailures.delete(id); if (detail.status === 'deleting') { this.replaceSummary(detail); if (this.selected()?.id === id) this.selected.set(detail); } else { this.upsert(detail); this.reconcileUpload(detail); if (this.selected()?.id === id) this.selected.set(detail); } if (detail.status === 'uploading' || detail.status === 'queued' || detail.status === 'processing' || detail.status === 'deleting') this.schedulePoll(id); } catch (error: unknown) { const status = apiStatus(error); const current = generation === this.requestGeneration; if ((status === 401 || status === 403) && current) { this.handleAuth(error); this.authRequired.set(status === 401); this.permissionDenied.set(status === 403); return; } if (current && status === 404) { this.pollFailures.delete(id); this.forgetDeleted(id); } else if (current) { this.pollFailures.set(id, (this.pollFailures.get(id) ?? 0) + 1); this.schedulePoll(id); } } }
  private forgetDeleted(id: string): void { const filename = this.documents().items.find((item) => item.id === id)?.filename ?? (this.selected()?.id === id ? this.selected()?.filename : undefined) ?? ''; const wasDeleting = this.documents().items.some((item) => item.id === id && item.status === 'deleting') || (this.selected()?.id === id && this.selected()?.status === 'deleting'); this.documents.update((page) => ({ ...page, items: page.items.filter((item) => item.id !== id) })); if (wasDeleting) this.lastDeleted.set({ id, filename, seq: ++this.deletedSequence }); }
  private async retryProcessingUpload(item: DocumentUploadItem): Promise<void> { if (!item.documentId || !item.documentVersion) return; const generation = this.requestGeneration; const operationKey = `retry:${item.documentId}`; try { const detail = await this.api.retry(item.documentId, { expectedVersion: item.documentVersion }, this.mutationKeys.get(operationKey)); if (generation !== this.requestGeneration) return; this.mutationKeys.forget(operationKey); this.upsert(detail); this.reconcileUpload(detail); this.startPolling([detail]); } catch (error: unknown) { if (generation === this.requestGeneration) this.patchUpload(item.key, { state: 'failed', message: "Aura couldn't start reading this file again. Try again in a moment.", retryable: true }); } }
  private reconcileUpload(detail: DocumentDetail): void { const item = this.uploads().find((upload) => upload.documentId === detail.id && upload.state !== 'duplicate'); if (!item) return; this.patchUpload(item.key, { state: uploadState(detail.status), documentVersion: detail.version, message: uploadStatusMessage(detail), retryable: Boolean(detail.failure?.retryable), failure: detail.status === 'failed' ? detail.failure : null }); }
  private replaceSummary(detail: DocumentDetail): void { this.documents.update((page) => ({ ...page, items: page.items.map((item) => item.id === detail.id ? { ...item, ...detail } : item) })); }
  /** Updates a loaded row, or prepends a new file; a collection view only updates (new uploads are not members). */
  private upsert(detail: DocumentDetail): void { const filtered = this.collectionFilter() !== null; this.documents.update((page) => page.items.some((item) => item.id === detail.id) ? { ...page, items: page.items.map((item) => item.id === detail.id ? { ...item, ...detail } : item) } : filtered ? page : { ...page, items: [detail, ...page.items] }); }
  private markCollectionMissing(): void { this.collectionMissing.set(true); this.documents.set({ items: [], nextCursor: null }); }
  private addUpload(item: DocumentUploadItem): void { this.uploads.update((items) => [...items, item]); }
  private patchUpload(key: string, patch: Partial<DocumentUploadItem>): void { this.uploads.update((items) => items.map((item) => item.key === key ? { ...item, ...patch } : item)); }
  private key(): string { return new EphemeralDocumentOperationKeys().get('upload'); }
  private handleAuth(error: unknown): void { const status = apiStatus(error); if (status === 401 || status === 403) { this.resetSessionState(); this.sessionResetHandler?.(status); } }
  private isCurrentCollection(generation: number, collectionGeneration: number): boolean { return generation === this.requestGeneration && collectionGeneration === this.collectionGeneration; }
  private isCurrentDetail(generation: number, detailGeneration: number): boolean { return generation === this.requestGeneration && detailGeneration === this.detailGeneration; }
  private revokeObjectUrl(url: string): void { this.objectUrls.delete(url); if (typeof URL !== 'undefined') URL.revokeObjectURL(url); }
}

function apiStatus(error: unknown): number | undefined { return (error as ApiFailure)?.status; }
function uploadState(status: DocumentDetail['status']): DocumentUploadItem['state'] { return status === 'uploading' || status === 'queued' || status === 'processing' || status === 'ready' || status === 'failed' ? status : 'queued'; }
/** Upload row reason line after "size · " (board copy, lower-case start). */
function uploadStatusMessage(detail: DocumentDetail): string { if (detail.status === 'ready') return 'ready to use in chat'; if (detail.status === 'failed') return "uploaded, but Aura couldn't read the text"; if (detail.status === 'processing') return 'Aura is reading the text'; if (detail.status === 'queued') return 'uploaded, waiting its turn to be read'; return 'uploading'; }
function deleteErrorMessage(error: unknown): string { const status = apiStatus(error); if (status === 409) return 'This file changed in another tab. Close this and try again.'; if (status === 503 || status === 0 || status === undefined) return "The file service isn't available right now. Nothing was deleted. Try again shortly."; return "We couldn't delete this file. It's still in your library and works as before."; }
function errorMessage(error: unknown, fallback: string): string { const status = apiStatus(error); if (status === 401) return 'Your session has expired. Sign in again.'; if (status === 403) return 'You do not have permission to view this document.'; if (status === 404) return 'That document is no longer available.'; if (status === 409) return 'This document changed elsewhere. Refresh and try again.'; if (status === 503) return 'The document service is temporarily unavailable. Try again shortly.'; return error instanceof Error && error.message ? error.message : fallback; }
function isKnownRejection(error: unknown): boolean { const status = apiStatus(error); return typeof status === 'number' && status > 0 && status !== 503; }
