/**
 * Pure date helpers for the Reminders pages. Times render as 24-hour "16:00" and dates as
 * "Mon 30 Nov" (design boards W2Rem*), always in the device timezone unless one is given.
 */

const LOCALE = 'en-GB';
const DAY_MS = 86_400_000;

function fmt(value: Date, options: Intl.DateTimeFormatOptions, timeZone?: string): string {
  return new Intl.DateTimeFormat(LOCALE, { ...options, ...(timeZone ? { timeZone } : {}) }).format(value);
}

export function dayStart(value: Date): number {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

/** Whole calendar days from `now` to `value` (0 = today, 1 = tomorrow, -1 = yesterday). */
export function daysFrom(value: Date, now: Date): number {
  return Math.round((dayStart(value) - dayStart(now)) / DAY_MS);
}

/** "16:00" */
export function timeLabel(value: Date | string, timeZone?: string): string {
  return fmt(new Date(value), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, timeZone);
}

/** "Mon 30 Nov" */
export function dateLabel(value: Date | string): string {
  return fmt(new Date(value), { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "Thursday 26 Nov" */
export function longDayLabel(value: Date | string): string {
  return fmt(new Date(value), { weekday: 'long', day: 'numeric', month: 'short' });
}

/** "Mon 30 Nov, 10:00" */
export function dateTimeLabel(value: Date | string): string {
  return `${dateLabel(value)}, ${timeLabel(value)}`;
}

/** "17:00" today, "Fri 09:00" within a week, "Mon 14 Dec, 09:00" after that. Used in toasts. */
export function shortWhen(value: Date | string, now: Date = new Date()): string {
  const date = new Date(value);
  const days = daysFrom(date, now);
  if (days === 0) return timeLabel(date);
  if (days > 0 && days < 7) return `${fmt(date, { weekday: 'short' })} ${timeLabel(date)}`;
  return dateTimeLabel(date);
}

/** "3 hours ago", "5 minutes ago", "yesterday". */
export function relativePast(value: Date | string, now: Date = new Date()): string {
  const diff = now.getTime() - new Date(value).getTime();
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const minutes = Math.max(0, Math.round(diff / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  return rtf.format(-Math.round(hours / 24), 'day');
}

export function deviceTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** "Europe/Berlin" → "Berlin", "America/New_York" → "New York". */
export function timeZoneCity(timeZone: string): string {
  const last = timeZone.split('/').pop() ?? timeZone;
  return last.replace(/_/g, ' ');
}

export function isIanaTimeZone(value: string): boolean {
  if (!value) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); return true; } catch { return false; }
}

/** Every IANA timezone the browser knows, device zone first; falls back to a short list. */
export function timeZoneOptions(device = deviceTimeZone()): ReadonlyArray<string> {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  let zones: string[] = [];
  try { zones = intl.supportedValuesOf?.('timeZone') ?? []; } catch { zones = []; }
  if (zones.length === 0) zones = ['Europe/London', 'UTC'];
  return [device, ...zones.filter((zone) => zone !== device)];
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** "2026-11-27" in the device timezone. */
export function localDateValue(value: Date): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** "09:00" in the device timezone. */
export function localTimeValue(value: Date): string {
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * The instant a wall-clock date ("2026-11-27") and time ("09:00") means in `timeZone`,
 * or null when the input is incomplete or invalid.
 */
export function zonedDateTimeToUtc(date: string, time: string, timeZone: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t || !isIanaTimeZone(timeZone)) return null;
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  if (Number.isNaN(wall)) return null;
  let guess = wall - zoneOffsetMs(wall, timeZone);
  guess = wall - zoneOffsetMs(guess, timeZone);
  return new Date(guess);
}
