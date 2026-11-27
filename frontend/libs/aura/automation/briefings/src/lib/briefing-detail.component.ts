import { ChangeDetectionStrategy, Component, Input, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CalendarStore } from '@aura/aura/integrations/calendar';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import {
  AuraToastService, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, IconButtonComponent,
  IconComponent, LoadMoreComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuTriggerDirective, NoPermissionComponent,
  PageComponent, PageHeaderComponent, PillComponent, StatePanelComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { AUTOMATIONS_HUB_DESCRIPTION, AUTOMATIONS_HUB_TABS, AUTOMATIONS_HUB_TITLE } from './briefing-format';
import { BriefingStore } from './briefing-store';
import {
  briefingClock, briefingDayLabel, briefingLocalDate, briefingTimeLabel, isOccurrencePending, occurrencePlainStatus,
  type BriefingOccurrence, type BriefingPlainStatus, type BriefingSchedule,
} from './briefing-models';

const PAGE_SIZE = 20;
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_ATTEMPTS = 60;

type PageState = 'loading' | 'ready' | 'not-found' | 'session' | 'forbidden' | 'error';
type NowState = { readonly kind: 'failed'; readonly message: string } | { readonly kind: 'busy' } | { readonly kind: 'slow' };
type ActionError = { readonly title: string; readonly message: string; readonly refresh: boolean };
export interface BriefingDeleteScope { readonly stop: boolean; readonly past: boolean; readonly text: boolean }
type DeleteSteps = { history: boolean; text: boolean; schedule: boolean };
/** 'blocked': the text step ran but older past briefings were out of reach, so nothing else may run (no Try again). */
type DeleteStage = 'idle' | 'working' | 'failed' | 'partial' | 'blocked';
/** Page size of the history listing; a full last page without a cursor may hide older briefings. */
const HISTORY_PAGE_LIMIT = 100;

/** Page state for a failed load: 401 session, 403 no permission, 404/422 (a missing or malformed id) or nothing returned: not found; anything else an error. */
export function pageStateFor(status: number | null): 'session' | 'forbidden' | 'not-found' | 'error' {
  if (status === 401) return 'session';
  if (status === 403) return 'forbidden';
  if (status === 404 || status === 422 || status === null) return 'not-found';
  return 'error';
}

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const joinNames = (names: ReadonlyArray<string>): string => names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The button names exactly what is ticked ("Remove the text" when only the third box is ticked). */
export function briefingDeleteLabel(scope: BriefingDeleteScope): string {
  if (scope.stop && scope.past) return 'Delete briefing and past briefings';
  if (scope.stop && scope.text) return 'Delete briefing and remove the text';
  if (scope.stop) return 'Delete briefing';
  if (scope.past) return 'Delete past briefings';
  if (scope.text) return 'Remove the text';
  return 'Delete';
}

/**
 * `/briefings/:id`: one briefing schedule with its past briefings (BRF-06), pause/resume (BRF-07),
 * "Get one now" (BRF-09), delete with scope (BRF-10), row menus (BRF-13), the failed banner (BRF-14),
 * not found / session / no permission (BRF-15) and the Advanced section (BRF-16).
 */
@Component({
  selector: 'aura-briefing-detail',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, IconButtonComponent, IconComponent, PillComponent, BadgeComponent, CardComponent,
    MenuTriggerDirective, MenuComponent, MenuItemComponent, DialogComponent, StatusMessageComponent, EmptyStateComponent, LoadingStateComponent,
    ErrorStateComponent, NoPermissionComponent, StatePanelComponent, LoadMoreComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './briefing-detail.component.html',
  styleUrl: './briefing-detail.component.css',
})
export class BriefingDetailComponent {
  /** Route param, kept as a signal so the page reloads when it changes. */
  readonly scheduleIdValue = signal('');
  @Input({ required: true }) set scheduleId(value: string) { this.scheduleIdValue.set(value); }

  readonly store = inject(BriefingStore);
  readonly calendar = inject(CalendarStore);
  private readonly documents = inject(DocumentsStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(AuraToastService);
  readonly tabs = AUTOMATIONS_HUB_TABS;
  readonly hubTitle = AUTOMATIONS_HUB_TITLE;
  readonly hubDescription = AUTOMATIONS_HUB_DESCRIPTION;

  private readonly loadedId = signal<string | null>(null);
  /** Status of the last failed load, captured right away (the store's errorStatus can be cleared by unrelated source loads). */
  private readonly loadStatus = signal<number | null>(null);
  readonly visibleCount = signal(PAGE_SIZE);
  readonly toggling = signal(false);
  readonly actionError = signal<ActionError | null>(null);
  readonly requesting = signal(false);
  readonly preparingId = signal<string | null>(null);
  readonly nowState = signal<NowState | null>(null);
  readonly retryingSources = signal(false);
  readonly textRemovedIds = signal<ReadonlySet<string>>(new Set());

  readonly deleteOpen = signal(false);
  readonly deleteScope = signal<BriefingDeleteScope>({ stop: true, past: false, text: false });
  readonly deleteStage = signal<DeleteStage>('idle');
  readonly deleteDone = signal<DeleteSteps>({ history: false, text: false, schedule: false });
  private deletePlan: DeleteSteps = { history: false, text: false, schedule: false };
  private textFailures = 0;
  private textRemovedCount = 0;
  private failedStep: keyof DeleteSteps | null = null;
  private pollAbort: AbortController | null = null;
  /** Schedule id whose ?action=delete was already handled (reset when the route id changes). */
  private deleteActionHandledFor: string | null = null;

  readonly schedule = computed<BriefingSchedule | null>(() => { const value = this.store.selectedSchedule(); return value && value.id === this.scheduleIdValue() ? value : null; });
  readonly pageState = computed<PageState>(() => {
    if (this.schedule()) return 'ready';
    // A 401/403 resets the store's session state (detailLoading can stay set), so check it first.
    const live = this.store.errorStatus();
    if (live === 401) return 'session';
    if (live === 403) return 'forbidden';
    if (this.loadedId() !== this.scheduleIdValue()) return 'loading';
    return pageStateFor(this.loadStatus());
  });

  /** Finished (or currently preparing) briefings, newest first. Future scheduled slots are not "past". */
  readonly pastBriefings = computed(() => [...this.store.occurrences()]
    .filter((item) => item.status !== 'scheduled' || item.id === this.preparingId())
    .sort((a, b) => b.dueAt.localeCompare(a.dueAt) || b.sequence - a.sequence));
  readonly finishedCount = computed(() => this.pastBriefings().filter((item) => !isOccurrencePending(item.status)).length);
  readonly visiblePast = computed(() => this.pastBriefings().slice(0, this.visibleCount()));
  /** More past briefings exist: already loaded but not shown, or on the server (store cursor). */
  readonly hasOlder = computed(() => this.pastBriefings().length > this.visibleCount() || this.store.occurrencesNextCursor() !== null);
  /** Total number of past briefings when the whole history is loaded; null while more pages exist. */
  readonly pastTotal = computed(() => this.historyIncomplete() ? null : this.finishedCount());
  /**
   * The loaded history may not be all of it: a cursor is left, the last load failed, or the loaded count is a
   * whole number of full pages (the listing can stop at its limit without returning a cursor).
   */
  readonly historyIncomplete = computed(() => {
    const loaded = this.store.occurrences().length;
    return this.store.occurrencesNextCursor() !== null || !this.lastLoadComplete() || (loaded >= HISTORY_PAGE_LIMIT && loaded % HISTORY_PAGE_LIMIT === 0);
  });
  private readonly lastLoadComplete = signal(true);
  readonly latest = computed(() => this.pastBriefings().find((item) => !isOccurrencePending(item.status)) ?? null);
  readonly calendarDisconnected = computed(() => this.calendar.connection() !== null && !this.calendar.connected());
  readonly showFailedBanner = computed(() => this.latest()?.status === 'failed' && !this.preparingId() && !this.nowState() && this.schedule()?.status !== 'deleted');
  readonly agent = computed(() => {
    const revisionId = this.schedule()?.agentRevisionId;
    for (const profile of this.store.activeAgents()) {
      const revision = profile.revisions.find((item) => item.revisionId === revisionId);
      if (revision) return { name: profile.displayName || revision.displayName, version: revision.revision };
    }
    return null;
  });
  readonly calendarsText = computed(() => {
    const ids = this.schedule()?.sources.calendarIds ?? [];
    const known = new Map(this.calendar.calendars().map((item) => [item.id, item.displayName]));
    const names = ids.map((id) => known.get(id)).filter((name): name is string => Boolean(name));
    if (!ids.length) return 'No calendars';
    return names.length === ids.length ? `${joinNames(names)} ${ids.length === 1 ? 'calendar' : 'calendars'}` : plural(ids.length, 'calendar');
  });
  readonly filesText = computed(() => {
    const ids = this.schedule()?.sources.documentIds ?? [];
    const known = new Map(this.documents.documents().items.map((item) => [item.id, item.filename]));
    const names = ids.map((id) => known.get(id)).filter((name): name is string => Boolean(name));
    if (!ids.length) return 'No files';
    return names.length === ids.length ? names.join(', ') : plural(ids.length, 'file');
  });
  readonly deleteLabel = computed(() => briefingDeleteLabel(this.deleteScope()));
  readonly deleteLocked = computed(() => this.deleteStage() === 'working' || this.deleteStage() === 'partial' || this.deleteStage() === 'blocked');

  constructor() {
    effect(() => { const id = this.scheduleIdValue(); if (id) untracked(() => void this.load(id)); });
    inject(DestroyRef).onDestroy(() => this.stopPolling());
  }

  async load(id = this.scheduleIdValue()): Promise<void> {
    this.stopPolling(); this.preparingId.set(null); this.nowState.set(null); this.actionError.set(null); this.visibleCount.set(PAGE_SIZE); this.textRemovedIds.set(new Set()); this.lastLoadComplete.set(true);
    this.loadedId.set(null);
    const schedule = await this.store.inspect(id);
    if (id !== this.scheduleIdValue()) return;
    let status = schedule ? null : this.store.errorStatus();
    if (!schedule && status === null) { status = (await this.store.readStatus(id)) ?? 0; if (id !== this.scheduleIdValue()) return; }
    this.loadStatus.set(status);
    this.loadedId.set(id);
    if (schedule && this.deleteActionHandledFor !== id && this.route.snapshot.queryParamMap.get('action') === 'delete') {
      this.deleteActionHandledFor = id; this.openDelete();
      void this.router.navigate([], { relativeTo: this.route, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  // ---- header line ----
  statusPill(schedule: BriefingSchedule): { readonly label: string; readonly tone: 'success' | 'warning' | 'neutral' } {
    return schedule.status === 'active' ? { label: 'Active', tone: 'success' } : schedule.status === 'paused' ? { label: 'Paused', tone: 'warning' } : { label: 'Deleted', tone: 'neutral' };
  }
  scheduleLine(schedule: BriefingSchedule): string {
    if (schedule.status === 'deleted') return `Stopped on ${briefingDayLabel(schedule.deletedAt ?? schedule.updatedAt, schedule.cadence.timeZone)} · past briefings are kept`;
    const every = `Every day at ${briefingClock(schedule.cadence.localTime)}`;
    return schedule.status === 'paused' ? `${every} · paused, none until you resume` : `${every} · next ${this.nextPhrase(schedule)}`;
  }
  nextPhrase(schedule: BriefingSchedule): string {
    if (!schedule.nextDueAt) return 'not planned yet';
    const zone = schedule.cadence.timeZone; const date = briefingLocalDate(schedule.nextDueAt, zone); const time = briefingTimeLabel(schedule.nextDueAt, zone);
    const now = Date.now();
    if (date === briefingLocalDate(new Date(now).toISOString(), zone)) return `today at ${time}`;
    const day = briefingDayLabel(schedule.nextDueAt, zone);
    if (date === briefingLocalDate(new Date(now + 86_400_000).toISOString(), zone)) return `tomorrow, ${day} at ${time}`;
    return `${day} at ${time}`;
  }

  // ---- past briefings ----
  when(occurrence: BriefingOccurrence): string {
    if (occurrence.id === this.preparingId() && isOccurrencePending(occurrence.status)) return 'Today · now';
    const iso = occurrence.finishedAt ?? occurrence.startedAt ?? occurrence.dueAt; const zone = occurrence.timeZone;
    const label = `${briefingDayLabel(iso, zone)} · ${briefingTimeLabel(iso, zone)}`;
    return briefingLocalDate(iso, zone) === briefingLocalDate(new Date().toISOString(), zone) ? `Today · ${label}` : label;
  }
  rowStatus(occurrence: BriefingOccurrence): BriefingPlainStatus {
    if (occurrence.id === this.preparingId() && isOccurrencePending(occurrence.status)) return { label: 'Preparing', tone: 'info', hint: 'Preparing your briefing…' };
    if (this.isTextRemoved(occurrence)) return { label: 'Text removed', tone: 'neutral', hint: 'You removed the text, the date is kept.' };
    const plain = occurrencePlainStatus(occurrence.status);
    return occurrence.status === 'failed' ? { ...plain, hint: this.failureReason(occurrence) } : plain;
  }
  emptyMessage(schedule: BriefingSchedule): string {
    if (schedule.status === 'deleted') return 'No more briefings will arrive.';
    if (schedule.status === 'paused') return "It's paused, so none arrive until you resume. Don't want to wait? Use Get one now.";
    return `Your first one arrives ${this.nextPhrase(schedule)}. Don't want to wait? Use Get one now.`;
  }
  /** Text removed in this session: on this page (textRemovedIds) or anywhere else (the store's removedResultIds). */
  isTextRemoved(occurrence: BriefingOccurrence): boolean { return this.textRemovedIds().has(occurrence.id) || (occurrence.resultId !== null && this.store.removedResultIds().has(occurrence.resultId)); }
  canDeleteText(occurrence: BriefingOccurrence): boolean { return Boolean(occurrence.resultId) && !this.isTextRemoved(occurrence); }
  /** Shows the next 20; fetches the next server page when the loaded ones run out. */
  async showOlder(): Promise<void> {
    const next = this.visibleCount() + PAGE_SIZE;
    if (this.pastBriefings().length < next && this.store.occurrencesNextCursor()) await this.store.loadMoreOccurrences(this.scheduleIdValue());
    this.visibleCount.set(next);
  }
  openOccurrence(occurrence: BriefingOccurrence, action?: 'delete-text'): void {
    void this.router.navigate(['/briefings', occurrence.scheduleId, 'occurrences', occurrence.id], action ? { queryParams: { action } } : {});
  }
  failureReason(occurrence: BriefingOccurrence): string {
    if (this.calendarDisconnected()) return "Aura couldn't read your calendar. Reconnect it and try again.";
    if (occurrence.sourceCompleteness === 'unavailable') return "Aura couldn't read the calendars and files you picked.";
    return "Something went wrong while Aura was writing it. Nothing else was affected.";
  }
  failedBannerTitle(occurrence: BriefingOccurrence): string {
    const iso = occurrence.finishedAt ?? occurrence.dueAt; const zone = occurrence.timeZone;
    if (briefingLocalDate(iso, zone) !== briefingLocalDate(new Date().toISOString(), zone)) return "Your last briefing didn't arrive";
    return Number(briefingTimeLabel(occurrence.dueAt, zone).slice(0, 2)) < 12 ? "This morning's briefing didn't arrive" : "Today's briefing didn't arrive";
  }

  // ---- pause / resume (BRF-07) ----
  async toggle(): Promise<void> {
    const schedule = this.schedule(); if (!schedule || schedule.status === 'deleted' || this.toggling()) return;
    const pausing = schedule.status === 'active';
    this.toggling.set(true); this.actionError.set(null);
    const ok = await this.store.pauseOrResume(schedule);
    this.toggling.set(false);
    if (ok) {
      if (pausing) this.toast.undo('Paused. No briefings until you resume.', () => void this.undoPause());
      else this.announceResumed();
      return;
    }
    this.reportActionFailure(pausing ? "Couldn't pause this briefing" : "Couldn't resume this briefing");
  }
  private async undoPause(): Promise<void> {
    const schedule = this.schedule(); if (!schedule || schedule.status !== 'paused') return;
    this.toggling.set(true);
    const ok = await this.store.pauseOrResume(schedule);
    this.toggling.set(false);
    if (ok) this.announceResumed(); else this.reportActionFailure("Couldn't resume this briefing");
  }
  private announceResumed(): void { const schedule = this.schedule(); this.toast.show({ message: schedule ? `Resumed. Next one: ${this.nextPhrase(schedule)}.` : 'Resumed.', tone: 'success' }); }
  private reportActionFailure(title: string): void {
    const status = this.store.errorStatus();
    if (status === 401 || status === 403) return;
    const message = status === 409 || status === 404 ? 'It changed somewhere else. Refresh and try again.' : status === 0 ? "Aura is offline. Nothing was changed. Try again when you're back online." : 'Nothing was changed. Try again in a moment.';
    this.actionError.set({ title, message, refresh: status === 409 || status === 404 });
  }
  refresh(): void { this.actionError.set(null); void this.load(); }

  // ---- get one now (BRF-09) ----
  async getOneNow(): Promise<void> {
    const schedule = this.schedule(); if (!schedule || schedule.status === 'deleted' || this.requesting() || this.preparingId()) return;
    this.nowState.set(null); this.requesting.set(true);
    const occurrence = await this.store.requestNow(schedule.id);
    this.requesting.set(false);
    if (!occurrence) {
      const status = this.store.errorStatus();
      if (status === 401 || status === 403) return;
      this.nowState.set(status === 409 ? { kind: 'busy' } : { kind: 'failed', message: status === null || status === 0 || status >= 500 ? "We're not sure your briefing started. Try again: if it did start, Aura won't make a second one." : 'Nothing was changed. Try again in a moment.' });
      return;
    }
    await this.watch(schedule.id, occurrence);
  }
  private async watch(scheduleId: string, occurrence: BriefingOccurrence): Promise<void> {
    this.stopPolling();
    const controller = new AbortController(); this.pollAbort = controller;
    this.preparingId.set(occurrence.id);
    let last: BriefingOccurrence | null = occurrence;
    try {
      if (isOccurrencePending(occurrence.status)) last = await this.store.pollOccurrence(scheduleId, occurrence.id, { intervalMs: POLL_INTERVAL_MS, maxAttempts: POLL_MAX_ATTEMPTS, signal: controller.signal });
    } catch { last = null; }
    if (controller.signal.aborted) return;
    this.pollAbort = null; this.preparingId.set(null);
    if (!last || isOccurrencePending(last.status) || last.status === 'unknown') { this.nowState.set({ kind: 'slow' }); return; }
    if (last.status === 'completed' || last.status === 'partial') {
      const done = last;
      this.toast.show({ message: 'Your briefing is ready.', tone: 'success', actionLabel: 'Read it', action: () => this.openOccurrence(done), durationMs: 10_000 });
      return;
    }
    this.nowState.set({ kind: 'failed', message: this.failureReason(last) });
  }
  private stopPolling(): void { this.pollAbort?.abort(); this.pollAbort = null; }

  // ---- advanced (BRF-16) ----
  async retrySources(): Promise<void> {
    if (this.retryingSources()) return;
    this.retryingSources.set(true);
    await this.store.retrySources();
    this.retryingSources.set(false);
    this.toast.show({ message: 'Calendars and files checked again.' });
  }

  // ---- delete (BRF-10) ----
  openDelete(): void {
    const schedule = this.schedule(); if (!schedule) return;
    this.deleteScope.set(schedule.status === 'deleted' ? { stop: false, past: true, text: false } : { stop: true, past: false, text: false });
    this.deleteStage.set('idle'); this.deleteDone.set({ history: false, text: false, schedule: false }); this.deleteOpen.set(true);
  }
  closeDelete(): void { if (this.deleteStage() === 'working') return; this.deleteOpen.set(false); this.deleteStage.set('idle'); }
  onScope(key: keyof BriefingDeleteScope, event: Event): void { this.setScope(key, (event.target as HTMLInputElement).checked); }
  nowMessage(): string { const now = this.nowState(); return now?.kind === 'failed' ? now.message : ''; }
  setScope(key: keyof BriefingDeleteScope, value: boolean): void {
    if (this.deleteLocked()) return;
    this.deleteScope.update((scope) => {
      const next = { ...scope, [key]: value };
      return next.past ? { ...next, text: false } : next;
    });
    if (this.deleteStage() === 'failed') this.deleteStage.set('idle');
  }
  /**
   * Runs the ticked steps in a fixed order: remove each past briefing's text, then delete the past
   * briefings (the backend only hides them; their text would stay readable by id, so the text goes
   * first), then stop the schedule. A failed step stops the run; Try again resumes at that step.
   */
  async confirmDelete(): Promise<void> {
    const schedule = this.schedule(); if (!schedule || this.deleteStage() === 'working') return;
    if (this.deleteStage() !== 'partial') {
      const scope = this.deleteScope();
      this.deletePlan = { text: scope.text || scope.past, history: scope.past, schedule: scope.stop && schedule.status !== 'deleted' };
      if (!this.deletePlan.history && !this.deletePlan.text && !this.deletePlan.schedule) return;
      this.deleteDone.set({ history: false, text: false, schedule: false });
      this.textRemovedCount = 0;
    }
    const plan = this.deletePlan; const done = { ...this.deleteDone() }; const name = schedule.displayName;
    this.deleteStage.set('working'); this.failedStep = null;
    if (plan.text && !done.text) { done.text = await this.removeAllText(); if (!done.text) this.failedStep = 'text'; }
    // Counted after the text step, which loads every page of the history first.
    const pastCount = this.finishedCount(); const pastKnown = this.store.occurrencesNextCursor() === null;
    // Deleting history hides every past briefing, including ones whose text could not be reached: stop here instead.
    if (!this.failedStep && plan.text && plan.history && this.historyIncomplete()) {
      this.deleteDone.set(done); this.deleteStage.set('blocked'); return;
    }
    if (!this.failedStep && plan.history && !done.history) { done.history = await this.store.deleteHistory(schedule); if (!done.history) this.failedStep = 'history'; }
    if (!this.failedStep && plan.schedule && !done.schedule) { done.schedule = await this.store.deleteSchedule(schedule); if (!done.schedule) this.failedStep = 'schedule'; }
    this.deleteDone.set(done);
    const status = this.store.errorStatus();
    if (this.failedStep && (status === 401 || status === 403)) { this.deleteStage.set('idle'); this.deleteOpen.set(false); return; }
    if (this.failedStep) { this.deleteStage.set(done.history || done.text || this.textRemovedCount > 0 ? 'partial' : 'failed'); return; }
    this.deleteStage.set('idle'); this.deleteOpen.set(false);
    if (plan.schedule) {
      const message = plan.history ? `${name} and its past briefings deleted.` : plan.text ? `${name} deleted. The dates of its past briefings are kept.` : !pastKnown ? `${name} deleted. Its past briefings are kept.` : pastCount ? `${name} deleted. Its ${plural(pastCount, 'past briefing')} ${pastCount === 1 ? 'is' : 'are'} kept.` : `${name} deleted.`;
      this.toast.show({ message, tone: 'success' });
      void this.router.navigate(['/briefings']);
      return;
    }
    const deletedPast = pastKnown ? plural(pastCount, 'past briefing') : 'Past briefings';
    if (plan.history) this.toast.show({ message: schedule.status === 'deleted' ? `${deletedPast} deleted.` : `${deletedPast} deleted. Future briefings continue.`, tone: 'success' });
    else if (this.historyIncomplete()) this.toast.show({ message: `Text removed from the latest ${plural(this.textRemovedCount, 'past briefing')}. Older ones couldn't be reached. The dates are kept.` });
    else this.toast.show({ message: `Text removed from ${plural(this.textRemovedCount, 'past briefing')}. The dates are kept.`, tone: 'success' });
  }
  /** The text step reached only the latest past briefings; nothing else was deleted. */
  blockedMessage(): string { return `Aura removed the text of the latest ${plural(this.textRemovedCount, 'past briefing')} but couldn't reach older ones, so nothing else was deleted.`; }
  /** What is done and what is not, per failed step ("Only partly done"). */
  partialMessage(): string {
    const plan = this.deletePlan; const done = this.deleteDone();
    if (this.failedStep === 'text') return `The text of ${plural(this.textRemovedCount, 'past briefing')} is removed, but ${plural(this.textFailures, 'past briefing')} couldn't be changed. Nothing else was deleted. Try again to finish.`;
    if (this.failedStep === 'history') return `The text of your past briefings is removed, but the past briefings themselves couldn't be deleted${plan.schedule ? ' and future briefings are not stopped' : ''}. Try again to finish.`;
    if (this.failedStep === 'schedule') return done.history ? "Past briefings are deleted, but future briefings couldn't be stopped. Try again to stop them." : "The text of your past briefings is removed, but future briefings couldn't be stopped. Try again to stop them.";
    return 'Some of it is done. Try again to finish.';
  }
  partialPlan(): DeleteSteps { return this.deletePlan; }

  /** "Keep the dates, remove the text": one result-content delete per past briefing (there is no bulk endpoint). */
  private async removeAllText(): Promise<boolean> {
    this.textFailures = 0;
    // Every page first, so "all past briefings" means all of them (the store caps this at 1000).
    // A failed or capped load is not a text failure: the loaded ones are still processed and historyIncomplete() says the rest is out of reach.
    this.lastLoadComplete.set(await this.store.loadAllOccurrences(this.scheduleIdValue()));
    for (const occurrence of this.pastBriefings()) {
      if (!occurrence.resultId || this.isTextRemoved(occurrence) || isOccurrencePending(occurrence.status)) continue;
      const result = await this.store.fetchResult(occurrence.resultId);
      if (this.store.errorStatus() === 401 || this.store.errorStatus() === 403) return false;
      let removed = false;
      if (result && (result.content === null || result.status === 'deleted')) removed = true;
      else if (result) removed = await this.store.deleteResult(result);
      if (removed) { this.textRemovedIds.update((ids) => new Set([...ids, occurrence.id])); this.textRemovedCount += 1; }
      else this.textFailures += 1;
    }
    return this.textFailures === 0;
  }

  signIn(): void {
    if (typeof window === 'undefined') return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }
}
