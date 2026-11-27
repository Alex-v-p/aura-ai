import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { AnalyticsMetricCatalogue, OperationalAnalyticsSnapshot, SavedQuery } from '@aura/observatory-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AnalyticsFilters, AnalyticsResource } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ObsChartsPageComponent } from './charts-page.component';
import { ObsSavedViewsPageComponent } from './saved-views-page.component';

const filters: AnalyticsFilters = { focus: 'all', metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p50', bucket: 'auto', groupBy: 'provider' };
const catalogue = {
  snapshotAt: '2026-11-26T10:00:00Z', capturePolicy: 'metadata_only', limits: {},
  items: [
    { metric: 'operation_duration_ms', unit: 'milliseconds', focusAreas: ['all'], supportedAggregations: ['p50', 'p95'], supportedGroupings: ['none', 'provider'], availability: 'available', unavailableSignals: [] },
    { metric: 'tool_execution_duration_ms', unit: 'milliseconds', focusAreas: ['tool'], supportedAggregations: ['p50'], supportedGroupings: ['none'], availability: 'available', unavailableSignals: [] },
  ],
} as unknown as AnalyticsMetricCatalogue;

function snapshot(seriesCount: number): OperationalAnalyticsSnapshot {
  return {
    snapshotAt: '2026-11-26T10:00:00Z',
    query: { metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p50', focus: 'all', from: '2026-11-19T10:00:00Z', to: '2026-11-26T10:00:00Z', bucket: 'six_hours', bucketSeconds: 21_600, groupBy: 'provider', filters: {}, seriesLimit: 12, pointLimit: 200 },
    percentileMethod: 'clickhouse_quantile_exact',
    series: Array.from({ length: seriesCount }, (_, index) => ({
      seriesKey: `provider-${index}`, facets: { provider: index === 0 ? 'ollama' : `service-${index}` }, availability: 'available' as const, partial: index === 1,
      summary: { sampleCount: 10, minimum: 400, maximum: 5900, average: 1300, p50: 1100, p90: null, p95: null, p99: null, ratePerInterval: null, rateIntervalSeconds: null },
      points: [{ startAt: '2026-11-19T10:00:00Z', endAt: '2026-11-19T16:00:00Z', value: 900, sampleCount: 10, availability: 'available' as const, partial: false }],
    })),
    breakdowns: [{ groupBy: 'outcome', value: 'succeeded', count: 1889, partial: false }],
    freshness: { latestObservedAt: null, lagMs: null, state: 'fresh' },
    partial: false, partialReasons: [], unavailableSignals: [],
    scan: { scannedRows: 1914, scanLimit: 1_000_000, executionMs: 42, executionLimitMs: 5000 },
    capturePolicy: 'metadata_only',
  };
}

function observatoryStore(resource: AnalyticsResource) {
  const analyticsFilters = signal<AnalyticsFilters>(filters);
  return {
    analytics: signal<AnalyticsResource>(resource),
    analyticsFilters,
    activateAnalyticsView: vi.fn(),
    deactivateAnalyticsView: vi.fn(),
    refreshAnalytics: vi.fn(),
    setAnalyticsFilters: vi.fn((next: AnalyticsFilters) => analyticsFilters.set(next)),
  };
}

function operationsStore(queries: ReadonlyArray<SavedQuery> | null = []) {
  return {
    state: signal<string>(queries ? 'ready' : 'loading'),
    data: signal({ queries: queries ? { items: queries, nextCursor: null, snapshotAt: '2026-11-26T10:00:00Z', partial: false } : null }),
    lastFetchedAt: signal<string | null>(null),
    retainLive: vi.fn(),
    releaseLive: vi.fn(),
    refresh: vi.fn(),
    createSavedQuery: vi.fn(async () => undefined),
    deleteSavedQuery: vi.fn(async () => undefined),
    busyAction: signal<string | null>(null),
  };
}

function renderCharts(resource: AnalyticsResource, ops = operationsStore()) {
  const store = observatoryStore(resource);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ObservatoryStore, useValue: store }, { provide: OperationsWorkspaceStore, useValue: ops }] });
  const fixture = TestBed.createComponent(ObsChartsPageComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  return { fixture, store, ops, root: fixture.nativeElement as HTMLElement };
}

describe('Activity charts page', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('activates analytics, asks for the last 7 days and shows a chart skeleton while loading', () => {
    const { store, root, fixture } = renderCharts({ catalogue: null, snapshot: null, state: 'loading', error: null });
    expect(store.activateAnalyticsView).toHaveBeenCalled();
    const requested = store.setAnalyticsFilters.mock.calls[0][0] as AnalyticsFilters;
    expect(Date.parse(requested.to ?? '') - Date.parse(requested.from ?? '')).toBe(7 * 24 * 3_600_000);
    expect(root.querySelector('aura-loading-state')).not.toBeNull();
    expect(root.textContent).toContain('Last 7 days');
    fixture.destroy();
    expect(store.deactivateAnalyticsView).toHaveBeenCalled();
  });

  it('shows a plain error with Try again when nothing loaded', () => {
    const { root, store } = renderCharts({ catalogue: null, snapshot: null, state: 'error', error: 'Service unavailable (503)' });
    expect(root.textContent).toContain("We couldn't load the charts");
    expect(root.textContent).toContain("The Observatory isn't answering right now.");
    const before = store.setAnalyticsFilters.mock.calls.length;
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    expect(store.setAnalyticsFilters.mock.calls.length).toBe(before + 1);
  });

  it('says "No measurements in this period" instead of drawing zero', () => {
    const { root } = renderCharts({ catalogue, snapshot: snapshot(0), state: 'empty', error: null });
    expect(root.textContent).toContain('No measurements in this period');
    expect(root.textContent).toContain("That isn't zero");
  });

  it('renders lines, the results table, the summary in words and technical details', () => {
    const { root, fixture } = renderCharts({ catalogue, snapshot: snapshot(6), state: 'ready', error: null });
    expect(root.textContent).toContain('How long each task took');
    expect(root.textContent).toContain('One line per model service');
    expect(root.textContent).toContain('A point every 6 hours');
    expect(root.querySelectorAll('obs-chart-series-card')).toHaveLength(4);
    expect(root.textContent).toContain('On this computer');
    const more = Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Show 2 more lines')) as HTMLButtonElement;
    more.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('obs-chart-series-card')).toHaveLength(6);
    expect(root.textContent).toContain('Results and errors');
    expect(root.textContent).toContain('Succeeded');
    expect(root.textContent).toContain('Measurement operation_duration_ms');
    expect(root.textContent).toContain('Show as table');
  });

  it('switches area through the chips with that area\'s usual measurement', () => {
    const { root, store } = renderCharts({ catalogue, snapshot: snapshot(1), state: 'ready', error: null });
    const tools = Array.from(root.querySelectorAll<HTMLButtonElement>('button[auraChip]')).find((chip) => chip.textContent?.trim() === 'Tools');
    expect(tools).toBeTruthy();
    tools?.click();
    expect(store.analyticsFilters()).toMatchObject({ focus: 'tool', metric: 'tool_execution_duration_ms', groupBy: 'none' });
  });

  it('keeps earlier charts on screen when a refresh fails', () => {
    const { root } = renderCharts({ catalogue, snapshot: snapshot(1), state: 'stale', error: 'timeout' });
    expect(root.textContent).toContain('Showing earlier charts');
    expect(root.querySelectorAll('obs-chart-series-card')).toHaveLength(1);
  });

  it('reloads when the header Refresh is pressed and reports back when done', () => {
    const { store, fixture } = renderCharts({ catalogue, snapshot: snapshot(1), state: 'ready', error: null });
    const refresh = TestBed.inject(ObsRefreshService);
    const settled = vi.spyOn(refresh, 'settled');
    const before = store.setAnalyticsFilters.mock.calls.length;
    refresh.request();
    fixture.detectChanges();
    expect(store.setAnalyticsFilters.mock.calls.length).toBe(before + 1);
    store.analytics.set({ catalogue, snapshot: snapshot(1), state: 'ready', error: null });
    fixture.detectChanges();
    expect(settled).toHaveBeenCalled();
  });

  it('saves a view through the saved-query store and offers the dashboard next', async () => {
    const ops = operationsStore();
    const { root, fixture } = renderCharts({ catalogue, snapshot: snapshot(1), state: 'ready', error: null }, ops);
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Save view') as HTMLButtonElement).click();
    fixture.detectChanges();
    const name = root.querySelector<HTMLInputElement>('#save-view-name');
    expect(name?.value).toBe('How long each task took, last 7 days');
    root.querySelector<HTMLFormElement>('#save-view-form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(ops.createSavedQuery).toHaveBeenCalledWith('How long each task took, last 7 days', expect.objectContaining({ kind: 'analytics', metric: 'operation_duration_ms', window: 'seven_days' }));
  });
});

describe('Saved views page', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  function renderSaved(ops: ReturnType<typeof operationsStore>) {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: OperationsWorkspaceStore, useValue: ops }] });
    const fixture = TestBed.createComponent(ObsSavedViewsPageComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('shows row skeletons, then the empty state with a way to Activity charts', () => {
    const ops = operationsStore(null);
    const { root, fixture } = renderSaved(ops);
    expect(ops.retainLive).toHaveBeenCalled();
    expect(root.querySelector('aura-loading-state')).not.toBeNull();
    ops.data.set({ queries: { items: [], nextCursor: null, snapshotAt: '2026-11-26T10:00:00Z', partial: false } });
    ops.state.set('ready');
    fixture.detectChanges();
    expect(root.textContent).toContain('No saved views yet');
    expect(root.querySelector('a[href="/more/charts"]')).not.toBeNull();
  });

  it('lists saved views newest first, each with "Use in a dashboard", and says rename and delete are not available', () => {
    const ops = operationsStore([
      { queryId: 'q-1', queryVersion: '1', name: 'Errors today', createdAt: '2026-11-24T10:00:00Z', definition: { kind: 'analytics', metric: 'errors', unit: 'count', aggregation: 'sum', window: 'twenty_four_hours', bucket: 'auto', groupBy: 'component', focus: 'all', facets: [], seriesLimit: 12, pointLimit: 200 } },
    ]);
    const { root } = renderSaved(ops);
    expect(root.querySelector('tbody tr')?.textContent).toContain('Last 24 hours');
    const use = root.querySelector<HTMLAnchorElement>('tbody a');
    expect(use?.getAttribute('href')).toBe('/more/alerts/dashboards?view=q-1&version=1');
    expect(use?.getAttribute('aria-label')).toBe('Use in a dashboard: Errors today');
    expect(root.textContent).toContain("Saved views can't be renamed yet.");
    expect(root.textContent).toContain('version 1 · id q-1');
  });

  it('deletes a saved view only after confirming, then says so', async () => {
    const saved: SavedQuery = { queryId: 'q-1', queryVersion: '1', name: 'Errors today', createdAt: '2026-11-24T10:00:00Z', definition: { kind: 'analytics', metric: 'errors', unit: 'count', aggregation: 'sum', window: 'twenty_four_hours', bucket: 'auto', groupBy: 'component', focus: 'all', facets: [], seriesLimit: 12, pointLimit: 200 } };
    const ops = operationsStore([saved]);
    const { root, fixture } = renderSaved(ops);
    const remove = root.querySelector<HTMLButtonElement>('button[aria-label="Delete: Errors today"]');
    expect(remove?.textContent?.trim()).toBe('Delete');
    remove?.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Delete "Errors today"?');
    expect(ops.deleteSavedQuery).not.toHaveBeenCalled();
    (Array.from(root.querySelectorAll<HTMLButtonElement>('dialog[open] button')).find((button) => button.textContent?.trim() === 'Delete permanently'))?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(ops.deleteSavedQuery).toHaveBeenCalledWith(saved);
    expect(root.querySelector('obs-cleanup-confirm-dialog')).toBeNull();
  });

  it('holds the shared store live while open and releases it on leave', () => {
    const ops = operationsStore([]);
    const { fixture } = renderSaved(ops);
    expect(ops.retainLive).toHaveBeenCalledTimes(1);
    fixture.destroy();
    expect(ops.releaseLive).toHaveBeenCalledTimes(1);
  });
});
