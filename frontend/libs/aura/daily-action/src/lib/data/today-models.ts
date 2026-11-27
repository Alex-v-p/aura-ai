import type { TaskNormalizedStatus } from '@aura/aura-api-client';
import type { DailyCalendarAgendaStatus, DailyCalendarConflictProjection, DailyCalendarEventProjection } from '../daily-calendar-agenda';

/**
 * View models for the Today cards. They are plain, already-worded data so the
 * presentational cards never need to know API shapes. If the cards agent ships
 * its own types in `cards/today-card-models.ts`, these are meant to be the same
 * shapes (or a structural superset of them).
 */

export type TodaySectionStatus = 'loading' | 'ready' | 'error';

/** One Today section's load state. `retry` reloads only that section. */
export interface TodaySectionState {
  readonly status: TodaySectionStatus;
  /** HTTP status of the last failure (401, 403, 409, 5xx), or null. */
  readonly errorStatus: number | null;
  /** True when data is shown but may be out of date (a refresh failed after a good load). */
  readonly stale: boolean;
  readonly retry: () => void;
}

/** Whether the signed-in owner can see Today at all. */
export type TodayAccess = 'checking' | 'signed-in' | 'signed-out' | 'forbidden' | 'unavailable';

/** Shared live-updates strip: shown once per page. */
export type TodayLiveState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'paused' | 'offline';

export type TodayApprovalOutcome = 'idle' | 'sending' | 'conflict' | 'unknown' | 'expired' | 'failed';
export type TodayReviewState = 'idle' | 'loading' | 'ready' | 'error';

export interface TodayApproval {
  readonly id: string;
  readonly kind: 'reminder' | 'workflow';
  /** Plain action, for example 'Create a reminder'. Refined after inspect(). */
  readonly title: string;
  readonly expiresAt: string;
  readonly expired: boolean;
  readonly version: number;
  readonly conversationId: string | null;
  readonly href: string;
  /** Inline review step ('If you approve, Aura will...'). */
  readonly review: TodayReviewState;
  readonly consequence: string | null;
  readonly outcome: TodayApprovalOutcome;
}

export type TodayUpdateKind = 'briefing' | 'reminder' | 'workflow' | 'research' | 'other';

export interface TodayUpdate {
  readonly id: string;
  readonly kind: TodayUpdateKind;
  readonly title: string;
  readonly deliveredAt: string;
  readonly version: number;
  readonly href: string;
  readonly busy: boolean;
  readonly failed: boolean;
}

/** Needs you = decisions first, then updates, capped together. */
export interface TodayNeedsYouView {
  readonly approvals: ReadonlyArray<TodayApproval>;
  readonly updates: ReadonlyArray<TodayUpdate>;
  readonly shown: number;
  /** Known total (may be a lower bound when hasMore). */
  readonly total: number;
  readonly hasMore: boolean;
  readonly unreadCount: number;
}

export interface TodayMemorySuggestion {
  readonly id: string;
  readonly text: string;
  readonly version: number;
  readonly createdAt: string;
  readonly busy: boolean;
  readonly failed: boolean;
}

export type TodayReminderError = 'conflict' | 'failed' | null;

export interface TodayReminder {
  /** Stable row key: the reminder id, or the series id for a repeating reminder. */
  readonly key: string;
  readonly kind: 'reminder' | 'series';
  /** The reminder that is ticked off or snoozed (a series' next reminder), or null when unknown. */
  readonly reminderId: string | null;
  readonly seriesId: string | null;
  readonly title: string;
  readonly dueAt: string;
  readonly dueNow: boolean;
  readonly repeating: boolean;
  /** Plain repeat rule, for example 'Every weekday at 09:00'. */
  readonly rule: string | null;
  readonly href: string;
  readonly snoozedFrom: string | null;
  readonly busy: boolean;
  readonly error: TodayReminderError;
}

export interface TodayRemindersView {
  readonly today: ReadonlyArray<TodayReminder>;
  readonly later: ReadonlyArray<TodayReminder>;
  readonly moreToday: number;
  readonly moreLater: number;
}

export interface TodaySnoozeOption {
  readonly id: '1h' | 'tonight' | 'tomorrow';
  readonly label: string;
  readonly until: string;
}

export type TodayChatTone = 'neutral' | 'active' | 'attention' | 'muted';

export interface TodayChat {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly tone: TodayChatTone;
  readonly updatedAt: number;
  readonly pinned: boolean;
  readonly href: string;
}

export interface TodayResearch {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly tone: TodayChatTone;
  readonly updatedAt: string;
  readonly href: string;
}

export interface TodayPickUpView {
  readonly chats: ReadonlyArray<TodayChat>;
  readonly research: ReadonlyArray<TodayResearch>;
}

export interface TodayScheduleView {
  readonly status: DailyCalendarAgendaStatus;
  /** False when no calendar feature is composed in (show 'See your day here' + Connect). */
  readonly available: boolean;
  readonly date: string;
  readonly timeZone: string;
  readonly allDay: ReadonlyArray<DailyCalendarEventProjection>;
  readonly timed: ReadonlyArray<DailyCalendarEventProjection>;
  readonly conflicts: ReadonlyArray<DailyCalendarConflictProjection>;
  readonly notice: string | null;
}

export type TodayBriefingState = 'not-set-up' | 'scheduled' | 'running' | 'delivered' | 'failed';

export interface TodayBriefingView {
  readonly state: TodayBriefingState;
  readonly scheduleId: string | null;
  readonly scheduleName: string | null;
  readonly occurrenceId: string | null;
  /** Short plain-text summary of today's briefing (delivered only). */
  readonly summary: string | null;
  readonly deliveredAt: string | null;
  readonly nextDueAt: string | null;
  /** Plain reason when it did not arrive. */
  readonly reason: string | null;
  /** Read today's briefing / See what happened / Set up a briefing. */
  readonly href: string;
  /** Change briefing (null when not set up). */
  readonly settingsHref: string | null;
}

export interface TodayRunningTask {
  readonly id: string;
  readonly title: string;
  readonly detail: string | null;
  readonly status: TaskNormalizedStatus;
  readonly statusLabel: string;
  readonly tone: 'active' | 'attention' | 'success' | 'danger' | 'muted';
  /** 0..1, or null when the source reports no progress. */
  readonly progress: number | null;
  readonly href: string;
  readonly updatedAt: string;
}

export interface TodayRunningView {
  readonly items: ReadonlyArray<TodayRunningTask>;
  readonly moreRunning: number;
}
