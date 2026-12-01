import { Injectable, computed, inject, signal } from '@angular/core';
import type {
  ActiveResearchDetail, CreateResearchRequest, ResearchBudget, ResearchCapabilities, ResearchDetail, ResearchEvidencePage, ResearchPage, ResearchSettings, ResearchSummary,
} from '@aura/aura-api-client';
import { AuraResearchApi } from './research-api';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { isSafeResearchOpaqueUuid, parseResearchReport, type ParsedReport } from './research-view';

/** Where an error belongs on the page, so each part shows its own error next to it. */
export type ResearchErrorContext = 'list' | 'settings' | 'saveSettings' | 'detail' | 'create' | 'action' | 'stale';
export type ResearchStreamState = 'connected' | 'disconnected' | 'unauthorized' | 'malformed' | 'gap';
export type ResearchPendingAction = { readonly id: string; readonly action: 'extend' | 'delete' };

/** The linked "Made by Aura" report for the selected research. */
export interface ResearchReportView {
  readonly artifactId: string;
  /** False when the artifact is deleted or can't be read ("Report unavailable"). */
  readonly available: boolean;
  readonly title: string | null;
  /** Parsed summary and key findings; null when the text couldn't be loaded. */
  readonly parsed: ParsedReport | null;
}

/** Target of a Stop: the selected research or a list row. */
export type ResearchCancelTarget = Pick<ResearchSummary, 'id' | 'version'> & { readonly capabilities: Pick<ResearchCapabilities, 'canCancel'> };

const PAGE_SIZE = 20;
/** Inline copy for a 403 on one research (its detail or an action on it). */
export const RESEARCH_NO_ACCESS_MESSAGE = "You don't have access to this research.";
const SINGLE_RESEARCH_CONTEXTS: ReadonlySet<ResearchErrorContext> = new Set(['detail', 'action', 'stale']);
const ROW_POLL_MS = 10_000;
const EVIDENCE_PAGE_LIMIT = 10;

@Injectable({ providedIn: 'root' })
export class ResearchStore {
  private readonly api: ResearchApi;
  readonly page = signal<ResearchPage>({ items: [], nextCursor: null });
  readonly selected = signal<ResearchDetail | null>(null);
  readonly evidencePage = signal<ResearchEvidencePage | null>(null);
  readonly settings = signal<ResearchSettings | null>(null);
  readonly loading = signal(false);
  readonly listLoaded = signal(false);
  readonly loadingMore = signal(false);
  readonly settingsLoading = signal(false);
  readonly saving = signal(false);
  /** Latest error message of any kind (kept for older callers). Prefer `errors()`. */
  readonly error = signal<string | null>(null);
  readonly errors = signal<Partial<Record<ResearchErrorContext, string>>>({});
  /** HTTP status of the last failed detail load (404 = not found). */
  readonly detailErrorStatus = signal<number | null>(null);
  /** 401 or 403 when the session ended or access was refused. */
  readonly lastAuthStatus = signal<401 | 403 | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly resetEpoch = signal(0);
  readonly disconnected = signal(false);
  readonly unauthorized = signal(false);
  readonly signedOut = signal(false);
  readonly streamState = signal<ResearchStreamState | null>(null);
  readonly admissionHandoff = signal<string | null>(null);
  /** Details fetched for list rows (the list API has no question text). Keyed by id. */
  readonly rowDetails = signal<Readonly<Record<string, ActiveResearchDetail>>>({});
  readonly report = signal<ResearchReportView | null>(null);
  readonly reportLoading = signal(false);
  /** Evidence ids that appeared since the previous refresh ("just added"). */
  readonly newSourceIds = signal<ReadonlySet<string>>(new Set());
  /** Research ids whose "Research finished" banner was dismissed. */
  readonly dismissedBanners = signal<ReadonlySet<string>>(new Set());
  /** A list-row action that opens the drawer and continues there (Keep going, Delete). */
  readonly pendingAction = signal<ResearchPendingAction | null>(null);
  readonly activeItems = computed<ReadonlyArray<ResearchSummary>>(() => this.page().items);
  readonly hasMore = computed(() => this.page().nextCursor !== null);

  private generation = 0;
  private listGeneration = 0;
  private listController: AbortController | null = null;
  private detailController: AbortController | null = null;
  private mutationController: AbortController | null = null;
  private resourceGeneration = 0;
  private unsubscribeStream: (() => void) | null = null;
  private readonly refreshes = new Map<string, { generation: number; inFlight: boolean; queued: boolean }>();
  private lastStreamVersion = 0;
  private lastEventId: string | null = null;
  private mutationKeys = new Map<string, string>();
  private admissionHandoffTimer: ReturnType<typeof setTimeout> | null = null;
  private rowDetailVersions = new Map<string, number>();
  /** Settings have their own lifecycle: opening or closing a report never cancels them. */
  private settingsGeneration = 0;
  private settingsController: AbortController | null = null;
  private settingsRequest: Promise<void> | null = null;
  private rowPollTimer: ReturnType<typeof setInterval> | null = null;
  private rowPollInFlight = false;

  constructor() { const api = inject(RESEARCH_API, { optional: true }); this.api = api ?? inject(AuraResearchApi); }

  errorFor(context: ResearchErrorContext): string | null { return this.errors()[context] ?? null; }
  clearError(context: ResearchErrorContext): void { this.errors.update((all) => { const next = { ...all }; delete next[context]; return next; }); }

  // ----- list -------------------------------------------------------------------------------
  async load(query: Parameters<ResearchApi['list']>[0] = {}): Promise<void> {
    const generation = ++this.listGeneration;
    this.listController?.abort();
    const controller = new AbortController();
    this.listController = controller;
    this.loading.set(true);
    this.error.set(null);
    this.clearError('list');
    try {
      const response = await this.api.list({ limit: PAGE_SIZE, ...query }, controller.signal);
      if (generation === this.listGeneration && this.listController === controller) {
        this.page.set(response);
        this.listLoaded.set(true);
        this.signedOut.set(false);
        this.lastAuthStatus.set(null);
        void this.loadRowDetails(response.items);
        this.syncRowPolling();
      }
    } catch (error) {
      if (generation === this.listGeneration && this.listController === controller && !isAbort(error)) this.handleError(error, 'Research is temporarily unavailable.', 'list');
    } finally {
      if (generation === this.listGeneration && this.listController === controller) { this.listController = null; this.loading.set(false); }
    }
  }

  /** "Show older research": appends the next page. */
  async loadMore(): Promise<void> {
    const cursor = this.page().nextCursor;
    if (!cursor || this.loadingMore()) return;
    const generation = this.listGeneration;
    this.loadingMore.set(true);
    try {
      const response = await this.api.list({ limit: PAGE_SIZE, cursor });
      if (generation !== this.listGeneration) return;
      const known = new Set(this.page().items.map((item) => item.id));
      this.page.set({ items: [...this.page().items, ...response.items.filter((item) => !known.has(item.id))], nextCursor: response.nextCursor });
      void this.loadRowDetails(response.items);
      this.syncRowPolling();
    } catch (error) {
      if (generation === this.listGeneration && !isAbort(error)) this.handleError(error, 'Research is temporarily unavailable.', 'list');
    } finally {
      if (generation === this.listGeneration) this.loadingMore.set(false);
    }
  }

  /** Fetches the detail of each active row once per version (question text, sources, reason). */
  private async loadRowDetails(items: ReadonlyArray<ResearchSummary>): Promise<void> {
    const generation = this.listGeneration;
    const wanted = items.filter((item) => item.contentState === 'active' && this.rowDetailVersions.get(item.id) !== item.version);
    await Promise.all(wanted.map(async (item) => {
      this.rowDetailVersions.set(item.id, item.version);
      try {
        const detail = await this.api.get(item.id);
        if (generation !== this.listGeneration && !this.page().items.some((row) => row.id === item.id)) return;
        if (detail.contentState === 'active') this.putRowDetail(detail);
      } catch {
        // Keep the honest fallback title ("Standard research"); the row still opens.
        this.rowDetailVersions.delete(item.id);
      }
    }));
  }

  private putRowDetail(detail: ActiveResearchDetail): void {
    const current = this.rowDetails()[detail.id];
    if (current && current.version > detail.version) return;
    this.rowDetailVersions.set(detail.id, detail.version);
    this.rowDetails.update((all) => ({ ...all, [detail.id]: detail }));
  }

  // ----- settings ---------------------------------------------------------------------------
  /** Loads the depth presets. Concurrent callers share one request. */
  loadSettings(): Promise<void> {
    if (this.settingsRequest) return this.settingsRequest;
    const generation = this.settingsGeneration;
    const controller = new AbortController();
    this.settingsController = controller;
    this.settingsLoading.set(true);
    this.clearError('settings');
    // Declared first so the finally block can compare against it (definite assignment).
    let request: Promise<void> | null = null;
    request = (async () => {
      try {
        const response = await this.api.getSettings(controller.signal);
        if (generation === this.settingsGeneration) this.settings.set(response);
      } catch (error) {
        if (generation === this.settingsGeneration && !isAbort(error)) this.handleError(error, 'Research settings are unavailable.', 'settings');
      } finally {
        if (this.settingsRequest === request) this.settingsRequest = null;
        if (this.settingsController === controller) { this.settingsController = null; this.settingsLoading.set(false); }
      }
    })();
    this.settingsRequest = request;
    return request;
  }

  private resetSettingsState(): void {
    this.settingsGeneration += 1;
    this.settingsController?.abort();
    this.settingsController = null;
    this.settingsRequest = null;
    this.settingsLoading.set(false);
    this.settings.set(null);
  }

  async saveSettings(body: Parameters<ResearchApi['replaceSettings']>[0]): Promise<boolean> {
    const generation = this.settingsGeneration;
    this.saving.set(true);
    this.clearError('saveSettings');
    const key = this.operationKey('settings', String(body.expectedVersion));
    try {
      const response = await this.api.replaceSettings(body, undefined, key);
      if (generation !== this.settingsGeneration) return false;
      this.settings.set(response);
      this.mutationKeys.delete(`settings:${body.expectedVersion}`);
      return true;
    } catch (error) {
      if (generation === this.settingsGeneration) this.handleError(error, 'Research settings could not be saved.', 'saveSettings');
      return false;
    } finally {
      if (generation === this.settingsGeneration) this.saving.set(false);
    }
  }

  // ----- detail -----------------------------------------------------------------------------
  async loadDetail(id: string): Promise<void> {
    const controller = this.startResource(id);
    const generation = this.generation;
    try {
      const detail = await this.api.get(id, controller.signal);
      if (!this.isCurrent(id, generation)) return;
      this.signedOut.set(false);
      this.lastAuthStatus.set(null);
      this.selected.set(detail);
      if (detail.contentState !== 'active') { this.evidencePage.set(null); this.stopStream(); return; }
      this.putRowDetail(detail);
      void this.loadReport(detail, generation);
      const evidence = await this.loadEvidence(id, controller.signal);
      if (!this.isCurrent(id, generation)) return;
      this.evidencePage.set(evidence);
      this.lastStreamVersion = detail.version;
      this.subscribeTo(id, detail.taskRef.taskId, generation);
    } catch (error) {
      if (this.isCurrent(id, generation)) {
        const status = statusOf(error);
        // 422 = the id isn't a valid research id, so to the user it's the same as not found.
        this.detailErrorStatus.set(status === 422 ? 404 : status);
        // A 403 on one research means "no access to this research", not a sign-out: keep the
        // session, the start draft and the list.
        this.handleError(error, 'Research details are unavailable.', 'detail');
      }
    } finally {
      if (this.isCurrent(id, generation)) this.loading.set(false);
    }
  }

  private subscribeTo(id: string, taskId: string, generation: number): void {
    this.stopStream();
    this.unsubscribeStream = this.api.subscribe(taskId, this.lastEventId, (event) => {
      if (!this.isCurrent(id, generation) || event.taskId !== taskId || event.sourceVersion <= this.lastStreamVersion) return;
      this.lastEventId = event.eventId;
      this.scheduleRefresh(id, generation);
    }, (state) => {
      if (!this.isCurrent(id, generation)) return;
      this.streamState.set(state);
      this.disconnected.set(state === 'disconnected');
      if (state === 'connected') this.clearError('stale');
      if (state === 'unauthorized') { this.resetSessionState(); this.unauthorized.set(true); this.signedOut.set(true); this.lastAuthStatus.set(401); }
      else if (state === 'disconnected' || state === 'malformed' || state === 'gap') this.scheduleRefresh(id, generation);
    });
  }

  /** All evidence pages (the API pages by 50), up to a safe bound. */
  private async loadEvidence(id: string, signal?: AbortSignal): Promise<ResearchEvidencePage> {
    let page = await this.api.evidence(id, signal);
    const items = [...page.items];
    for (let count = 1; page.nextCursor && count < EVIDENCE_PAGE_LIMIT; count += 1) {
      page = await this.api.evidence(id, signal, page.nextCursor);
      items.push(...page.items);
    }
    return { items, nextCursor: page.nextCursor };
  }

  /** Re-reads the selected research ("Refresh" when progress may be out of date). */
  refreshSelected(): void {
    const id = this.selectedId();
    if (id) this.scheduleRefresh(id, this.generation);
  }

  /** Summary and key findings come from the linked report artifact, when the API exposes it. */
  private async loadReport(detail: ActiveResearchDetail, generation: number): Promise<void> {
    const ref = detail.artifactRefs.find((item) => isSafeResearchOpaqueUuid(item.artifactId));
    if (!ref || detail.outcome === null) { if (detail.outcome === null) this.report.set(null); return; }
    if (this.report()?.artifactId === ref.artifactId && this.report()?.parsed) return;
    if (!this.api.artifact || !this.api.artifactPreview) { this.report.set({ artifactId: ref.artifactId, available: true, title: null, parsed: null }); return; }
    this.reportLoading.set(true);
    try {
      const artifact = await this.api.artifact(ref.artifactId, this.detailController?.signal);
      if (!this.isCurrent(detail.id, generation)) return;
      if (artifact.contentState !== 'active') { this.report.set({ artifactId: ref.artifactId, available: false, title: null, parsed: null }); return; }
      let parsed: ParsedReport | null = null;
      if (artifact.capabilities.canPreview) {
        try {
          const preview = await this.api.artifactPreview(ref.artifactId, this.detailController?.signal);
          if (!this.isCurrent(detail.id, generation)) return;
          parsed = parseResearchReport(preview.text, detail.question);
        } catch {
          parsed = null;
        }
      }
      this.report.set({ artifactId: ref.artifactId, available: true, title: artifact.title, parsed });
    } catch (error) {
      if (!this.isCurrent(detail.id, generation) || isAbort(error)) return;
      this.report.set({ artifactId: ref.artifactId, available: statusOf(error) !== 404 && statusOf(error) !== 410, title: null, parsed: null });
    } finally {
      if (this.isCurrent(detail.id, generation)) this.reportLoading.set(false);
    }
  }

  // ----- commands ---------------------------------------------------------------------------
  async create(body: CreateResearchRequest): Promise<string | null> {
    const generation = this.generation;
    this.saving.set(true);
    this.error.set(null);
    this.clearError('create');
    const fingerprint = logicalFingerprint(`${body.mode}:${body.question.trim()}:${JSON.stringify(body.domains ?? [])}:${JSON.stringify(body.seedUrls ?? [])}`);
    const key = this.operationKey('create', fingerprint);
    try {
      const admission = await this.api.create(body, this.detailController?.signal, key);
      if (generation !== this.generation) return null;
      this.setAdmissionHandoff(admission.researchId);
      this.resetEpoch.update(value => value + 1);
      await this.load();
      if (generation !== this.generation) return null;
      this.mutationKeys.delete(`create:${fingerprint}`);
      return admission.researchId;
    } catch (error) {
      if (generation === this.generation) this.handleError(error, 'Aura could not start research.', 'create');
      return null;
    } finally {
      if (generation === this.generation) this.saving.set(false);
    }
  }

  async cancel(): Promise<boolean> {
    const item = this.selected();
    if (!item || !item.capabilities.canCancel) return false;
    return this.mutate('cancel', (key, signal) => this.api.cancel(item.id, item.version, key, signal));
  }

  /** Stop from the drawer or from a list row. Returns true when the stop was accepted. */
  async cancelResearch(target: ResearchCancelTarget): Promise<boolean> {
    if (!target.capabilities.canCancel) return false;
    if (this.selected()?.id === target.id) return this.cancel();
    this.saving.set(true);
    this.clearError('action');
    const mapKey = `cancel:${target.id}`;
    const key = this.operationKey('cancel', target.id);
    try {
      await this.api.cancel(target.id, target.version, key);
      this.mutationKeys.delete(mapKey);
      await this.load();
      return true;
    } catch (error) {
      if (isKnownRejection(error)) this.mutationKeys.delete(mapKey);
      if (!isAbort(error)) this.handleError(error, 'Aura could not complete that research action.', 'action');
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  async extend(cumulativeBudget: ResearchBudget): Promise<boolean> {
    const item = this.selected();
    if (!item || !item.capabilities.canExtend || item.contentState !== 'active') return false;
    return this.mutate('extend', (key, signal) => this.api.extend(item.id, item.version, cumulativeBudget, key, signal));
  }

  async delete(deleteLinkedArtifacts = false): Promise<boolean> {
    const item = this.selected();
    if (!item || !item.capabilities.canDelete) return false;
    // Pause live updates while the delete is in flight so a refresh can't race it.
    const generation = this.generation;
    this.stopStream();
    const deleted = await this.mutate('delete', (key, signal) => this.api.delete(item.id, item.version, deleteLinkedArtifacts, key, signal));
    if (deleted) {
      // Content is gone: drop it and cancel any read still in flight for it.
      this.evidencePage.set(null);
      this.report.set(null);
      this.newSourceIds.set(new Set());
      this.detailController?.abort();
      this.detailController = new AbortController();
      this.generation += 1;
    } else if (item.contentState === 'active' && this.isCurrent(item.id, generation)) {
      // Nothing changed: keep the report as it was and resume live updates.
      this.subscribeTo(item.id, item.taskRef.taskId, generation);
    }
    return deleted;
  }

  async retryCleanup(): Promise<boolean> {
    const item = this.selected();
    if (!item || !item.capabilities.canRetryCleanup) return false;
    return this.mutate('retryCleanup', (key, signal) => this.api.retryCleanup(item.id, item.version, key, signal));
  }

  async reconcileCleanup(): Promise<boolean> {
    const item = this.selected();
    if (!item || !item.capabilities.canReconcileCleanup) return false;
    return this.mutate('reconcileCleanup', (key, signal) => this.api.reconcileCleanup(item.id, item.version, key, signal));
  }

  /** Detail for "Try again" on a list row (the list has no question). */
  async detailFor(id: string): Promise<ResearchDetail | null> {
    const selected = this.selected();
    if (selected?.id === id) return selected;
    const row = this.rowDetails()[id];
    if (row) return row;
    try { return await this.api.get(id); } catch (error) { if (!isAbort(error)) this.handleError(error, 'Research details are unavailable.', 'action'); return null; }
  }

  dismissBanner(id: string): void { this.dismissedBanners.update((ids) => new Set([...ids, id])); }
  consumePendingAction(id: string, action: ResearchPendingAction['action']): boolean {
    const pending = this.pendingAction();
    if (!pending || pending.id !== id || pending.action !== action) return false;
    this.pendingAction.set(null);
    return true;
  }

  // ----- lifecycle --------------------------------------------------------------------------
  clearSelection(): void {
    this.generation += 1;
    this.detailController?.abort(); this.detailController = null;
    this.mutationController?.abort(); this.mutationController = null;
    this.stopStream();
    this.refreshes.clear();
    this.selectedId.set(null); this.selected.set(null); this.evidencePage.set(null); this.report.set(null); this.reportLoading.set(false);
    this.newSourceIds.set(new Set());
    this.error.set(null);
    this.errors.update(({ list, settings }) => ({ ...(list ? { list } : {}), ...(settings ? { settings } : {}) }));
    this.detailErrorStatus.set(null);
    this.disconnected.set(false); this.unauthorized.set(false); this.streamState.set(null);
    this.saving.set(false);
    // The closed research is back to being a plain row: poll it again if it is still running.
    this.syncRowPolling();
  }

  clearRouteState(): void {
    this.clearSelection();
    this.listGeneration += 1; this.listController?.abort(); this.listController = null; this.loading.set(false); this.loadingMore.set(false);
    this.page.set({ items: [], nextCursor: null }); this.listLoaded.set(false);
    this.rowDetails.set({}); this.rowDetailVersions.clear();
    this.resetSettingsState(); this.errors.set({}); this.mutationKeys.clear(); this.pendingAction.set(null);
    this.stopRowPolling();
  }

  resetSessionState(): void {
    this.clearRouteState();
    this.clearAdmissionHandoff();
    this.api.clearSession();
    this.dismissedBanners.set(new Set());
    this.resetEpoch.update(value => value + 1);
  }

  consumeAdmissionHandoff(researchId: string): boolean { if (this.admissionHandoff() !== researchId) return false; this.clearAdmissionHandoff(); return true; }
  clearAdmissionHandoff(): void { if (this.admissionHandoffTimer) { clearTimeout(this.admissionHandoffTimer); this.admissionHandoffTimer = null; } this.admissionHandoff.set(null); }
  private setAdmissionHandoff(researchId: string): void { this.clearAdmissionHandoff(); this.admissionHandoff.set(researchId); this.admissionHandoffTimer = setTimeout(() => { if (this.admissionHandoff() === researchId) this.clearAdmissionHandoff(); }, 15_000); }

  private startResource(id: string): AbortController {
    this.generation += 1;
    this.detailController?.abort();
    const controller = new AbortController();
    this.detailController = controller;
    this.stopStream();
    this.selectedId.set(id); this.selected.set(null); this.evidencePage.set(null); this.report.set(null); this.reportLoading.set(false);
    this.newSourceIds.set(new Set());
    this.error.set(null);
    for (const context of ['detail', 'action', 'stale'] as const) this.clearError(context);
    this.detailErrorStatus.set(null);
    this.loading.set(true);
    this.disconnected.set(false); this.unauthorized.set(false); this.streamState.set(null);
    this.lastEventId = null; this.lastStreamVersion = 0;
    return controller;
  }
  private stopStream(): void { this.unsubscribeStream?.(); this.unsubscribeStream = null; }
  private isCurrent(id: string, generation: number): boolean { return this.selectedId() === id && this.generation === generation && !this.detailController?.signal.aborted; }

  private scheduleRefresh(id: string, generation: number): void {
    const key = `${id}:${generation}`;
    const state = this.refreshes.get(key) ?? { generation, inFlight: false, queued: false };
    if (state.inFlight) { state.queued = true; this.refreshes.set(key, state); return; }
    state.inFlight = true;
    this.refreshes.set(key, state);
    void this.api.get(id, this.detailController?.signal).then(async (response) => {
      const previous = this.selected();
      if (!this.isCurrent(id, generation) || (previous && response.version < previous.version)) return;
      this.selected.set(response);
      this.lastStreamVersion = response.version;
      this.clearError('stale');
      if (response.contentState !== 'active') { this.evidencePage.set(null); this.report.set(null); return; }
      this.putRowDetail(response);
      if (previous?.contentState === 'active' && previous.outcome === null && response.outcome !== null) void this.load();
      void this.loadReport(response, generation);
      if (!previous || previous.contentState !== 'active' || previous.sourceCount !== response.sourceCount || previous.stage !== response.stage) await this.refreshEvidence(id, generation);
    }).catch(error => {
      if (this.isCurrent(id, generation) && !isAbort(error)) this.handleError(error, 'Research is stale; refresh to reconcile.', 'stale');
    }).finally(() => {
      const current = this.refreshes.get(key);
      if (!current) return;
      current.inFlight = false;
      if (current.queued && this.isCurrent(id, generation)) { current.queued = false; this.scheduleRefresh(id, generation); }
      else if (!this.isCurrent(id, generation)) this.refreshes.delete(key);
    });
  }

  private async refreshEvidence(id: string, generation: number): Promise<void> {
    try {
      const before = new Set((this.evidencePage()?.items ?? []).map((item) => item.sourceId));
      const evidence = await this.loadEvidence(id, this.detailController?.signal);
      if (!this.isCurrent(id, generation)) return;
      this.newSourceIds.set(before.size ? new Set(evidence.items.map((item) => item.sourceId).filter((sourceId) => !before.has(sourceId))) : new Set());
      this.evidencePage.set(evidence);
    } catch {
      // The detail is still current; sources catch up on the next refresh.
    }
  }

  private async mutate(name: string, command: (key: string, signal: AbortSignal) => Promise<ResearchDetail>): Promise<boolean> {
    const item = this.selected();
    if (!item) return false;
    const generation = this.generation;
    const resourceGeneration = ++this.resourceGeneration;
    this.mutationController?.abort();
    const controller = new AbortController();
    this.mutationController = controller;
    const mapKey = `${name}:${item.id}`;
    const key = this.operationKey(name, item.id);
    let settled = false;
    let succeeded = false;
    this.saving.set(true);
    this.clearError('action');
    try {
      const response = await command(key, controller.signal);
      settled = true;
      if (!this.isCurrent(item.id, generation) || resourceGeneration !== this.resourceGeneration || this.mutationController !== controller) return false;
      succeeded = true;
      const current = this.selected();
      if (!current || response.version >= current.version) this.selected.set(response);
      if (response.contentState !== 'active') { this.evidencePage.set(null); this.report.set(null); this.stopStream(); }
      else this.putRowDetail(response);
      await this.load();
    } catch (error) {
      if (isKnownRejection(error)) settled = true;
      if (this.isCurrent(item.id, generation) && resourceGeneration === this.resourceGeneration && !isAbort(error)) this.handleError(error, 'Aura could not complete that research action.', 'action');
    } finally {
      if (settled && this.mutationKeys.get(mapKey) === key) this.mutationKeys.delete(mapKey);
      if (generation === this.generation && this.mutationController === controller) { this.mutationController = null; this.saving.set(false); }
    }
    return succeeded;
  }

  private operationKey(name: string, id: string): string { const key = `${name}:${id}`; const existing = this.mutationKeys.get(key); if (existing) return existing; const bytes = new Uint8Array(16); if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes); else { const seed = Date.now(); for (let index = 0; index < bytes.length; index += 1) bytes[index] = (seed + index * 17) & 255; } const value = Array.from(bytes, item => item.toString(16).padStart(2, '0')).join(''); this.mutationKeys.set(key, value); return value; }

  private setError(context: ResearchErrorContext, message: string): void {
    this.error.set(message);
    this.errors.update((all) => ({ ...all, [context]: message }));
  }

  // ----- running rows in the list -------------------------------------------------------------
  /** Polls running rows (only) every 10 s while any is running; live updates reach only the open research. */
  private syncRowPolling(): void {
    const running = this.runningRowIds().length > 0;
    if (running && !this.rowPollTimer) this.rowPollTimer = setInterval(() => void this.pollRunningRows(), ROW_POLL_MS);
    else if (!running) this.stopRowPolling();
  }

  private stopRowPolling(): void {
    if (this.rowPollTimer) clearInterval(this.rowPollTimer);
    this.rowPollTimer = null;
  }

  /** Running rows, except the research open in the drawer (its live stream already covers it). */
  private runningRowIds(): string[] {
    const open = this.selectedId();
    return this.page().items.filter((item) => item.contentState === 'active' && item.outcome === null && item.id !== open).map((item) => item.id);
  }

  /** One poll: refresh each running row's detail and patch its summary (pill, stage). Skipped while the tab is hidden. */
  async pollRunningRows(): Promise<void> {
    if (this.rowPollInFlight) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const ids = this.runningRowIds();
    if (!ids.length) { this.stopRowPolling(); return; }
    const generation = this.listGeneration;
    this.rowPollInFlight = true;
    try {
      await Promise.all(ids.map(async (id) => {
        try {
          const detail = await this.api.get(id);
          if (generation !== this.listGeneration) return;
          if (detail.contentState === 'active') this.putRowDetail(detail);
          this.page.update((page) => ({ ...page, items: page.items.map((item) => (item.id === id && detail.version >= item.version ? toSummary(detail) : item)) }));
        } catch {
          // Keep the last known row; the next poll or a reload catches up.
        }
      }));
    } finally {
      this.rowPollInFlight = false;
      if (generation === this.listGeneration) this.syncRowPolling();
    }
  }

  private handleError(error: unknown, fallback: string, context: ResearchErrorContext): void {
    const status = statusOf(error);
    // A 403 on one research (its detail, a refresh or an action on it) means no access to that
    // research: show it next to the research and keep the session, the draft and the list.
    if (status === 403 && SINGLE_RESEARCH_CONTEXTS.has(context)) { this.setError(context, RESEARCH_NO_ACCESS_MESSAGE); return; }
    if (status === 401 || status === 403) { this.resetSessionState(); this.unauthorized.set(true); this.signedOut.set(true); this.lastAuthStatus.set(status); return; }
    if (isKnownRejection(error)) this.mutationKeys.clear();
    this.setError(context, error instanceof Error && error.message ? error.message : fallback);
  }
}
function toSummary(detail: ResearchDetail): ResearchSummary {
  const { id, taskRef, mode, stage, outcome, contentState, version, capabilities, createdAt, updatedAt, finishedAt } = detail;
  return { id, taskRef, mode, stage, outcome, contentState, version, capabilities, createdAt, updatedAt, finishedAt };
}
function statusOf(error: unknown): number { return error && typeof error === 'object' && 'status' in error ? Number((error as { status?: unknown }).status) : 0; }
function isAbort(error: unknown): boolean { return error instanceof DOMException && error.name === 'AbortError'; }
function isKnownRejection(error: unknown): boolean { const status = statusOf(error); return status >= 400 && status < 500 && status !== 401 && status !== 403; }
function logicalFingerprint(value: string): string { let hash = 2166136261; for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619); return `f${(hash >>> 0).toString(16)}`; }
