import type { RecurrenceInput } from './reminder-models';
import { dateLabel } from './reminder-format';

/** Repeat choices in the composer (REM-04). Weekdays are ISO numbers: 1 = Monday … 7 = Sunday. */
export type RepeatKind = 'none' | 'daily' | 'weekday' | 'weekly' | 'monthly';
export type RepeatEndMode = 'never' | 'date' | 'count';
export type RepeatField = 'interval' | 'weekdays' | 'monthDay' | 'endDate' | 'endCount';

export interface RepeatDraft {
  readonly kind: RepeatKind;
  readonly interval: number | null;
  readonly weekdays: ReadonlyArray<number>;
  readonly monthDay: number | null;
  readonly endMode: RepeatEndMode;
  readonly endDate: string;
  readonly endCount: number | null;
}

export interface RepeatProblem {
  readonly field: RepeatField;
  readonly message: string;
}

export const REPEAT_OPTIONS: ReadonlyArray<{ readonly value: RepeatKind; readonly label: string }> = [
  { value: 'none', label: "Doesn't repeat" },
  { value: 'daily', label: 'Every day' },
  { value: 'weekday', label: 'On certain weekdays' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
];

export const WEEKDAYS: ReadonlyArray<{ readonly value: number; readonly short: string; readonly name: string }> = [
  { value: 1, short: 'Mo', name: 'Monday' }, { value: 2, short: 'Tu', name: 'Tuesday' }, { value: 3, short: 'We', name: 'Wednesday' },
  { value: 4, short: 'Th', name: 'Thursday' }, { value: 5, short: 'Fr', name: 'Friday' }, { value: 6, short: 'Sa', name: 'Saturday' },
  { value: 7, short: 'Su', name: 'Sunday' },
];

/** ISO weekday (1 = Monday) of a "YYYY-MM-DD" date, or null. */
export function isoWeekday(date: string): number | null {
  const parsed = new Date(`${date}T00:00`);
  return Number.isNaN(parsed.getTime()) ? null : ((parsed.getDay() + 6) % 7) + 1;
}

export function defaultRepeat(date: string): RepeatDraft {
  const day = isoWeekday(date);
  const monthDay = Number(date.slice(8, 10)) || 1;
  return { kind: 'none', interval: 1, weekdays: day ? [day] : [1], monthDay, endMode: 'never', endDate: '', endCount: 10 };
}

function usesInterval(kind: RepeatKind): boolean { return kind === 'daily' || kind === 'weekly' || kind === 'monthly'; }
function usesWeekdays(kind: RepeatKind): boolean { return kind === 'weekday' || kind === 'weekly'; }

/** First problem with the repeat fields, checked top to bottom; null when it can be saved. */
export function validateRepeat(draft: RepeatDraft, startDate: string): RepeatProblem | null {
  if (draft.kind === 'none') return null;
  if (usesInterval(draft.kind) && (draft.interval === null || !Number.isInteger(draft.interval) || draft.interval < 1 || draft.interval > 365)) return { field: 'interval', message: 'Use a number from 1 to 365.' };
  if (usesWeekdays(draft.kind) && draft.weekdays.length === 0) return { field: 'weekdays', message: 'Pick at least one day.' };
  if (draft.kind === 'monthly' && (draft.monthDay === null || !Number.isInteger(draft.monthDay) || draft.monthDay < 1 || draft.monthDay > 31)) return { field: 'monthDay', message: 'Pick a day from 1 to 31.' };
  if (draft.endMode === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.endDate)) return { field: 'endDate', message: 'Pick an end date.' };
    if (startDate && draft.endDate < startDate) return { field: 'endDate', message: `The end date is before the first reminder (${dateLabel(`${startDate}T00:00`)}).` };
  }
  if (draft.endMode === 'count' && (draft.endCount === null || !Number.isInteger(draft.endCount) || draft.endCount < 1)) return { field: 'endCount', message: 'Enter 1 or more times.' };
  return null;
}

/** Transport shape for createReminderSeries. `localStart` is "YYYY-MM-DDTHH:mm" in `timeZone`. */
export function toRecurrenceInput(draft: RepeatDraft, localStart: string, timeZone: string): RecurrenceInput {
  const kind = draft.kind === 'none' ? 'daily' : draft.kind;
  return {
    frequency: kind === 'weekday' ? 'selected_weekday' : kind,
    interval: usesInterval(kind) ? (draft.interval ?? 1) : 1,
    weekdays: usesWeekdays(kind) ? [...draft.weekdays].sort((a, b) => a - b) : [],
    monthDay: kind === 'monthly' ? draft.monthDay : null,
    localStart,
    timeZone,
    count: draft.endMode === 'count' ? draft.endCount : null,
    endDate: draft.endMode === 'date' ? draft.endDate : null,
  };
}

function list(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function ordinal(value: number): string {
  const rem100 = value % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${value}th`;
  return `${value}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[value % 10] ?? 'th'}`;
}

function every(interval: number, unit: string): string {
  return interval <= 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`;
}

/** Plain-language line under the repeat fields: "Every 2 weeks on Saturday at 10:00, starting Sat 28 Nov. Ends after 10 times." */
export function repeatSummary(draft: RepeatDraft, startDate: string, time: string): string {
  if (draft.kind === 'none' || !startDate || !time) return '';
  const interval = draft.interval ?? 1;
  const days = WEEKDAYS.filter((day) => draft.weekdays.includes(day.value)).map((day) => day.name);
  const rule =
    draft.kind === 'daily' ? every(interval, 'day')
    : draft.kind === 'weekday' ? (days.length ? `Every ${list(days)}` : 'On certain weekdays')
    : draft.kind === 'weekly' ? `${every(interval, 'week')}${days.length ? ` on ${list(days)}` : ''}`
    : `${every(interval, 'month')} on the ${ordinal(draft.monthDay ?? 1)}`;
  const ends =
    draft.endMode === 'count' && draft.endCount ? ` Ends after ${draft.endCount} ${draft.endCount === 1 ? 'time' : 'times'}.`
    : draft.endMode === 'date' && draft.endDate ? ` Ends on ${dateLabel(`${draft.endDate}T00:00`)}.`
    : '';
  return `${rule} at ${time}, starting ${dateLabel(`${startDate}T00:00`)}.${ends}`;
}

/** Unit word after "Every [n]" in the composer ("weeks", "month"). */
export function intervalUnit(kind: RepeatKind, interval: number | null): string {
  const unit = kind === 'daily' ? 'day' : kind === 'weekly' ? 'week' : 'month';
  return (interval ?? 1) === 1 ? unit : `${unit}s`;
}
