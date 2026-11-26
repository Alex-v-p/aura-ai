/**
 * Plain-language formatting shared by every Observatory page (UI7 foundation).
 * Durations keep using `formatDurationMs` / `durationAriaLabel` from `observatory-models`.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "4 min ago", "2 h ago", "3 days ago"; future or invalid times read "just now". */
export function formatRelativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'never';
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return 'never';
  const age = Math.max(0, now - at);
  if (age < MINUTE) return 'just now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)} min ago`;
  if (age < DAY) return `${Math.floor(age / HOUR)} h ago`;
  const days = Math.floor(age / DAY);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** Local clock time ("14:05") for today, otherwise a short date and time ("26 Nov, 14:05"). */
export function formatClockTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'Unknown time';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'Unknown time';
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now);
  const sameDay = at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();
  if (sameDay) return time;
  return `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

/** Grouped integer ("12,480"); null reads as an em dash. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('en-GB');
}

/** Compact count ("1.2k", "3.4M") for tiles and chart labels. */
export function formatCompactCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/** Ratio 0…1 as a whole percent ("94%"); null reads as an em dash. */
export function formatPercent(ratio: number | null | undefined, fractionDigits = 0): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(fractionDigits)}%`;
}

/** Money estimate ("€0.42", "less than €0.01"); null reads "Not tracked yet". */
export function formatCost(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not tracked yet';
  if (value > 0 && value < 0.01) return `less than ${new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(0.01)}`;
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
}

/** "1 failed answer" / "3 failed answers". */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatCount(count)} ${count === 1 ? singular : pluralForm}`;
}

/** Minutes east of UTC for the browser, the `utc_offset_minutes` query value. */
export function browserUtcOffsetMinutes(at: Date = new Date()): number {
  return -at.getTimezoneOffset();
}
