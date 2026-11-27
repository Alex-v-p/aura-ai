import '@angular/compiler';
import type { Reminder } from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import { agendaCount, buildAgenda, lastAgendaDate } from './reminder-agenda';
import { bannerKind } from './reminder-page-banner.component';
import { shortWhen, timeZoneCity, zonedDateTimeToUtc } from './reminder-format';
import { historyLine } from './reminder-history.component';
import type { ReminderSeries } from './reminder-models';
import { defaultRepeat, repeatSummary, toRecurrenceInput, validateRepeat, type RepeatDraft } from './reminder-recurrence';
import { snoozeOptions } from './reminder-snooze';
import { exampleReminder } from './reminder-upcoming.component';

const at = (y: number, m: number, d: number, h = 0, min = 0): Date => new Date(y, m - 1, d, h, min, 0, 0);
function reminder(id: string, dueAt: Date, overrides: Partial<Reminder> = {}): Reminder {
  return { id, content: `Reminder ${id}`, dueAt: dueAt.toISOString(), status: 'scheduled', version: 1, createdAt: dueAt.toISOString(), updatedAt: dueAt.toISOString(), firedAt: null, completedAt: null, canceledAt: null, ...overrides };
}
function series(id: string, overrides: Partial<ReminderSeries> = {}): ReminderSeries {
  return { id, content: `Series ${id}`, status: 'active', version: 1, readableRule: 'Every Thursday', nextOccurrence: null, nextReminderId: null, ...overrides } as unknown as ReminderSeries;
}

describe('snoozeOptions', () => {
  it('offers In 1 hour, Tonight 20:00, Tomorrow morning 09:00 and a custom picker', () => {
    const now = at(2026, 11, 26, 16, 0);
    const options = snoozeOptions(now);
    expect(options.map((option) => option.id)).toEqual(['hour', 'tonight', 'tomorrow', 'custom']);
    expect(options[0].at).toEqual(at(2026, 11, 26, 17, 0));
    expect(options[0].hint).toBe('17:00');
    expect(options[1].at).toEqual(at(2026, 11, 26, 20, 0));
    expect(options[1].hint).toBe('20:00');
    expect(options[2].at).toEqual(at(2026, 11, 27, 9, 0));
    expect(options[2].hint).toBe('Fri 09:00');
    expect(options[3]).toMatchObject({ label: 'Pick a date and time…', at: null });
  });

  it('hides Tonight once 20:00 has passed', () => {
    expect(snoozeOptions(at(2026, 11, 26, 19, 59)).map((option) => option.id)).toContain('tonight');
    expect(snoozeOptions(at(2026, 11, 26, 20, 0)).map((option) => option.id)).toEqual(['hour', 'tomorrow', 'custom']);
    expect(snoozeOptions(at(2026, 11, 26, 21, 30)).find((option) => option.id === 'tonight')).toBeUndefined();
  });

  it('drops seconds from In 1 hour', () => {
    expect(snoozeOptions(new Date(2026, 10, 26, 9, 15, 42, 500))[0].at).toEqual(at(2026, 11, 26, 10, 15));
  });
});

describe('buildAgenda', () => {
  const now = at(2026, 11, 26, 14, 0);

  it('groups one-off and repeating rows into Today / Tomorrow / Next week / Later / Paused', () => {
    const groups = buildAgenda([
      reminder('late', at(2026, 11, 26, 11), { status: 'fired' }),
      reminder('later', at(2026, 12, 14, 9)),
      reminder('tomorrow', at(2026, 11, 27, 9)),
      reminder('week', at(2026, 11, 30, 10)),
      reminder('series-next', at(2026, 11, 26, 19)),
    ], [
      series('s1', { nextOccurrence: at(2026, 11, 26, 19).toISOString(), nextReminderId: 'series-next' }),
      series('s2', { status: 'paused', nextOccurrence: null }),
      series('s3', { status: 'canceled', nextOccurrence: at(2026, 11, 28).toISOString() }),
    ], now);

    expect(groups.map((group) => group.key)).toEqual(['today', 'tomorrow', 'week', 'later', 'paused']);
    expect(groups[0].label).toBe('Today · Thursday 26 Nov');
    expect(groups[1].label).toBe('Tomorrow · Friday 27 Nov');
    expect(groups[0].items.map((item) => (item.kind === 'series' ? item.series.id : item.reminder.id))).toEqual(['late', 's1']);
    expect(agendaCount(groups)).toBe(6);
    expect(lastAgendaDate(groups)).toBe(at(2026, 12, 14, 9).toISOString());
  });

  it('drops empty groups', () => {
    expect(buildAgenda([], [], now)).toEqual([]);
  });
});

describe('repeat options', () => {
  const weekly: RepeatDraft = { ...defaultRepeat('2026-11-28'), kind: 'weekly', interval: 2, weekdays: [6], endMode: 'count', endCount: 10 };

  it('writes the plain-language summary line', () => {
    expect(repeatSummary(weekly, '2026-11-28', '10:00')).toBe('Every 2 weeks on Saturday at 10:00, starting Sat 28 Nov. Ends after 10 times.');
    expect(repeatSummary({ ...weekly, kind: 'monthly', interval: 1, monthDay: 15, endMode: 'never' }, '2026-12-15', '09:00')).toBe('Every month on the 15th at 09:00, starting Tue 15 Dec.');
    expect(repeatSummary({ ...weekly, kind: 'weekday', weekdays: [1, 3, 5], endMode: 'date', endDate: '2027-04-30' }, '2026-11-30', '08:00')).toBe('Every Monday, Wednesday and Friday at 08:00, starting Mon 30 Nov. Ends on Fri 30 Apr.');
    expect(repeatSummary({ ...weekly, kind: 'none' }, '2026-11-28', '10:00')).toBe('');
  });

  it('validates every N, days, end date and times', () => {
    expect(validateRepeat({ ...weekly, interval: 0 }, '2026-11-28')).toEqual({ field: 'interval', message: 'Use a number from 1 to 365.' });
    expect(validateRepeat({ ...weekly, interval: 366 }, '2026-11-28')?.field).toBe('interval');
    expect(validateRepeat({ ...weekly, weekdays: [] }, '2026-11-28')).toEqual({ field: 'weekdays', message: 'Pick at least one day.' });
    expect(validateRepeat({ ...weekly, endMode: 'date', endDate: '2026-11-20' }, '2026-11-28')).toEqual({ field: 'endDate', message: 'The end date is before the first reminder (Sat 28 Nov).' });
    expect(validateRepeat({ ...weekly, endCount: 0 }, '2026-11-28')).toEqual({ field: 'endCount', message: 'Enter 1 or more times.' });
    expect(validateRepeat({ ...weekly, kind: 'none', interval: 0 }, '2026-11-28')).toBeNull();
    expect(validateRepeat(weekly, '2026-11-28')).toBeNull();
  });

  it('maps the draft to the transport recurrence', () => {
    expect(toRecurrenceInput(weekly, '2026-11-28T10:00', 'Europe/Berlin')).toEqual({ frequency: 'weekly', interval: 2, weekdays: [6], monthDay: null, localStart: '2026-11-28T10:00', timeZone: 'Europe/Berlin', count: 10, endDate: null });
    expect(toRecurrenceInput({ ...weekly, kind: 'weekday', weekdays: [5, 1] }, '2026-11-30T08:00', 'UTC')).toMatchObject({ frequency: 'selected_weekday', interval: 1, weekdays: [1, 5] });
  });
});

describe('formatting', () => {
  it('turns a wall-clock time in another timezone into the right instant', () => {
    expect(zonedDateTimeToUtc('2026-11-27', '09:00', 'Europe/Berlin')?.toISOString()).toBe('2026-11-27T08:00:00.000Z');
    expect(zonedDateTimeToUtc('2026-07-01', '09:00', 'Europe/Berlin')?.toISOString()).toBe('2026-07-01T07:00:00.000Z');
    expect(zonedDateTimeToUtc('2026-11-27', '09:00', 'UTC')?.toISOString()).toBe('2026-11-27T09:00:00.000Z');
    expect(zonedDateTimeToUtc('2026-11-27', '', 'UTC')).toBeNull();
    expect(zonedDateTimeToUtc('2026-11-27', '09:00', 'Not/AZone')).toBeNull();
  });

  it('uses short toast times and city names', () => {
    const now = at(2026, 11, 26, 16, 0);
    expect(shortWhen(at(2026, 11, 26, 17, 0), now)).toBe('17:00');
    expect(shortWhen(at(2026, 11, 27, 9, 0), now)).toBe('Fri 09:00');
    expect(shortWhen(at(2026, 12, 14, 9, 0), now)).toBe('Mon 14 Dec, 09:00');
    expect(timeZoneCity('America/New_York')).toBe('New York');
  });

  it('describes History rows', () => {
    const done = reminder('d', at(2026, 11, 25, 17, 30), { status: 'completed', completedAt: at(2026, 11, 25, 17, 40).toISOString() });
    const deleted = reminder('x', at(2026, 11, 24, 10, 0), { status: 'canceled', canceledAt: at(2026, 11, 24, 9, 12).toISOString() });
    expect(historyLine(done)).toBe('Done Wed 25 Nov, 17:40 · was due 17:30');
    expect(historyLine(deleted)).toBe('Deleted Tue 24 Nov, 09:12 · was due 10:00');
  });

  it('fills the empty-state example with next Friday at 09:00', () => {
    expect(exampleReminder(at(2026, 11, 26, 14))).toEqual({ content: 'Call the landlord', at: at(2026, 11, 27, 9) });
    expect(exampleReminder(at(2026, 11, 27, 14)).at).toEqual(at(2026, 12, 4, 9));
  });
});

describe('page banner', () => {
  it('picks one banner per state', () => {
    expect(bannerKind(401, 'x', true)).toBe('signed-out');
    expect(bannerKind(403, null, true)).toBe('no-permission');
    expect(bannerKind(null, null, true)).toBeNull();
    expect(bannerKind(404, null, true)).toBeNull();
    expect(bannerKind(503, 'Reminders are temporarily unavailable.', true)).toBe('unavailable');
    expect(bannerKind(null, 'down', false)).toBe('unavailable');
    expect(bannerKind(0, 'down', true)).toBe('unavailable');
    expect(bannerKind(409, 'changed', true)).toBe('notice');
  });
});
