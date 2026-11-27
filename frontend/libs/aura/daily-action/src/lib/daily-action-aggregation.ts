import type { Reminder, ReminderSeries } from '@aura/aura-api-client';
import type * as Card from './cards/today-card-models';
import { formatTodayTime } from './cards/today-card-models';
import type * as Data from './data/today-models';
import { calendarConflictsForEvent, calendarEventIdentity, finalIncludedCalendarDate, type DailyCalendarConflictProjection, type DailyCalendarEventProjection } from './daily-calendar-agenda';

export type DailyReminderItem = { readonly kind: 'reminder'; readonly reminder: Reminder } | { readonly kind: 'series'; readonly series: ReminderSeries };
export type DailySourceState = 'loading' | 'ready' | 'error' | 'auth' | 'offline' | 'stale';
export type DailyAuthenticationState = 'loading' | 'authenticated' | 'unauthenticated' | 'error';
export type DailyAuthenticationNotice = 'loading' | 'sign-in' | 'unavailable' | 'none';
export const MAX_NEEDS_ATTENTION = 6;
export const isTerminalReminder = (reminder: Reminder): boolean => reminder.status === 'completed' || reminder.status === 'canceled';

type DailyConnectionState = 'offline' | 'connecting' | 'reconnecting' | 'live' | 'unavailable' | null;

export function dailyAuthenticationNotice(state: DailyAuthenticationState): DailyAuthenticationNotice {
  if (state === 'loading') return 'loading';
  if (state === 'unauthenticated') return 'sign-in';
  if (state === 'error') return 'unavailable';
  return 'none';
}

export function classifyConversationSourceState(state: DailyAuthenticationState, hasLibraryError: boolean): DailySourceState {
  if (state === 'loading') return 'loading';
  if (state === 'unauthenticated') return 'auth';
  if (state === 'error' || hasLibraryError) return 'error';
  return 'ready';
}

export function classifyDailySourceState(options: {
  readonly loading: boolean;
  readonly errorStatus: number | null;
  readonly notice: string | null;
  readonly hasData: boolean;
  readonly loaded: boolean;
  readonly connection?: DailyConnectionState;
}): DailySourceState {
  if (options.errorStatus === 401 || options.errorStatus === 403) return 'auth';
  if (options.errorStatus) return options.hasData ? 'stale' : 'error';
  if (options.notice) return options.hasData ? 'stale' : 'error';
  if (options.loading || !options.loaded) return 'loading';
  if (options.connection === 'offline' || options.connection === 'unavailable') return 'offline';
  if (options.connection === 'reconnecting') return 'stale';
  return 'ready';
}

export function dailySourceMessage(state: DailySourceState, source: string, errorStatus: number | null = null): string {
  if (state === 'auth' && errorStatus === 403) return `You do not have permission to view ${source}.`;
  if (state === 'auth') return `Sign in again to view ${source}.`;
  switch (state) {
    case 'loading': return `Loading ${source}…`;
    case 'offline': return `${source} is unavailable offline. Reconnect to refresh it.`;
    case 'stale': return `${source} may be out of date while Aura reconnects.`;
    case 'error': return `${source} could not be loaded.`;
    default: return '';
  }
}

export function attentionOverflowMessage(shown: number, hasMore: boolean, limit = MAX_NEEDS_ATTENTION): string | null {
  if (!hasMore) return null;
  if (shown >= limit) return `Showing up to ${limit} items needing attention. Open Approvals or Notifications to see more.`;
  return 'More attention items may be available. Open Approvals or Notifications to view them.';
}

export function attentionHasMore(shown: number, approvalNextCursor: string | null, notificationNextCursor: string | null, limit = MAX_NEEDS_ATTENTION): boolean {
  return shown >= limit || approvalNextCursor !== null || notificationNextCursor !== null;
}

export function limitDailyItems<T>(items: ReadonlyArray<T>, limit: number): ReadonlyArray<T> { return items.slice(0, limit); }

export function buildReminderItems(upcoming: ReadonlyArray<Reminder>, series: ReadonlyArray<ReminderSeries>, boundary: number, later: boolean, seriesReminderIds: ReadonlySet<string>): ReadonlyArray<DailyReminderItem> {
  const reminders = upcoming
    .filter((reminder) => !isTerminalReminder(reminder) && (later ? Date.parse(reminder.dueAt) > boundary : Date.parse(reminder.dueAt) <= boundary) && !seriesReminderIds.has(reminder.id))
    .map((reminder) => ({ kind: 'reminder' as const, reminder }));
  const recurring = series
    .filter((item) => item.status === 'active' && item.nextOccurrence && (later ? Date.parse(item.nextOccurrence) > boundary : Date.parse(item.nextOccurrence) <= boundary))
    .map((series) => ({ kind: 'series' as const, series }));
  return [...reminders, ...recurring].sort((left, right) => Date.parse(left.kind === 'series' ? (left.series.nextOccurrence ?? '') : left.reminder.dueAt) - Date.parse(right.kind === 'series' ? (right.series.nextOccurrence ?? '') : right.reminder.dueAt));
}

// ---------------------------------------------------------------------------
// Today page view mapping (TODAY-01): `data/` view models -> `cards/` inputs.
// Pure and plain-English, so the page template only wires signals to cards.
// ---------------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const weekdayDayMonth = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const longWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const sameLocalDay = (left: Date, right: Date): boolean => left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();
const addDays = (date: Date, days: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const validDate = (value: string | number | null | undefined): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

/** 'Good morning' before 12:00, 'Good afternoon' before 18:00, then 'Good evening'. */
export function todayGreeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** 'Thursday 26 November'. */
export function todayDateLabel(now: Date): string { return longDate.format(now).replace(',', ''); }

/** 'Today 16:00', 'Tomorrow 09:00', or 'Fri 27 Nov, 09:00'. */
export function todayDayTimeLabel(value: string | null | undefined, now: Date): string {
  const date = validDate(value);
  if (!date) return 'No time set';
  const time = formatTodayTime(date);
  if (sameLocalDay(date, now)) return `Today ${time}`;
  if (sameLocalDay(date, addDays(now, 1))) return `Tomorrow ${time}`;
  return `${weekdayDayMonth.format(date).replace(',', '')}, ${time}`;
}

/** 'just now', '5 minutes ago', '2 hours ago', 'yesterday', 'Monday', '12 Oct'. */
export function todayRelativeLabel(value: string | number | null | undefined, now: Date): string {
  const date = validDate(value);
  if (!date) return 'recently';
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${plural(Math.floor(elapsed / MINUTE), 'minute')} ago`;
  if (sameLocalDay(date, now)) return `${plural(Math.floor(elapsed / HOUR), 'hour')} ago`;
  if (sameLocalDay(date, addDays(now, -1))) return 'yesterday';
  if (elapsed < 6 * 24 * HOUR) return longWeekday.format(date);
  return dayMonth.format(date);
}

/** 'expires in 2 hours', 'expires in 20 minutes', 'expires tomorrow 14:00', 'expires Fri 27 Nov, 09:00'. */
export function todayExpiresLabel(expiresAt: string, now: Date): string | null {
  const date = validDate(expiresAt);
  if (!date) return null;
  const left = date.getTime() - now.getTime();
  if (left <= 0) return null;
  if (left < HOUR) return `expires in ${plural(Math.max(1, Math.round(left / MINUTE)), 'minute')}`;
  if (left < 24 * HOUR) return `expires in ${plural(Math.round(left / HOUR), 'hour')}`;
  return `expires ${todayDayTimeLabel(expiresAt, now).replace(/^Tomorrow/, 'tomorrow')}`;
}

/**
 * The summary line under the greeting. It counts open decisions plus memory suggestions:
 * '3 things need you (2 approvals and 1 memory suggestion), 3 events left today.'
 */
export function todaySummaryLine(approvals: number, memorySuggestions: number, eventsLeft: number | null): string {
  const total = approvals + memorySuggestions;
  const events = eventsLeft && eventsLeft > 0 ? `${plural(eventsLeft, 'event')} left today` : null;
  if (total === 0) return events ? `Nothing needs you. ${events[0].toUpperCase()}${events.slice(1)}.` : 'Nothing needs you today.';
  let needs: string;
  if (approvals && memorySuggestions) needs = `${plural(total, 'thing')} need you (${plural(approvals, 'approval')} and ${plural(memorySuggestions, 'memory suggestion')})`;
  else if (approvals) needs = `${plural(approvals, 'approval')} ${approvals === 1 ? 'needs' : 'need'} you`;
  else needs = `${plural(memorySuggestions, 'memory suggestion')} ${memorySuggestions === 1 ? 'needs' : 'need'} you`;
  return events ? `${needs}, ${events}.` : `${needs}.`;
}

/** Timed events that have not ended yet; null when the calendar can't say. */
export function todayEventsLeft(schedule: Data.TodayScheduleView, now: Date): number | null {
  if (!schedule.available || !['ready', 'partial', 'stale', 'empty'].includes(schedule.status)) return null;
  return schedule.timed.filter((event) => {
    const end = validDate(event.endInstant ?? event.startInstant);
    return end ? end.getTime() > now.getTime() : false;
  }).length;
}

/** Strips the 'If you approve, Aura will' lead-in, because the card already says it. */
function reviewStep(consequence: string): string {
  const step = consequence.trim().replace(/^If you approve, Aura will\s+/i, '');
  return step ? step[0].toUpperCase() + step.slice(1) : step;
}

export function toTodayApprovalItem(approval: Data.TodayApproval, now: Date, pending: 'approve' | 'decline' | null = null): Card.TodayApprovalItem {
  const decision: Card.TodayApprovalDecisionState = approval.outcome === 'sending' ? 'sending'
    : approval.outcome === 'conflict' ? 'changed'
      : approval.outcome === 'unknown' ? 'unknown'
        : approval.outcome === 'failed' ? 'failed' : 'idle';
  const expiry = validDate(approval.expiresAt);
  return {
    id: approval.id,
    title: approval.title,
    subject: approval.title,
    summary: approval.kind === 'workflow' ? 'A workflow is waiting for your OK' : approval.conversationId ? 'Asked for in one of your chats' : 'Aura is waiting for your OK',
    expiresLabel: approval.expired ? null : todayExpiresLabel(approval.expiresAt, now),
    href: approval.href,
    canDecide: true,
    expired: approval.expired || approval.outcome === 'expired',
    expiredLabel: expiry ? `Expired at ${formatTodayTime(expiry)} · nothing was done` : null,
    review: { status: approval.review, steps: approval.consequence ? [reviewStep(approval.consequence)] : [], note: null },
    decision,
    pendingDecision: decision === 'sending' ? pending ?? 'approve' : null,
  };
}

const UPDATE_WORD: Readonly<Record<Data.TodayUpdateKind, string>> = { briefing: 'Briefing', reminder: 'Reminder', workflow: 'Workflow', research: 'Research', other: 'Update' };

export function toTodayUpdateItem(update: Data.TodayUpdate, now: Date): Card.TodayUpdateItem {
  const delivered = validDate(update.deliveredAt);
  const when = delivered ? (sameLocalDay(delivered, now) ? formatTodayTime(delivered) : todayDayTimeLabel(update.deliveredAt, now)) : null;
  return {
    id: update.id,
    title: update.title,
    meta: when ? `${UPDATE_WORD[update.kind]} · delivered ${when}` : UPDATE_WORD[update.kind],
    kind: update.kind === 'briefing' || update.kind === 'reminder' ? update.kind : 'other',
    href: update.href,
    markReadState: update.busy ? 'sending' : update.failed ? 'error' : 'idle',
  };
}

export const TODAY_MEMORY_SAVE_FAILED = "We couldn't save your choice. Nothing changed. Try again.";

export function toTodayMemoryItem(suggestion: Data.TodayMemorySuggestion): Card.TodayMemorySuggestion {
  return { id: suggestion.id, text: suggestion.text, sourceTitle: null, sourceHref: null, error: suggestion.failed ? TODAY_MEMORY_SAVE_FAILED : null };
}

function repeatsLabel(rule: string | null): string | null {
  const text = rule?.trim();
  if (!text) return null;
  return /^every\b/i.test(text) ? `Repeats ${text[0].toLowerCase()}${text.slice(1)}` : `Repeats: ${text}`;
}

export function toTodayReminderItem(row: Data.TodayReminder, now: Date, snoozeState: Card.TodayReminderItem['snoozeState'] = 'idle'): Card.TodayReminderItem {
  const due = validDate(row.dueAt);
  const time = due ? formatTodayTime(due) : null;
  const from = validDate(row.snoozedFrom);
  return {
    id: row.key,
    title: row.title,
    href: row.href,
    dueLabel: row.dueNow && time ? `Due now · was ${time}` : todayDayTimeLabel(row.dueAt, now),
    dueTimeLabel: time,
    dueNow: row.dueNow,
    repeatsLabel: repeatsLabel(row.rule),
    snoozedFromLabel: from ? formatTodayTime(from) : null,
    nextOccurrenceLabel: null,
    doneError: row.error === 'conflict' ? 'changed' : row.error === 'failed' ? 'failed' : null,
    snoozeState,
  };
}

export function toTodayRecentItems(view: Data.TodayPickUpView, now: Date): Card.TodayRecentItem[] {
  const chats = view.chats.map((chat): Card.TodayRecentItem => {
    const status: Card.TodayRecentItem['status'] = chat.tone === 'active' ? 'answering' : chat.tone === 'attention' ? 'needs-you' : chat.status === 'Stopped' ? 'stopped' : null;
    const when = todayRelativeLabel(chat.updatedAt, now);
    return { id: chat.id, kind: 'chat', title: chat.title, href: chat.href, detail: status ? when : `${chat.status.toLowerCase()} · ${when}`, status };
  });
  const research = view.research.map((item): Card.TodayRecentItem => ({
    id: item.id, kind: 'research', title: item.title, href: item.href, detail: item.status.toLowerCase(), status: null,
  }));
  return [...chats, ...research];
}

function timeZoneLabel(timeZone: string): string {
  if (!timeZone || timeZone === 'UTC' || timeZone === 'Etc/UTC') return 'UTC';
  const city = timeZone.split('/').pop()?.replaceAll('_', ' ');
  return city ? `${city} time` : timeZone;
}

function zonedTime(value: string | undefined, timeZone: string): string {
  const date = validDate(value);
  if (!date) return '';
  try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(date); } catch { return formatTodayTime(date); }
}

const calendarDay = (value: string | undefined): string => value ? dayMonth.format(new Date(`${value}T12:00:00Z`)) : '';

const RELATIONSHIP: Readonly<Record<DailyCalendarConflictProjection['relationship'], string>> = { same_interval: 'same time', overlaps: 'overlaps', contains: 'covers it', contained_by: 'during it' };

/** 'Thu 26 Nov · Berlin time'. */
export function todayScheduleDateLabel(schedule: Data.TodayScheduleView): string {
  const date = schedule.date ? weekdayDayMonth.format(new Date(`${schedule.date}T12:00:00Z`)).replace(',', '') : '';
  return [date, timeZoneLabel(schedule.timeZone)].filter(Boolean).join(' · ');
}

export function toTodayScheduleEvents(schedule: Data.TodayScheduleView): Card.TodayScheduleEvent[] {
  const all: DailyCalendarEventProjection[] = [...schedule.allDay, ...schedule.timed];
  const byKey = new Map(all.map((event) => [calendarEventIdentity(event.calendarId, event.id), event]));
  return all.map((event): Card.TodayScheduleEvent => {
    const conflict = calendarConflictsForEvent(event, schedule.conflicts)[0];
    const other = conflict ? byKey.get(calendarEventIdentity(conflict.other.calendarId, conflict.other.eventId)) : undefined;
    const otherZone = event.kind === 'timed' && Boolean(event.eventTimeZone) && event.eventTimeZone !== event.displayTimeZone;
    const multiDay = `${calendarDay(event.startDate)} – ${calendarDay(finalIncludedCalendarDate(event.endDateExclusive ?? ''))} · multi-day`;
    return {
      key: calendarEventIdentity(event.calendarId, event.id),
      kind: event.kind,
      title: event.title,
      timeLabel: event.kind === 'timed' ? zonedTime(event.startInstant, event.displayTimeZone || schedule.timeZone) : '',
      detail: event.kind === 'all_day' ? (event.spansMultipleDays ? multiDay : event.location ?? 'All day') : event.location,
      originalTimeLabel: otherZone ? `${zonedTime(event.startInstant, event.eventTimeZone)} ${timeZoneLabel(event.eventTimeZone)}` : null,
      overlapLabel: conflict ? `Overlaps with "${other?.title ?? 'another event'}" (${RELATIONSHIP[conflict.relationship]})` : null,
    };
  });
}

export function toTodayBriefing(view: Data.TodayBriefingView, now: Date): Card.TodayBriefing {
  switch (view.state) {
    case 'delivered': return { state: 'delivered', summary: view.summary ?? "Today's briefing is ready.", href: view.href };
    case 'failed': return { state: 'failed', reason: view.reason ?? "Today's briefing didn't arrive.", href: view.href };
    case 'running': return { state: 'scheduled', message: "Aura is writing today's briefing now.", href: view.settingsHref ?? view.href };
    case 'scheduled': {
      const when = view.nextDueAt ? todayDayTimeLabel(view.nextDueAt, now).replace(/^(Today|Tomorrow)/, (word) => word.toLowerCase()) : null;
      return { state: 'scheduled', message: when ? `Your next briefing arrives ${when}.` : 'Your briefing is set up. It arrives at its next scheduled time.', href: view.settingsHref ?? view.href };
    }
    default: return { state: 'none' };
  }
}

export function toTodayRunningItem(task: Data.TodayRunningTask): Card.TodayRunningItem {
  const state: Card.TodayRunningItem['state'] = task.status === 'queued' ? 'queued'
    : task.status === 'waiting' ? 'needs-you'
      : task.status === 'failed' || task.status === 'canceled' ? 'failed'
        : task.status === 'completed' ? 'done' : 'running';
  const progress = task.progress !== null && state === 'running' ? `${Math.round(task.progress * 100)}% done` : null;
  return {
    id: task.id,
    kind: task.href.startsWith('/research/') ? 'research' : 'task',
    title: task.title,
    href: task.href,
    state,
    progressLabel: progress ?? (state === 'running' ? task.detail : null),
    reason: state === 'failed' ? (task.status === 'canceled' ? 'It was stopped before it finished.' : task.detail ?? "It couldn't finish.") : null,
  };
}

/** One strip for the page: only reconnecting, paused and offline are drawn. */
export function toTodayLiveState(state: Data.TodayLiveState): Card.TodayLiveState {
  return state === 'reconnecting' || state === 'paused' || state === 'offline' ? state : 'connected';
}
