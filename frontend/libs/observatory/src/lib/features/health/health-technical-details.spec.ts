import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ObservatoryHealthHistory, ObservatorySnapshot } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsHealthTechnicalDetailsComponent } from './health-technical-details.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const health = {
  snapshotId: '00000000-0000-4000-8000-000000000001',
  observedAt: '2026-11-26T10:42:00Z',
  state: 'delayed',
  intakeLagMs: 7200,
  visibilityWatermark: 18_402,
  visibilityLagCount: 3,
  rejectionReasons: [] as { reason: string; count: number }[],
  duplicateCount: 1,
  storageLatency: { sampleCount: 240, latestMs: 12, p50Ms: 9, p95Ms: 31 },
  queryLatency: { sampleCount: 240, latestMs: 48, p50Ms: 35, p95Ms: 120 },
  queryFreshnessLagMs: 40_000,
  workerHeartbeatAt: '2026-11-26T10:41:52Z',
  workerHeartbeatAgeMs: 8000,
  backlogCount: 0,
  oldestBacklogAgeMs: null,
};

function snapshot(overrides: Partial<ObservatorySnapshot> = {}, rejectionReasons = health.rejectionReasons): ObservatorySnapshot {
  return {
    overview: {
      observedAt: '2026-11-26T10:42:00Z',
      systemState: 'healthy',
      ingest: { state: 'healthy', counts: { accepted: 1936, rejected: 2, duplicate: 1, malformed: 2, storageFailure: 0 }, lastAcceptedAt: null, lastFailureAt: null },
      observationCount: 52_000,
      runCount: 4_100,
      latestObservationId: null,
      health: { ...health, rejectionReasons },
    },
    runs: null,
    components: null,
    deployments: null,
    state: 'ready',
    lastUpdatedAt: '2026-11-26T10:42:00Z',
    lastEventId: null,
    error: null,
    partial: false,
    resourceErrors: [],
    ...overrides,
  } as ObservatorySnapshot;
}

function render(snap: ObservatorySnapshot, history: ObservatoryHealthHistory, liveDisconnected = false) {
  const store = {
    snapshot: signal(snap),
    healthHistory: signal(history),
    liveDisconnected: signal(liveDisconnected),
    load: vi.fn(),
    refreshHealthHistory: vi.fn(),
    reconnectLive: vi.fn(),
  };
  TestBed.configureTestingModule({ providers: [{ provide: ObservatoryStore, useValue: store }] });
  const fixture = TestBed.createComponent(ObsHealthTechnicalDetailsComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, store };
}

const button = (el: HTMLElement, text: string) => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.includes(text)) as HTMLButtonElement | undefined;

describe('ObsHealthTechnicalDetailsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('keeps every self-monitoring metric behind "Show technical details"', () => {
    const { el } = render(snapshot(), { page: null, state: 'empty', error: null });
    expect(el.querySelector('details > summary')?.textContent).toContain('Show technical details');
    const text = el.textContent ?? '';
    for (const label of ['Intake lag', 'Query freshness lag', 'Visibility watermark', 'Visibility lag', 'Pending receipts', 'Oldest pending', 'Worker heartbeat age', 'Last heartbeat', 'Storage latest / P50 / P95', 'Query latest / P50 / P95', 'Storage samples', 'Query samples', 'Intake state', 'Storage failures, all time', 'Accepted, all time', 'Duplicates, all time', 'Rejected, all time', 'Malformed, all time', 'Observations stored', 'Runs stored']) {
      expect(text).toContain(label);
    }
    expect(text).toContain('7.2 s');
    expect(text).toContain('12 ms / 9 ms / 31 ms');
    expect(text).toContain('1,936');
    expect(text).toContain('Delayed');
    expect(text).toContain('Live updates on');
    expect(text).toContain('No refused messages in this snapshot.');
    expect(text).toContain('No health snapshots have been recorded yet.');
  });

  it('lists rejection reasons with plain labels and codes', () => {
    const { el } = render(snapshot({}, [{ reason: 'malformed', count: 2 }, { reason: 'payload_too_large', count: 1 }]), { page: null, state: 'empty', error: null });
    const rows = Array.from(el.querySelectorAll('table tbody tr')).map((row) => [row.querySelector('th')?.textContent?.replace(/\s+/g, ' ').trim(), row.querySelector('td')?.textContent?.trim()]);
    expect(rows).toEqual([['Malformed message malformed', '2'], ['Message too large payload_too_large', '1']]);
    expect(el.textContent).toContain('Rejection reasons 3');
  });

  it('offers Retry health snapshot when self-monitoring is unavailable', () => {
    const { el, store } = render(snapshot({ state: 'error', overview: null, error: 'Observatory request failed (503)' }), { page: null, state: 'error', error: 'x' });
    expect(el.textContent).toContain('Self-monitoring is unavailable');
    button(el, 'Retry health snapshot')?.click();
    expect(store.load).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Health history is unavailable.');
    button(el, 'Retry history')?.click();
    expect(store.refreshHealthHistory).toHaveBeenCalledTimes(1);
  });

  it('shows Reconnect live updates and the partial notice', () => {
    const { el, store } = render(snapshot({ state: 'disconnected', error: 'Live updates are disconnected. Reconnecting…', partial: true, resourceErrors: ['runs'] }), { page: null, state: 'stale', error: null }, true);
    expect(el.textContent).toContain('Live updates are disconnected.');
    expect(el.textContent).toContain('Not refreshed: runs.');
    expect(el.textContent).toContain('Showing the last known health history');
    button(el, 'Reconnect live updates')?.click();
    expect(store.reconnectLive).toHaveBeenCalledTimes(1);
  });

  it('renders the history table and the backlog trend', () => {
    const items = [0, 12].map((backlogCount, index) => ({ ...health, snapshotId: `00000000-0000-4000-8000-00000000000${index}`, backlogCount, state: index ? 'delayed' : 'healthy' }));
    const { el, store } = render(snapshot(), { page: { items, nextCursor: null, snapshotAt: '2026-11-26T10:42:00Z' }, state: 'ready', error: null } as ObservatoryHealthHistory);
    const history = el.querySelector('obs-health-history') as HTMLElement;
    expect(history.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(history.textContent).toContain('Latest 0 waiting');
    expect(history.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toContain('Waiting receipts per health snapshot');
    expect(history.textContent).toContain('Showing 2 recent snapshots, newest first.');
    button(history, 'Refresh history')?.click();
    expect(store.refreshHealthHistory).toHaveBeenCalledTimes(1);
  });
});
