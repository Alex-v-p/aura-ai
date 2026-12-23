import type { AnalyticsMetricCatalogue, AnalyticsMetricDefinition, OperationalAnalyticsSnapshot } from '@aura/observatory-api-client';
import { describe, expect, it } from 'vitest';
import type { AnalyticsFilters } from '../../observatory-models';
import { bucketSummary, formatMeasure, groupSummary, metricLabel } from './charts-labels';
import {
  analyticsFailureCopy,
  analyticsFailureKind,
  applyDraft,
  breakdownRows,
  checkCustomRange,
  dataNotice,
  draftFromFilters,
  emptyMessage,
  filtersForFocus,
  focusOptionsFor,
  isAnalyticsSettled,
  localDateTimeToUtc,
  periodFromFilters,
  providerContext,
  querySummaryParts,
  resolvePeriod,
  seriesView,
  utcToLocalDateTime,
  validateFilters,
} from './charts-query';

const definition = (overrides: Partial<AnalyticsMetricDefinition> = {}): AnalyticsMetricDefinition => ({
  metric: 'operation_duration_ms', unit: 'milliseconds', focusAreas: ['all'], supportedAggregations: ['p50', 'p95', 'average'],
  supportedGroupings: ['none', 'provider', 'component'], availability: 'available', unavailableSignals: [], ...overrides,
});
const catalogue: Pick<AnalyticsMetricCatalogue, 'items'> = {
  items: [
    definition(),
    definition({ metric: 'errors', unit: 'count', supportedAggregations: ['sum', 'count'], supportedGroupings: ['none', 'error_class'] }),
    definition({ metric: 'tool_execution_duration_ms', focusAreas: ['tool'], supportedGroupings: ['none', 'outcome'] }),
  ],
};
const filters: AnalyticsFilters = { focus: 'all', metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p95', bucket: 'auto', groupBy: 'component' };

const snapshot = (overrides: Partial<OperationalAnalyticsSnapshot> = {}): OperationalAnalyticsSnapshot => ({
  snapshotAt: '2026-11-26T10:00:00Z',
  query: { metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p50', focus: 'all', from: '2026-11-19T10:00:00Z', to: '2026-11-26T10:00:00Z', bucket: 'six_hours', bucketSeconds: 21_600, groupBy: 'provider', filters: {}, seriesLimit: 12, pointLimit: 200 },
  percentileMethod: 'clickhouse_quantile_exact',
  series: [{
    seriesKey: 'ollama', facets: { provider: 'ollama' }, availability: 'available', partial: false,
    summary: { sampleCount: 1402, minimum: 400, maximum: 5900, average: 1300, p50: 1100, p90: null, p95: null, p99: null, ratePerInterval: null, rateIntervalSeconds: null },
    points: [
      { startAt: '2026-11-19T10:00:00Z', endAt: '2026-11-19T16:00:00Z', value: 5900, sampleCount: 10, availability: 'available', partial: false },
      { startAt: '2026-11-19T16:00:00Z', endAt: '2026-11-19T22:00:00Z', value: null, sampleCount: 0, availability: 'no_data', partial: false },
      { startAt: '2026-11-19T22:00:00Z', endAt: '2026-11-20T04:00:00Z', value: 400, sampleCount: 3, availability: 'available', partial: true },
    ],
  }],
  breakdowns: [{ groupBy: 'outcome', value: 'succeeded', count: 1889, partial: false }, { groupBy: 'error_class', value: 'model_timeout', count: 14, partial: true }],
  freshness: { latestObservedAt: '2026-11-26T09:58:00Z', lagMs: 120_000, state: 'fresh' },
  partial: false, partialReasons: [], unavailableSignals: [],
  scan: { scannedRows: 1914, scanLimit: 1_000_000, executionMs: 42, executionLimitMs: 5000 },
  capturePolicy: 'metadata_only',
  ...overrides,
});

describe('activity chart labels', () => {
  it('uses plain words and never a zero for missing values', () => {
    expect(metricLabel('operation_duration_ms')).toBe('How long each task took');
    expect(metricLabel('workflow_wait_lag_ms')).toBe('Workflow wait lag');
    expect(formatMeasure(null, 'milliseconds')).toBe('No data');
    expect(formatMeasure(420, 'milliseconds')).toBe('420 ms');
    expect(formatMeasure(5_900, 'milliseconds')).toBe('5.9 s');
    expect(formatMeasure(0.25, 'ratio')).toBe('25.0%');
    expect(formatMeasure(1402, 'count')).toBe('1,402');
    expect(groupSummary('provider')).toBe('One line per model service');
    expect(groupSummary('none')).toBe('One line');
    expect(bucketSummary(21_600)).toBe('A point every 6 hours');
    expect(bucketSummary(3_600)).toBe('A point every hour');
  });
});

describe('activity chart periods', () => {
  const now = Date.parse('2026-11-26T10:00:30Z');

  it('resolves presets to a window that ends now and recognises them again', () => {
    const window = resolvePeriod('last_7_days', now);
    expect(window).toEqual({ from: '2026-11-19T10:00:00.000Z', to: '2026-11-26T10:00:00.000Z' });
    expect(periodFromFilters(window)).toBe('last_7_days');
    expect(periodFromFilters(resolvePeriod('last_hour', now))).toBe('last_hour');
    expect(periodFromFilters({})).toBe('last_7_days');
    expect(periodFromFilters({ from: '2026-11-01T00:00:00Z', to: '2026-11-03T05:00:00Z' })).toBe('custom');
  });

  it('reads date fields in your own time and round-trips them', () => {
    const utc = localDateTimeToUtc('2026-10-01T00:00');
    expect(utc).toBe(new Date('2026-10-01T00:00').toISOString());
    expect(utcToLocalDateTime(utc)).toBe('2026-10-01T00:00');
    expect(localDateTimeToUtc('not a date')).toBeNull();
  });

  it('blocks out-of-order and longer than 31 day ranges', () => {
    expect(checkCustomRange('', '2026-10-01T00:00')).toEqual({ error: 'Pick a start and an end.' });
    expect(checkCustomRange('2026-10-02T00:00', '2026-10-01T00:00')).toEqual({ error: 'The start must be before the end.' });
    expect(checkCustomRange('2026-06-01T00:00', '2026-09-26T00:00')).toEqual({ error: "That's 117 days. Pick 31 days or less." });
    expect(checkCustomRange('2026-10-01T00:00', '2026-10-08T00:00')).toHaveProperty('from');
  });
});

describe('activity chart query', () => {
  it('keeps only choices the measurement supports', () => {
    expect(validateFilters(catalogue, { ...filters, metric: 'errors', aggregation: 'p95', groupBy: 'provider' })).toMatchObject({ metric: 'errors', unit: 'count', aggregation: 'sum', groupBy: 'none' });
    expect(validateFilters(null, filters)).toBe(filters);
  });

  it('opens an area with its usual measurement and lists only supported areas', () => {
    expect(filtersForFocus(catalogue, filters, 'tool')).toMatchObject({ focus: 'tool', metric: 'tool_execution_duration_ms', groupBy: 'none' });
    expect(focusOptionsFor(catalogue).map((option) => option.label)).toEqual(['Everything', 'Tools']);
    expect(focusOptionsFor(null)).toHaveLength(7);
  });

  it('applies the options sheet, or returns the range error and keeps the filters', () => {
    const now = Date.parse('2026-11-26T10:00:00Z');
    const draft = { ...draftFromFilters(filters, 'last_24_hours'), metric: 'errors' as const, groupBy: 'error_class' as const, aggregation: 'sum' as const };
    const applied = applyDraft(catalogue, filters, draft, now);
    expect(applied).toEqual({ filters: expect.objectContaining({ metric: 'errors', unit: 'count', groupBy: 'error_class', from: '2026-11-25T10:00:00.000Z', to: '2026-11-26T10:00:00.000Z' }) });
    expect(applyDraft(catalogue, filters, { ...draft, period: 'custom', fromLocal: '2026-06-01T00:00', toLocal: '2026-09-26T00:00' }, now)).toEqual({ error: "That's 117 days. Pick 31 days or less." });
  });

  it('says the applied query in words', () => {
    expect(querySummaryParts({ ...filters, aggregation: 'p50', groupBy: 'provider' }, 'last_7_days', snapshot())).toEqual(['How long each task took', 'Typical (median)', 'Last 7 days', 'One line per model service', 'A point every 6 hours']);
  });

  it('classifies failures without showing raw errors', () => {
    expect(analyticsFailureKind('Request failed (422)')).toBe('invalid_query');
    expect(analyticsFailureKind('Service unavailable (503)')).toBe('service_unavailable');
    expect(analyticsFailureKind('Operational analytics response is malformed.')).toBe('other');
    expect(analyticsFailureCopy('timeout').title).toBe("We couldn't load the charts");
  });

  it('settles the header refresh only when a load has finished', () => {
    expect(isAnalyticsSettled({ state: 'loading', error: null })).toBe(false);
    expect(isAnalyticsSettled({ state: 'stale', error: null })).toBe(false);
    expect(isAnalyticsSettled({ state: 'stale', error: 'failed' })).toBe(true);
    expect(isAnalyticsSettled({ state: 'ready', error: null })).toBe(true);
  });
});

describe('activity chart lines and notices', () => {
  it('builds a line with gaps as "No uses", never as a zero', () => {
    const view = seriesView(snapshot().series[0], snapshot());
    expect(view.title).toBe('ollama');
    expect(view.context).toBe('On this computer');
    expect(view.meta).toBe('1,402 uses · all data in');
    expect(view.stats.map((stat) => stat.label)).toEqual(['Latest', 'Fastest', 'Average', 'Slowest', 'Uses']);
    expect(view.stats[1].value).toBe('400 ms');
    expect(view.bars.map((bar) => bar.empty)).toEqual([false, true, false]);
    expect(view.bars[0].height).toBe(100);
    expect(view.rows[1].value).toBe('No uses');
    expect(view.rows[2].state).toBe('Partial');
    expect(view.hasGaps).toBe(true);
    expect(providerContext('openai')).toBe('Online');
  });

  it('labels breakdown rows in plain words', () => {
    expect(breakdownRows(snapshot())).toEqual([
      { key: 'outcome:succeeded', group: 'Result', value: 'Succeeded', count: '1,889', state: 'Complete' },
      { key: 'error_class:model_timeout', group: 'Kind of error', value: 'Model timeout', count: '14', state: 'Partial' },
    ]);
  });

  it('explains partial and missing signals', () => {
    expect(dataNotice(snapshot())).toBeNull();
    const notice = dataNotice(snapshot({ freshness: { latestObservedAt: null, lagMs: 120_000, state: 'stale' }, partial: true, partialReasons: ['late_data', 'series_limit'], unavailableSignals: ['model_identity'] }));
    expect(notice?.title).toBe('Some data is missing');
    expect(notice?.lines).toEqual([
      'Recent records are still arriving (about 2 minutes behind).',
      'Not everything is shown, because there were more lines than can be shown (up to 12).',
      'Not reported: model names.',
    ]);
  });

  it('words the empty state as "no data", not zero', () => {
    expect(emptyMessage('tool', 'last_hour')).toBe("Nothing was recorded for Tools in the last hour. That isn't zero, there's just no data yet.");
  });
});
