import { describe, expect, it } from 'vitest';
import {
  buildReminderItems,
  classifyConversationSourceState,
  classifyDailySourceState,
  isTerminalReminder,
  todayDateLabel,
  todayDayTimeLabel,
  todayEventsLeft,
  todayExpiresLabel,
  todayGreeting,
  todayRelativeLabel,
  todayScheduleDateLabel,
  todaySummaryLine,
  toTodayApprovalItem,
  toTodayBriefing,
  toTodayLiveState,
  toTodayMemoryItem,
  toTodayRecentItems,
  toTodayReminderItem,
  toTodayRunningItem,
  toTodayScheduleEvents,
  toTodayUpdateItem,
  TODAY_MEMORY_SAVE_FAILED,
} from './daily-action-aggregation';
import { calendarConflictForEvent, calendarConflictsForEvent, finalIncludedCalendarDate, invertCalendarConflictRelationship, type DailyCalendarConflictProjection } from './daily-calendar-agenda';
import type { TodayApproval, TodayReminder, TodayScheduleView } from './data/today-models';

const NOW = new Date(2026, 10, 26, 14, 0, 0);
const at = (hours: number, days = 0, minutes = 0): string => new Date(2026, 10, 26 + days, hours, minutes, 0).toISOString();

const approval = (overrides: Partial<TodayApproval> = {}): TodayApproval => ({
  id: 'a1', kind: 'workflow', title: 'Continue "Friday wrap-up"?', expiresAt: at(16), expired: false, version: 1, conversationId: null,
  href: '/approvals/a1', review: 'idle', consequence: null, outcome: 'idle', ...overrides,
});
const reminder = (overrides: Partial<TodayReminder> = {}): TodayReminder => ({
  key: 'r1', kind: 'reminder', reminderId: 'r1', seriesId: null, title: 'Call the plumber', dueAt: at(16), dueNow: false, repeating: false, rule: null,
  href: '/reminders/r1', snoozedFrom: null, busy: false, error: null, ...overrides,
});
const schedule = (overrides: Partial<TodayScheduleView> = {}): TodayScheduleView => ({
  status: 'ready', available: true, date: '2026-11-26', timeZone: 'Europe/Berlin', allDay: [], timed: [], conflicts: [], notice: null, ...overrides,
});

describe('Today page copy', () => {
  it('greets by the time of day and names the date', () => {
    expect(todayGreeting(new Date(2026, 10, 26, 8))).toBe('Good morning');
    expect(todayGreeting(NOW)).toBe('Good afternoon');
    expect(todayGreeting(new Date(2026, 10, 26, 20))).toBe('Good evening');
    expect(todayDateLabel(NOW)).toBe('Thursday 26 November');
  });

  it('counts approvals plus memory suggestions in the summary line', () => {
    expect(todaySummaryLine(2, 1, 3)).toBe('3 things need you (2 approvals and 1 memory suggestion), 3 events left today.');
    expect(todaySummaryLine(1, 0, null)).toBe('1 approval needs you.');
    expect(todaySummaryLine(0, 2, 0)).toBe('2 memory suggestions need you.');
    expect(todaySummaryLine(0, 0, null)).toBe('Nothing needs you today.');
    expect(todaySummaryLine(0, 0, 1)).toBe('Nothing needs you. 1 event left today.');
  });

  it('counts only timed events that have not ended', () => {
    const event = (id: string, endHour: number) => ({ kind: 'timed' as const, id, calendarId: 'c', title: id, location: null, availability: 'busy' as const, startInstant: at(endHour - 1), endInstant: at(endHour), eventTimeZone: 'Europe/Berlin', displayTimeZone: 'Europe/Berlin', spansMultipleDays: false });
    expect(todayEventsLeft(schedule({ timed: [event('a', 10), event('b', 16), event('c', 19)] }), NOW)).toBe(2);
    expect(todayEventsLeft(schedule({ status: 'disconnected' }), NOW)).toBeNull();
  });

  it('formats times in plain words', () => {
    expect(todayDayTimeLabel(at(16), NOW)).toBe('Today 16:00');
    expect(todayDayTimeLabel(at(9, 1), NOW)).toBe('Tomorrow 09:00');
    expect(todayDayTimeLabel(at(9, 2), NOW)).toBe('Sat 28 Nov, 09:00');
    expect(todayRelativeLabel(at(12), NOW)).toBe('2 hours ago');
    expect(todayRelativeLabel(at(13, 0, 55), NOW)).toBe('5 minutes ago');
    expect(todayRelativeLabel(at(12, -1), NOW)).toBe('yesterday');
    expect(todayExpiresLabel(at(16), NOW)).toBe('expires in 2 hours');
    expect(todayExpiresLabel(at(13), NOW)).toBeNull();
  });
});

describe('Today view mapping', () => {
  it('maps approvals, including the review step and decision states', () => {
    const item = toTodayApprovalItem(approval({ review: 'ready', consequence: 'If you approve, Aura will continue Friday wrap-up from step 3.' }), NOW);
    expect(item.review).toEqual({ status: 'ready', steps: ['Continue Friday wrap-up from step 3.'], note: null });
    expect(item.summary).toBe('A workflow is waiting for your OK');
    expect(item.expiresLabel).toBe('expires in 2 hours');
    expect(item.canDecide).toBe(true);
    expect(toTodayApprovalItem(approval({ outcome: 'conflict' }), NOW).decision).toBe('changed');
    expect(toTodayApprovalItem(approval({ outcome: 'unknown' }), NOW).decision).toBe('unknown');
    const sending = toTodayApprovalItem(approval({ outcome: 'sending' }), NOW, 'decline');
    expect([sending.decision, sending.pendingDecision]).toEqual(['sending', 'decline']);
    const expired = toTodayApprovalItem(approval({ expired: true, outcome: 'expired', expiresAt: at(13) }), NOW);
    expect(expired.expired).toBe(true);
    expect(expired.expiredLabel).toBe('Expired at 13:00 · nothing was done');
  });

  it('maps updates and memory suggestions', () => {
    const update = toTodayUpdateItem({ id: 'n1', kind: 'briefing', title: 'Your briefing is ready', deliveredAt: at(7, 0, 30), version: 1, href: '/notifications/n1', busy: true, failed: false }, NOW);
    expect(update).toMatchObject({ meta: 'Briefing · delivered 07:30', kind: 'briefing', markReadState: 'sending' });
    expect(toTodayUpdateItem({ id: 'n2', kind: 'workflow', title: 'A workflow finished', deliveredAt: at(9), version: 1, href: '/notifications/n2', busy: false, failed: true }, NOW)).toMatchObject({ kind: 'other', markReadState: 'error' });
    expect(toTodayMemoryItem({ id: 'm', text: 'Prefers short answers', version: 1, createdAt: at(9), busy: false, failed: true }).error).toBe(TODAY_MEMORY_SAVE_FAILED);
  });

  it('maps reminder rows, due now, repeats, snoozes and errors', () => {
    expect(toTodayReminderItem(reminder(), NOW)).toMatchObject({ id: 'r1', dueLabel: 'Today 16:00', dueTimeLabel: '16:00', doneError: null, snoozeState: 'idle' });
    expect(toTodayReminderItem(reminder({ dueNow: true, dueAt: at(9) }), NOW).dueLabel).toBe('Due now · was 09:00');
    expect(toTodayReminderItem(reminder({ rule: 'Every Thursday at 19:00' }), NOW).repeatsLabel).toBe('Repeats every Thursday at 19:00');
    expect(toTodayReminderItem(reminder({ snoozedFrom: at(16), dueAt: at(20) }), NOW, 'error')).toMatchObject({ snoozedFromLabel: '16:00', snoozeState: 'error' });
    expect(toTodayReminderItem(reminder({ error: 'conflict' }), NOW).doneError).toBe('changed');
  });

  it('maps recent chats and research with status in words', () => {
    const items = toTodayRecentItems({
      chats: [
        { id: 'c1', title: 'Energy contract comparison', status: 'Ready to continue', tone: 'neutral', updatedAt: Date.parse(at(12)), pinned: false, href: '/conversation/c1' },
        { id: 'c2', title: 'Plan for the garden shed', status: 'Answering', tone: 'active', updatedAt: NOW.getTime() - 30_000, pinned: true, href: '/conversation/c2' },
      ],
      research: [{ id: 'r1', title: 'Heat pumps vs gas boilers', status: 'Report ready', tone: 'neutral', updatedAt: at(10), href: '/research/r1' }],
    }, NOW);
    expect(items.map((item) => [item.kind, item.detail, item.status])).toEqual([
      ['chat', 'ready to continue · 2 hours ago', null],
      ['chat', 'just now', 'answering'],
      ['research', 'report ready', null],
    ]);
  });

  it('maps the schedule with time zone, overlaps and multi-day events', () => {
    const view = schedule({
      allDay: [{ kind: 'all_day', id: 'x', calendarId: 'home', title: 'Holiday', location: null, availability: 'free', startDate: '2026-11-24', endDateExclusive: '2026-11-30', eventTimeZone: 'Europe/Berlin', displayTimeZone: 'Europe/Berlin', spansMultipleDays: true }],
      timed: [
        { kind: 'timed', id: 'a', calendarId: 'work', title: 'Dentist', location: null, availability: 'busy', startInstant: '2026-11-26T14:30:00Z', endInstant: '2026-11-26T15:00:00Z', eventTimeZone: 'Europe/Berlin', displayTimeZone: 'Europe/Berlin', spansMultipleDays: false },
        { kind: 'timed', id: 'b', calendarId: 'work', title: 'Team call', location: 'Video call', availability: 'busy', startInstant: '2026-11-26T14:30:00Z', endInstant: '2026-11-26T15:00:00Z', eventTimeZone: 'America/New_York', displayTimeZone: 'Europe/Berlin', spansMultipleDays: false },
      ],
      conflicts: [{ left: { calendarId: 'work', eventId: 'a' }, right: { calendarId: 'work', eventId: 'b' }, relationship: 'same_interval', overlapStart: '2026-11-26T14:30:00Z', overlapEnd: '2026-11-26T15:00:00Z' }],
    });
    expect(todayScheduleDateLabel(view)).toBe('Thu 26 Nov · Berlin time');
    const events = toTodayScheduleEvents(view);
    expect(events[0]).toMatchObject({ kind: 'all_day', detail: '24 Nov – 29 Nov · multi-day' });
    expect(events[1]).toMatchObject({ timeLabel: '15:30', overlapLabel: 'Overlaps with "Team call" (same time)', originalTimeLabel: null });
    expect(events[2]).toMatchObject({ detail: 'Video call', originalTimeLabel: '09:30 New York time' });
  });

  it('maps briefing, running tasks and the live strip', () => {
    const base = { scheduleId: 's', scheduleName: 'Morning', occurrenceId: 'o', summary: null, deliveredAt: null, nextDueAt: null, reason: null, href: '/briefings/s/occurrences/o', settingsHref: '/briefings/s' };
    expect(toTodayBriefing({ ...base, state: 'not-set-up', settingsHref: null }, NOW)).toEqual({ state: 'none' });
    expect(toTodayBriefing({ ...base, state: 'delivered', summary: '3 meetings, 2 reminders.' }, NOW)).toEqual({ state: 'delivered', summary: '3 meetings, 2 reminders.', href: base.href });
    expect(toTodayBriefing({ ...base, state: 'scheduled', nextDueAt: at(7, 1, 30) }, NOW)).toMatchObject({ state: 'scheduled', message: 'Your next briefing arrives tomorrow 07:30.', href: '/briefings/s' });
    expect(toTodayBriefing({ ...base, state: 'failed', reason: 'The calendar was unavailable.' }, NOW)).toMatchObject({ state: 'failed', reason: 'The calendar was unavailable.' });

    const task = { id: 't', title: 'Web research', detail: 'Reading sources', status: 'running' as const, statusLabel: 'Running', tone: 'active' as const, progress: 0.6, href: '/research/r1', updatedAt: at(13) };
    expect(toTodayRunningItem(task)).toMatchObject({ kind: 'research', state: 'running', progressLabel: '60% done' });
    expect(toTodayRunningItem({ ...task, status: 'waiting', href: '/tasks/t' })).toMatchObject({ kind: 'task', state: 'needs-you' });
    expect(toTodayRunningItem({ ...task, status: 'canceled' })).toMatchObject({ state: 'failed', reason: 'It was stopped before it finished.' });

    expect(toTodayLiveState('live')).toBe('connected');
    expect(toTodayLiveState('connecting')).toBe('connected');
    expect(toTodayLiveState('paused')).toBe('paused');
    expect(toTodayLiveState('offline')).toBe('offline');
  });
});

describe('Today aggregation helpers kept for the data service', () => {
  it('excludes terminal and duplicate series reminders', () => {
    const today = new Date();
    const due = { id: 'due', content: 'Due item', dueAt: new Date(today.getTime() - 10_000).toISOString(), status: 'fired', version: 1, createdAt: today.toISOString(), updatedAt: today.toISOString(), firedAt: today.toISOString(), completedAt: null, canceledAt: null } as never;
    const terminal = { ...(due as object), id: 'done', status: 'completed' } as never;
    const series = { id: 'series', content: 'Series item', status: 'active', nextReminderId: 'due', nextOccurrence: new Date(today.getTime() + 86_400_000).toISOString(), readableRule: 'Every day' } as never;
    const boundary = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999).getTime();
    expect(buildReminderItems([due, terminal], [series], boundary, false, new Set(['due']))).toHaveLength(0);
    expect(isTerminalReminder(terminal)).toBe(true);
  });

  it('classifies source states', () => {
    expect(classifyDailySourceState({ loading: true, errorStatus: 403, notice: 'Forbidden', hasData: false, loaded: false })).toBe('auth');
    expect(classifyDailySourceState({ loading: false, errorStatus: 503, notice: null, hasData: true, loaded: true })).toBe('stale');
    expect(classifyConversationSourceState('unauthenticated', false)).toBe('auth');
  });

  it('matches calendar conflicts by calendar and event id', () => {
    const conflicts: DailyCalendarConflictProjection[] = [{ left: { calendarId: 'work', eventId: 'outer' }, right: { calendarId: 'work', eventId: 'inner' }, relationship: 'contains', overlapStart: '2026-10-27T09:00:00Z', overlapEnd: '2026-10-27T10:00:00Z' }];
    expect(calendarConflictForEvent({ calendarId: 'home', id: 'outer' }, conflicts)).toBeNull();
    expect(calendarConflictForEvent({ calendarId: 'work', id: 'inner' }, conflicts)?.relationship).toBe('contained_by');
    expect(calendarConflictsForEvent({ calendarId: 'work', id: 'outer' }, conflicts)).toHaveLength(1);
    expect(invertCalendarConflictRelationship('contained_by')).toBe('contains');
    expect(finalIncludedCalendarDate('2026-10-29')).toBe('2026-10-28');
  });
});
