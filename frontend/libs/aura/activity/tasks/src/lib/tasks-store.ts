import { Injectable, computed, inject, signal } from '@angular/core';
import type { DurableTaskDetail, DurableTaskPage, DurableTaskSummary, TaskCommandReceipt, TaskNormalizedStatus, TaskSourceKind, TaskStreamEvent } from '@aura/aura-api-client';
import { AuraTasksApi } from './tasks-api';
import { TASKS_API, type TaskListQuery, type TasksApi } from './tasks-models';
import { TASK_STATUS_GROUPS, taskStatusGroup, type TaskStatusGroup } from './tasks-presentation';

/** Outcome of a Stop or Try again started from a list row (or the drawer). */
export type TaskCommandOutcome = 'accepted' | 'rejected' | 'unknown' | 'signed-out' | 'busy';
/** Running and Failed chip counts; null while unknown (the page response has no counts). */
export interface TaskGroupCounts { readonly running: number | null; readonly failed: number | null }

type CursorStream = { readonly status?: TaskNormalizedStatus; cursor: string | null };

const LIST_ERROR = "We couldn't load your tasks.";
const DETAIL_ERROR = "We couldn't load this task.";

@Injectable({ providedIn: 'root' })
export class TasksStore {
  private readonly api: TasksApi; readonly page = signal<DurableTaskPage>({ items: [], nextCursor: null }); readonly selected = signal<DurableTaskDetail | null>(null); readonly loading = signal(false); readonly error = signal<string | null>(null); readonly saving = signal(false); readonly statusFilter = signal<TaskNormalizedStatus | null>(null); readonly sourceFilter = signal<string | null>(null); readonly updatedFrom = signal<string | null>(null); readonly updatedTo = signal<string | null>(null); readonly cursor = signal<string | null>(null); readonly resetEpoch = signal(0); readonly streamState = signal<'connected' | 'disconnected' | 'unauthorized' | 'malformed' | 'gap' | null>(null); readonly commandNotice = signal<string | null>(null); readonly commandState = signal<'idle' | 'accepted' | 'rejected' | 'unknown'>('idle'); readonly items = computed<ReadonlyArray<DurableTaskSummary>>(() => this.page().items); private generation = 0; private listGeneration = 0; private listRequest: Promise<void> | null = null; private listFingerprint: string | null = null; private listController: AbortController | null = null; private activeId: string | null = null; private controller: AbortController | null = null; private stopStream: (() => void) | null = null; private lastEventId: string | null = null; private projectedVersion = 0; private reconciledVersion = 0; private awaitedVersion = 0; private readonly mutationKeys = new Map<string, string>();
  readonly signedOut = signal(false); private commandBaselineVersion = 0; private commandTargetVersion = 0; private readonly injectedApi = inject(TASKS_API, { optional: true });
  private activeCommandKeyId: string | null = null; private activeCommandKey: string | null = null;

  // Inbox › Tasks list (status chips, More filters, Load more). Additive to the Task Center state above.
  /** Pressed status chip; null shows everything grouped Running · Failed · Done. */
  readonly statusGroup = signal<TaskStatusGroup | null>(null);
  readonly listLoading = signal(false);
  readonly listError = signal<string | null>(null);
  readonly loadingMore = signal(false);
  readonly loadMoreError = signal<string | null>(null);
  readonly groupCounts = signal<TaskGroupCounts>({ running: null, failed: null });
  /** The chip + filter combination the current rows belong to (null before the first load). */
  readonly loadedListKey = signal<string | null>(null);
  /** Task ids with a Stop or Try again in flight from the list. */
  readonly pendingTaskIds = signal<ReadonlySet<string>>(new Set());
  /** Names learned from opened tasks; the list summary has no displayLabel. */
  readonly taskLabels = signal<ReadonlyMap<string, string>>(new Map());
  readonly hasMoreTasks = computed(() => this.page().nextCursor !== null);
  // Detail drawer state, separate from the list so both can show at once.
  readonly detailLoading = signal(false);
  readonly detailError = signal<string | null>(null);
  /** The task id does not exist or is not the owner's (they look the same). */
  readonly detailMissing = signal(false);
  /** Which command the drawer last sent, for its notices. */
  readonly commandKind = signal<'cancel' | 'retry' | null>(null);
  private cursorStreams: CursorStream[] = [];
  /** sourceVersion each kept idempotency key was created at. */
  private readonly keyBaselines = new Map<string, number>();

  constructor() { this.api = this.injectedApi ?? inject(AuraTasksApi); }
  load(): Promise<void> {
    const query = this.currentQuery();
    const fingerprint = JSON.stringify(query);
    if (this.listRequest && this.listFingerprint === fingerprint) return this.listRequest;
    if (this.listRequest) { this.listGeneration++; this.listController?.abort(); this.listRequest = null; this.listFingerprint = null; }
    const generation = this.listGeneration;
    const controller = new AbortController(); this.listController = controller; this.listFingerprint = fingerprint; this.loading.set(true); this.error.set(null);
    const request = (async () => { try { const page = await this.api.list(query, controller.signal); if (generation === this.listGeneration && this.listFingerprint === fingerprint) { this.page.set(page); this.signedOut.set(false); } } catch (error) { if (generation === this.listGeneration && this.listFingerprint === fingerprint && !isAbort(error)) this.handleError(error, "Aura couldn't load your tasks."); } finally { if (this.listController === controller) { this.listRequest = null; this.listFingerprint = null; this.listController = null; this.loading.set(false); } } })();
    this.listRequest = request; return request;
  }

  /** Identity of the current chip + filter combination. */
  listKey(): string { return JSON.stringify([this.statusGroup(), this.sourceFilter(), this.updatedFrom(), this.updatedTo()]); }

  /**
   * Load the first page for the pressed chip and filters. A chip covers several service statuses
   * and the list API takes one, so a chip asks once per status and merges the pages (newest first).
   */
  async loadTasks(): Promise<void> {
    const key = this.listKey();
    const generation = ++this.listGeneration;
    this.listController?.abort(); this.listRequest = null; this.listFingerprint = null; this.loading.set(false);
    const controller = new AbortController(); this.listController = controller;
    const group = this.statusGroup();
    const statuses: ReadonlyArray<TaskNormalizedStatus | undefined> = group ? TASK_STATUS_GROUPS[group] : [undefined];
    this.listLoading.set(true); this.listError.set(null); this.loadMoreError.set(null); this.loadingMore.set(false);
    try {
      const pages = await Promise.all(statuses.map((status) => this.api.list(this.listQuery(status), controller.signal)));
      if (generation !== this.listGeneration) return;
      this.cursorStreams = statuses.map((status, index) => ({ ...(status ? { status } : {}), cursor: pages[index]?.nextCursor ?? null }));
      this.page.set({ items: mergeTasks([], pages.flatMap((page) => page.items)).map((item) => this.withKnownDetail(item)), nextCursor: this.firstCursor() });
      this.page().items.forEach((item) => this.pruneKeys(item));
      this.signedOut.set(false); this.loadedListKey.set(key); this.recordCounts();
    } catch (error) {
      if (generation === this.listGeneration && !isAbort(error)) {
        if (isAuth(error)) { this.resetSessionState(); this.signedOut.set(true); } else this.listError.set(LIST_ERROR);
      }
    } finally {
      if (generation === this.listGeneration) { this.listLoading.set(false); if (this.listController === controller) this.listController = null; }
    }
  }

  /** Append the next 50 rows (per merged status) under the list. */
  async loadMoreTasks(): Promise<void> {
    const streams = this.cursorStreams.filter((stream) => stream.cursor);
    if (!streams.length || this.loadingMore() || this.listLoading()) return;
    const generation = this.listGeneration;
    const controller = new AbortController(); this.listController = controller;
    this.loadingMore.set(true); this.loadMoreError.set(null);
    try {
      const pages = await Promise.all(streams.map((stream) => this.api.list({ ...this.listQuery(stream.status), cursor: stream.cursor ?? undefined }, controller.signal)));
      if (generation !== this.listGeneration) return;
      streams.forEach((stream, index) => { stream.cursor = pages[index]?.nextCursor ?? null; });
      this.page.set({ items: mergeTasks(this.page().items, pages.flatMap((page) => page.items).map((item) => this.withKnownDetail(item))), nextCursor: this.firstCursor() });
      this.page().items.forEach((item) => this.pruneKeys(item));
      this.recordCounts();
    } catch (error) {
      if (generation === this.listGeneration && !isAbort(error)) {
        if (isAuth(error)) { this.resetSessionState(); this.signedOut.set(true); } else this.loadMoreError.set("We couldn't load more tasks.");
      }
    } finally {
      if (generation === this.listGeneration) { this.loadingMore.set(false); if (this.listController === controller) this.listController = null; }
    }
  }

  /**
   * Stop or Try again for a task row. The service stores every receipt (unknown ones too) under
   * its idempotency key, so a key is reused only after a transport failure with no receipt; any
   * receipt retires it, and a later attempt sends a new key (the version check protects it).
   */
  async runTaskCommand(kind: 'cancel' | 'retry', task: Pick<DurableTaskSummary, 'id' | 'sourceVersion' | 'capabilities'>): Promise<TaskCommandOutcome> {
    if ((kind === 'cancel' && !task.capabilities.canCancel) || (kind === 'retry' && !task.capabilities.canRetry)) return 'rejected';
    if (this.pendingTaskIds().has(task.id)) return 'busy';
    const epoch = this.resetEpoch();
    const keyId = `${kind}:${task.id}`;
    const key = this.keyFor(keyId, task.sourceVersion);
    this.setPending(task.id, true);
    try {
      const receipt = kind === 'cancel' ? await this.api.cancel(task.id, task.sourceVersion, key) : await this.api.retry(task.id, task.sourceVersion, key);
      this.retireKey(keyId, key);
      if (epoch !== this.resetEpoch()) return 'signed-out';
      if (receipt.state === 'unknown') return 'unknown';
      if (receipt.state === 'rejected') return 'rejected';
      if (kind === 'retry') this.patchRow(task.id, { status: 'running', sourceStatus: 'running', sourceOutcome: null, progress: null });
      void this.loadTasks();
      return 'accepted';
    } catch (error) {
      if (epoch !== this.resetEpoch()) return 'signed-out';
      if (isAuth(error)) { this.resetSessionState(); this.signedOut.set(true); return 'signed-out'; }
      return 'unknown';
    } finally {
      this.setPending(task.id, false);
    }
  }

  async loadDetail(id: string): Promise<void> { const generation = ++this.generation; this.activeId = id; this.selected.set(null); this.stopStream?.(); this.stopStream = null; this.lastEventId = null; this.projectedVersion = 0; this.reconciledVersion = 0; this.awaitedVersion = 0; const controller = this.replaceController(); this.loading.set(true); this.error.set(null); this.streamState.set(null); this.detailLoading.set(true); this.detailError.set(null); this.detailMissing.set(false); this.commandState.set('idle'); this.commandNotice.set(null); this.commandKind.set(null); try { const detail = await this.api.get(id, controller.signal); if (!this.current(generation, id)) return; this.signedOut.set(false); this.selected.set(detail); this.remember(detail); this.projectedVersion = detail.sourceVersion; this.reconciledVersion = detail.sourceVersion; this.stopStream = this.api.subscribe(id, null, (event) => this.acceptEvent(event, generation), (state) => { if (!this.current(generation, id)) return; this.streamState.set(state); if (state === 'unauthorized') { this.signedOut.set(true); this.resetSessionState(); } if (state === 'disconnected' || state === 'gap' || state === 'malformed') void this.refresh(id, generation); }); } catch (error) { if (this.current(generation, id) && !isAbort(error)) { if (isMissing(error)) { this.detailMissing.set(true); } else { this.handleError(error, 'Task details are unavailable.'); if (!this.signedOut()) this.detailError.set(DETAIL_ERROR); } } } finally { if (this.current(generation, id)) { this.loading.set(false); this.detailLoading.set(false); } } }
  async cancel(): Promise<void> { await this.command('cancel'); }
  async retry(): Promise<void> { await this.command('retry'); }
  clearSelection(clearFilters = false): void { this.generation++; this.activeId = null; this.controller?.abort(); this.controller = null; this.stopStream?.(); this.stopStream = null; this.selected.set(null); this.error.set(null); this.streamState.set(null); this.commandNotice.set(null); this.commandState.set('idle'); this.commandBaselineVersion = 0; this.commandTargetVersion = 0; this.activeCommandKeyId = null; this.activeCommandKey = null; this.loading.set(false); this.saving.set(false); this.detailLoading.set(false); this.detailError.set(null); this.detailMissing.set(false); this.commandKind.set(null); if (clearFilters) { this.statusFilter.set(null); this.sourceFilter.set(null); this.updatedFrom.set(null); this.updatedTo.set(null); this.cursor.set(null); this.statusGroup.set(null); } }
  clearRouteState(): void { this.clearSelection(true); this.page.set({ items: [], nextCursor: null }); this.mutationKeys.clear(); this.keyBaselines.clear(); this.resetListState(); }
  resetSessionState(): void { this.clearSelection(true); this.listGeneration++; this.listController?.abort(); this.listController = null; this.listRequest = null; this.listFingerprint = null; this.api.clearSession(); this.page.set({ items: [], nextCursor: null }); this.mutationKeys.clear(); this.keyBaselines.clear(); this.resetListState(); this.taskLabels.set(new Map()); this.resetEpoch.update((value) => value + 1); }
  private async command(kind: 'cancel' | 'retry'): Promise<void> { const item = this.selected(); if (!item || (kind === 'cancel' && !item.capabilities.canCancel) || (kind === 'retry' && !item.capabilities.canRetry) || this.commandState() === 'unknown') return; this.commandKind.set(kind); const generation = this.generation; const controller = this.replaceController(); const keyId = `${kind}:${item.id}`; const key = this.keyFor(keyId, item.sourceVersion); this.activeCommandKeyId = keyId; this.activeCommandKey = key; let retired = false; this.saving.set(true); this.commandState.set('unknown'); this.commandNotice.set('Command sent; reconciling with the owning service…'); this.awaitedVersion = item.sourceVersion; this.commandBaselineVersion = item.sourceVersion; this.commandTargetVersion = item.sourceVersion + 1; try { const receipt = kind === 'cancel' ? await this.api.cancel(item.id, item.sourceVersion, key, controller.signal) : await this.api.retry(item.id, item.sourceVersion, key, controller.signal); if (receipt.state !== 'accepted') retired = true; if (!this.current(generation, item.id)) return; this.awaitedVersion = Math.max(this.awaitedVersion, receipt.sourceVersion); this.commandTargetVersion = Math.max(this.commandTargetVersion, receipt.sourceVersion); this.applyReceipt(receipt); if (receipt.state !== 'rejected') { await this.refresh(item.id, generation); retired = retired || this.commandState() === 'idle'; } } catch (error) { if (generation === this.generation && !isAbort(error)) { if (isAuth(error)) this.resetSessionState(); else { this.commandState.set('unknown'); this.commandNotice.set('Outcome unknown. Refresh before trying again.'); this.error.set(message(error, 'Aura could not confirm that task command.')); } } } finally { if (retired) this.retireKey(keyId, key); if (retired && this.activeCommandKeyId === keyId && this.activeCommandKey === key) { this.activeCommandKeyId = null; this.activeCommandKey = null; } if (generation === this.generation) this.saving.set(false); } }
  private applyReceipt(receipt: TaskCommandReceipt): void { if (receipt.state === 'accepted') { this.commandState.set('accepted'); this.commandNotice.set('Command accepted; waiting for authoritative task state.'); } else if (receipt.state === 'rejected') { this.commandState.set('rejected'); this.commandNotice.set('Command rejected by the owning service.'); } else { this.commandState.set('unknown'); this.commandNotice.set('Outcome unknown. Refresh before trying again.'); } }
  private acceptEvent(event: TaskStreamEvent, generation: number): void { if (!this.current(generation, event.taskId) || event.eventId === this.lastEventId || event.sourceVersion <= this.projectedVersion) return; this.lastEventId = event.eventId; this.projectedVersion = event.sourceVersion; this.awaitedVersion = Math.max(this.awaitedVersion, event.sourceVersion); void this.refresh(event.taskId, generation); }
  private async refresh(id: string, generation: number): Promise<void> { const expectedVersion = this.projectedVersion; const controller = this.replaceController(); try { const detail = await this.api.get(id, controller.signal); if (this.current(generation, id) && detail.sourceVersion >= this.reconciledVersion && detail.sourceVersion >= expectedVersion) { const advanced = detail.sourceVersion > this.reconciledVersion; this.reconciledVersion = detail.sourceVersion; this.projectedVersion = Math.max(this.projectedVersion, detail.sourceVersion); this.selected.set(detail); this.remember(detail); if (this.commandState() === 'accepted' && advanced && detail.sourceVersion >= this.commandTargetVersion && detail.sourceVersion > this.commandBaselineVersion) { this.commandState.set('idle'); this.commandNotice.set('Task state reconciled.'); const keyId = this.activeCommandKeyId; const key = this.activeCommandKey; if (keyId && key) this.retireKey(keyId, key); if (this.activeCommandKeyId === keyId && this.activeCommandKey === key) { this.activeCommandKeyId = null; this.activeCommandKey = null; } } } } catch (error) { if (generation === this.generation && !isAbort(error)) { if (isAuth(error)) this.resetSessionState(); else this.error.set(message(error, 'Task reconciliation is unavailable.')); } } }
  private currentQuery(): TaskListQuery { const status = this.statusFilter(); const source = this.sourceFilter(); const from = this.updatedFrom(); const to = this.updatedTo(); const cursor = this.cursor(); return { ...(status ? { status } : {}), ...(source ? { sourceKind: source as TaskSourceKind } : {}), ...(from ? { updatedFrom: from } : {}), ...(to ? { updatedTo: to } : {}), ...(cursor ? { cursor } : {}) }; }
  private replaceController(): AbortController { this.controller?.abort(); this.controller = new AbortController(); return this.controller; }
  private current(generation: number, id: string): boolean { return generation === this.generation && this.activeId === id && !this.controller?.signal.aborted; }
  private handleError(error: unknown, fallback: string): void { if (isAuth(error)) { this.resetSessionState(); this.signedOut.set(true); return; } this.error.set(message(error, fallback)); }

  private listQuery(status?: TaskNormalizedStatus): TaskListQuery {
    const source = this.sourceFilter(); const from = this.updatedFrom(); const to = this.updatedTo();
    return { ...(status ? { status } : {}), ...(source ? { sourceKind: source as TaskSourceKind } : {}), ...(from ? { updatedFrom: from } : {}), ...(to ? { updatedTo: to } : {}) };
  }
  private firstCursor(): string | null { return this.cursorStreams.find((stream) => stream.cursor)?.cursor ?? null; }
  /** Chip counts only from rows the page knows completely, and only without other filters. */
  private recordCounts(): void {
    if (this.sourceFilter() || this.updatedFrom() || this.updatedTo()) return;
    const complete = this.cursorStreams.every((stream) => !stream.cursor);
    const count = (group: TaskStatusGroup) => (complete ? this.page().items.filter((item) => taskStatusGroup(item.status) === group).length : null);
    const group = this.statusGroup();
    if (group === null) this.groupCounts.set({ running: count('running'), failed: count('failed') });
    else if (group === 'running') this.groupCounts.update((counts) => ({ ...counts, running: count('running') }));
    else if (group === 'failed') this.groupCounts.update((counts) => ({ ...counts, failed: count('failed') }));
  }
  /** Keep the opened task's row and name in step with the drawer. */
  private remember(detail: DurableTaskDetail): void {
    const label = detail.displayLabel?.trim();
    if (label && this.taskLabels().get(detail.id) !== label) this.taskLabels.update((labels) => new Map(labels).set(detail.id, label));
    this.patchRow(detail.id, summaryOf(detail));
    this.pruneKeys(detail);
  }
  private keyFor(keyId: string, version: number): string {
    const kept = this.mutationKeys.get(keyId);
    // A kept key is only replayed for the same starting version; a newer version gets a new key.
    if (kept && this.keyBaselines.get(keyId) === version) return kept;
    const key = stableKey(keyId);
    this.mutationKeys.set(keyId, key);
    this.keyBaselines.set(keyId, version);
    return key;
  }
  private retireKey(keyId: string, key: string): void {
    if (this.mutationKeys.get(keyId) !== key) return;
    this.mutationKeys.delete(keyId);
    this.keyBaselines.delete(keyId);
  }
  /** Drop a kept key once the task moved past the command's starting version or no longer offers it. */
  private pruneKeys(task: Pick<DurableTaskSummary, 'id' | 'sourceVersion' | 'capabilities'>): void {
    if (this.pendingTaskIds().has(task.id) || (this.saving() && this.activeCommandKeyId?.endsWith(`:${task.id}`))) return;
    for (const kind of ['cancel', 'retry'] as const) {
      const keyId = `${kind}:${task.id}`;
      const key = this.mutationKeys.get(keyId);
      if (!key) { this.keyBaselines.delete(keyId); continue; }
      const baseline = this.keyBaselines.get(keyId);
      const offered = kind === 'cancel' ? task.capabilities.canCancel : task.capabilities.canRetry;
      if (offered && (baseline === undefined || task.sourceVersion <= baseline)) continue;
      this.retireKey(keyId, key);
      if (this.activeCommandKeyId === keyId) { this.activeCommandKeyId = null; this.activeCommandKey = null; }
    }
  }
  private withKnownDetail(item: DurableTaskSummary): DurableTaskSummary {
    const selected = this.selected();
    return selected && selected.id === item.id && selected.sourceVersion > item.sourceVersion ? summaryOf(selected) : item;
  }
  private patchRow(id: string, patch: Partial<DurableTaskSummary>): void {
    const page = this.page();
    if (!page.items.some((item) => item.id === id)) return;
    this.page.set({ ...page, items: page.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  }
  private setPending(id: string, pending: boolean): void {
    const next = new Set(this.pendingTaskIds());
    if (pending) next.add(id); else next.delete(id);
    this.pendingTaskIds.set(next);
  }
  private resetListState(): void { this.cursorStreams = []; this.listLoading.set(false); this.listError.set(null); this.loadingMore.set(false); this.loadMoreError.set(null); this.loadedListKey.set(null); this.groupCounts.set({ running: null, failed: null }); this.pendingTaskIds.set(new Set()); }
}
function summaryOf(detail: DurableTaskDetail): DurableTaskSummary { const { id, sourceKind, sourceId, sourceVersion, status, sourceStatus, sourceOutcome, stage, progress, capabilities, routeKey, createdAt, updatedAt } = detail; return { id, sourceKind, sourceId, sourceVersion, status, sourceStatus, sourceOutcome, stage, progress, capabilities, routeKey, createdAt, updatedAt }; }
/** Merge by id (incoming wins), newest update first. */
function mergeTasks(existing: ReadonlyArray<DurableTaskSummary>, incoming: ReadonlyArray<DurableTaskSummary>): DurableTaskSummary[] { const byId = new Map(existing.map((item) => [item.id, item] as const)); for (const item of incoming) byId.set(item.id, item); return [...byId.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)); }
function message(error: unknown, fallback: string): string { return error instanceof Error ? error.message : fallback; }
function isAbort(error: unknown): boolean { return error instanceof DOMException && error.name === 'AbortError'; }
function stableKey(_scope: string): string { const bytes = new Uint8Array(16); if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes); else { const now = Date.now(); for (let index = 0; index < bytes.length; index++) bytes[index] = (now + index) & 255; } return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join(''); }
function isAuth(error: unknown): boolean { return Boolean(error && typeof error === 'object' && 'status' in error && ([401, 403] as number[]).includes(Number((error as { status?: unknown }).status))); }
function isMissing(error: unknown): boolean { return Boolean(error && typeof error === 'object' && 'status' in error && ([404, 410, 422] as number[]).includes(Number((error as { status?: unknown }).status))); }
