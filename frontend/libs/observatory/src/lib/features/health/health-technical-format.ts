import type { HealthHistoryPage, SelfMonitoringSnapshot } from '../../observatory-models';
import type { ObsBarDatum } from '../../ui/charts/obs-bar-chart.component';
import { formatClockTime } from '../../ui/obs-format';

/**
 * Wording for "Show technical details" (OBS-H-19/20): the Observatory's own self-monitoring
 * snapshot and its recent history. Ported from the old Overview page.
 */

export type SelfMonitoringState = 'healthy' | 'delayed' | 'partial' | 'degraded' | 'unavailable';
export type StateTone = 'success' | 'warning' | 'danger' | 'neutral';

const STATE_LABEL: Record<SelfMonitoringState, string> = {
  healthy: 'Healthy',
  delayed: 'Delayed',
  partial: 'Partial',
  degraded: 'Degraded',
  unavailable: 'Unavailable',
};

const STATE_MESSAGE: Record<SelfMonitoringState, string> = {
  healthy: 'Data is arriving and the worker is reporting normally.',
  delayed: 'Data is arriving, but it is running late or piling up.',
  partial: 'Some health measurements are missing; the numbers below show what we have.',
  degraded: 'One or more health measurements are outside the normal range.',
  unavailable: 'No current health snapshot is available.',
};

export function stateLabel(state: SelfMonitoringState): string { return STATE_LABEL[state] ?? 'Unknown'; }
export function stateMessage(state: SelfMonitoringState): string { return STATE_MESSAGE[state] ?? STATE_MESSAGE.unavailable; }
export function stateTone(state: SelfMonitoringState): StateTone {
  if (state === 'healthy') return 'success';
  if (state === 'delayed' || state === 'partial') return 'warning';
  if (state === 'degraded') return 'danger';
  return 'neutral';
}

/** Self-monitoring timings: "Not reported", "640 ms", "7.2 s", "1.5 min" (same rules as the old Overview). */
export function selfMonitoringDuration(milliseconds: number | null | undefined): string {
  if (milliseconds === null || milliseconds === undefined || !Number.isFinite(milliseconds)) return 'Not reported';
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  const seconds = milliseconds / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${(seconds / 60).toFixed(1)} min`;
}

/** "12 ms / 9 ms / 31 ms" for latest / P50 / P95. */
export function latencyTriple(summary: Pick<SelfMonitoringSnapshot['storageLatency'], 'latestMs' | 'p50Ms' | 'p95Ms'>): string {
  return `${selfMonitoringDuration(summary.latestMs)} / ${selfMonitoringDuration(summary.p50Ms)} / ${selfMonitoringDuration(summary.p95Ms)}`;
}

const REASON_LABEL: Record<string, string> = {
  malformed: 'Malformed message',
  encoding: 'Unreadable text encoding',
  json: 'Not valid JSON',
  unsupported_fields: 'Fields we don\'t accept',
  payload_too_large: 'Message too large',
  schema_validation: 'Didn\'t match the expected format',
  contract_value: 'A value outside the allowed range',
  dropped_nonzero: 'Sender reported dropped data',
};

/** Plain label for a finite rejection reason code; unknown codes read as words ("shape_span_id" → "Shape span id"). */
export function rejectionReasonLabel(reason: string): string {
  const known = REASON_LABEL[reason];
  if (known) return known;
  const words = reason.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type HistoryItem = HealthHistoryPage['items'][number];

/** Newest 12 snapshots, newest first. */
export function historyTrend(page: HealthHistoryPage | null): HistoryItem[] {
  return (page?.items ?? []).slice(0, 12);
}

/** Backlog per snapshot as bars (newest on the left), labelled with the snapshot clock time. */
export function historyTrendBars(page: HealthHistoryPage | null, now: number = Date.now()): ObsBarDatum[] {
  return historyTrend(page).map((item, index) => ({ label: formatClockTime(item.observedAt, now), value: item.backlogCount, highlight: index === 0 }));
}
