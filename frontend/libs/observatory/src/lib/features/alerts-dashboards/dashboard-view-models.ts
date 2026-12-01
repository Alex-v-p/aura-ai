import type {
  AnalyticsSeries,
  AnalyticsUnit,
  Dashboard,
  DashboardPanel,
  DashboardPreset,
  DashboardPresetPanel,
  DashboardVisualization,
  EvaluationRegressionEvidenceState,
  EvaluationRegressionOutcome,
  HealthPoint,
  OperationalAnalyticsSnapshot,
  RunComparisonSide,
  SavedQuery,
  SavedQueryDefinition,
} from '@aura/observatory-api-client';
import type { AuraPillTone } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { formatClockTime, formatCompactCount, formatCount, formatPercent, plural } from '../../ui/obs-format';
import type { DashboardExecution } from '../operations/operations-workspace.store';
import { latestDashboards, presetDescription, windowLabel } from './alerts-view-models';

/** Dashboard view (OBS-M-13): what to show for a dashboard and each of its panels. */

export type DashboardSource =
  | { readonly kind: 'own'; readonly dashboard: Dashboard }
  | { readonly kind: 'preset'; readonly preset: DashboardPreset };

/** A user dashboard by id (newest version), else a ready-made one by preset id. */
export function findDashboard(id: string | null | undefined, dashboards: ReadonlyArray<Dashboard>, presets: ReadonlyArray<DashboardPreset>): DashboardSource | null {
  if (!id) return null;
  const own = latestDashboards(dashboards).find((dashboard) => dashboard.dashboardId === id);
  if (own) return { kind: 'own', dashboard: own };
  const preset = presets.find((item) => item.presetId === id);
  return preset ? { kind: 'preset', preset } : null;
}

export function dashboardTitle(source: DashboardSource): string {
  return source.kind === 'own' ? source.dashboard.name : source.preset.name;
}

export function dashboardDescription(source: DashboardSource): string {
  const panels = source.kind === 'own' ? source.dashboard.panels.length : source.preset.panels.length;
  const lead = source.kind === 'own' ? source.dashboard.description.trim() : presetDescription(source.preset.kind);
  const count = panels ? `${plural(panels, 'panel')}, each one fetched on its own.` : '';
  return [lead, count].filter(Boolean).join(' ');
}

export function sortedPanels<T extends { readonly position: number }>(panels: ReadonlyArray<T>): T[] {
  return [...panels].sort((a, b) => a.position - b.position);
}

/* ------------------------------------------------------------------ panel wording */

export function visualizationLabel(visualization: DashboardVisualization): string {
  switch (visualization) {
    case 'line': return 'Line chart';
    case 'area': return 'Area chart';
    case 'bar': return 'Bar chart';
    case 'stat': return 'Summary numbers';
    case 'table': return 'Table';
    case 'trace': return 'Runs with step details';
    case 'comparison': return 'Two runs side by side';
    case 'regression': return 'Quality drops';
  }
}

const METRIC_LABELS: Partial<Record<string, string>> = {
  operation_duration_ms: 'task speed',
  run_duration_ms: 'answer speed',
  queue_wait_ms: 'waiting in line',
  errors: 'errors',
  retries: 'retries',
  backlog: 'backlog',
  inference_duration_ms: 'model speed',
  time_to_first_token_ms: 'time to first word',
  output_tokens: 'output words',
  provider_errors: 'model service errors',
};

/** "operation_duration_ms" -> "task speed"; unknown names are made readable. */
export function metricLabel(metric: string): string {
  const known = METRIC_LABELS[metric];
  if (known) return known;
  return metric.replace(/_ms$/, '_time').replace(/_count$/, '').replace(/_/g, ' ');
}

/** Second line of a panel: "Line chart · task speed · last 24 hours". */
export function panelSubtitle(visualization: DashboardVisualization, definition: SavedQueryDefinition | null): string {
  const parts = [visualizationLabel(visualization)];
  if (definition) {
    if (definition.kind === 'analytics') parts.push(metricLabel(definition.metric));
    if (definition.kind === 'run_search') parts.push('runs');
    if ('window' in definition) parts.push(windowLabel(definition.window));
  }
  return parts.join(' · ');
}

export function findPanelQuery(panel: DashboardPanel, queries: ReadonlyArray<SavedQuery>): SavedQuery | null {
  return queries.find((query) => query.queryId === panel.query.queryId && query.queryVersion === panel.query.queryVersion) ?? null;
}

/** Big panels span two columns on wide screens. */
export function panelSpansWide(panel: DashboardPanel | DashboardPresetPanel): boolean {
  return panel.size === 'large' || panel.size === 'full_width';
}

/* ------------------------------------------------------------------ panel state */

export type PanelViewState = 'loading' | 'incompatible' | 'no-numbers' | 'refresh-failed' | 'refreshing' | 'ready';

export function hasPanelData(execution: DashboardExecution): boolean {
  return !!execution.snapshot || !!execution.result;
}

export function panelViewState(execution: DashboardExecution): PanelViewState {
  if (execution.state === 'incompatible') return 'incompatible';
  const data = hasPanelData(execution);
  if (execution.state === 'loading') return data ? 'refreshing' : 'loading';
  if (!data) return 'no-numbers';
  if (execution.state === 'error') return 'refresh-failed';
  return 'ready';
}

/** When the numbers were measured ("10:40"), not when the page loaded. */
export function panelMeasuredAt(execution: DashboardExecution): string | null {
  return execution.freshness?.measuredAt ?? execution.snapshot?.freshness.latestObservedAt ?? execution.snapshotAt ?? null;
}

export function panelDataFrom(execution: DashboardExecution, now: number = Date.now()): string | null {
  const at = panelMeasuredAt(execution);
  return at ? `Data from ${formatClockTime(at, now)}` : null;
}

/* ------------------------------------------------------------------ values */

export function formatMeasure(value: number | null | undefined, unit: AnalyticsUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No data';
  switch (unit) {
    case 'milliseconds': return formatDurationMs(value);
    case 'count': return formatCount(value);
    case 'ratio': return formatPercent(value, value < 0.1 ? 1 : 0);
    case 'bytes': return `${formatCompactCount(value)} B`;
    case 'score': return value.toFixed(2);
  }
}

/** Series name: component ids read as part names, other keys as they are. */
export function seriesLabel(series: AnalyticsSeries): string {
  const key = series.seriesKey;
  if (!key || key === 'all' || key === '__all__') return 'All';
  if (/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/i.test(key)) {
    const last = key.split('.').at(-1) ?? key;
    const words = last.replace(/[_-]+/g, ' ');
    return words[0].toUpperCase() + words.slice(1);
  }
  return key;
}

export interface StatTile {
  readonly label: string;
  readonly value: string;
}

/** Summary numbers (stat panel): Uses, Fastest, Slow end, Slowest. */
export function statTiles(series: AnalyticsSeries, unit: AnalyticsUnit): ReadonlyArray<StatTile> {
  const summary = series.summary;
  const time = unit === 'milliseconds';
  return [
    { label: 'Uses', value: formatCount(summary.sampleCount) },
    { label: time ? 'Fastest' : 'Lowest', value: formatMeasure(summary.minimum, unit) },
    { label: time ? 'Slow end (1 in 20 slower)' : 'High end (1 in 20 higher)', value: formatMeasure(summary.p95, unit) },
    { label: time ? 'Slowest' : 'Highest', value: formatMeasure(summary.maximum, unit) },
  ];
}

export function snapshotHasNoData(snapshot: OperationalAnalyticsSnapshot): boolean {
  return !snapshot.series.length || snapshot.series.every((series) => series.points.every((point) => point.value === null) && series.summary.sampleCount === 0);
}

/* ------------------------------------------------------------------ charts */

export interface ChartGeometry {
  /** Polyline segments (gaps where a point has no data), in a 0..100 x 0..40 box. */
  readonly segments: ReadonlyArray<string>;
  /** Area polygons, one per segment. */
  readonly areas: ReadonlyArray<string>;
  /** Bars: x, width, height (0..40) per point; null value -> no bar. */
  readonly bars: ReadonlyArray<{ readonly x: number; readonly width: number; readonly height: number } | null>;
  readonly min: number | null;
  readonly max: number | null;
}

const CHART_HEIGHT = 40;

/** Chart maths ported from the old operations workspace; missing points are gaps, never zero. */
export function chartGeometry(series: AnalyticsSeries): ChartGeometry {
  const points = series.points;
  const values = points.flatMap((point) => (point.value === null ? [] : [point.value]));
  if (!values.length) return { segments: [], areas: [], bars: points.map(() => null), min: null, max: null };
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const range = Math.max(max - min, Number.EPSILON);
  const x = (index: number) => (points.length > 1 ? (index / (points.length - 1)) * 100 : 50);
  const y = (value: number) => CHART_HEIGHT - ((value - min) / range) * (CHART_HEIGHT - 4) - 2;
  const segments: string[] = [];
  const areas: string[] = [];
  let current: Array<[number, number]> = [];
  const flush = () => {
    if (!current.length) return;
    segments.push(current.map(([px, py]) => `${round(px)},${round(py)}`).join(' '));
    const first = current[0][0];
    const last = current[current.length - 1][0];
    areas.push(`${round(first)},${CHART_HEIGHT} ${current.map(([px, py]) => `${round(px)},${round(py)}`).join(' ')} ${round(last)},${CHART_HEIGHT}`);
    current = [];
  };
  points.forEach((point, index) => {
    if (point.value === null) { flush(); return; }
    current.push([x(index), y(point.value)]);
  });
  flush();
  const slot = 100 / Math.max(points.length, 1);
  const positiveMax = Math.max(...values, 0);
  const bars = points.map((point, index) => {
    if (point.value === null) return null;
    const height = positiveMax > 0 ? Math.max(1, (Math.max(point.value, 0) / positiveMax) * (CHART_HEIGHT - 2)) : 1;
    return { x: round(index * slot + slot * 0.15), width: round(slot * 0.7), height: round(height) };
  });
  return { segments, areas, bars, min, max };
}

const round = (value: number): number => Math.round(value * 100) / 100;

export function chartAriaLabel(title: string, visualization: DashboardVisualization, series: AnalyticsSeries, unit: AnalyticsUnit): string {
  const geometry = chartGeometry(series);
  const kind = visualizationLabel(visualization).toLowerCase();
  if (geometry.min === null || geometry.max === null) return `${title}, ${kind} for ${seriesLabel(series)}: no data in this period.`;
  const values = series.points.flatMap((point) => (point.value === null ? [] : [point.value]));
  return `${title}, ${kind} for ${seriesLabel(series)}: ${values.length} of ${series.points.length} points have data, from ${formatMeasure(Math.min(...values), unit)} to ${formatMeasure(Math.max(...values), unit)}. The numbers are in the table below.`;
}

export function pointWindow(startAt: string, endAt: string, now: number = Date.now()): string {
  return `${formatClockTime(startAt, now)} – ${formatClockTime(endAt, now)}`;
}

/* ------------------------------------------------------------------ table kinds */

export function regressionDecisionLabel(decision: EvaluationRegressionOutcome): string {
  switch (decision) {
    case 'regressed': return 'Got worse';
    case 'inconclusive': return 'Not sure';
    case 'unchanged': return 'No change';
    case 'unavailable': return 'Couldn\'t check';
    case 'incompatible': return 'Can\'t compare';
  }
}

export function regressionDecisionTone(decision: EvaluationRegressionOutcome): AuraPillTone {
  return decision === 'regressed' ? 'danger' : decision === 'inconclusive' ? 'warning' : decision === 'unchanged' ? 'success' : 'neutral';
}

export function regressionEvidenceLabel(state: EvaluationRegressionEvidenceState): string {
  switch (state) {
    case 'complete': return 'Complete';
    case 'partial': return 'Partial';
    case 'insufficient': return 'Not enough';
    case 'missing': return 'Missing';
    case 'incompatible': return 'Doesn\'t match';
    case 'late': return 'Arrived late';
  }
}

export function availabilityLabel(value: RunComparisonSide['evidence']): string {
  return value === 'available' ? 'Kept' : value === 'missing' ? 'Not saved' : 'Unavailable';
}

export function outcomeLabel(outcome: RunComparisonSide['outcome']): string {
  return outcome === 'succeeded' ? 'Answered' : outcome === 'failed' ? 'Failed' : outcome === 'cancelled' ? 'Stopped' : 'Unknown';
}

export interface HealthRow {
  readonly key: string;
  readonly hour: string;
  readonly uses: string;
  readonly typical: string;
  readonly slowEnd: string;
  readonly failed: string;
}

export function healthRows(points: ReadonlyArray<HealthPoint>, now: number = Date.now()): ReadonlyArray<HealthRow> {
  return [...points]
    .sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt))
    .map((point) => ({
      key: `${point.startAt}|${point.endAt}`,
      hour: pointWindow(point.startAt, point.endAt, now),
      uses: formatCount(point.summary.sampleCount),
      typical: point.summary.latencyP50Ms === null ? 'No data' : formatDurationMs(point.summary.latencyP50Ms),
      slowEnd: point.summary.latencyP95Ms === null ? 'No data' : formatDurationMs(point.summary.latencyP95Ms),
      failed: formatPercent(point.summary.errorRate),
    }));
}
