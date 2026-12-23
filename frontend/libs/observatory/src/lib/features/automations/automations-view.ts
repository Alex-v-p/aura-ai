import type {
  AnalyticsBucket,
  WorkflowFailureBreakdown,
  WorkflowLatencySummary,
  WorkflowLifecycleCount,
  WorkflowMonitoringSeries,
  WorkflowMonitoringSnapshot,
} from '@aura/observatory-api-client';
import { formatDurationMs } from '../../observatory-models';
import { formatCount, formatPercent } from '../../ui/obs-format';
import type { WorkflowMonitoringFilters } from '../workflows/workflow-monitoring.store';

/** Plain wording, period maths and view models for Automations (OBS-M-06, OBS-M-07). */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const MAX_WINDOW_MS = 31 * DAY;

// ---------- Period ----------

export type PeriodPreset = 'hour' | 'day' | 'week' | 'month';

export const PERIOD_PRESETS: ReadonlyArray<{ readonly id: PeriodPreset; readonly label: string; readonly ms: number }> = [
  { id: 'hour', label: 'Last hour', ms: HOUR },
  { id: 'day', label: 'Last 24 hours', ms: DAY },
  { id: 'week', label: 'Last 7 days', ms: 7 * DAY },
  { id: 'month', label: 'Last 30 days', ms: 30 * DAY },
];

export const BUCKET_CHOICES: ReadonlyArray<{ readonly value: AnalyticsBucket; readonly label: string }> = [
  { value: 'auto', label: 'Automatic' },
  { value: 'one_hour', label: '1 hour' },
  { value: 'six_hours', label: '6 hours' },
  { value: 'one_day', label: '1 day' },
];

/** The store keeps UTC minutes as "YYYY-MM-DDTHH:mm". */
export function utcMinutes(date: Date): string {
  return date.toISOString().slice(0, 16);
}

export function presetFilters(preset: PeriodPreset, bucket: AnalyticsBucket, now: number = Date.now()): WorkflowMonitoringFilters {
  const ms = PERIOD_PRESETS.find((item) => item.id === preset)?.ms ?? DAY;
  return { from: utcMinutes(new Date(now - ms)), to: utcMinutes(new Date(now)), bucket };
}

function parseUtcMinutes(value: string): number {
  return Date.parse(value.length === 16 ? `${value}:00Z` : value);
}

/** Which preset the filters match (to the minute, ending about now), else "custom". */
export function activePreset(filters: WorkflowMonitoringFilters, now: number = Date.now()): PeriodPreset | 'custom' {
  const from = parseUtcMinutes(filters.from);
  const to = parseUtcMinutes(filters.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'custom';
  if (Math.abs(now - to) > 2 * HOUR) return 'custom';
  const match = PERIOD_PRESETS.find((item) => Math.abs(to - from - item.ms) <= 60_000);
  return match?.id ?? 'custom';
}

/** "2026-11-26T09:00" in the browser's own time -> "2026-11-26T08:00" UTC minutes. */
export function localInputToUtc(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : utcMinutes(date);
}

/** UTC minutes -> value for a local datetime-local input. */
export function utcToLocalInput(value: string): string {
  const at = parseUtcMinutes(value);
  if (!Number.isFinite(at)) return '';
  const date = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const PERIOD_ERROR = 'The end must be after the start, and the period can be 31 days at most.';

export function customFilters(fromLocal: string, toLocal: string, bucket: AnalyticsBucket): WorkflowMonitoringFilters | null {
  const from = localInputToUtc(fromLocal);
  const to = localInputToUtc(toLocal);
  if (!from || !to) return null;
  const span = parseUtcMinutes(to) - parseUtcMinutes(from);
  if (!Number.isFinite(span) || span <= 0 || span > MAX_WINDOW_MS) return null;
  return { from, to, bucket };
}

function localStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown time';
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${time}`;
}

export function pointEvery(bucketSeconds: number): string {
  if (!Number.isFinite(bucketSeconds) || bucketSeconds <= 0) return 'points picked automatically';
  if (bucketSeconds % 86_400 === 0) return bucketSeconds === 86_400 ? 'a point every day' : `a point every ${bucketSeconds / 86_400} days`;
  if (bucketSeconds % 3_600 === 0) return bucketSeconds === 3_600 ? 'a point every hour' : `a point every ${bucketSeconds / 3_600} hours`;
  const minutes = Math.round(bucketSeconds / 60);
  return minutes === 1 ? 'a point every minute' : `a point every ${minutes} minutes`;
}

/** "19 Nov 10:00 – 26 Nov 10:00 · a point every 6 hours", in the user's own time. */
export function rangeSentence(snapshot: Pick<WorkflowMonitoringSnapshot, 'window'>): string {
  return `${localStamp(snapshot.window.from)} – ${localStamp(snapshot.window.to)} · ${pointEvery(snapshot.window.bucketSeconds)}`;
}

/** Window for the store filters before any snapshot arrived. */
export function filtersSentence(filters: WorkflowMonitoringFilters): string {
  const from = parseUtcMinutes(filters.from);
  const to = parseUtcMinutes(filters.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return '';
  return `${localStamp(new Date(from).toISOString())} – ${localStamp(new Date(to).toISOString())}`;
}

// ---------- Plain names ----------

const METRIC_WORDS: Readonly<Record<string, string>> = {
  workflow_transition_outcome: 'Moving to the next step',
  workflow_command_outcome: 'Commands',
  workflow_repository_outcome: 'Saving progress',
  workflow_transition_duration_ms: 'Moving between steps',
  workflow_command_duration_ms: 'Commands',
  workflow_repository_duration_ms: 'Saving to the store',
  workflow_definition_validation_duration_ms: 'Checking the workflow',
  workflow_agent_run_step_duration_ms: 'Assistant steps',
  workflow_approval_command_duration_ms: 'Approvals',
  workflow_notification_step_duration_ms: 'Notifications',
  workflow_wait_command_duration_ms: 'Waiting',
  workflow_wait_lag_ms: 'Late to resume',
  workflow_checkpoint_persistence_duration_ms: 'Saving progress',
  workflow_cancellation_duration_ms: 'Cancelling',
  workflow_settlement_duration_ms: 'Finishing up',
};

export function metricWord(metric: string): string {
  return METRIC_WORDS[metric] ?? metric.replace(/^workflow_/, '').replace(/_ms$/, '').replaceAll('_', ' ');
}

const OPERATION_HINTS: Readonly<Record<string, string>> = {
  'workflow.transition': 'Workflow went from one step to the next',
  'workflow.command': 'Start, cancel, approve',
  'workflow.repository': 'Checkpoint written so a run can resume',
};

export function lifecycleHint(operation: string): string {
  return OPERATION_HINTS[operation] ?? '';
}

const OUTCOME_WORDS: Readonly<Record<string, string>> = { succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled', unknown: 'Unknown' };

export function outcomeWord(outcome: string): string {
  return OUTCOME_WORDS[outcome] ?? outcome.replaceAll('_', ' ');
}

export function outcomeTone(outcome: string): 'success' | 'danger' | 'neutral' | 'warning' {
  if (outcome === 'succeeded') return 'success';
  if (outcome === 'failed') return 'danger';
  if (outcome === 'cancelled') return 'neutral';
  return 'warning';
}

const COMPONENT_WORDS: Readonly<Record<string, string>> = {
  'aura.automation.workflow_state': 'Workflow state',
  'aura.automation.workflow_definition': 'Workflow definition',
  'aura.automation.workflow_step.agent_run': 'Assistant step',
  'aura.automation.workflow_approval': 'Approval',
  'aura.automation.workflow_step.notification': 'Notification step',
  'aura.automation.workflow_step.wait_until': 'Wait step',
  'aura.automation.workflow_checkpoint': 'Checkpoint',
  'aura.automation.workflow_cancellation': 'Cancelling',
  'aura.automation.workflow_settlement': 'Finishing up',
};

export function componentWord(component: string): string {
  return COMPONENT_WORDS[component] ?? component.split('.').pop()?.replaceAll('_', ' ') ?? component;
}

const STEP_WORDS: Readonly<Record<string, string>> = {
  'workflow.transition': 'Move on',
  'workflow.command': 'Command',
  'workflow.repository': 'Save',
  execute: 'Run',
  validate: 'Check',
  resume: 'Resume',
  persist: 'Save',
  cancel: 'Cancel',
  settle: 'Finish',
};

export function stepWord(operation: string): string {
  return STEP_WORDS[operation] ?? operation.replaceAll('_', ' ');
}

const ERROR_WORDS: Readonly<Record<string, string>> = {
  unknown: 'Unknown error',
  authorization: 'Not allowed',
  database: 'Database problem',
  database_programming: 'Database problem',
  idempotency: 'Ran twice',
  internal: 'Internal problem',
  not_found: 'Not found',
  persistence: "Couldn't be saved",
  serialization: "Data couldn't be read",
  execution: 'The step failed',
  budget: 'Over its limit',
  capability: 'Not supported',
  provider_protocol: 'Service sent something unexpected',
  provider: "Service didn't answer",
  timeout: 'Took too long',
  validation: 'Invalid input',
  conflict: 'Changed at the same time',
};

export function errorWord(errorClass: string | null): string {
  if (!errorClass) return '–';
  return ERROR_WORDS[errorClass] ?? errorClass.replaceAll('_', ' ');
}

const PARTIAL_WORDS: Readonly<Record<string, string>> = {
  scan_limit: 'there was too much data to read',
  execution_limit: 'it took too long to add up',
  storage_limit: 'the store hit its limit',
  series_limit: 'only the first lines over time are shown',
  point_limit: 'only the first points are shown',
  correlation_limit: 'only the most recent runs are listed',
  late_data: 'some data arrived late',
  retention_boundary: 'older data is no longer kept',
};

const SIGNAL_WORDS: Readonly<Record<string, string>> = {
  lifecycle_counts: 'step counts',
  latency_summaries: 'how long steps took',
  time_series: 'numbers over time',
  failure_breakdowns: 'failed steps',
  run_trace_correlation: 'runs you can open',
};

/** One notice that lists everything incomplete, in plain words. */
export function incompleteLines(snapshot: WorkflowMonitoringSnapshot): ReadonlyArray<string> {
  const lines: string[] = [];
  const partialMetrics = [...new Set([
    ...snapshot.lifecycleCounts.filter((item) => item.partial).map((item) => metricWord(item.metric)),
    ...snapshot.latencySummaries.filter((item) => item.partial).map((item) => metricWord(item.metric)),
  ])];
  if (partialMetrics.length) lines.push(`${partialMetrics.join(', ')}: only part of the data came in.`);
  if (snapshot.partialReasons.length) lines.push(`Incomplete because ${[...new Set(snapshot.partialReasons)].map((r) => PARTIAL_WORDS[r] ?? 'part of the data is missing').join(', ')}.`);
  if (snapshot.unavailableSignals.length) lines.push(`Not reported in this period: ${snapshot.unavailableSignals.map((s) => SIGNAL_WORDS[s] ?? s.replaceAll('_', ' ')).join(', ')}.`);
  if (snapshot.limits.truncatedByExecutionLimit || snapshot.limits.truncatedByStorageLimit) lines.push('The period was too large, so only the first results are shown. Pick a shorter period to see all.');
  return lines;
}

export function hasMeasurements(snapshot: WorkflowMonitoringSnapshot | null): boolean {
  return Boolean(snapshot && (snapshot.lifecycleCounts.length || snapshot.latencySummaries.length || snapshot.series.length || snapshot.failureBreakdowns.length || snapshot.recentCorrelations.length));
}

// ---------- Summaries ----------

export type SummaryTile = { readonly key: string; readonly label: string; readonly value: string; readonly note: string; readonly tone: 'neutral' | 'success' | 'warning' | 'danger' };

export function summaryTiles(snapshot: WorkflowMonitoringSnapshot): ReadonlyArray<SummaryTile> {
  const countsMissing = snapshot.unavailableSignals.includes('lifecycle_counts');
  const total = snapshot.lifecycleCounts.reduce((sum, item) => sum + item.count, 0);
  const failedItems = snapshot.lifecycleCounts.filter((item) => item.outcome === 'failed');
  const failed = failedItems.reduce((sum, item) => sum + item.count, 0);
  const failedBy = failedItems.filter((item) => item.count > 0).map((item) => `${formatCount(item.count)} ${metricWord(item.metric).toLowerCase()}`).join(', ');
  const wait = snapshot.latencySummaries.find((item) => item.metric === 'workflow_wait_lag_ms');
  const waitValue = wait?.summary.p95 ?? wait?.summary.average ?? null;
  const waitNote = wait?.summary.p95 !== null && wait?.summary.p95 !== undefined ? 'slow end, after a "wait until" step' : wait?.summary.average !== null && wait?.summary.average !== undefined ? 'average, after a "wait until" step' : 'after a "wait until" step';
  const runsMissing = snapshot.unavailableSignals.includes('run_trace_correlation');
  return [
    { key: 'steps', label: 'Steps recorded', value: countsMissing ? 'Not reported' : formatCount(total), note: 'Moving on, commands and saves', tone: 'neutral' },
    {
      key: 'failed',
      label: 'Failed',
      value: countsMissing ? 'Not reported' : formatCount(failed),
      note: countsMissing ? '' : [total ? formatPercent(failed / total, 1) : null, failedBy || null].filter(Boolean).join(' · '),
      tone: failed > 0 ? 'danger' : 'neutral',
    },
    { key: 'wait', label: 'Late to resume', value: waitValue === null ? 'No data' : formatDurationMs(waitValue), note: waitNote, tone: 'neutral' },
    { key: 'runs', label: 'Runs you can open', value: runsMissing ? 'Not reported' : formatCount(snapshot.recentCorrelations.length), note: 'The most recent assistant steps', tone: 'neutral' },
  ];
}

export type LifecycleRow = { readonly key: string; readonly kind: string; readonly hint: string; readonly outcome: string; readonly tone: ReturnType<typeof outcomeTone>; readonly count: string; readonly partial: boolean };

export function lifecycleRows(counts: ReadonlyArray<WorkflowLifecycleCount>): ReadonlyArray<LifecycleRow> {
  return counts.map((item) => ({
    key: `${item.metric}:${item.operation}:${item.outcome}`,
    kind: metricWord(item.metric),
    hint: lifecycleHint(item.operation),
    outcome: outcomeWord(item.outcome),
    tone: outcomeTone(item.outcome),
    count: formatCount(item.count),
    partial: item.partial,
  }));
}

/** Phone card list: "Moving to the next step · 1,190 succeeded · 9 failed". */
export function lifecycleGroups(counts: ReadonlyArray<WorkflowLifecycleCount>): ReadonlyArray<{ readonly kind: string; readonly line: string }> {
  const groups = new Map<string, string[]>();
  for (const item of counts) {
    const kind = metricWord(item.metric);
    groups.set(kind, [...(groups.get(kind) ?? []), `${formatCount(item.count)} ${outcomeWord(item.outcome).toLowerCase()}`]);
  }
  return [...groups.entries()].map(([kind, parts]) => ({ kind, line: parts.join(' · ') }));
}

export type LatencyCard = { readonly key: string; readonly name: string; readonly measured: string; readonly typical: string; readonly slowEnd: string; readonly longest: string; readonly times: string };

const MAIN_LATENCY = ['workflow_agent_run_step_duration_ms', 'workflow_transition_duration_ms', 'workflow_wait_lag_ms'];

function latencyCard(item: WorkflowLatencySummary): LatencyCard {
  const value = (n: number | null) => (n === null ? '–' : formatDurationMs(n));
  const measured = item.availability === 'available' ? (item.partial ? 'Partly measured' : 'Measured') : item.availability === 'no_data' ? 'No data in this period' : 'Not reported';
  return {
    key: item.metric,
    name: metricWord(item.metric),
    measured,
    typical: value(item.summary.p50),
    slowEnd: value(item.summary.p95),
    longest: value(item.summary.maximum),
    times: formatCount(item.summary.sampleCount),
  };
}

export function latencyCards(items: ReadonlyArray<WorkflowLatencySummary>): { readonly main: ReadonlyArray<LatencyCard>; readonly more: ReadonlyArray<LatencyCard> } {
  const main = MAIN_LATENCY.map((metric) => items.find((item) => item.metric === metric)).filter((item): item is WorkflowLatencySummary => Boolean(item)).map(latencyCard);
  const more = items.filter((item) => !MAIN_LATENCY.includes(item.metric)).map(latencyCard);
  return main.length ? { main, more } : { main: more.slice(0, 3), more: more.slice(3) };
}

export type SeriesView = {
  readonly key: string;
  readonly name: string;
  readonly unit: string;
  readonly bars: ReadonlyArray<{ readonly key: string; readonly percent: number; readonly missing: boolean }>;
  readonly rows: ReadonlyArray<{ readonly key: string; readonly start: string; readonly end: string; readonly value: string; readonly count: string; readonly state: string }>;
  readonly firstLabel: string;
  readonly lastLabel: string;
  readonly summary: string;
};

export function seriesView(series: WorkflowMonitoringSeries): SeriesView {
  const max = Math.max(1, ...series.points.map((point) => point.value ?? 0));
  const ms = series.unit === 'milliseconds';
  const format = (value: number | null) => (value === null ? 'No data' : ms ? formatDurationMs(value) : formatCount(value));
  return {
    key: `${series.metric}:${series.unit}`,
    name: metricWord(series.metric),
    unit: ms ? 'time per step' : 'count',
    bars: series.points.map((point) => ({ key: point.startAt, percent: point.value === null ? 0 : Math.max(2, Math.round((point.value / max) * 100)), missing: point.value === null })),
    rows: series.points.map((point) => ({
      key: point.startAt,
      start: localStamp(point.startAt),
      end: localStamp(point.endAt),
      value: format(point.value),
      count: formatCount(point.sampleCount),
      state: point.partial ? 'Partly recorded' : point.availability === 'available' ? 'Recorded' : point.availability === 'no_data' ? 'No data' : 'Not reported',
    })),
    firstLabel: series.points.length ? localStamp(series.points[0].startAt) : '',
    lastLabel: series.points.length ? localStamp(series.points[series.points.length - 1].startAt) : '',
    summary: `${metricWord(series.metric)} over time, ${series.points.length} points. The exact values are in the table.`,
  };
}

export type FailureRow = { readonly key: string; readonly part: string; readonly step: string; readonly error: string; readonly count: string };

export function failureRows(items: ReadonlyArray<WorkflowFailureBreakdown>): ReadonlyArray<FailureRow> {
  return [...items]
    .sort((a, b) => b.count - a.count)
    .map((item, index) => ({ key: `${item.component}:${item.operation}:${item.errorClass}:${index}`, part: componentWord(item.component), step: stepWord(item.operation), error: errorWord(item.errorClass), count: formatCount(item.count) }));
}
