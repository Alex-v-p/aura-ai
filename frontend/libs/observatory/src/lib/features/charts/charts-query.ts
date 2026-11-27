import type {
  AnalyticsAggregation,
  AnalyticsBucket,
  AnalyticsFocus,
  AnalyticsGroupBy,
  AnalyticsMetricCatalogue,
  AnalyticsMetricDefinition,
  AnalyticsMetricName,
  AnalyticsSeries,
  OperationalAnalyticsSnapshot,
} from '@aura/observatory-api-client';
import type { AnalyticsFilters, AnalyticsResource } from '../../observatory-models';
import { formatCount } from '../../ui/obs-format';
import {
  FOCUS_DEFAULT_METRIC,
  FOCUS_OPTIONS,
  aggregationShortLabel,
  availabilityLabel,
  bucketSummary,
  formatMeasure,
  groupLabel,
  groupSummary,
  lagLabel,
  metricLabel,
  partialReasonLabel,
  unavailableSignalLabel,
  type FocusOption,
} from './charts-labels';

/** Query logic for the activity charts: periods, validation against the catalogue, summaries. */

export type ChartPeriod = 'last_hour' | 'last_24_hours' | 'last_7_days' | 'last_30_days' | 'custom';
export const DEFAULT_CHART_PERIOD: ChartPeriod = 'last_7_days';
export const MAX_WINDOW_DAYS = 31;
export const MAX_POINTS_PER_LINE = 200;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const PERIOD_OPTIONS: ReadonlyArray<{ readonly value: ChartPeriod; readonly label: string; readonly ms: number | null }> = [
  { value: 'last_hour', label: 'Last hour', ms: HOUR },
  { value: 'last_24_hours', label: 'Last 24 hours', ms: DAY },
  { value: 'last_7_days', label: 'Last 7 days', ms: 7 * DAY },
  { value: 'last_30_days', label: 'Last 30 days', ms: 30 * DAY },
  { value: 'custom', label: 'Pick dates', ms: null },
];

export function periodLabel(period: ChartPeriod): string {
  return PERIOD_OPTIONS.find((option) => option.value === period)?.label ?? 'Pick dates';
}

/** UTC from/to for a preset period ending now. */
export function resolvePeriod(period: Exclude<ChartPeriod, 'custom'>, now: number = Date.now()): { readonly from: string; readonly to: string } {
  const length = PERIOD_OPTIONS.find((option) => option.value === period)?.ms ?? 7 * DAY;
  const to = new Date(Math.floor(now / 60_000) * 60_000);
  return { from: new Date(to.getTime() - length).toISOString(), to: to.toISOString() };
}

/** Which preset the stored filters came from: presets are built with an exact length. No window = default. */
export function periodFromFilters(filters: Pick<AnalyticsFilters, 'from' | 'to'>): ChartPeriod {
  if (!filters.from || !filters.to) return DEFAULT_CHART_PERIOD;
  const length = Date.parse(filters.to) - Date.parse(filters.from);
  return PERIOD_OPTIONS.find((option) => option.ms === length)?.value ?? 'custom';
}

/** A `datetime-local` value in the viewer's own time zone, as a UTC instant. */
export function localDateTimeToUtc(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** A UTC instant as a `datetime-local` value in the viewer's own time zone. */
export function utcToLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function browserTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your time zone'; } catch { return 'your time zone'; }
}

/** "1 Oct 2026, 00:00" in the viewer's time, or in UTC with `utc`. */
export function formatDateTime(iso: string | null | undefined, utc = false): string {
  if (!iso) return 'Unknown time';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(utc ? { timeZone: 'UTC' } : {}) });
}

export type RangeCheck = { readonly from: string; readonly to: string } | { readonly error: string };

/** Validate the "Pick dates" range (your time). Blocks Show until it is fixed. */
export function checkCustomRange(fromLocal: string, toLocal: string): RangeCheck {
  if (!fromLocal || !toLocal) return { error: 'Pick a start and an end.' };
  const from = localDateTimeToUtc(fromLocal);
  const to = localDateTimeToUtc(toLocal);
  if (!from || !to) return { error: 'Enter a full date and time for the start and the end.' };
  const length = Date.parse(to) - Date.parse(from);
  if (length <= 0) return { error: 'The start must be before the end.' };
  if (length > MAX_WINDOW_DAYS * DAY) {
    const days = Math.ceil(length / DAY);
    return { error: `That's ${days} days. Pick ${MAX_WINDOW_DAYS} days or less.` };
  }
  return { from, to };
}

type Catalogue = Pick<AnalyticsMetricCatalogue, 'items'> | null | undefined;

function inFocus(item: AnalyticsMetricDefinition, focus: AnalyticsFocus): boolean {
  return item.focusAreas.includes(focus) || (focus === 'all' && item.focusAreas.includes('all'));
}

/** Measurements the catalogue offers for an area. */
export function metricsForFocus(catalogue: Catalogue, focus: AnalyticsFocus): ReadonlyArray<AnalyticsMetricDefinition> {
  return catalogue?.items.filter((item) => inFocus(item, focus)) ?? [];
}

/** Area chips the catalogue supports ("Everything" always). */
export function focusOptionsFor(catalogue: Catalogue): ReadonlyArray<FocusOption> {
  if (!catalogue) return FOCUS_OPTIONS;
  const supported = new Set<AnalyticsFocus>(['all', ...catalogue.items.flatMap((item) => item.focusAreas)]);
  return FOCUS_OPTIONS.filter((option) => supported.has(option.value));
}

export function definitionFor(catalogue: Catalogue, filters: Pick<AnalyticsFilters, 'metric' | 'focus'>): AnalyticsMetricDefinition | null {
  const items = catalogue?.items ?? [];
  return items.find((item) => item.metric === filters.metric && (filters.focus === 'all' || item.focusAreas.includes(filters.focus)))
    ?? items.find((item) => item.metric === FOCUS_DEFAULT_METRIC[filters.focus] && item.focusAreas.includes(filters.focus))
    ?? items.find((item) => inFocus(item, filters.focus))
    ?? null;
}

/** Keep only choices the measurement supports; the first supported one wins otherwise. */
export function validateFilters(catalogue: Catalogue, filters: AnalyticsFilters, definition = definitionFor(catalogue, filters)): AnalyticsFilters {
  if (!definition) return filters;
  const aggregation = definition.supportedAggregations.includes(filters.aggregation) ? filters.aggregation : definition.supportedAggregations[0] ?? 'average';
  const groupBy = definition.supportedGroupings.includes(filters.groupBy) ? filters.groupBy : definition.supportedGroupings[0] ?? 'none';
  const focus = inFocus(definition, filters.focus) ? filters.focus : definition.focusAreas[0] ?? 'all';
  return { ...filters, metric: definition.metric, unit: definition.unit, aggregation, groupBy, focus };
}

export function sameQuery(a: AnalyticsFilters, b: AnalyticsFilters): boolean {
  return a.metric === b.metric && a.unit === b.unit && a.focus === b.focus && a.aggregation === b.aggregation
    && a.groupBy === b.groupBy && a.bucket === b.bucket && a.from === b.from && a.to === b.to;
}

/** Switch area: open with that area's usual measurement. */
export function filtersForFocus(catalogue: Catalogue, filters: AnalyticsFilters, focus: AnalyticsFocus): AnalyticsFilters {
  const items = catalogue?.items ?? [];
  const definition = items.find((item) => item.metric === FOCUS_DEFAULT_METRIC[focus] && item.focusAreas.includes(focus))
    ?? items.find((item) => item.focusAreas.includes(focus));
  const metric = definition?.metric ?? FOCUS_DEFAULT_METRIC[focus];
  return validateFilters(catalogue, { ...filters, focus, metric, ...(definition ? { unit: definition.unit } : {}) }, definition ?? undefined);
}

/** What the chart-options sheet edits. */
export type ChartQueryDraft = {
  readonly metric: AnalyticsMetricName;
  readonly groupBy: AnalyticsGroupBy;
  readonly aggregation: AnalyticsAggregation;
  readonly bucket: AnalyticsBucket;
  readonly period: ChartPeriod;
  readonly fromLocal: string;
  readonly toLocal: string;
};

export function draftFromFilters(filters: AnalyticsFilters, period: ChartPeriod): ChartQueryDraft {
  return {
    metric: filters.metric,
    groupBy: filters.groupBy,
    aggregation: filters.aggregation,
    bucket: filters.bucket,
    period,
    fromLocal: period === 'custom' ? utcToLocalDateTime(filters.from) : '',
    toLocal: period === 'custom' ? utcToLocalDateTime(filters.to) : '',
  };
}

/** Apply a draft. Returns the range error instead when "Pick dates" is invalid. */
export function applyDraft(catalogue: Catalogue, filters: AnalyticsFilters, draft: ChartQueryDraft, now: number = Date.now()): { readonly filters: AnalyticsFilters } | { readonly error: string } {
  let window: { readonly from: string; readonly to: string };
  if (draft.period === 'custom') {
    const range = checkCustomRange(draft.fromLocal, draft.toLocal);
    if ('error' in range) return range;
    window = range;
  } else {
    window = resolvePeriod(draft.period, now);
  }
  const definition = catalogue?.items.find((item) => item.metric === draft.metric);
  const next: AnalyticsFilters = { ...filters, metric: draft.metric, ...(definition ? { unit: definition.unit } : {}), groupBy: draft.groupBy, aggregation: draft.aggregation, bucket: draft.bucket, from: window.from, to: window.to };
  return { filters: validateFilters(catalogue, next, definition ?? undefined) };
}

/** The summary bar, in words: what is on screen right now. */
export function querySummaryParts(filters: AnalyticsFilters, period: ChartPeriod, snapshot: OperationalAnalyticsSnapshot | null): ReadonlyArray<string> {
  const periodText = period === 'custom' && filters.from && filters.to
    ? `${formatDateTime(filters.from)} to ${formatDateTime(filters.to)}`
    : periodLabel(period);
  const parts = [metricLabel(filters.metric), aggregationShortLabel(filters.aggregation), periodText, groupSummary(filters.groupBy)];
  if (snapshot) parts.push(bucketSummary(snapshot.query.bucketSeconds));
  return parts;
}

/** Raw query for "Show technical details". */
export function technicalQueryLines(snapshot: OperationalAnalyticsSnapshot): ReadonlyArray<string> {
  const query = snapshot.query;
  return [
    `Measurement ${query.metric} · unit ${query.unit} · aggregation ${query.aggregation} · group by ${query.groupBy} · bucket ${query.bucket} (${query.bucketSeconds} s) · focus ${query.focus}`,
    `${formatDateTime(query.from, true)} to ${formatDateTime(query.to, true)} UTC · ${formatCount(snapshot.scan.scannedRows)} records looked at · ${formatCount(snapshot.scan.executionMs)} ms · at most ${query.pointLimit} points per line, ${query.seriesLimit} lines`,
    `Percentiles: ${snapshot.percentileMethod} · capture: ${snapshot.capturePolicy} · snapshot ${formatDateTime(snapshot.snapshotAt, true)} UTC`,
  ];
}

export type AnalyticsFailureKind = 'invalid_query' | 'service_unavailable' | 'other';

export function analyticsFailureKind(message: string | null | undefined): AnalyticsFailureKind {
  const text = message ?? '';
  if (/\(400\)|\(409\)|\(422\)|malformed query|unsupported|invalid|rejected/i.test(text)) return 'invalid_query';
  if (/\(502\)|\(503\)|\(504\)|unavailable|timeout|timed out|network|disconnected/i.test(text)) return 'service_unavailable';
  return 'other';
}

export function analyticsFailureCopy(message: string | null | undefined): { readonly title: string; readonly message: string } {
  switch (analyticsFailureKind(message)) {
    case 'invalid_query': return { title: "We couldn't show this chart", message: "This mix of choices isn't available for this measurement. Change the chart options and try again." };
    case 'service_unavailable': return { title: "We couldn't load the charts", message: "The Observatory isn't answering right now. Try again, or pick a shorter period." };
    default: return { title: "We couldn't load the charts", message: 'The answer could not be read. Try again, or pick a shorter period.' };
  }
}

/** The settled check for the header Refresh: a load is in flight while 'loading', or 'stale' without an error. */
export function isAnalyticsSettled(resource: Pick<AnalyticsResource, 'state' | 'error'>): boolean {
  if (resource.state === 'loading') return false;
  if (resource.state === 'stale') return resource.error !== null;
  return true;
}

/** "Some data is missing" notice, or null when everything is in. */
export function dataNotice(snapshot: OperationalAnalyticsSnapshot): { readonly title: string; readonly lines: ReadonlyArray<string> } | null {
  const lines: string[] = [];
  if (snapshot.freshness.state === 'stale') {
    const lag = lagLabel(snapshot.freshness.lagMs);
    lines.push(lag ? `Recent records are still arriving (${lag} behind).` : 'Recent records are still arriving.');
  } else if (snapshot.freshness.state === 'unavailable') {
    lines.push("We can't tell how up to date these records are.");
  }
  const reasons = snapshot.partialReasons.filter((reason) => !(reason === 'late_data' && snapshot.freshness.state === 'stale'));
  if (reasons.length) lines.push(`Not everything is shown, because ${reasons.map(partialReasonLabel).join(', and ')}.`);
  else if (snapshot.partial && !lines.length) lines.push('Some records were not included.');
  if (snapshot.unavailableSignals.length) lines.push(`Not reported: ${snapshot.unavailableSignals.map(unavailableSignalLabel).join(', ')}.`);
  return lines.length ? { title: 'Some data is missing', lines } : null;
}

export type SeriesStat = { readonly label: string; readonly value: string };
export type SeriesBar = { readonly key: string; readonly height: number; readonly empty: boolean };
export type SeriesRow = { readonly key: string; readonly start: string; readonly end: string; readonly value: string; readonly uses: string; readonly state: string };
export type SeriesView = {
  readonly key: string;
  readonly title: string;
  readonly context: string | null;
  readonly meta: string;
  readonly partial: boolean;
  readonly pill: string;
  readonly scale: string;
  readonly stats: ReadonlyArray<SeriesStat>;
  readonly bars: ReadonlyArray<SeriesBar>;
  readonly rows: ReadonlyArray<SeriesRow>;
  readonly hasGaps: boolean;
};

/** Where a model service runs, for provider lines ("On this computer" / "Online"). */
export function providerContext(provider: string | undefined): string | null {
  if (!provider) return null;
  return /ollama|local/i.test(provider) ? 'On this computer' : 'Online';
}

export function seriesTitle(series: Pick<AnalyticsSeries, 'seriesKey' | 'facets'>, groupBy: AnalyticsGroupBy): string {
  if (groupBy === 'none') return 'All measurements';
  const facets = series.facets as Record<string, string | undefined>;
  const values = Object.values(facets).filter((value): value is string => Boolean(value));
  return values.join(' · ') || series.seriesKey || 'All measurements';
}

function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** One line of the chart, ready for its card and its "Show as table". */
export function seriesView(series: AnalyticsSeries, snapshot: OperationalAnalyticsSnapshot): SeriesView {
  const unit = snapshot.query.unit;
  const isTime = unit === 'milliseconds';
  const points = series.points.slice(0, MAX_POINTS_PER_LINE);
  const max = Math.max(0, ...points.map((point) => point.value ?? 0));
  const latest = [...points].reverse().find((point) => point.value !== null);
  const summary = series.summary;
  const uses = formatCount(summary.sampleCount);
  return {
    key: series.seriesKey,
    title: seriesTitle(series, snapshot.query.groupBy),
    context: snapshot.query.groupBy === 'provider' ? providerContext(series.facets.provider) : null,
    meta: `${uses} ${summary.sampleCount === 1 ? 'use' : 'uses'} · ${series.partial ? 'some data missing' : series.availability === 'available' ? 'all data in' : availabilityLabel(series.availability).toLowerCase()}`,
    partial: series.partial,
    pill: series.partial ? 'Partial' : availabilityLabel(series.availability),
    scale: `0 – ${formatMeasure(max, unit)}`,
    stats: [
      { label: 'Latest', value: formatMeasure(latest?.value ?? null, unit) },
      { label: isTime ? 'Fastest' : 'Lowest', value: formatMeasure(summary.minimum, unit) },
      { label: 'Average', value: formatMeasure(summary.average, unit) },
      { label: isTime ? 'Slowest' : 'Highest', value: formatMeasure(summary.maximum, unit) },
      { label: 'Uses', value: uses },
    ],
    bars: points.map((point) => ({
      key: point.startAt,
      empty: point.value === null,
      height: point.value === null || max <= 0 ? 0 : Math.max(3, Math.round((point.value / max) * 100)),
    })),
    rows: points.map((point) => ({
      key: point.startAt,
      start: shortTime(point.startAt),
      end: shortTime(point.endAt),
      value: point.value === null ? 'No uses' : formatMeasure(point.value, unit),
      uses: formatCount(point.sampleCount),
      state: availabilityLabel(point.availability, point.partial),
    })),
    hasGaps: points.some((point) => point.value === null),
  };
}

export type BreakdownRow = { readonly key: string; readonly group: string; readonly value: string; readonly count: string; readonly state: string };

export function breakdownRows(snapshot: OperationalAnalyticsSnapshot): ReadonlyArray<BreakdownRow> {
  return snapshot.breakdowns.map((item) => ({
    key: `${item.groupBy}:${item.value}`,
    group: groupLabel(item.groupBy),
    value: item.value.replaceAll('_', ' ').replace(/^\S/, (character) => character.toUpperCase()),
    count: formatCount(item.count),
    state: item.partial ? 'Partial' : 'Complete',
  }));
}

/** Empty-state message: "Nothing was recorded for Tools in the last hour." */
export function emptyMessage(focus: AnalyticsFocus, period: ChartPeriod): string {
  const area = FOCUS_OPTIONS.find((option) => option.value === focus)?.label ?? 'Everything';
  const when = period === 'custom' ? 'between the dates you picked' : `in the ${periodLabel(period).toLowerCase()}`;
  const subject = focus === 'all' ? 'anywhere in Aura' : `for ${area}`;
  return `Nothing was recorded ${subject} ${when}. That isn't zero, there's just no data yet.`;
}
