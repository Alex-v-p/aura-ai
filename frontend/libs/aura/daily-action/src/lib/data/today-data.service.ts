import { computed, effect, inject, Injectable, InjectionToken, signal, untracked, type Signal, type WritableSignal } from '@angular/core';
import type { MemoryCandidateSummary, Notification, Reminder, ReminderSeries, ResearchSummary } from '@aura/aura-api-client';
import { BRIEFING_API, AuraBriefingApi, type BriefingApi } from '@aura/aura/automation/briefings';
import { AuraNotificationsApi, NotificationStore, type NotificationsApi } from '@aura/aura/automation/notifications';
import { AuraRemindersApi, type RemindersApi } from '@aura/aura/automation/reminders';
import { AuraTasksApi, TASKS_API, type TasksApi } from '@aura/aura/activity/tasks';
import {
  ApprovalStore,
  AuraApprovalsApi,
  approvalActionLabel,
  isReminderCommandProposal,
  isWorkflowApproval,
  isWorkflowApprovalDetail,
  reminderCommandConsequence,
  type ApprovalDetail,
  type ApprovalsApi,
  type ApprovalSummary,
} from '@aura/aura/governance/approvals';
import { ConversationStore } from '@aura/aura/interaction/conversations';
import { AuraMemoryApi, MEMORY_API, type MemoryApi } from '@aura/aura/knowledge/memory';
import { AuraResearchApi, RESEARCH_API, type ResearchApi } from '@aura/aura/knowledge/research';
import { buildReminderItems } from '../daily-action-aggregation';
import { DAILY_CALENDAR_AGENDA } from '../daily-calendar-agenda';
import {
  briefingView,
  endOfLocalDay,
  errorStatusOf,
  isActiveTask,
  isTodayTask,
  localDateIn,
  pickBriefingSchedule,
  reminderRowFromReminder,
  reminderRowFromSeries,
  todayAccess,
  todayLiveState,
  todaySnoozeOptions,
  todaysOccurrence,
  toTodayChat,
  toTodayResearch,
  toTodayTask,
  TODAY_RUNNING_LIMIT,
  TODAY_SECTION_LIMIT,
  updateKind,
  updateTitle,
} from './today-mappers';
import type {
  TodayAccess,
  TodayApproval,
  TodayApprovalOutcome,
  TodayBriefingView,
  TodayChat,
  TodayLiveState,
  TodayMemorySuggestion,
  TodayNeedsYouView,
  TodayPickUpView,
  TodayReminder,
  TodayReminderError,
  TodayRemindersView,
  TodayResearch,
  TodayReviewState,
  TodayRunningView,
  TodayScheduleView,
  TodaySectionState,
  TodaySectionStatus,
  TodaySnoozeOption,
  TodayUpdate,
} from './today-models';

/**
 * Shows a change at once and saves it straight away; a failed save puts the row back and rethrows.
 * The Undo window for routine actions is run by the cards before they emit (see
 * `cards/today-deferred-actions.ts`), so nothing here waits.
 */
async function optimistic(apply: () => void, revert: () => void, commit: () => Promise<unknown>): Promise<void> {
  apply();
  try { await commit(); } catch (error) { revert(); throw error; }
}

/** How often running tasks refresh while Today is open. 0 turns polling off. */
export const TODAY_TASK_POLL_MS = new InjectionToken<number>('AURA_TODAY_TASK_POLL_MS', { providedIn: 'root', factory: () => 30_000 });

/**
 * The RemindersApi calls Today uses. `snooze` stays optional so the capability check below keeps
 * working with a reminders API (or test double) that has none; AuraRemindersApi ships it.
 */
type SnoozableRemindersApi = Pick<RemindersApi, 'list' | 'listSeries' | 'get' | 'complete'> & Partial<Pick<RemindersApi, 'snooze'>>;

interface SectionSignals {
  readonly status: WritableSignal<TodaySectionStatus>;
  readonly errorStatus: WritableSignal<number | null>;
  readonly stale: WritableSignal<boolean>;
  generation: number;
  loaded: boolean;
}

interface ReviewEntry { readonly review: TodayReviewState; readonly consequence: string | null; readonly title: string | null }
interface SnoozeOverride { readonly until: string; readonly from: string }

const ACTIVE_RESEARCH_LIMIT = 1;

/**
 * Loads everything Today shows, straight from the owning APIs (not the
 * app-wide page stores that hold one selected item). Each section loads,
 * fails and retries on its own. The shell-owned approval and notification
 * streams are only watched, never started here.
 */
@Injectable({ providedIn: 'root' })
export class TodayDataService {
  private readonly approvalsApi: Pick<ApprovalsApi, 'list' | 'get' | 'approve' | 'reject'> = inject(AuraApprovalsApi);
  private readonly notificationsApi: Pick<NotificationsApi, 'list' | 'acknowledge'> = inject(AuraNotificationsApi);
  private readonly remindersApi: SnoozableRemindersApi = inject(AuraRemindersApi);
  private readonly memoryApi: Pick<MemoryApi, 'listCandidates' | 'approveCandidate' | 'rejectCandidate'> = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);
  private readonly tasksApi: Pick<TasksApi, 'list'> = inject(TASKS_API, { optional: true }) ?? inject(AuraTasksApi);
  private readonly researchApi: Pick<ResearchApi, 'list' | 'get'> = inject(RESEARCH_API, { optional: true }) ?? inject(AuraResearchApi);
  private readonly briefingApi: Pick<BriefingApi, 'list' | 'occurrences' | 'result'> = inject(BRIEFING_API, { optional: true }) ?? inject(AuraBriefingApi);
  private readonly conversations = inject(ConversationStore);
  private readonly approvalStore = inject(ApprovalStore);
  private readonly notificationStore = inject(NotificationStore);
  private readonly calendar = inject(DAILY_CALENDAR_AGENDA);
  private readonly taskPollMs = inject(TODAY_TASK_POLL_MS);

  private started = false;
  private loadedForSession = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly onOnline = (): void => this.online.set(true);
  private readonly onOffline = (): void => this.online.set(false);

  /** The clock Today groups by; refreshed on every load. */
  readonly now = signal(new Date());
  private readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);

  // Raw source data
  private readonly rawApprovals = signal<ReadonlyArray<ApprovalSummary>>([]);
  private readonly approvalsHasMore = signal(false);
  private readonly rawUpdates = signal<ReadonlyArray<Notification>>([]);
  private readonly updatesHasMore = signal(false);
  private readonly unreadTotal = signal(0);
  private readonly rawCandidates = signal<ReadonlyArray<MemoryCandidateSummary>>([]);
  private readonly rawReminders = signal<ReadonlyArray<Reminder>>([]);
  private readonly rawSeries = signal<ReadonlyArray<ReminderSeries>>([]);
  private readonly rawResearch = signal<ReadonlyArray<{ readonly summary: ResearchSummary; readonly question: string | null }>>([]);
  private readonly rawBriefing = signal<TodayBriefingView | null>(null);
  private readonly rawTasks = signal<ReadonlyArray<ReturnType<typeof toTodayTask>>>([]);

  // Per-item UI state
  private readonly reviews = signal<Readonly<Record<string, ReviewEntry>>>({});
  private readonly approvalOutcomes = signal<Readonly<Record<string, TodayApprovalOutcome>>>({});
  private readonly dismissedApprovals = signal<ReadonlySet<string>>(new Set());
  private readonly busyUpdates = signal<ReadonlySet<string>>(new Set());
  private readonly failedUpdates = signal<ReadonlySet<string>>(new Set());
  private readonly hiddenCandidates = signal<ReadonlySet<string>>(new Set());
  private readonly busyCandidates = signal<ReadonlySet<string>>(new Set());
  private readonly failedCandidates = signal<ReadonlySet<string>>(new Set());
  private readonly hiddenReminders = signal<ReadonlySet<string>>(new Set());
  private readonly busyReminders = signal<ReadonlySet<string>>(new Set());
  private readonly reminderErrors = signal<Readonly<Record<string, TodayReminderError>>>({});
  private readonly snoozes = signal<Readonly<Record<string, SnoozeOverride>>>({});

  private readonly approvalsSection = section();
  private readonly updatesSection = section();
  private readonly memorySection = section();
  private readonly remindersSection = section();
  private readonly researchSection = section();
  private readonly briefingSection = section();
  private readonly runningSection = section();

  // ---- Page-level state ----------------------------------------------------

  readonly access: Signal<TodayAccess> = computed(() => todayAccess(this.conversations.authState()));
  readonly accountName: Signal<string | null> = computed(() => this.conversations.accountName());
  readonly live: Signal<TodayLiveState> = computed(() => todayLiveState(this.online(), [this.approvalStore.connectionState(), this.notificationStore.connectionState()]));

  // ---- Needs you -----------------------------------------------------------

  readonly approvals: Signal<ReadonlyArray<TodayApproval>> = computed(() => {
    const now = this.now().getTime();
    const reviews = this.reviews();
    const outcomes = this.approvalOutcomes();
    const dismissed = this.dismissedApprovals();
    return this.rawApprovals()
      .filter((approval) => approval.status === 'pending' && !dismissed.has(approval.id))
      .map((approval): TodayApproval => {
        const review = reviews[approval.id];
        const expired = Date.parse(approval.expiresAt) <= now;
        return {
          id: approval.id,
          kind: isWorkflowApproval(approval) ? 'workflow' : 'reminder',
          title: review?.title ?? approvalActionLabel(approval),
          expiresAt: approval.expiresAt,
          expired,
          version: approval.version,
          conversationId: isWorkflowApproval(approval) ? null : approval.conversationId,
          href: `/approvals/${approval.id}`,
          review: review?.review ?? 'idle',
          consequence: review?.consequence ?? null,
          outcome: outcomes[approval.id] ?? (expired ? 'expired' : 'idle'),
        };
      });
  });
  readonly approvalsState: Signal<TodaySectionState> = this.stateOf(this.approvalsSection, () => this.reloadApprovals());

  readonly updates: Signal<ReadonlyArray<TodayUpdate>> = computed(() => {
    const busy = this.busyUpdates();
    const failed = this.failedUpdates();
    const reminderTitles = new Map(this.rawReminders().map((reminder) => [reminder.id, reminder.content]));
    return this.rawUpdates()
      .filter((notification) => notification.status === 'delivered')
      .map((notification): TodayUpdate => {
        const kind = updateKind(notification);
        const reminderId = 'reminderId' in notification ? notification.reminderId : null;
        return {
          id: notification.id,
          kind,
          title: updateTitle(kind, reminderId ? reminderTitles.get(reminderId) ?? null : null),
          deliveredAt: notification.deliveredAt,
          version: notification.version,
          href: `/notifications/${notification.id}`,
          busy: busy.has(notification.id),
          failed: failed.has(notification.id),
        };
      });
  });
  readonly updatesState: Signal<TodaySectionState> = this.stateOf(this.updatesSection, () => this.reloadUpdates());

  /** Decisions first, then updates, capped at 5 rows together ('Showing 5 of 8'). */
  readonly needsYou: Signal<TodayNeedsYouView> = computed(() => {
    const approvals = this.approvals();
    const updates = this.updates();
    const shownApprovals = approvals.slice(0, TODAY_SECTION_LIMIT);
    const shownUpdates = updates.slice(0, Math.max(0, TODAY_SECTION_LIMIT - shownApprovals.length));
    const total = approvals.length + Math.max(updates.length, this.unreadTotal());
    const shown = shownApprovals.length + shownUpdates.length;
    return {
      approvals: shownApprovals,
      updates: shownUpdates,
      shown,
      total: Math.max(total, shown),
      hasMore: total > shown || this.approvalsHasMore() || this.updatesHasMore(),
      unreadCount: Math.max(updates.length, this.unreadTotal()),
    };
  });

  // ---- Memory suggestions --------------------------------------------------

  readonly memorySuggestions: Signal<ReadonlyArray<TodayMemorySuggestion>> = computed(() => {
    const hidden = this.hiddenCandidates();
    const busy = this.busyCandidates();
    const failed = this.failedCandidates();
    return this.rawCandidates()
      .filter((candidate) => candidate.state === 'proposed' && candidate.action !== 'ignore' && Boolean(candidate.content?.trim()) && !hidden.has(candidate.id))
      .map((candidate) => ({ id: candidate.id, text: candidate.content?.trim() ?? '', version: candidate.version, createdAt: candidate.createdAt, busy: busy.has(candidate.id), failed: failed.has(candidate.id) }));
  });
  readonly memoryState: Signal<TodaySectionState> = this.stateOf(this.memorySection, () => this.reloadMemory());

  /** '2 things need you': open decisions plus memory suggestions. */
  readonly attentionCount: Signal<number> = computed(() => this.approvals().filter((approval) => !approval.expired).length + (this.memorySuggestions().length > 0 ? 1 : 0));

  // ---- Reminders -----------------------------------------------------------

  /** True when the reminders API has `snooze(id, until)` (AuraRemindersApi does); the snooze menu hides otherwise. */
  readonly canSnooze: Signal<boolean> = signal(typeof this.remindersApi.snooze === 'function').asReadonly();

  readonly reminders: Signal<TodayRemindersView> = computed(() => {
    const now = this.now();
    const dayEnd = endOfLocalDay(now);
    const upcoming = this.rawReminders();
    const series = this.rawSeries();
    const byId = new Map(upcoming.map((reminder) => [reminder.id, reminder]));
    const seriesReminderIds = new Set(series.map((item) => item.nextReminderId).filter((id): id is string => Boolean(id)));
    const items = [
      ...buildReminderItems(upcoming, series, dayEnd, false, seriesReminderIds),
      ...buildReminderItems(upcoming, series, dayEnd, true, seriesReminderIds),
    ];
    const hidden = this.hiddenReminders();
    const busy = this.busyReminders();
    const errors = this.reminderErrors();
    const snoozes = this.snoozes();
    const rows = items
      .map((item) => item.kind === 'reminder' ? reminderRowFromReminder(item.reminder) : reminderRowFromSeries(item.series, item.series.nextReminderId ? byId.get(item.series.nextReminderId) ?? null : null))
      .filter((row) => !hidden.has(row.key))
      .map((row): TodayReminder => {
        const snooze = snoozes[row.key];
        return {
          ...row,
          ...(snooze ? { dueAt: snooze.until, snoozedFrom: snooze.from, dueNow: false } : {}),
          busy: busy.has(row.key),
          error: errors[row.key] ?? null,
        };
      })
      .sort((left, right) => Date.parse(left.dueAt) - Date.parse(right.dueAt));
    const today = rows.filter((row) => Date.parse(row.dueAt) <= dayEnd);
    const later = rows.filter((row) => Date.parse(row.dueAt) > dayEnd);
    return {
      today: today.slice(0, TODAY_SECTION_LIMIT),
      later: later.slice(0, TODAY_SECTION_LIMIT),
      moreToday: Math.max(0, today.length - TODAY_SECTION_LIMIT),
      moreLater: Math.max(0, later.length - TODAY_SECTION_LIMIT),
    };
  });
  readonly remindersState: Signal<TodaySectionState> = this.stateOf(this.remindersSection, () => this.reloadReminders());

  // ---- Pick up where you left off ------------------------------------------

  readonly recentChats: Signal<ReadonlyArray<TodayChat>> = computed(() => this.conversations.recentConversations(2).map(toTodayChat));
  readonly chatsState: Signal<TodaySectionState> = computed(() => {
    const auth = this.conversations.authState();
    const failed = Boolean(this.conversations.libraryError());
    const hasData = this.recentChats().length > 0;
    const status: TodaySectionStatus = auth === 'loading' || (this.conversations.loading() && !hasData) ? 'loading'
      : auth === 'error' || auth === 'forbidden' || auth === 'unauthenticated' || (failed && !hasData) ? 'error' : 'ready';
    return { status, errorStatus: auth === 'unauthenticated' ? 401 : auth === 'forbidden' ? 403 : null, stale: failed && hasData, retry: () => void this.conversations.load() };
  });
  readonly recentResearch: Signal<ReadonlyArray<TodayResearch>> = computed(() => this.rawResearch().map((item) => toTodayResearch(item.summary, item.question)));
  readonly researchState: Signal<TodaySectionState> = this.stateOf(this.researchSection, () => this.reloadResearch());
  readonly pickUp: Signal<TodayPickUpView> = computed(() => ({ chats: this.recentChats(), research: this.recentResearch() }));
  /** Pick-up card state: loading/error only when both chats and research are. */
  readonly pickUpState: Signal<TodaySectionState> = computed(() => {
    const chats = this.chatsState();
    const research = this.researchState();
    const status: TodaySectionStatus = chats.status === 'error' && research.status !== 'ready' ? 'error'
      : chats.status === 'loading' ? 'loading' : 'ready';
    return {
      status,
      errorStatus: chats.errorStatus ?? research.errorStatus,
      stale: chats.stale || research.stale || (status === 'ready' && (chats.status === 'error' || research.status === 'error')),
      retry: () => { if (chats.status !== 'ready' || chats.stale) chats.retry(); if (research.status !== 'ready' || research.stale) research.retry(); },
    };
  });

  // ---- Schedule ------------------------------------------------------------

  readonly schedule: Signal<TodayScheduleView> = computed(() => {
    const calendar = this.calendar;
    const events = [...(calendar?.events() ?? [])].sort((left, right) => {
      const leftStart = left.kind === 'all_day' ? left.startDate ?? '' : left.startInstant ?? '';
      const rightStart = right.kind === 'all_day' ? right.startDate ?? '' : right.startInstant ?? '';
      return leftStart.localeCompare(rightStart) || left.title.localeCompare(right.title);
    });
    return {
      status: calendar?.status() ?? 'disconnected',
      available: calendar !== null,
      date: calendar?.visibleDate() ?? localDateIn(this.now()),
      timeZone: calendar?.displayTimeZone() ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
      allDay: events.filter((event) => event.kind === 'all_day'),
      timed: events.filter((event) => event.kind === 'timed'),
      conflicts: calendar?.conflicts() ?? [],
      notice: calendar?.notice() ?? null,
    };
  });
  readonly scheduleState: Signal<TodaySectionState> = computed(() => {
    const status = this.schedule().status;
    return {
      status: status === 'loading' || status === 'connecting' ? 'loading' : status === 'unavailable' ? 'error' : 'ready',
      errorStatus: null,
      stale: status === 'stale' || status === 'reconnecting' || status === 'partial',
      retry: () => void this.calendar?.retry(),
    };
  });

  // ---- Briefing ------------------------------------------------------------

  readonly briefing: Signal<TodayBriefingView> = computed(() => this.rawBriefing() ?? briefingView(null, null, null));
  readonly briefingState: Signal<TodaySectionState> = this.stateOf(this.briefingSection, () => this.reloadBriefing());

  // ---- Running now ---------------------------------------------------------

  readonly running: Signal<TodayRunningView> = computed(() => {
    const items = this.rawTasks();
    const shown = items.slice(0, TODAY_RUNNING_LIMIT);
    const moreRunning = items.slice(TODAY_RUNNING_LIMIT).filter((task) => isActiveTask(task)).length;
    return { items: shown, moreRunning };
  });
  readonly runningState: Signal<TodaySectionState> = this.stateOf(this.runningSection, () => this.reloadRunning());

  constructor() {
    // Load once the owner is signed in (the session check may finish after start()).
    effect(() => {
      const signedIn = this.conversations.authState() === 'authenticated';
      untracked(() => {
        if (!signedIn) { this.loadedForSession = false; return; }
        if (this.started && !this.loadedForSession) this.loadAll();
      });
    });
    // The shell's live streams reconcile their own collections; follow them.
    let seenApprovals = false;
    effect(() => {
      this.approvalStore.pendingCollection();
      untracked(() => { if (seenApprovals && this.started && this.loadedForSession) void this.reloadApprovals(); seenApprovals = true; });
    });
    let seenUpdates = false;
    effect(() => {
      this.notificationStore.unreadCollection();
      untracked(() => { if (seenUpdates && this.started && this.loadedForSession) void this.reloadUpdates(); seenUpdates = true; });
    });
  }

  /** Call when Today opens. Safe to call again; it refreshes. */
  start(): void {
    if (typeof window !== 'undefined' && !this.started) {
      window.addEventListener('online', this.onOnline);
      window.addEventListener('offline', this.onOffline);
    }
    this.started = true;
    void this.calendar?.start();
    if (this.conversations.authState() === 'authenticated') this.loadAll();
    if (!this.pollTimer && this.taskPollMs > 0) {
      this.pollTimer = setInterval(() => {
        if (this.started && this.loadedForSession && this.rawTasks().some((task) => isActiveTask(task))) void this.reloadRunning();
      }, this.taskPollMs);
    }
  }

  /** Call when Today closes. Pending undo windows still save. */
  stop(): void {
    this.started = false;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
    }
  }

  /** Reloads every section independently. */
  loadAll(): void {
    this.loadedForSession = true;
    this.now.set(new Date());
    void this.reloadApprovals();
    void this.reloadUpdates();
    void this.reloadMemory();
    void this.reloadReminders();
    void this.reloadResearch();
    void this.reloadBriefing();
    void this.reloadRunning();
  }

  /** Retry live updates (the page strip's button). */
  retryLive(): void {
    this.approvalStore.retryConnection();
    this.notificationStore.retryConnection();
  }

  // ---- Section loaders -----------------------------------------------------

  reloadApprovals(): Promise<void> {
    return this.run(this.approvalsSection, () => this.approvalsApi.list(undefined, 'pending'), (page) => {
      const items = page.items.filter((item) => item.status === 'pending').sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt));
      const ids = new Set(items.map((item) => item.id));
      this.rawApprovals.set(items);
      this.approvalsHasMore.set(page.nextCursor !== null);
      this.approvalOutcomes.update((current) => keepKeys(current, ids, (outcome) => outcome !== 'conflict'));
    });
  }

  reloadUpdates(): Promise<void> {
    return this.run(this.updatesSection, () => this.notificationsApi.list(undefined, 'delivered'), (page) => {
      this.rawUpdates.set([...page.items].filter((item) => item.status === 'delivered').sort((left, right) => Date.parse(right.deliveredAt) - Date.parse(left.deliveredAt)));
      this.updatesHasMore.set(page.nextCursor !== null);
      this.unreadTotal.set(page.unacknowledgedCount);
      this.failedUpdates.set(new Set());
    });
  }

  reloadMemory(): Promise<void> {
    return this.run(this.memorySection, () => this.memoryApi.listCandidates(undefined, 'proposed'), (page) => {
      this.rawCandidates.set(page.items);
      this.failedCandidates.set(new Set());
    });
  }

  reloadReminders(): Promise<void> {
    return this.run(this.remindersSection, () => Promise.all([this.remindersApi.list('upcoming'), this.remindersApi.listSeries()]), ([upcoming, series]) => {
      this.now.set(new Date());
      this.rawReminders.set(upcoming.items);
      this.rawSeries.set(series.items);
    });
  }

  reloadResearch(): Promise<void> {
    return this.run(this.researchSection, async () => {
      const page = await this.researchApi.list({ limit: 5 });
      const recent = [...page.items]
        .filter((item) => item.contentState === 'active')
        .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
        .slice(0, ACTIVE_RESEARCH_LIMIT);
      return Promise.all(recent.map(async (summary) => {
        try {
          const detail = await this.researchApi.get(summary.id);
          return { summary, question: 'question' in detail ? detail.question : null };
        } catch {
          return { summary, question: null };
        }
      }));
    }, (items) => this.rawResearch.set(items));
  }

  reloadBriefing(): Promise<void> {
    return this.run(this.briefingSection, async () => {
      const schedules = await this.briefingApi.list('active');
      const schedule = pickBriefingSchedule(schedules.items);
      if (!schedule) return briefingView(null, null, null);
      const occurrences = await this.briefingApi.occurrences(schedule.id);
      const occurrence = todaysOccurrence(occurrences.items, new Date());
      let content: string | null = null;
      if (occurrence?.resultId && (occurrence.status === 'completed' || occurrence.status === 'partial')) {
        try { content = (await this.briefingApi.result(occurrence.resultId)).content; } catch { content = null; }
      }
      return briefingView(schedule, occurrence, content);
    }, (view) => this.rawBriefing.set(view));
  }

  reloadRunning(): Promise<void> {
    return this.run(this.runningSection, () => this.tasksApi.list({ limit: 50 }), (page) => {
      const now = Date.now();
      const items = page.items
        .filter((task) => isTodayTask(task, now))
        .sort((left, right) => Number(isActiveTask(right)) - Number(isActiveTask(left)) || Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
        .map(toTodayTask);
      this.rawTasks.set(items);
    });
  }

  // ---- Approvals -----------------------------------------------------------

  /** Loads the approval's detail for the inline 'If you approve, Aura will...' review step. */
  async inspect(approvalId: string): Promise<void> {
    this.setReview(approvalId, { review: 'loading', consequence: null, title: null });
    try {
      const detail = await this.approvalsApi.get(approvalId);
      this.setReview(approvalId, { review: 'ready', consequence: approvalConsequence(detail), title: approvalActionLabel(detail) });
    } catch {
      this.setReview(approvalId, { review: 'error', consequence: null, title: null });
    }
  }

  /** Leaves the review step without deciding. */
  cancelReview(approvalId: string): void {
    this.reviews.update((current) => withoutKey(current, approvalId));
  }

  approve(approvalId: string): Promise<void> { return this.decide(approvalId, 'approve'); }
  decline(approvalId: string): Promise<void> { return this.decide(approvalId, 'reject'); }

  /** After an unknown outcome or a change elsewhere: reload the decisions. */
  checkAgain(): Promise<void> { return this.reloadApprovals(); }

  /** Hides an expired request from Today. */
  dismissApproval(approvalId: string): void {
    this.dismissedApprovals.update((current) => new Set([...current, approvalId]));
  }

  // ---- Updates -------------------------------------------------------------

  async markRead(notificationId: string): Promise<void> {
    const notification = this.rawUpdates().find((item) => item.id === notificationId);
    if (!notification) return;
    this.busyUpdates.update((current) => addTo(current, notificationId));
    this.failedUpdates.update((current) => removeFrom(current, notificationId));
    try {
      await this.notificationsApi.acknowledge(notificationId, notification.version);
      this.rawUpdates.update((items) => items.filter((item) => item.id !== notificationId));
      this.unreadTotal.update((count) => Math.max(0, count - 1));
    } catch (error) {
      this.failedUpdates.update((current) => addTo(current, notificationId));
      throw error;
    } finally {
      this.busyUpdates.update((current) => removeFrom(current, notificationId));
    }
  }

  // ---- Memory suggestions --------------------------------------------------

  /** Remember this (the card already ran its Undo window). Hides the row now; rejects and restores it when saving fails. */
  remember(candidateId: string): Promise<void> {
    return this.decideCandidate(candidateId, (candidate) => this.memoryApi.approveCandidate(candidate.id, candidate.version));
  }

  /** Don't remember this (the card already ran its Undo window). */
  dontRemember(candidateId: string, reason = 'Not useful'): Promise<void> {
    return this.decideCandidate(candidateId, (candidate) => this.memoryApi.rejectCandidate(candidate.id, candidate.version, reason));
  }

  // ---- Reminders -----------------------------------------------------------

  /** Snooze choices for a row (empty when snoozing is not available). */
  snoozeOptions(): ReadonlyArray<TodaySnoozeOption> {
    return this.canSnooze() ? todaySnoozeOptions(new Date()) : [];
  }

  /**
   * Ticks a reminder off (by row key; the card already ran its Undo window).
   * The row hides now and saves at once. Repeating reminders reload so the
   * next occurrence appears.
   */
  complete(rowKey: string): Promise<void> {
    const row = this.findReminderRow(rowKey);
    return optimistic(
      () => {
        this.hiddenReminders.update((current) => addTo(current, rowKey));
        this.reminderErrors.update((current) => withoutKey(current, rowKey));
      },
      () => this.hiddenReminders.update((current) => removeFrom(current, rowKey)),
      async () => {
        this.busyReminders.update((current) => addTo(current, rowKey));
        try {
          const reminder = await this.actionableReminder(row);
          await this.remindersApi.complete(reminder.id, reminder.version);
          if (row?.repeating) await this.reloadReminders();
          else this.rawReminders.update((items) => items.filter((item) => item.id !== reminder.id));
          this.hiddenReminders.update((current) => removeFrom(current, rowKey));
        } catch (error) {
          this.setReminderError(rowKey, errorStatusOf(error) === 409 ? 'conflict' : 'failed');
          throw error;
        } finally {
          this.busyReminders.update((current) => removeFrom(current, rowKey));
        }
      },
    );
  }

  /**
   * Snoozes a reminder until `until` (ISO). The row shows the new time now and
   * saves at once through RemindersApi.snooze; a failed save puts the old time
   * back. Rejects with an Error when snoozing is not available (check canSnooze()
   * first). To undo, snooze again to the row's original time (`snoozedFrom ?? dueAt`
   * before the call); the page only offers that while the original time is ahead.
   */
  snooze(rowKey: string, until: string): Promise<void> {
    const snooze = this.remindersApi.snooze;
    if (typeof snooze !== 'function') return Promise.reject(new Error('Snoozing is not available yet.'));
    const row = this.findReminderRow(rowKey);
    const previous = this.snoozes()[rowKey];
    const from = previous?.from ?? row?.dueAt ?? until;
    const restoringOriginal = from === until;
    return optimistic(
      () => {
        this.snoozes.update((current) => restoringOriginal ? withoutKey(current, rowKey) : ({ ...current, [rowKey]: { until, from } }));
        this.reminderErrors.update((current) => withoutKey(current, rowKey));
      },
      () => this.snoozes.update((current) => previous ? { ...current, [rowKey]: previous } : withoutKey(current, rowKey)),
      async () => {
        this.busyReminders.update((current) => addTo(current, rowKey));
        try {
          const reminder = await this.actionableReminder(row);
          const updated = await snooze.call(this.remindersApi, reminder.id, until);
          this.rawReminders.update((items) => items.some((item) => item.id === updated.id) ? items.map((item) => item.id === updated.id ? updated : item) : [...items, updated]);
        } catch (error) {
          // Only a 409 goes on the row ("changed somewhere else, refresh"). Any other failure is the
          // caller's to show (the snooze error line, or the undo toast): a row error of 'failed'
          // would read "Couldn't mark this done", which is wrong for a snooze.
          if (errorStatusOf(error) === 409) this.setReminderError(rowKey, 'conflict');
          throw error;
        } finally {
          this.busyReminders.update((current) => removeFrom(current, rowKey));
        }
      },
    );
  }

  /** After a 409: reload the reminders in place and clear the row's error. */
  async refreshReminder(rowKey: string): Promise<void> {
    this.reminderErrors.update((current) => withoutKey(current, rowKey));
    this.snoozes.update((current) => withoutKey(current, rowKey));
    await this.reloadReminders();
  }

  // ---- Internals -----------------------------------------------------------

  private async decide(approvalId: string, decision: 'approve' | 'reject'): Promise<void> {
    const approval = this.rawApprovals().find((item) => item.id === approvalId);
    if (!approval) return;
    if (Date.parse(approval.expiresAt) <= Date.now()) {
      this.approvalOutcomes.update((current) => ({ ...current, [approvalId]: 'expired' }));
      throw new Error('This request has expired.');
    }
    this.approvalOutcomes.update((current) => ({ ...current, [approvalId]: 'sending' }));
    try {
      if (decision === 'approve') await this.approvalsApi.approve(approvalId, approval.version);
      else await this.approvalsApi.reject(approvalId, approval.version);
      this.rawApprovals.update((items) => items.filter((item) => item.id !== approvalId));
      this.approvalOutcomes.update((current) => withoutKey(current, approvalId));
      this.reviews.update((current) => withoutKey(current, approvalId));
    } catch (error) {
      const status = errorStatusOf(error);
      const outcome: TodayApprovalOutcome = status === 409 ? 'conflict' : status === null || status >= 500 ? 'unknown' : status === 410 ? 'expired' : 'failed';
      this.approvalOutcomes.update((current) => ({ ...current, [approvalId]: outcome }));
      if (outcome === 'conflict') void this.reloadApprovals();
      throw error;
    }
  }

  private decideCandidate(candidateId: string, save: (candidate: MemoryCandidateSummary) => Promise<unknown>): Promise<void> {
    const candidate = this.rawCandidates().find((item) => item.id === candidateId);
    return optimistic(
      () => {
        this.hiddenCandidates.update((current) => addTo(current, candidateId));
        this.failedCandidates.update((current) => removeFrom(current, candidateId));
      },
      () => this.hiddenCandidates.update((current) => removeFrom(current, candidateId)),
      async () => {
        if (!candidate) throw new Error('This suggestion is no longer available.');
        this.busyCandidates.update((current) => addTo(current, candidateId));
        try {
          await save(candidate);
          this.rawCandidates.update((items) => items.filter((item) => item.id !== candidateId));
          this.hiddenCandidates.update((current) => removeFrom(current, candidateId));
        } catch (error) {
          this.failedCandidates.update((current) => addTo(current, candidateId));
          throw error;
        } finally {
          this.busyCandidates.update((current) => removeFrom(current, candidateId));
        }
      },
    );
  }

  private findReminderRow(rowKey: string): TodayReminder | null {
    const view = this.reminders();
    const visible = [...view.today, ...view.later].find((row) => row.key === rowKey);
    if (visible) return visible;
    const reminder = this.rawReminders().find((item) => item.id === rowKey);
    if (reminder) return reminderRowFromReminder(reminder);
    const series = this.rawSeries().find((item) => item.id === rowKey);
    return series ? reminderRowFromSeries(series, null) : null;
  }

  /** The reminder record (with its version) behind a row; fetched when not loaded. */
  private async actionableReminder(row: TodayReminder | null): Promise<Reminder> {
    const id = row?.reminderId;
    if (!id) throw new Error('This reminder has no upcoming occurrence.');
    return this.rawReminders().find((item) => item.id === id) ?? this.remindersApi.get(id);
  }

  private setReminderError(rowKey: string, error: TodayReminderError): void {
    this.reminderErrors.update((current) => ({ ...current, [rowKey]: error }));
  }

  private setReview(approvalId: string, entry: ReviewEntry): void {
    this.reviews.update((current) => ({ ...current, [approvalId]: entry }));
  }

  private stateOf(target: SectionSignals, retry: () => Promise<void>): Signal<TodaySectionState> {
    const retryFn = (): void => void retry();
    return computed(() => ({ status: target.status(), errorStatus: target.errorStatus(), stale: target.stale(), retry: retryFn }));
  }

  private async run<T>(target: SectionSignals, fetch: () => Promise<T>, apply: (value: T) => void): Promise<void> {
    const generation = ++target.generation;
    if (!target.loaded) target.status.set('loading');
    try {
      const value = await fetch();
      if (generation !== target.generation) return;
      apply(value);
      target.loaded = true;
      target.status.set('ready');
      target.errorStatus.set(null);
      target.stale.set(false);
    } catch (error) {
      if (generation !== target.generation) return;
      target.errorStatus.set(errorStatusOf(error));
      if (target.loaded) { target.status.set('ready'); target.stale.set(true); }
      else target.status.set('error');
    }
  }
}

function section(): SectionSignals {
  return { status: signal<TodaySectionStatus>('loading'), errorStatus: signal<number | null>(null), stale: signal(false), generation: 0, loaded: false };
}

function approvalConsequence(detail: ApprovalDetail): string {
  if (isWorkflowApprovalDetail(detail)) return `If you approve, Aura will continue ${detail.proposal.workflowDisplayName} from step ${detail.proposal.stepOrdinal}.`;
  const proposal = detail.proposal;
  if (isReminderCommandProposal(proposal)) return `${proposal.summary.trim()} ${reminderCommandConsequence(proposal)}`.trim();
  return `If you approve, Aura will add the reminder "${proposal.content}".`;
}

function addTo(set: ReadonlySet<string>, id: string): ReadonlySet<string> { return set.has(id) ? set : new Set([...set, id]); }
function removeFrom(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}
function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  if (!(key in record)) return record;
  const { [key]: _removed, ...rest } = record;
  void _removed;
  return rest;
}
function keepKeys<T>(record: Readonly<Record<string, T>>, keep: ReadonlySet<string>, retain: (value: T) => boolean): Readonly<Record<string, T>> {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => keep.has(key) && retain(value)));
}
