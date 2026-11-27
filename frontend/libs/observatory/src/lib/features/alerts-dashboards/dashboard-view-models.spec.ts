import { describe, expect, it } from 'vitest';
import type { AnalyticsSeries, Dashboard, DashboardPreset } from '@aura/observatory-api-client';
import type { DashboardExecution } from '../operations/operations-workspace.store';
import {
  chartAriaLabel, chartGeometry, dashboardDescription, findDashboard, formatMeasure, healthRows, metricLabel, panelDataFrom, panelSubtitle,
  panelViewState, regressionDecisionLabel, seriesLabel, statTiles,
} from './dashboard-view-models';

const series = (values: ReadonlyArray<number | null>): AnalyticsSeries => ({
  seriesKey: 'aura.chat.replies', facets: {} as AnalyticsSeries['facets'], availability: 'available', partial: false,
  summary: { sampleCount: 1235, minimum: 400, maximum: 31200, average: 900, p50: 800, p90: 3000, p95: 4800, p99: 20000, ratePerInterval: null, rateIntervalSeconds: null },
  points: values.map((value, index) => ({ startAt: `2026-11-26T0${index}:00:00Z`, endAt: `2026-11-26T0${index + 1}:00:00Z`, value, sampleCount: value === null ? 0 : 1, availability: value === null ? 'no_data' : 'available', partial: false })),
});

const execution = (overrides: Partial<DashboardExecution> = {}): DashboardExecution => ({
  state: 'ready', kind: 'run_search', snapshot: null, result: null, freshness: { state: 'fresh', measuredAt: '2026-11-26T10:40:00Z', lagMs: 0 },
  snapshotAt: '2026-11-26T10:41:00Z', nextCursor: null, error: null, ...overrides,
});
const someResult = { kind: 'run_search', value: { items: [], nextCursor: null, snapshotAt: '', latestObservationId: null } } as DashboardExecution['result'];

describe('dashboard lookup', () => {
  const own = { dashboardId: 'd-1', dashboardVersion: '2', name: 'Morning check', description: 'Errors first.', createdAt: '2026-11-12T00:00:00Z', panels: [{}] } as unknown as Dashboard;
  const preset = { presetId: 'aura_health', presetVersion: '2', kind: 'system', name: 'Aura health', panels: [{}, {}, {}], immutable: true } as unknown as DashboardPreset;

  it('finds own dashboards first, then ready-made ones', () => {
    expect(findDashboard('d-1', [own], [preset])?.kind).toBe('own');
    expect(findDashboard('aura_health', [own], [preset])?.kind).toBe('preset');
    expect(findDashboard('nope', [own], [preset])).toBeNull();
    expect(findDashboard(undefined, [own], [preset])).toBeNull();
  });

  it('describes a dashboard with its panel count', () => {
    expect(dashboardDescription({ kind: 'own', dashboard: own })).toBe('Errors first. 1 panel, each one fetched on its own.');
    expect(dashboardDescription({ kind: 'preset', preset })).toBe('How each part of Aura is doing, hour by hour. 3 panels, each one fetched on its own.');
  });
});

describe('panel wording and state', () => {
  it('labels panels plainly', () => {
    expect(metricLabel('operation_duration_ms')).toBe('task speed');
    expect(metricLabel('tool_timeout_count')).toBe('tool timeout');
    expect(panelSubtitle('line', { kind: 'analytics', metric: 'errors', window: 'twenty_four_hours' } as never)).toBe('Line chart · errors · last 24 hours');
    expect(panelSubtitle('comparison', null)).toBe('Two runs side by side');
    expect(regressionDecisionLabel('regressed')).toBe('Got worse');
    expect(regressionDecisionLabel('inconclusive')).toBe('Not sure');
    expect(regressionDecisionLabel('unchanged')).toBe('No change');
  });

  it('separates refresh failures with earlier numbers from panels with nothing to show', () => {
    expect(panelViewState(execution({ state: 'loading' }))).toBe('loading');
    expect(panelViewState(execution({ state: 'loading', result: someResult }))).toBe('refreshing');
    expect(panelViewState(execution({ state: 'error', result: someResult }))).toBe('refresh-failed');
    expect(panelViewState(execution({ state: 'error' }))).toBe('no-numbers');
    expect(panelViewState(execution({ state: 'unavailable' }))).toBe('no-numbers');
    expect(panelViewState(execution({ state: 'incompatible', result: someResult }))).toBe('incompatible');
    expect(panelViewState(execution({ state: 'partial', result: someResult }))).toBe('ready');
  });

  it('uses the measured time for "Data from"', () => {
    expect(panelDataFrom(execution(), Date.parse('2026-11-26T12:00:00Z'))).toMatch(/^Data from \d\d:\d\d$/);
    expect(panelDataFrom(execution({ freshness: null, snapshotAt: null }))).toBeNull();
  });
});

describe('values and charts', () => {
  it('formats by unit and never turns missing data into zero', () => {
    expect(formatMeasure(2500, 'milliseconds')).toBe('2.50 s');
    expect(formatMeasure(1204, 'count')).toBe('1,204');
    expect(formatMeasure(0.02, 'ratio')).toBe('2.0%');
    expect(formatMeasure(null, 'count')).toBe('No data');
    expect(seriesLabel(series([1]))).toBe('Replies');
  });

  it('builds summary numbers', () => {
    expect(statTiles(series([1]), 'milliseconds').map((tile) => `${tile.label}: ${tile.value}`)).toEqual([
      'Uses: 1,235', 'Fastest: 400 ms', 'Slow end (1 in 20 slower): 4.80 s', 'Slowest: 31.2 s',
    ]);
  });

  it('splits lines at missing points and skips their bars', () => {
    const geometry = chartGeometry(series([1, 2, null, 4]));
    expect(geometry.segments).toHaveLength(2);
    expect(geometry.areas).toHaveLength(2);
    expect(geometry.bars[2]).toBeNull();
    expect(geometry.bars[3]?.height).toBeGreaterThan(geometry.bars[0]?.height ?? 0);
    expect(geometry.min).toBe(0);
    expect(geometry.max).toBe(4);
    expect(chartGeometry(series([null, null]))).toMatchObject({ segments: [], min: null, max: null });
  });

  it('describes a chart for screen readers', () => {
    expect(chartAriaLabel('Errors per hour', 'bar', series([1, null, 3]), 'count')).toBe('Errors per hour, bar chart for Replies: 2 of 3 points have data, from 1 to 3. The numbers are in the table below.');
    expect(chartAriaLabel('Errors per hour', 'bar', series([null]), 'count')).toContain('no data in this period');
  });

  it('builds part health rows newest first', () => {
    const rows = healthRows([
      { startAt: '2026-11-26T07:00:00Z', endAt: '2026-11-26T08:00:00Z', summary: { sampleCount: 41, latencyP50Ms: 900, latencyP95Ms: 3800, errorRate: 0, outcomes: { succeeded: 41, failed: 0, cancelled: 0, unknown: 0 } } },
      { startAt: '2026-11-26T10:00:00Z', endAt: '2026-11-26T11:00:00Z', summary: { sampleCount: 84, latencyP50Ms: null, latencyP95Ms: 4600, errorRate: 0.02, outcomes: { succeeded: 82, failed: 2, cancelled: 0, unknown: 0 } } },
    ]);
    expect(rows.map((row) => [row.uses, row.typical, row.slowEnd, row.failed])).toEqual([['84', 'No data', '4.60 s', '2%'], ['41', '900 ms', '3.80 s', '0%']]);
  });
});
