import type { RunLogEvent } from '@aura/observatory-api-client';
import type { AuraIconName } from '@aura/shared/ui';
import { durationAriaLabel, formatDurationMs } from '../../observatory-models';
import type { ContinuationSummary } from './run-inspector.utils';
import { spanLineageLabel } from './run-inspector.utils';
import type { RunProjection, Span } from './run-records';
import { offsetLabel, stepStateWord } from './run-wording';

/** "12 records, 1 partly recorded" for Details › Recorded. */
export function recordedLabel(run: RunProjection): string {
  const steps = run.inspection?.steps ?? [];
  const spans = run.trace?.spans ?? [];
  const observations = run.detail?.observations ?? [];
  const total = steps.length || spans.length + observations.length;
  if (!total) return 'Nothing recorded';
  const partial = steps.length ? steps.filter((step) => step.partial).length : spans.filter((span) => span.partial).length;
  const base = `${total.toLocaleString('en-US')} ${total === 1 ? 'record' : 'records'}`;
  return partial ? `${base}, ${partial} partly recorded` : base;
}

export function logLevelWord(level: RunLogEvent['level']): string {
  return level === 'error' ? 'Error' : level === 'warning' ? 'Warning' : 'Info';
}

export function logLevelIcon(level: RunLogEvent['level']): AuraIconName {
  return level === 'error' ? 'circle-x' : level === 'warning' ? 'triangle-alert' : 'info';
}

/** One plain line per log event: what it measured and how it went. */
export function logEventValue(event: Pick<RunLogEvent, 'measurement' | 'outcome'>): string {
  const { name, value, unit } = event.measurement;
  const amount = unit === 'milliseconds' ? formatDurationMs(value) : `${value}${unit ? ` ${unit}` : ''}`;
  return `${name.replaceAll('_', ' ')} ${amount} · ${stepStateWord(event.outcome)}`;
}

/** "Showing the first 200 of 1,204 events." when the log was cut by its limit. */
export function logPartialNote(shown: number, total: number): string {
  return `Showing the first ${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} events.`;
}

/** "10:42:38 to 10:42:41" (local clock) or the old ISO window for a partial page. */
export function formatContinuationRange(summary: ContinuationSummary): string {
  if (!summary.startedAt || !summary.endedAt) return 'Time range unavailable';
  const start = clock(summary.startedAt);
  const end = clock(summary.endedAt);
  const prefix = summary.partial ? 'Loaded window: ' : '';
  return start === end ? `${prefix}${start}` : `${prefix}${start} to ${end}`;
}

export function continuationCountLabel(summary: ContinuationSummary): string {
  const count = summary.count.toLocaleString('en-US');
  return summary.partial ? `${count}+ loaded records` : `${count} ${summary.count === 1 ? 'record' : 'records'}`;
}

/** "12 records · all records shown" / "12 records · 8 of 12 shown". */
export function phaseLimitLabel(total: number, visible: number): string {
  const base = `${total.toLocaleString('en-US')} ${total === 1 ? 'record' : 'records'}`;
  return total === visible ? `${base} · all records shown` : `${base} · ${visible} of ${total} shown`;
}

export function spanAriaLabel(span: Span, runStartedAt: string): string {
  return `${span.operation}; level ${span.depth + 1}; ${spanLineageLabel(span.parentSpanId)}; starts ${offsetLabel(span.startedAt, runStartedAt)}; ${durationAriaLabel(span.durationMs)}; ${stepStateWord(span.outcome)}`;
}

/** HH:mm:ss.SSS in local time. */
export function preciseClock(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'time unknown';
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
}

function clock(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'time unknown';
  return at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
