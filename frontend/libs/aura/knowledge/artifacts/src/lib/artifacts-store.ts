import { Injectable, computed, inject, signal } from '@angular/core';
import type {
  ActiveGeneratedArtifactDetail,
  GeneratedArtifactDetail,
  GeneratedArtifactKind,
  GeneratedArtifactPage,
  GeneratedArtifactPreview,
  GeneratedArtifactRevision,
  GeneratedArtifactSummary,
} from '@aura/aura-api-client';
import { AuraArtifactsApi } from './artifacts-api';
import { ARTIFACTS_API, type ArtifactsApi } from './artifacts-models';
import { artifactFilename } from './artifacts-view';

export type ArtifactTypeFilter = 'all' | GeneratedArtifactKind;
export type ArtifactTimeFilter = 'all' | '7d' | '30d' | '90d';
/** `unavailable`: the request failed. `mismatch`: type, size, length or SHA-256 differed, so nothing was saved. */
export type ArtifactDownloadError = 'unavailable' | 'mismatch';
export type ArtifactIntegrity =
  | { readonly status: 'unchecked' }
  /** Saved without the SHA-256 check: this connection (not a secure origin) has no Web Crypto. */
  | { readonly status: 'not-checked'; readonly revision: number }
  | { readonly status: 'match'; readonly revision: number }
  | { readonly status: 'mismatch'; readonly revision: number; readonly expected: string; readonly actual: string | null };
export type ArtifactDeleteOutcome = 'deleted' | 'pending' | 'failed' | 'unknown';
export type ArtifactCleanupOutcome = 'ok' | 'failed';
/**
 * Restore an earlier version. `restored` carries the new latest version number; `conflict`: the
 * item changed since it was opened (Aura reloaded it); `failed`: refused, nothing changed;
 * `unknown`: no answer came back (a retry reuses the idempotency key, so it never restores twice);
 * `busy`: another command is still saving, so nothing was sent.
 */
export type ArtifactRestoreOutcome =
  | { readonly status: 'restored'; readonly revision: number }
  | { readonly status: 'conflict' | 'failed' | 'unknown' | 'busy' };
export interface ArtifactDownloadResult { readonly ok: boolean; readonly filename: string | null }
export interface ArtifactReaderState {
  readonly revision: number;
  readonly current: boolean;
  readonly preview: GeneratedArtifactPreview | null;
  readonly loading: boolean;
  readonly error: boolean;
}

const EMPTY_PAGE: GeneratedArtifactPage = { items: [], nextCursor: null };
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * State for Made by Aura. The list and the open item have separate requests, so opening an
 * item never cancels the list behind the drawer. The list and the filters survive route
 * changes between /artifacts and /artifacts/:id; sign-out clears everything.
 */
@Injectable({ providedIn: 'root' })
export class ArtifactsStore {
  private readonly api: ArtifactsApi;

  // List (MADE-01/02)
  readonly page = signal<GeneratedArtifactPage>(EMPTY_PAGE);
  readonly items = computed(() => this.page().items);
  /** First page loading (no cards yet). */
  readonly loading = signal(false);
  /** Next page loading. */
  readonly loadingMore = signal(false);
  /** List error message, or null. */
  readonly error = signal<string | null>(null);
  /** True once a first page has loaded in this session. */
  readonly listLoaded = signal(false);
  readonly typeFilter = signal<ArtifactTypeFilter>('all');
  readonly timeFilter = signal<ArtifactTimeFilter>('all');
  readonly filtersActive = computed(() => this.typeFilter() !== 'all' || this.timeFilter() !== 'all');
  readonly filteredItems = computed(() => {
    const type = this.typeFilter();
    const cutoff = cutoffFor(this.timeFilter());
    return this.items().filter(
      (item) => (type === 'all' || item.kind === type) && (cutoff === null || new Date(item.updatedAt).getTime() >= cutoff),
    );
  });
  /** The card the drawer was last opened from; the list puts focus back on it. */
  readonly lastOpenedId = signal<string | null>(null);

  // Open item (MADE-03..08)
  readonly selected = signal<GeneratedArtifactDetail | null>(null);
  readonly revisions = signal<ReadonlyArray<GeneratedArtifactRevision>>([]);
  readonly preview = signal<GeneratedArtifactPreview | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal<string | null>(null);
  readonly notFound = signal(false);
  /** The item exists but this account may not open it (403 on the item itself). */
  readonly noAccess = signal(false);
  readonly previewLoading = signal(false);
  readonly previewError = signal(false);
  /** A delete or cleanup command is in flight. */
  readonly saving = signal(false);
  /** Which cleanup command is in flight, for 'Retrying cleanup…'. */
  readonly cleanupRunning = signal<'retry' | 'reconcile' | null>(null);
  readonly cleanupError = signal(false);
  readonly downloading = signal(false);
  readonly downloadError = signal<ArtifactDownloadError | null>(null);
  readonly integrity = signal<ArtifactIntegrity>({ status: 'unchecked' });
  /** Whether this browser context can run the SHA-256 check at all (Web Crypto needs a secure origin). */
  readonly integrityCheckAvailable = signal(canHash());
  readonly reader = signal<ArtifactReaderState | null>(null);

  readonly signedOut = signal(false);
  readonly resetEpoch = signal(0);

  private listGeneration = 0;
  /** Pages appended since the last first-page load; a refresh keeps them. */
  private pagesLoaded = 0;
  private listController: AbortController | null = null;
  private detailGeneration = 0;
  private detailController: AbortController | null = null;
  private readerController: AbortController | null = null;
  private downloadController: AbortController | null = null;
  private activeId: string | null = null;
  /** The mutation that owns `saving`; loadDetail after a command must not leave it stuck. */
  private savingToken: object | null = null;
  private readonly mutationKeys = new Map<string, string>();
  /** Compare: version previews of the open item (versions are immutable). */
  private readonly revisionPreviews = new Map<string, GeneratedArtifactPreview>();
  private readonly compareControllers = new Set<AbortController>();

  constructor() {
    const api = inject(ARTIFACTS_API, { optional: true });
    this.api = api ?? inject(AuraArtifactsApi);
  }

  // ---- List -------------------------------------------------------------------------------

  /** Load the first page. `quiet` keeps the current cards while it refreshes. */
  async load(options: { quiet?: boolean } = {}): Promise<void> {
    const generation = ++this.listGeneration;
    const controller = this.replace('list');
    if (!options.quiet) { this.page.set(EMPTY_PAGE); this.loading.set(true); }
    this.loadingMore.set(false);
    this.error.set(null);
    try {
      const page = await this.api.list(undefined, undefined, controller.signal);
      if (generation !== this.listGeneration) return;
      this.page.set(page);
      this.pagesLoaded = 1;
      this.listLoaded.set(true);
      this.signedOut.set(false);
    } catch (error) {
      if (generation === this.listGeneration && !isAbort(error)) this.handleListError(error, 'Artifacts are temporarily unavailable.');
    } finally {
      if (generation === this.listGeneration) this.loading.set(false);
    }
  }

  /** Append the next page (Show more / Load more). */
  async loadMore(): Promise<void> {
    const cursor = this.page().nextCursor;
    if (!cursor || this.loadingMore() || this.loading()) return;
    const generation = ++this.listGeneration;
    const controller = this.replace('list');
    this.loadingMore.set(true);
    this.error.set(null);
    try {
      const page = await this.api.list(undefined, cursor, controller.signal);
      if (generation !== this.listGeneration) return;
      const known = new Set(this.page().items.map((item) => item.id));
      this.page.set({ items: [...this.page().items, ...page.items.filter((item) => !known.has(item.id))], nextCursor: page.nextCursor });
      this.pagesLoaded += 1;
    } catch (error) {
      if (generation === this.listGeneration && !isAbort(error)) this.handleListError(error, 'Artifacts are temporarily unavailable.');
    } finally {
      if (generation === this.listGeneration) this.loadingMore.set(false);
    }
  }

  /**
   * Load the list when nothing is loaded yet. Otherwise refresh the first page in place: pages
   * already appended with Load more stay, and a Load more in flight is left alone.
   */
  async ensureList(): Promise<void> {
    if (!this.listLoaded() || this.items().length === 0) { await this.load({ quiet: this.listLoaded() }); return; }
    if (this.loading() || this.loadingMore()) return;
    const generation = ++this.listGeneration;
    const controller = this.replace('list');
    try {
      const fresh = await this.api.list(undefined, undefined, controller.signal);
      if (generation !== this.listGeneration) return;
      this.signedOut.set(false);
      if (this.pagesLoaded <= 1) { this.page.set(fresh); this.pagesLoaded = 1; return; }
      const freshIds = new Set(fresh.items.map((item) => item.id));
      const current = this.page();
      this.page.set({ items: [...fresh.items, ...current.items.filter((item) => !freshIds.has(item.id))], nextCursor: current.nextCursor });
    } catch (error) {
      if (generation === this.listGeneration && !isAbort(error) && isSession(error)) this.toSignedOut();
    }
  }

  setTypeFilter(value: ArtifactTypeFilter): void { this.typeFilter.set(value); }
  setTimeFilter(value: ArtifactTimeFilter): void { this.timeFilter.set(value); }
  clearFilters(): void { this.typeFilter.set('all'); this.timeFilter.set('all'); }

  // ---- Open item --------------------------------------------------------------------------

  /** Open `id`. `refresh` keeps the item on screen while it reloads (after a command). */
  async loadDetail(id: string, options: { refresh?: boolean } = {}): Promise<void> {
    const generation = ++this.detailGeneration;
    this.activeId = id;
    this.lastOpenedId.set(id);
    const controller = this.replace('detail');
    this.closeReader();
    this.cancelDownload();
    this.detailLoading.set(!options.refresh);
    this.detailError.set(null);
    this.notFound.set(false);
    this.noAccess.set(false);
    if (!options.refresh) { this.selected.set(null); this.preview.set(null); this.revisions.set([]); }
    this.previewError.set(false);
    this.previewLoading.set(false);
    this.cleanupError.set(false);
    this.downloadError.set(null);
    this.integrity.set({ status: 'unchecked' });
    try {
      const detail = await this.api.get(id, controller.signal);
      if (!this.current(generation, id)) return;
      this.signedOut.set(false);
      this.selected.set(detail);
      this.syncListItem(detail);
      this.detailLoading.set(false);
      const revisions = await this.api.revisions(id, controller.signal);
      if (!this.current(generation, id)) return;
      this.revisions.set(revisions);
      if (detail.contentState === 'active' && detail.capabilities.canPreview) await this.loadPreview(detail, generation, controller);
    } catch (error) {
      if (this.current(generation, id) && !isAbort(error)) {
        if (statusOf(error) === 404 || statusOf(error) === 422) { this.notFound.set(true); this.selected.set(null); }
        else if (!this.selected() || isAuthError(error)) this.handleDetailError(error, 'Artifact details are unavailable.');
      }
    } finally {
      if (this.current(generation, id)) this.detailLoading.set(false);
    }
  }

  /** Try the preview again after 'The preview couldn't be loaded'. */
  async retryPreview(): Promise<void> {
    const detail = this.selected();
    if (!detail || detail.contentState !== 'active' || !detail.capabilities.canPreview || !this.detailController) return;
    await this.loadPreview(detail, this.detailGeneration, this.detailController);
  }

  /** Open the full view of the current version, or of an older `revision`. */
  async openReader(revision?: number): Promise<void> {
    const detail = this.selected();
    if (!detail || detail.contentState !== 'active' || !detail.capabilities.canPreview) return;
    const target = revision ?? detail.currentRevision;
    const current = target === detail.currentRevision;
    const cached = current ? this.preview() : null;
    this.readerController?.abort();
    if (cached) { this.reader.set({ revision: target, current, preview: cached, loading: false, error: false }); return; }
    const controller = new AbortController();
    this.readerController = controller;
    this.reader.set({ revision: target, current, preview: null, loading: true, error: false });
    try {
      const preview = await this.api.preview(detail.id, target, controller.signal);
      if (this.readerController === controller) this.reader.set({ revision: target, current, preview, loading: false, error: false });
    } catch (error) {
      if (this.readerController !== controller || isAbort(error)) return;
      if (isAuthError(error)) { this.handleDetailError(error, ''); return; }
      this.reader.set({ revision: target, current, preview: null, loading: false, error: true });
    }
  }

  closeReader(): void { this.readerController?.abort(); this.readerController = null; this.reader.set(null); }

  /**
   * Download the current version (or `revision`). The bytes are checked against the saved
   * media type, size and SHA-256 before the browser saves anything.
   */
  async download(revision?: number): Promise<ArtifactDownloadResult> {
    const item = this.selected();
    if (!item || item.contentState !== 'active' || !item.capabilities.canDownload || this.downloading()) return { ok: false, filename: null };
    const target = this.revisionInfo(item, revision);
    if (!target) return { ok: false, filename: null };
    this.downloadController?.abort();
    const controller = new AbortController();
    this.downloadController = controller;
    const id = item.id;
    this.downloading.set(true);
    this.downloadError.set(null);
    try {
      const binary = await this.api.download(id, target.revision, target.mediaType, target.byteCount, controller.signal);
      const bytes = await streamBytes(binary.body, target.byteCount, controller.signal);
      if (this.activeId !== id || controller.signal.aborted) return { ok: false, filename: null };
      const actual = await sha256Hex(bytes);
      if (actual !== null && actual !== target.sha256.toLowerCase()) {
        this.integrity.set({ status: 'mismatch', revision: target.revision, expected: target.sha256, actual });
        this.downloadError.set('mismatch');
        return { ok: false, filename: null };
      }
      this.integrity.set(actual !== null ? { status: 'match', revision: target.revision } : { status: 'not-checked', revision: target.revision });
      const name = artifactFilename(item.title, target.mediaType, target.revision === item.currentRevision ? null : target.revision);
      saveBlob(new Blob([bytes as BlobPart], { type: normalizeMediaType(target.mediaType) }), name);
      return { ok: true, filename: name };
    } catch (error) {
      if (isAbort(error) || this.activeId !== id) return { ok: false, filename: null };
      if (isAuthError(error)) { this.handleDetailError(error, ''); return { ok: false, filename: null }; }
      this.downloadError.set(isMismatch(error) ? 'mismatch' : 'unavailable');
      return { ok: false, filename: null };
    } finally {
      if (this.downloadController === controller) { this.downloadController = null; this.downloading.set(false); }
    }
  }

  // ---- Delete and cleanup (MADE-06/07) ----------------------------------------------------

  async delete(): Promise<ArtifactDeleteOutcome> {
    const result = await this.mutate('delete', (item, key, signal) => this.api.delete(item.id, item.version, key, signal));
    if (result === 'failed' || result === 'busy') return 'failed';
    if (result === 'unknown') return 'unknown';
    return result.contentState === 'deleted' ? 'deleted' : result.contentState === 'active' ? 'unknown' : 'pending';
  }

  async retryCleanup(): Promise<ArtifactCleanupOutcome> {
    return this.cleanup('retry', (item, key, signal) => this.api.retryCleanup(item.id, item.version, key, signal));
  }

  async reconcileCleanup(): Promise<ArtifactCleanupOutcome> {
    return this.cleanup('reconcile', (item, key, signal) => this.api.reconcileCleanup(item.id, item.version, key, signal));
  }

  // ---- Versions: compare and restore ------------------------------------------------------

  /**
   * The preview text of one version of the open item, for Compare. Versions never change, so
   * answers are cached per item and version. Null when it couldn't be loaded.
   */
  async revisionPreview(revision: number): Promise<GeneratedArtifactPreview | null> {
    const detail = this.selected();
    if (!detail || detail.contentState !== 'active' || !detail.capabilities.canPreview) return null;
    const id = detail.id;
    const loaded = this.preview();
    if (loaded && loaded.artifactId === id && loaded.revision === revision) return loaded;
    const cacheKey = `${id}:${revision}`;
    const cached = this.revisionPreviews.get(cacheKey);
    if (cached) return cached;
    const controller = new AbortController();
    this.compareControllers.add(controller);
    try {
      const preview = await this.api.preview(id, revision, controller.signal);
      if (this.activeId !== id) return null;
      this.revisionPreviews.set(cacheKey, preview);
      return preview;
    } catch (error) {
      if (isAbort(error) || this.activeId !== id) return null;
      if (isAuthError(error)) this.handleDetailError(error, '');
      return null;
    } finally {
      this.compareControllers.delete(controller);
    }
  }

  /** Compare closed or changed its picks: stop the version requests still loading. */
  cancelComparisons(): void {
    this.compareControllers.forEach((controller) => controller.abort());
    this.compareControllers.clear();
  }

  /** Save an earlier version's content as the new latest version. Every version stays. */
  async restore(revision: number): Promise<ArtifactRestoreOutcome> {
    const item = this.selected();
    if (!item || item.contentState !== 'active' || revision === item.currentRevision) return { status: 'failed' };
    const refused: { status: number | null } = { status: null };
    const result = await this.mutate(`restore:${revision}`, async (current, key, signal) => {
      try {
        return await this.api.restore(current.id, revision, current.version, key, signal);
      } catch (error) {
        refused.status = statusOf(error);
        throw error;
      }
    });
    if (result === 'busy') return { status: 'busy' };
    if (result === 'unknown') return { status: 'unknown' };
    if (result === 'failed') {
      // 409: a newer version exists; 404: that version or the item is gone. Either way the open
      // item is stale, so reload it (a gone item then shows "not found").
      if ((refused.status === 409 || refused.status === 404) && !this.signedOut() && !this.noAccess()) {
        await this.loadDetail(item.id, { refresh: true });
        return { status: 'conflict' };
      }
      return { status: 'failed' };
    }
    return result.contentState === 'active' ? { status: 'restored', revision: result.currentRevision } : { status: 'failed' };
  }

  // ---- Lifecycle --------------------------------------------------------------------------

  clearSelection(): void {
    this.detailGeneration++;
    this.activeId = null;
    this.detailController?.abort();
    this.detailController = null;
    this.closeReader();
    this.cancelDownload();
    this.cancelComparisons();
    this.revisionPreviews.clear();
    this.selected.set(null);
    this.preview.set(null);
    this.revisions.set([]);
    this.detailError.set(null);
    this.detailLoading.set(false);
    this.notFound.set(false);
    this.noAccess.set(false);
    this.previewLoading.set(false);
    this.previewError.set(false);
    this.savingToken = null;
    this.saving.set(false);
    this.cleanupRunning.set(null);
    this.cleanupError.set(false);
    this.downloadError.set(null);
    this.integrity.set({ status: 'unchecked' });
  }

  /** Leaving the page: drop the open item, keep the list and filters for the next visit. */
  clearRouteState(): void { this.clearSelection(); this.mutationKeys.clear(); }

  /** Sign-out or account switch: forget everything this session loaded. */
  resetSessionState(): void {
    this.clearSelection();
    this.listGeneration++;
    this.listController?.abort();
    this.listController = null;
    this.api.clearSession();
    this.page.set(EMPTY_PAGE);
    this.pagesLoaded = 0;
    this.loading.set(false);
    this.loadingMore.set(false);
    this.error.set(null);
    this.listLoaded.set(false);
    this.lastOpenedId.set(null);
    this.clearFilters();
    this.mutationKeys.clear();
    this.resetEpoch.update((value) => value + 1);
  }

  // ---- Internals --------------------------------------------------------------------------

  private async loadPreview(detail: ActiveGeneratedArtifactDetail, generation: number, controller: AbortController): Promise<void> {
    this.previewLoading.set(true);
    this.previewError.set(false);
    try {
      const preview = await this.api.preview(detail.id, detail.currentRevision, controller.signal);
      if (this.current(generation, detail.id)) this.preview.set(preview);
    } catch (error) {
      if (!this.current(generation, detail.id) || isAbort(error)) return;
      if (isAuthError(error)) this.handleDetailError(error, '');
      else this.previewError.set(true);
    } finally {
      if (this.current(generation, detail.id)) this.previewLoading.set(false);
    }
  }

  private async cleanup(name: 'retry' | 'reconcile', action: Mutation): Promise<ArtifactCleanupOutcome> {
    if (this.saving()) return 'failed';
    this.cleanupRunning.set(name);
    this.cleanupError.set(false);
    const result = await this.mutate(name, action);
    this.cleanupRunning.set(null);
    if (result === 'busy') return 'failed';
    if (result === 'failed' || result === 'unknown') { if (!this.signedOut() && !this.noAccess()) this.cleanupError.set(true); return 'failed'; }
    return 'ok';
  }

  /** Runs a versioned command with a stable idempotency key; 'unknown' when no answer came back. */
  private async mutate(name: string, action: Mutation): Promise<GeneratedArtifactDetail | 'failed' | 'unknown' | 'busy'> {
    const item = this.selected();
    if (!item) return 'failed';
    if (this.saving()) return 'busy';
    const token = {};
    this.savingToken = token;
    const generation = ++this.detailGeneration;
    const controller = this.replace('detail');
    const mapKey = `${name}:${item.id}`;
    const key = this.mutationKeys.get(mapKey) ?? stableKey();
    this.mutationKeys.set(mapKey, key);
    let settled = false;
    this.saving.set(true);
    try {
      const response = await action(item, key, controller.signal);
      settled = true;
      if (!this.current(generation, item.id)) return response;
      this.selected.set(response);
      this.syncListItem(response);
      if (response.contentState === 'active') {
        await this.loadDetail(item.id, { refresh: true });
      } else {
        this.closeReader();
        this.preview.set(null);
        this.previewError.set(false);
        this.downloadError.set(null);
      }
      return response;
    } catch (error) {
      const status = statusOf(error);
      if (status !== null && status >= 400 && status < 500 && status !== 401) settled = true;
      if (isAuthError(error) && this.current(generation, item.id)) { this.handleDetailError(error, ''); return 'failed'; }
      return status === null || status === 0 || status >= 500 ? 'unknown' : 'failed';
    } finally {
      if (settled && this.mutationKeys.get(mapKey) === key) this.mutationKeys.delete(mapKey);
      if (this.savingToken === token) { this.savingToken = null; this.saving.set(false); }
    }
  }

  private revisionInfo(item: ActiveGeneratedArtifactDetail, revision?: number): GeneratedArtifactRevision | null {
    if (revision === undefined || revision === item.currentRevision) return item.revision;
    return this.revisions().find((entry) => entry.revision === revision) ?? null;
  }

  private syncListItem(detail: GeneratedArtifactDetail): void {
    const page = this.page();
    if (!page.items.some((item) => item.id === detail.id)) return;
    this.page.set({ ...page, items: page.items.map((item) => (item.id === detail.id ? toSummary(detail) : item)) });
  }

  private replace(kind: 'list' | 'detail'): AbortController {
    const controller = new AbortController();
    if (kind === 'list') { this.listController?.abort(); this.listController = controller; }
    else { this.detailController?.abort(); this.detailController = controller; }
    return controller;
  }

  private cancelDownload(): void { this.downloadController?.abort(); this.downloadController = null; this.downloading.set(false); }

  private current(generation: number, id: string): boolean { return generation === this.detailGeneration && id === this.activeId; }

  private handleListError(error: unknown, fallback: string): void {
    if (isSession(error)) { this.toSignedOut(); return; }
    this.error.set(message(error, fallback));
  }

  /** Item errors: 401 ends the session; 403 means this account may not use this item (no sign-out). */
  private handleDetailError(error: unknown, fallback: string): void {
    const status = statusOf(error);
    if (status === 401) { this.toSignedOut(); return; }
    if (status === 403) { this.toNoAccess(); return; }
    this.detailError.set(message(error, fallback));
  }

  private toNoAccess(): void {
    this.closeReader();
    this.cancelDownload();
    this.selected.set(null);
    this.preview.set(null);
    this.revisions.set([]);
    this.previewLoading.set(false);
    this.previewError.set(false);
    this.downloadError.set(null);
    this.detailError.set(null);
    this.noAccess.set(true);
  }

  private toSignedOut(): void { this.resetSessionState(); this.signedOut.set(true); }
}

type Mutation = (item: GeneratedArtifactDetail, key: string, signal: AbortSignal) => Promise<GeneratedArtifactDetail>;

function toSummary(detail: GeneratedArtifactDetail): GeneratedArtifactSummary {
  if (detail.contentState !== 'active') return detail;
  return {
    id: detail.id, kind: detail.kind, title: detail.title, mediaType: detail.mediaType, contentState: detail.contentState,
    currentRevision: detail.currentRevision, version: detail.version, capabilities: detail.capabilities,
    createdAt: detail.createdAt, updatedAt: detail.updatedAt,
  };
}

function cutoffFor(value: ArtifactTimeFilter): number | null {
  if (value === 'all') return null;
  return Date.now() - Number.parseInt(value, 10) * DAY_MS;
}

function statusOf(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('status' in error)) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}
/** List-level session loss (401 or 403 on the list). */
function isSession(error: unknown): boolean { const status = statusOf(error); return status === 401 || status === 403; }
/** Item-level auth answers: 401 (signed out) or 403 (no access to this item). */
function isAuthError(error: unknown): boolean { return isSession(error); }
function isMismatch(error: unknown): boolean { return statusOf(error) === 422 || (error instanceof Error && error.name === 'ArtifactIntegrityError'); }
function message(error: unknown, fallback: string): string { return error instanceof Error && error.message ? error.message : fallback; }
function isAbort(error: unknown): boolean { return error instanceof DOMException && error.name === 'AbortError'; }
function normalizeMediaType(value: string): string { return value.split(';', 1)[0].trim().toLowerCase(); }

function stableKey(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else { const now = Date.now(); for (let index = 0; index < bytes.length; index++) bytes[index] = (now + index * 31) & 255; }
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

class ArtifactIntegrityError extends Error {
  constructor(message: string) { super(message); this.name = 'ArtifactIntegrityError'; }
}

async function streamBytes(stream: ReadableStream<Uint8Array>, expected: number, signal: AbortSignal): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > expected || total > 10_000_000) throw new ArtifactIntegrityError('The download exceeded its authorized size.');
      chunks.push(next.value);
    }
    if (total !== expected) throw new ArtifactIntegrityError('The download length did not match the authorized revision.');
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function canHash(): boolean { return typeof crypto !== 'undefined' && !!crypto.subtle; }

/** SHA-256 as lowercase hex, or null where Web Crypto is unavailable (insecure context). */
async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = canHash() ? crypto.subtle : undefined;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Some browsers start reading the blob after click() returns; give them time before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
