/**
 * View models for the presentational Today cards (rows TODAY-02..TODAY-13).
 *
 * The cards never call an API. `TodayDataService` maps API data into these shapes (all labels
 * are already formatted, plain English) and handles the outputs the cards emit. Per-item fields
 * such as `decision`, `doneError` or `snoozeState` are how the data side tells a card what
 * happened to an action it emitted.
 *
 * Who shows which toast:
 * - Deferred actions (tick off a reminder, Remember / Don't remember) are owned by the card: it
 *   shows the 5 second Undo toast and emits the output only when the toast ends without Undo.
 * - Immediate actions (approve, decline, mark as read, snooze) are committed by the data side,
 *   which shows the success toast with the copy helpers at the end of this file.
 */
import type { DailyCalendarAgendaStatus } from '../daily-calendar-agenda';

/** Every section loads on its own. */
export type TodaySectionStatus = 'loading' | 'ready' | 'error';

// ---------------------------------------------------------------- Needs you (TODAY-03, TODAY-04)

/** What the approval will do, loaded on demand when the owner presses Approve. */
export interface TodayApprovalReview {
  /** 'idle' = not loaded yet; the card emits `(inspect)` and expects 'loading' then 'ready' or 'error'. */
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  /** Plain steps shown under "If you approve, Aura will:". */
  readonly steps: readonly string[];
  /** Optional reassurance after the steps, e.g. "Nothing is sent outside Aura." */
  readonly note?: string | null;
}

export type TodayApprovalDecisionState =
  /** Nothing in flight. */
  | 'idle'
  /** Approve or decline is being sent; buttons lock. */
  | 'sending'
  /** The outcome is unknown; Approve/Decline hide until `(checkAgain)` confirms the status. */
  | 'unknown'
  /** 409: the request changed somewhere else and was refreshed. */
  | 'changed'
  /** Sending failed and nothing was decided; buttons come back with an inline error. */
  | 'failed';

export interface TodayApprovalItem {
  readonly id: string;
  /** e.g. 'Continue "Friday wrap-up"?' */
  readonly title: string;
  /** Short name used in toasts, e.g. 'Friday wrap-up'. */
  readonly subject: string;
  /** e.g. "The workflow wants to read this week's calendar and send you a summary". */
  readonly summary: string;
  /** e.g. 'expires in 2 hours'; null hides it. */
  readonly expiresLabel: string | null;
  /** Detail page, '/approvals/:id'. */
  readonly href: string;
  /** False for a non-owner: Approve and Decline are hidden, "Only the owner can decide this." shows. */
  readonly canDecide: boolean;
  /** Expired: shows "Expired at 14:00 · nothing was done" (from `expiredLabel`) + Dismiss. */
  readonly expired: boolean;
  /** e.g. 'Expired at 14:00 · nothing was done'. */
  readonly expiredLabel?: string | null;
  readonly review: TodayApprovalReview;
  readonly decision: TodayApprovalDecisionState;
  /** Which decision is being sent (for the busy label). */
  readonly pendingDecision?: 'approve' | 'decline' | null;
}

export type TodayUpdateKind = 'briefing' | 'reminder' | 'other';

export interface TodayUpdateItem {
  readonly id: string;
  /** e.g. 'Your morning briefing is ready'. */
  readonly title: string;
  /** e.g. 'Briefing · delivered 07:30'. */
  readonly meta: string;
  readonly kind: TodayUpdateKind;
  /** '/notifications/:id'. */
  readonly href: string;
  readonly markReadState: 'idle' | 'sending' | 'error';
}

// ---------------------------------------------------------------- Memory suggestion (TODAY-05)

export interface TodayMemorySuggestion {
  readonly id: string;
  /** The fact itself, e.g. 'Prefers vegetarian restaurants'. */
  readonly text: string;
  /** Chat title it came from, or null. */
  readonly sourceTitle: string | null;
  /** '/conversation/:id', or null. */
  readonly sourceHref: string | null;
  /**
   * Set by the data side when saving the choice failed. The data side must set it back to null
   * as soon as it receives a `remember` / `dontRemember` output, then set it again on failure.
   */
  readonly error: string | null;
}

// ---------------------------------------------------------------- Reminders (TODAY-06..08)

export interface TodayReminderItem {
  readonly id: string;
  readonly title: string;
  /** '/reminders/:id' or '/reminders/series/:id'. */
  readonly href: string;
  /** e.g. 'Today 16:00', 'Due now · was 09:00', 'Fri 27 Nov, 09:00'. */
  readonly dueLabel: string;
  /** Just the time it is due, e.g. '16:00' (used in "It is still due at 16:00."). */
  readonly dueTimeLabel?: string | null;
  /** Fired and overdue: adds the "Due now" pill. */
  readonly dueNow: boolean;
  /** e.g. 'Repeats every Thursday'; null for a one-off. */
  readonly repeatsLabel: string | null;
  /** Previous time after a snooze, e.g. '16:00' → "Snoozed, was 16:00". */
  readonly snoozedFromLabel?: string | null;
  /** Next occurrence of a repeating reminder, e.g. 'Thu 3 Dec, 19:00' (for the done toast). */
  readonly nextOccurrenceLabel?: string | null;
  /**
   * Set by the data side when marking done failed: 'changed' (409), 'unknown' (outcome unknown)
   * or 'failed'. Set it back to null as soon as a `complete` output arrives.
   */
  readonly doneError: 'changed' | 'unknown' | 'failed' | null;
  /** Snooze progress for this row. */
  readonly snoozeState: 'idle' | 'saving' | 'error';
}

export type TodaySnoozeOption = 'in-1-hour' | 'tonight' | 'tomorrow-morning';

export interface TodaySnoozeChoice {
  readonly option: TodaySnoozeOption;
  /** Menu text, e.g. 'Tonight'. */
  readonly label: string;
  /** Time shown on the right, e.g. '20:00' or 'Fri 09:00'. */
  readonly timeLabel: string;
  /** ISO instant to snooze until. */
  readonly until: string;
}

export interface TodaySnoozeRequest {
  readonly id: string;
  readonly option: TodaySnoozeOption;
  /** ISO instant. */
  readonly until: string;
}

// ---------------------------------------------------------------- Pick up (TODAY-09)

export interface TodayRecentItem {
  readonly id: string;
  readonly kind: 'chat' | 'research';
  readonly title: string;
  /** '/conversation/:id' or '/research/:id'. */
  readonly href: string;
  /** After "Chat · " / "Research · ", e.g. 'ready to continue · 2 hours ago', 'finished, 9 sources'. */
  readonly detail: string;
  /** A status pill, or null when the detail text says it all. */
  readonly status: 'answering' | 'needs-you' | 'stopped' | null;
}

// ---------------------------------------------------------------- Schedule (TODAY-10)

export interface TodayScheduleEvent {
  /** Unique within the list (calendar id + event id). */
  readonly key: string;
  readonly kind: 'all_day' | 'timed';
  readonly title: string;
  /** '13:00' for timed events; ignored for all-day ones (drawn as a dash). */
  readonly timeLabel: string;
  /** Location, 'All day', or '24 – 29 Nov · multi-day'; null hides it. */
  readonly detail: string | null;
  /** For events in another time zone, e.g. '10:00 New York time'. */
  readonly originalTimeLabel?: string | null;
  /** e.g. 'Overlaps with "Team call" (same time)'; drawn in the warning color. */
  readonly overlapLabel?: string | null;
}

export type TodayScheduleStatus = DailyCalendarAgendaStatus;

// ---------------------------------------------------------------- Briefing (TODAY-11)

export type TodayBriefing =
  /** No briefing set up: "Get a short summary…" + Set up a briefing (/briefings/new). */
  | { readonly state: 'none' }
  /** Today's edition arrived. `href` = '/briefings/:id/occurrences/:oid'. */
  | { readonly state: 'delivered'; readonly summary: string; readonly href: string }
  /** Set up, first edition not delivered yet. `href` = '/briefings/:id'. */
  | { readonly state: 'scheduled'; readonly message: string; readonly href: string }
  /** Today's edition failed. `reason` is plain English; `href` = the failed occurrence. */
  | { readonly state: 'failed'; readonly reason: string; readonly href: string };

// ---------------------------------------------------------------- Running now (TODAY-12)

export interface TodayRunningItem {
  readonly id: string;
  readonly kind: 'research' | 'task';
  /** e.g. 'Research: "Best e-bikes under €2,000"', 'Workflow: Friday wrap-up'. */
  readonly title: string;
  /** '/research/:id' or '/tasks/:id'. */
  readonly href: string;
  readonly state: 'queued' | 'running' | 'needs-you' | 'failed' | 'done';
  /** e.g. 'Step 3 of 5' (replaces the "Running" pill text). */
  readonly progressLabel?: string | null;
  /** Failed only: plain reason, e.g. "Couldn't reach 3 of the shop websites." */
  readonly reason?: string | null;
}

// ---------------------------------------------------------------- Ask box (TODAY-02)

export interface TodayAskRequest {
  readonly text: string;
  /** True when Research mode is on ("Start research"). */
  readonly research: boolean;
  readonly files: readonly File[];
}

/** 'failed' = the server refused (draft kept + Try again); 'offline' = Ask disabled with the reason. */
export type TodayAskError = 'failed' | 'offline' | null;

// ---------------------------------------------------------------- Live updates (TODAY-13)

export type TodayLiveState = 'connected' | 'reconnecting' | 'paused' | 'offline';

// ---------------------------------------------------------------- Copy helpers

/** Max rows per section (TODAY-01 long content). */
export const TODAY_SECTION_LIMIT = 5;
/** Undo window for deferred actions. */
export const TODAY_UNDO_MS = 5000;

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekdayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });

export function formatTodayTime(date: Date): string { return timeFormat.format(date); }

/**
 * The snooze menu choices for `now`: In 1 hour, Tonight (20:00, only before 19:00), and
 * Tomorrow morning (09:00 the next day). Local time.
 */
export function todaySnoozeChoices(now: Date): TodaySnoozeChoice[] {
  const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);
  const tonight = new Date(now); tonight.setHours(20, 0, 0, 0);
  const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
  const choices: TodaySnoozeChoice[] = [
    { option: 'in-1-hour', label: 'In 1 hour', timeLabel: formatTodayTime(inOneHour), until: inOneHour.toISOString() },
  ];
  if (now.getHours() < 19) choices.push({ option: 'tonight', label: 'Tonight', timeLabel: formatTodayTime(tonight), until: tonight.toISOString() });
  choices.push({ option: 'tomorrow-morning', label: 'Tomorrow morning', timeLabel: `${weekdayFormat.format(tomorrow)} ${formatTodayTime(tomorrow)}`, until: tomorrow.toISOString() });
  return choices;
}

/** Toast copy for the data side, so all Today wording lives with the cards. */
export const TODAY_TOAST = {
  /** + action "View" → the request in Inbox. */
  approved: (subject: string) => `Approved. "${subject}" will continue.`,
  /** + action "View". */
  declined: (subject: string) => `Declined. "${subject}" won't go ahead.`,
  /** + action "Open updates" → /notifications. */
  markedRead: 'Marked as read.',
  /** + Undo (restores the old time). */
  snoozed: (option: TodaySnoozeOption, until: Date) => {
    const time = formatTodayTime(until);
    if (option === 'tomorrow-morning') return `Snoozed until tomorrow, ${time}.`;
    if (option === 'tonight') return `Snoozed until ${time} tonight.`;
    return `Snoozed until ${time}.`;
  },
  backOnline: 'Back online. Today is up to date.',
  startingChat: 'Starting your chat…',
} as const;
