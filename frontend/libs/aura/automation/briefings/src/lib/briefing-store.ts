import { Injectable, computed, inject, signal } from '@angular/core';
import { AgentStore } from '@aura/aura/interaction/agents';
import { CalendarStore } from '@aura/aura/integrations/calendar';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { abortableDelay } from '@aura/aura-http';
import { AuraBriefingApi, BriefingApiError } from './briefing-api';
import { BRIEFING_API, emptyBriefingDraft, hasPinnedToolPolicy, isOccurrencePending, validateBriefingDraft, type BriefingApi, type BriefingDraft, type BriefingOccurrence, type BriefingResult, type BriefingSchedule } from './briefing-models';

type FailureOrigin = 'capability' | 'sources' | 'other';
type MutationAttempt = { readonly key: string; readonly fingerprint: string; readonly sessionEpoch: number; readonly mutationEpoch: number };

@Injectable({ providedIn: 'root' })
export class BriefingStore {
  private readonly api: BriefingApi;
  readonly capabilities = signal<Awaited<ReturnType<BriefingApi['capabilities']>> | null>(null);
  readonly schedules = signal<ReadonlyArray<BriefingSchedule>>([]);
  readonly occurrences = signal<ReadonlyArray<BriefingOccurrence>>([]);
  /** Cursor for the next page of the selected schedule's history (null = everything is loaded). */
  readonly occurrencesNextCursor = signal<string | null>(null);
  readonly occurrencesLoadingMore = signal(false);
  /** Result ids whose text was deleted in this session, so "Text removed" survives leaving and coming back. */
  readonly removedResultIds = signal<ReadonlySet<string>>(new Set());
  readonly selectedSchedule = signal<BriefingSchedule | null>(null);
  readonly selectedOccurrence = signal<BriefingOccurrence | null>(null);
  readonly selectedResult = signal<BriefingResult | null>(null);
  readonly draft = signal<BriefingDraft>(emptyBriefingDraft());
  readonly errors = signal<Readonly<Record<string, string>>>({});
  readonly loading = signal(false);
  readonly detailLoading = signal(false);
  readonly saving = signal(false);
  readonly notice = signal<string | null>(null);
  readonly errorStatus = signal<number | null>(null);
  readonly resetEpoch = signal(0);
  /** True after the briefing capability could not be loaded (or is not available), until a load succeeds. */
  readonly capabilityFailed = signal(false);
  readonly activeAgents = computed(() => this.agents.activeAgents());
  readonly eligibleAgentRevisions = computed(() => this.activeAgents().flatMap((profile) => profile.revisions.filter((revision) => revision.revisionId === profile.currentRevisionId && hasPinnedToolPolicy(revision))));
  readonly sourceReadiness = computed(() => {
    const calendarReady = this.calendar.connected() && this.calendar.calendarsComplete() && this.calendar.requestState() !== 'error' && !this.calendar.error();
    const documentsReady = !this.documents.loading() && !this.documents.error() && !this.documents.authRequired() && !this.documents.permissionDenied() && this.documents.documents().nextCursor === null;
    return calendarReady && documentsReady;
  });
  readonly documentsLoading = computed(() => this.documents.loading());
  readonly calendarsLoading = computed(() => ['loading', 'refreshing', 'saving'].includes(this.calendar.requestState()));
  readonly sourcesLoading = computed(() => this.calendarsLoading() || this.documents.loading());
  readonly calendarsHaveMore = computed(() => this.calendar.connected() && this.calendar.requestState() === 'idle' && !this.calendar.calendarsComplete() && !this.calendar.error());
  readonly readyDocuments = computed(() => this.sourceReadiness() ? this.documents.documents().items.filter((document) => document.status === 'ready') : []);
  readonly selectableCalendars = computed(() => this.sourceReadiness() ? this.calendar.calendars().filter((item) => Boolean(item.id) && item.selected) : []);
  readonly sourcesComplete = computed(() => this.sourceReadiness());
  readonly documentsHaveMore = computed(() => this.documents.documents().nextCursor !== null);
  readonly sourceNotice = computed(() => {
    if (this.calendarsLoading()) return 'Calendar sources are loading. Creation stays disabled until discovery settles.';
    if (this.calendar.error()) return 'Calendar sources could not be loaded. Retry sources when ready.';
    if (!this.calendar.connected()) return 'Connect an authorized calendar before creating a briefing.';
    if (!this.calendar.calendarsComplete()) return 'Load all calendar pages before creating a briefing.';
    if (this.documents.loading()) return 'Document sources are loading. Creation stays disabled until the current list settles.';
    if (this.documents.authRequired()) return 'Sign in again to review authorized documents.';
    if (this.documents.permissionDenied()) return 'You do not have permission to use these documents.';
    if (this.documents.error()) return 'Documents could not be loaded. Retry sources or load the remaining page.';
    if (this.documentsHaveMore()) return 'Load all document pages before creating a briefing.';
    return 'Calendar and document authorization is still being checked. Creation stays disabled until the current lists are complete.';
  });

  private capabilityLoad: { readonly sessionEpoch: number; readonly promise: Promise<void> } | null = null;
  private failureOrigin: FailureOrigin | null = null;
  private sessionEpoch = 0;
  private collectionGeneration = 0;
  private detailGeneration = 0;
  private mutationEpoch = 0;
  private readonly mutationKeys = new Map<string, MutationAttempt>();
  private sessionResetHandler: ((status?: 401 | 403) => void) | null = null;
  private readonly agents = inject(AgentStore);
  private readonly calendar = inject(CalendarStore);
  private readonly documents = inject(DocumentsStore);
  private readonly injectedApi = inject(BRIEFING_API, { optional: true });

  constructor() { this.api = this.injectedApi ?? inject(AuraBriefingApi); void this.loadCapabilities(); void this.loadSources(); }

  /** Loads the briefing capability; concurrent calls in the same session share one request. */
  loadCapabilities(): Promise<void> {
    const pending = this.capabilityLoad;
    if (pending && pending.sessionEpoch === this.sessionEpoch) return pending.promise;
    const sessionEpoch = this.sessionEpoch;
    const promise = this.fetchCapabilities().finally(() => { if (this.capabilityLoad?.promise === promise) this.capabilityLoad = null; });
    this.capabilityLoad = { sessionEpoch, promise };
    return promise;
  }

  private async fetchCapabilities(): Promise<void> {
    const sessionEpoch = this.sessionEpoch;
    try {
      const value = await this.api.capabilities();
      if (sessionEpoch !== this.sessionEpoch) return;
      if (value.cadenceKind !== 'daily' || value.memoryEnabled || value.toolsEnabled) throw new BriefingApiError(422, 'The briefing capability is not available for this workspace.');
      this.capabilities.set(value); this.capabilityFailed.set(false);
      if (sessionEpoch === this.sessionEpoch) this.clearFailureFrom('capability');
    } catch (error: unknown) {
      if (sessionEpoch === this.sessionEpoch) { this.capabilityFailed.set(true); this.setFailure(error, 'Briefing settings are temporarily unavailable.', 'capability'); }
    }
  }

  async reloadCapabilities(): Promise<void> { this.capabilities.set(null); await this.loadCapabilities(); }

  async loadSources(): Promise<void> {
    const sessionEpoch = this.sessionEpoch;
    try { await Promise.all([this.agents.load(), this.calendar.load(), this.documents.load()]); if (sessionEpoch === this.sessionEpoch && this.sourceReadiness()) this.clearFailureFrom('sources'); }
    catch (error: unknown) { if (sessionEpoch === this.sessionEpoch) this.setFailure(error, 'Briefing sources could not be loaded. Your draft is still here.', 'sources'); }
  }

  async retrySources(): Promise<void> { await this.loadSources(); }
  async loadMoreCalendars(): Promise<void> {
    if (!this.calendarsHaveMore()) return;
    const sessionEpoch = this.sessionEpoch;
    try { await this.calendar.discoverCalendars(false, true); if (sessionEpoch === this.sessionEpoch && !this.calendar.error()) this.clearFailureFrom('sources'); }
    catch (error: unknown) { this.setFailure(error, 'More calendars could not be loaded. Retry when ready.', 'sources'); }
  }
  async loadMoreDocuments(): Promise<void> { const sessionEpoch = this.sessionEpoch; try { await this.documents.loadMore(); if (sessionEpoch === this.sessionEpoch && !this.documents.error()) this.clearFailureFrom('sources'); } catch (error: unknown) { this.setFailure(error, 'More documents could not be loaded. Retry when ready.', 'sources'); } }

  async load(): Promise<void> {
    const sessionEpoch = this.sessionEpoch;
    const generation = ++this.collectionGeneration;
    this.loading.set(true); this.notice.set(null);
    try {
      const page = await this.api.list();
      if (this.isCurrentRequest(sessionEpoch, generation, this.collectionGeneration)) this.schedules.set(page.items);
    } catch (error: unknown) {
      if (this.isCurrentRequest(sessionEpoch, generation, this.collectionGeneration)) this.setFailure(error, 'Briefings are temporarily unavailable.');
    } finally { if (this.isCurrentRequest(sessionEpoch, generation, this.collectionGeneration)) this.loading.set(false); }
  }

  async inspect(id: string): Promise<BriefingSchedule | null> {
    const sessionEpoch = this.sessionEpoch;
    const generation = ++this.detailGeneration;
    this.clearPrivateDetail(); this.detailLoading.set(true); this.notice.set(null);
    try {
      const schedule = await this.api.get(id);
      if (!this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) return null;
      this.selectedSchedule.set(schedule);
      const page = await this.api.occurrences(id);
      if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) { this.occurrences.set(page.items); this.occurrencesNextCursor.set(page.nextCursor); }
      return schedule;
    } catch (error: unknown) {
      if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.setFailure(error, 'This briefing is unavailable.');
      return null;
    } finally { if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.detailLoading.set(false); }
  }

  async inspectOccurrence(scheduleId: string, occurrenceId: string): Promise<BriefingOccurrence | null> {
    const sessionEpoch = this.sessionEpoch;
    const generation = ++this.detailGeneration;
    this.clearPrivateDetail(); this.detailLoading.set(true);
    try {
      const occurrence = await this.api.occurrence(scheduleId, occurrenceId);
      if (!this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) return null;
      this.selectedOccurrence.set(occurrence);
      if (occurrence.resultId) {
        const result = await this.api.result(occurrence.resultId);
        if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.selectedResult.set(result);
      }
      return occurrence;
    } catch (error: unknown) {
      if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.setFailure(error, 'This briefing occurrence is unavailable.');
      return null;
    } finally { if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.detailLoading.set(false); }
  }

  setDraft(patch: Partial<BriefingDraft>): void { this.mutationKeys.delete('create'); this.draft.update((current) => ({ ...current, ...patch })); this.errors.set({}); }
  toggleCalendar(id: string): void { this.mutationKeys.delete('create'); this.draft.update((draft) => ({ ...draft, calendarIds: draft.calendarIds.includes(id) ? draft.calendarIds.filter((item) => item !== id) : [...draft.calendarIds, id] })); }
  toggleDocument(id: string): void { this.mutationKeys.delete('create'); this.draft.update((draft) => ({ ...draft, documentIds: draft.documentIds.includes(id) ? draft.documentIds.filter((item) => item !== id) : [...draft.documentIds, id] })); }

  async create(): Promise<BriefingSchedule | null> {
    const sessionEpoch = this.sessionEpoch;
    let draft = this.draft();
    const sourceErrors: Record<string, string> = {};
    if (!this.sourcesComplete()) sourceErrors['sources'] = this.documentsHaveMore() ? 'Load all documents before creating a briefing.' : 'Wait for calendars and documents to finish loading before creating a briefing.';
    else {
      const calendars = new Set(this.selectableCalendars().map((calendar) => calendar.id));
      const documents = new Set(this.readyDocuments().map((document) => document.id));
      const calendarIds = draft.calendarIds.filter((id) => calendars.has(id));
      const documentIds = draft.documentIds.filter((id) => documents.has(id));
      if (calendarIds.length !== draft.calendarIds.length || documentIds.length !== draft.documentIds.length) {
        draft = { ...draft, calendarIds, documentIds }; this.mutationKeys.delete('create'); this.draft.set(draft);
        sourceErrors['sources'] = 'One or more selected sources is no longer authorized or ready. Review your selections.';
      }
    }
    const eligible = new Set(this.eligibleAgentRevisions().map((revision) => revision.revisionId));
    const errors = { ...validateBriefingDraft(draft, this.capabilities(), eligible), ...sourceErrors };
    this.errors.set(errors);
    if (Object.keys(errors).length) return null;
    const agent = this.eligibleAgentRevisions().find((revision) => revision.revisionId === draft.agentRevisionId);
    const capability = this.capabilities();
    const toolPolicyRevisionId = agent?.toolPolicyRevisionId;
    if (!agent || !capability || !hasPinnedToolPolicy(agent) || !toolPolicyRevisionId) return null;
    const request = { displayName: draft.displayName.trim(), cadence: { kind: 'daily' as const, localTime: draft.localTime, timeZone: draft.timeZone as never }, sources: { includeReminders: true as const, calendarIds: draft.calendarIds, documentIds: draft.documentIds }, agentRevisionId: agent.revisionId, executionPolicies: { executionPolicyRevisionId: capability.executionPolicyRevisionId, promptBundleRevisionId: agent.promptBundleRevisionId, modelPolicyRevisionId: agent.modelPolicyRevisionId, toolPolicyRevisionId } };
    let attempt: MutationAttempt;
    try { attempt = this.mutationKey('create', JSON.stringify(request)); }
    catch (error: unknown) { this.setFailure(error, 'Secure mutation identity is unavailable. Retry when secure randomness is available.'); return null; }
    this.saving.set(true); this.notice.set(null);
    try {
      const schedule = await this.api.create(request, attempt.key);
      if (sessionEpoch !== this.sessionEpoch) return null;
      this.schedules.update((items) => [schedule, ...items]); this.mutationKeys.delete('create'); this.clearDraft(); return schedule;
    } catch (error: unknown) {
      if (sessionEpoch === this.sessionEpoch) {
        this.setFailure(error, 'The briefing could not be created. Your selections are still here.');
        if (!isAmbiguous(error) && this.ownsAttempt('create', attempt)) this.mutationKeys.delete('create');
      }
      return null;
    } finally { if (sessionEpoch === this.sessionEpoch) this.saving.set(false); }
  }

  async pauseOrResume(schedule: BriefingSchedule): Promise<boolean> {
    const sessionEpoch = this.sessionEpoch; const operation = `${schedule.status === 'active' ? 'pause' : 'resume'}:${schedule.id}`; const attempt = this.mutationKey(operation, `${schedule.id}:${schedule.version}:${schedule.status}`); this.saving.set(true);
    try { const updated = schedule.status === 'active' ? await this.api.pause(schedule.id, schedule.version, attempt.key) : await this.api.resume(schedule.id, schedule.version, attempt.key); if (sessionEpoch !== this.sessionEpoch) return false; this.replace(updated); this.mutationKeys.delete(operation); return true; }
    catch (error: unknown) { if (sessionEpoch === this.sessionEpoch) { this.setFailure(error, 'This briefing changed elsewhere. Refresh before trying again.'); if (!isAmbiguous(error) && this.ownsAttempt(operation, attempt)) this.mutationKeys.delete(operation); } return false; }
    finally { if (sessionEpoch === this.sessionEpoch) this.saving.set(false); }
  }

  async deleteSchedule(schedule: BriefingSchedule): Promise<boolean> {
    const sessionEpoch = this.sessionEpoch; const operation = `delete-schedule:${schedule.id}`; const attempt = this.mutationKey(operation, `${schedule.id}:${schedule.version}`); this.saving.set(true);
    try { await this.api.deleteSchedule(schedule.id, schedule.version, attempt.key); if (sessionEpoch !== this.sessionEpoch) return false; this.schedules.update((items) => items.filter((item) => item.id !== schedule.id)); this.selectedSchedule.set(null); this.notice.set('Schedule deleted. Retained history and results remain available.'); this.mutationKeys.delete(operation); return true; }
    catch (error: unknown) { if (sessionEpoch === this.sessionEpoch) { this.setFailure(error, 'The schedule could not be deleted. No history was removed.'); if (!isAmbiguous(error) && this.ownsAttempt(operation, attempt)) this.mutationKeys.delete(operation); } return false; }
    finally { if (sessionEpoch === this.sessionEpoch) this.saving.set(false); }
  }

  async deleteHistory(schedule: BriefingSchedule): Promise<boolean> {
    const sessionEpoch = this.sessionEpoch; const operation = `delete-history:${schedule.id}`; const attempt = this.mutationKey(operation, `${schedule.id}:${schedule.version}`); this.saving.set(true);
    try { await this.api.deleteHistory(schedule.id, schedule.version, attempt.key); if (sessionEpoch !== this.sessionEpoch) return false; this.occurrences.set([]); this.occurrencesNextCursor.set(null); this.notice.set('Briefing history deleted. Future schedule work remains unchanged.'); this.mutationKeys.delete(operation); return true; }
    catch (error: unknown) { if (sessionEpoch === this.sessionEpoch) { this.setFailure(error, 'Briefing history could not be deleted.'); if (!isAmbiguous(error) && this.ownsAttempt(operation, attempt)) this.mutationKeys.delete(operation); } return false; }
    finally { if (sessionEpoch === this.sessionEpoch) this.saving.set(false); }
  }

  async deleteResult(result: BriefingResult): Promise<boolean> {
    const sessionEpoch = this.sessionEpoch; const operation = `delete-result:${result.id}`; const attempt = this.mutationKey(operation, `${result.id}:${result.version}`); this.saving.set(true);
    try { await this.api.deleteResult(result.id, result.version, attempt.key); if (sessionEpoch !== this.sessionEpoch) return false; this.selectedResult.set({ ...result, content: null, status: 'deleted', deletedAt: new Date().toISOString() }); this.removedResultIds.update((ids) => new Set([...ids, result.id])); this.notice.set('Result content deleted. It will not be reconstructed.'); this.mutationKeys.delete(operation); return true; }
    catch (error: unknown) { if (sessionEpoch === this.sessionEpoch) { this.setFailure(error, 'Result content could not be deleted.'); if (!isAmbiguous(error) && this.ownsAttempt(operation, attempt)) this.mutationKeys.delete(operation); } return false; }
    finally { if (sessionEpoch === this.sessionEpoch) this.saving.set(false); }
  }

  /**
   * "Get one now": queues one extra occurrence for the schedule using its loaded version. On success the
   * queued occurrence is prepended to the selected schedule's history; on failure the notice/errorStatus
   * signals are set (409 = already preparing, deleted or changed elsewhere) and null is returned.
   */
  async requestNow(scheduleId: string): Promise<BriefingOccurrence | null> {
    const schedule = this.selectedSchedule()?.id === scheduleId ? this.selectedSchedule() : this.schedules().find((item) => item.id === scheduleId) ?? null;
    if (!schedule) { this.errorStatus.set(404); this.notice.set('That briefing is no longer available.'); return null; }
    const sessionEpoch = this.sessionEpoch; const operation = `request-now:${schedule.id}`;
    let attempt: MutationAttempt;
    try { attempt = this.mutationKey(operation, `${schedule.id}:${schedule.version}`); }
    catch (error: unknown) { this.setFailure(error, 'Secure mutation identity is unavailable. Retry when secure randomness is available.'); return null; }
    this.saving.set(true); this.notice.set(null); this.errorStatus.set(null);
    try {
      const occurrence = await this.api.requestNow(schedule.id, { expectedVersion: schedule.version }, attempt.key);
      if (sessionEpoch !== this.sessionEpoch) return null;
      if (this.selectedSchedule()?.id === schedule.id) this.occurrences.update((items) => [occurrence, ...items.filter((item) => item.id !== occurrence.id)]);
      this.mutationKeys.delete(operation); return occurrence;
    } catch (error: unknown) {
      if (sessionEpoch === this.sessionEpoch) {
        this.setFailure(error, 'Aura could not start this briefing. Nothing was changed.');
        if (statusOf(error) === 409) this.notice.set('A briefing is already being prepared, or this briefing changed elsewhere. Refresh and try again.');
        if (!isAmbiguous(error) && this.ownsAttempt(operation, attempt)) this.mutationKeys.delete(operation);
      }
      return null;
    } finally { if (sessionEpoch === this.sessionEpoch) this.saving.set(false); }
  }

  /** Re-reads one occurrence and swaps it into the history list and the selected occurrence. Silent on failure (returns null). */
  async refreshOccurrence(scheduleId: string, occurrenceId: string): Promise<BriefingOccurrence | null> {
    const sessionEpoch = this.sessionEpoch;
    try {
      const occurrence = await this.api.occurrence(scheduleId, occurrenceId);
      if (sessionEpoch !== this.sessionEpoch) return null;
      this.occurrences.update((items) => items.map((item) => item.id === occurrence.id ? occurrence : item));
      if (this.selectedOccurrence()?.id === occurrence.id) this.selectedOccurrence.set(occurrence);
      return occurrence;
    } catch (error: unknown) {
      const status = statusOf(error);
      if (sessionEpoch === this.sessionEpoch && (status === 401 || status === 403)) this.setFailure(error, 'This briefing occurrence is unavailable.');
      return null;
    }
  }

  /**
   * Polls one occurrence (via refreshOccurrence) until it leaves scheduled/admitted/running, the signal
   * aborts, or maxAttempts is reached. Returns the last occurrence read (null when none could be read).
   */
  async pollOccurrence(scheduleId: string, occurrenceId: string, options: { readonly intervalMs?: number; readonly maxAttempts?: number; readonly signal?: AbortSignal } = {}): Promise<BriefingOccurrence | null> {
    const intervalMs = options.intervalMs ?? 3000; const maxAttempts = options.maxAttempts ?? 100; const sessionEpoch = this.sessionEpoch;
    let last: BriefingOccurrence | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      await abortableDelay(intervalMs, options.signal);
      if (options.signal?.aborted || sessionEpoch !== this.sessionEpoch) return last;
      last = (await this.refreshOccurrence(scheduleId, occurrenceId)) ?? last;
      if (last && !isOccurrencePending(last.status)) return last;
    }
    return last;
  }

  /** Reads one schedule without touching the selected detail (used by the past-briefing page for its name and sources). Silent except 401/403. */
  async fetchSchedule(id: string): Promise<BriefingSchedule | null> {
    const sessionEpoch = this.sessionEpoch;
    try { const schedule = await this.api.get(id); return sessionEpoch === this.sessionEpoch ? schedule : null; }
    catch (error: unknown) { const status = statusOf(error); if (sessionEpoch === this.sessionEpoch && (status === 401 || status === 403)) this.setFailure(error, 'This briefing is unavailable.'); return null; }
  }

  /** Reads one result without touching the selected detail (used for "remove the text" across past briefings). Silent except 401/403. */
  async fetchResult(resultId: string): Promise<BriefingResult | null> {
    const sessionEpoch = this.sessionEpoch;
    try { const result = await this.api.result(resultId); return sessionEpoch === this.sessionEpoch ? result : null; }
    catch (error: unknown) { const status = statusOf(error); if (sessionEpoch === this.sessionEpoch && (status === 401 || status === 403)) this.setFailure(error, 'This briefing result is unavailable.'); return null; }
  }

  /**
   * HTTP status of reading a schedule (or one of its occurrences) right now; null when it reads fine.
   * Pages use it when inspect()/inspectOccurrence() returned null but errorStatus was already cleared by a
   * concurrent source load, so a 404 still shows "not found" instead of a generic error.
   */
  async readStatus(scheduleId: string, occurrenceId?: string): Promise<number | null> {
    try { if (occurrenceId) await this.api.occurrence(scheduleId, occurrenceId); else await this.api.get(scheduleId); return null; }
    catch (error: unknown) { return statusOf(error) ?? 0; }
  }

  /** Latest known occurrence per schedule id for the list cards (null = none yet); missing key = not loaded or unreadable. */
  readonly latestOccurrences = signal<Readonly<Record<string, BriefingOccurrence | null>>>({});
  /** Calendar display names by id, for plain source summaries ("Work and Family calendars"). */
  readonly calendarNameById = computed(() => new Map(this.calendar.calendars().map((item) => [item.id, item.displayName] as const)));
  /**
   * What the form lists while the source pages are still being completed (display only). Creation keeps
   * validating against the complete `selectableCalendars` / `readyDocuments`, so this does not open the fail-closed check.
   */
  readonly listedCalendars = computed(() => this.calendar.connected() && !this.calendar.error() ? this.calendar.calendars().filter((item) => Boolean(item.id) && item.selected) : []);
  readonly listedDocuments = computed(() => this.documents.error() || this.documents.authRequired() || this.documents.permissionDenied() ? [] : this.documents.documents().items.filter((document) => document.status === 'ready'));
  /** Assistants still loading (for the picker skeleton). */
  readonly agentsLoading = computed(() => Boolean((this.agents as { readonly loading?: () => boolean }).loading?.()));
  /** Typed form of `sourceNotice` so the form can pick the right message and action. Same precedence. */
  readonly sourceState = computed((): BriefingSourceState => {
    if (this.calendarsLoading()) return 'calendars-loading';
    if (this.calendar.error()) return 'calendar-error';
    if (!this.calendar.connected()) return 'calendar-not-connected';
    if (!this.calendar.calendarsComplete()) return 'calendars-incomplete';
    if (this.documents.loading()) return 'documents-loading';
    if (this.documents.authRequired()) return 'documents-sign-in';
    if (this.documents.permissionDenied()) return 'documents-forbidden';
    if (this.documents.error()) return 'documents-error';
    if (this.documentsHaveMore()) return 'documents-incomplete';
    return this.sourceReadiness() ? 'ready' : 'checking';
  });

  /** Reads each listed schedule's history once and keeps the newest occurrence for its card. Failures leave the card without a last result. */
  async loadLatestOccurrences(): Promise<void> {
    const sessionEpoch = this.sessionEpoch; const schedules = this.schedules();
    const entries = await Promise.all(schedules.map(async (schedule) => {
      try { const page = await this.api.occurrences(schedule.id, { limit: 5 }); return [schedule.id, newestOccurrence(page.items)] as const; }
      catch { return null; }
    }));
    if (sessionEpoch !== this.sessionEpoch) return;
    const next: Record<string, BriefingOccurrence | null> = {};
    for (const entry of entries) if (entry) next[entry[0]] = entry[1];
    this.latestOccurrences.set(next);
  }

  /** Appends the next page of the selected schedule's history. Returns false when there is nothing more or the read failed. */
  async loadMoreOccurrences(scheduleId: string): Promise<boolean> {
    const cursor = this.occurrencesNextCursor();
    if (!cursor || this.occurrencesLoadingMore() || this.selectedSchedule()?.id !== scheduleId) return false;
    const sessionEpoch = this.sessionEpoch; const generation = this.detailGeneration;
    this.occurrencesLoadingMore.set(true);
    try {
      const page = await this.api.occurrences(scheduleId, { cursor });
      if (!this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) return false;
      const known = new Set(this.occurrences().map((item) => item.id));
      this.occurrences.update((items) => [...items, ...page.items.filter((item) => !known.has(item.id))]);
      this.occurrencesNextCursor.set(page.nextCursor);
      return true;
    } catch (error: unknown) {
      if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.setFailure(error, 'Older briefings could not be loaded.');
      return false;
    } finally { if (this.isCurrentRequest(sessionEpoch, generation, this.detailGeneration)) this.occurrencesLoadingMore.set(false); }
  }

  /** Loads further pages until the history is complete or `max` occurrences are held. Returns true when the whole history is loaded. */
  async loadAllOccurrences(scheduleId: string, max = 1000): Promise<boolean> {
    while (this.occurrencesNextCursor() && this.occurrences().length < max) {
      if (!(await this.loadMoreOccurrences(scheduleId))) return false;
    }
    return this.occurrencesNextCursor() === null;
  }

  clearDraft(): void { this.mutationKeys.clear(); this.draft.set(emptyBriefingDraft()); this.errors.set({}); }
  clearDetail(): void { ++this.detailGeneration; this.clearPrivateDetail(); this.detailLoading.set(false); }
  resetSessionState(): void { this.detailLoading.set(false); this.failureOrigin = null; ++this.sessionEpoch; ++this.collectionGeneration; ++this.detailGeneration; ++this.mutationEpoch; this.mutationKeys.clear(); this.api.clearSession?.(); this.capabilities.set(null); this.capabilityFailed.set(false); this.schedules.set([]); this.latestOccurrences.set({}); this.removedResultIds.set(new Set()); this.clearDraft(); this.clearPrivateDetail(); this.loading.set(false); this.saving.set(false); this.notice.set(null); this.errorStatus.set(null); this.resetEpoch.update((value) => value + 1); }
  registerSessionResetHandler(handler: ((status?: 401 | 403) => void) | null): void { this.sessionResetHandler = handler; }

  private clearPrivateDetail(): void { this.selectedSchedule.set(null); this.selectedOccurrence.set(null); this.selectedResult.set(null); this.occurrences.set([]); this.occurrencesNextCursor.set(null); this.occurrencesLoadingMore.set(false); }
  private replace(updated: BriefingSchedule): void { this.schedules.update((items) => items.map((item) => item.id === updated.id ? updated : item)); this.selectedSchedule.set(updated); }
  private mutationKey(operation: string, fingerprint: string): MutationAttempt {
    const existing = this.mutationKeys.get(operation);
    if (existing && existing.sessionEpoch === this.sessionEpoch && existing.fingerprint === fingerprint) return existing;
    if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') throw new BriefingApiError(0, 'Secure mutation identity is unavailable. Retry when secure randomness is available.');
    const attempt = { key: crypto.randomUUID(), fingerprint, sessionEpoch: this.sessionEpoch, mutationEpoch: ++this.mutationEpoch };
    this.mutationKeys.set(operation, attempt); return attempt;
  }
  private ownsAttempt(operation: string, attempt: MutationAttempt): boolean { const current = this.mutationKeys.get(operation); return current?.key === attempt.key && current.sessionEpoch === this.sessionEpoch && current.mutationEpoch === attempt.mutationEpoch; }
  private isCurrentRequest(sessionEpoch: number, generation: number, currentGeneration: number): boolean { return sessionEpoch === this.sessionEpoch && generation === currentGeneration; }
  /** Background loads (capability, sources) clear only the failure they reported, never a detail/list/mutation error. */
  private clearFailureFrom(origin: FailureOrigin): void { if (this.failureOrigin !== origin) return; this.failureOrigin = null; this.notice.set(null); this.errorStatus.set(null); }
  private setFailure(error: unknown, fallback: string, origin: FailureOrigin = 'other'): void { const status = statusOf(error); if (status === 401 || status === 403) { this.resetSessionState(); this.sessionResetHandler?.(status); } this.errorStatus.set(status); this.notice.set(messageOf(error, fallback)); this.failureOrigin = status === 401 || status === 403 ? 'other' : origin; }
}

export type BriefingSourceState = 'calendars-loading' | 'calendar-error' | 'calendar-not-connected' | 'calendars-incomplete' | 'documents-loading' | 'documents-sign-in' | 'documents-forbidden' | 'documents-error' | 'documents-incomplete' | 'checking' | 'ready';

/** Newest occurrence that has started. The backend keeps the next slot ahead as `scheduled`; that is not a "last result". */
function newestOccurrence(items: ReadonlyArray<BriefingOccurrence>): BriefingOccurrence | null {
  return items.filter((item) => item.status !== 'scheduled').reduce<BriefingOccurrence | null>((newest, item) => !newest || item.dueAt > newest.dueAt || (item.dueAt === newest.dueAt && item.sequence > newest.sequence) ? item : newest, null);
}

function statusOf(error: unknown): number | null { const value = (error as { readonly status?: unknown })?.status; return typeof value === 'number' ? value : null; }
function messageOf(error: unknown, fallback: string): string { const status = statusOf(error); if (status === 0) return 'Aura is offline or the request could not be completed. Retry when ready.'; if (status === 401) return 'Your session has expired. Sign in again.'; if (status === 403) return 'You do not have permission to manage briefings.'; if (status === 404) return 'That briefing is no longer available.'; if (status === 409) return 'This briefing changed elsewhere. Refresh and review it before trying again.'; if (status !== null && status >= 500) return 'Briefings are temporarily unavailable. Retry shortly.'; return fallback; }
function isAmbiguous(error: unknown): boolean { const status = statusOf(error); return status === 0 || status === null || status >= 500; }
