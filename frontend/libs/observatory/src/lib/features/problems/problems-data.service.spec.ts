import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { FailedRunList, RunPage, RunSummary } from '@aura/observatory-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { ObsPeriodService, type ObsPeriod } from '../../ui/obs-period';
import { LIVE_RELOAD_DELAY_MS, ProblemsDataService, SLOW_SCAN_MAX_PAGES, effectiveWindow, periodKey } from './problems-data.service';

function run(runId: string, durationMs: number): RunSummary {
  return { runId, status: 'succeeded', startedAt: '2026-11-26T10:00:00Z', finishedAt: null, durationMs, model: 'qwen3:8b', deploymentId: 'dep', componentIds: ['aura.runtime.model_inference'], traceId: 't' };
}

const failedList: FailedRunList = {
  window: { from: '2026-11-26T00:00:00Z', to: '2026-11-26T15:00:00Z' },
  items: [{ runId: 'f1', failedAt: '2026-11-26T10:42:00Z', startedAt: null, durationMs: 30_600, model: 'qwen3:8b', traceId: null, errorClass: 'model_timeout', errorSummary: 'The model took too long to reply', componentId: 'aura.runtime.model_inference', operation: null }],
  totalFailed: 1,
  partial: false,
  capturePolicy: 'metadata_only',
};

const custom: ObsPeriod = { preset: 'custom', from: '2026-11-18T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

function setup(execute: (operation: string, input: { query: Record<string, unknown> }) => Promise<unknown>) {
  const gateway = { execute: vi.fn(execute) };
  const store = { requireSession: vi.fn() };
  TestBed.configureTestingModule({
    providers: [{ provide: OBSERVATORY_GATEWAY, useValue: gateway }, { provide: ObservatoryStore, useValue: store }, ObsPeriodService, ProblemsDataService],
  });
  return { service: TestBed.inject(ProblemsDataService), gateway, store };
}

describe('ProblemsDataService', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('keys presets by name and re-resolves them to end now', () => {
    expect(periodKey({ preset: 'today', from: 'a', to: 'b' })).toBe('today');
    expect(periodKey(custom)).toContain('custom|');
    expect(effectiveWindow(custom)).toBe(custom);
    const now = new Date('2026-11-26T15:00:00Z');
    expect(effectiveWindow({ preset: '7d', from: 'x', to: 'y' }, now).to).toBe(now.toISOString());
  });

  it('loads failed runs for the period and scans finished runs page by page for Slow', async () => {
    const { service, gateway } = setup(async (operation, input) => {
      if (operation === 'listFailedRuns') return failedList;
      const page: RunPage = input.query['cursor']
        ? { items: [run('b', 27_800)], nextCursor: null, snapshotAt: 'x', latestObservationId: null }
        : { items: [run('a', 21_300), run('c', 5_000)], nextCursor: 'next', snapshotAt: 'x', latestObservationId: null };
      return page;
    });
    await service.load(custom);
    expect(service.failedCount()).toBe(1);
    expect(service.failedGroups()[0].title).toBe('The model took too long to reply');
    expect(service.slow().runs.map((item) => item.runId)).toEqual(['b', 'a']);
    expect(service.slowCount()).toBe(2);
    expect(service.slow()).toMatchObject({ state: 'ready', scanned: 3, partial: false });
    const runsCall = gateway.execute.mock.calls.find(([operation]) => operation === 'listRuns');
    expect(runsCall?.[1].query).toMatchObject({ from: custom.from, to: custom.to, status: 'succeeded', page_size: 200 });
    const failedCall = gateway.execute.mock.calls.find(([operation]) => operation === 'listFailedRuns');
    expect(failedCall?.[1].query).toMatchObject({ limit: 50, to: custom.to });
  });

  it('stops the Slow scan at its bound and says it is partial', async () => {
    const { service, gateway } = setup(async (operation) => (operation === 'listFailedRuns'
      ? failedList
      : { items: [run(`r${Math.random()}`, 25_000)], nextCursor: 'more', snapshotAt: 'x', latestObservationId: null }));
    await service.load(custom);
    expect(gateway.execute.mock.calls.filter(([operation]) => operation === 'listRuns').length).toBe(SLOW_SCAN_MAX_PAGES);
    expect(service.slow().partial).toBe(true);
  });

  it('keeps the last lists when a reload of the same period fails, and errors without data', async () => {
    let fail = false;
    const { service } = setup(async (operation) => {
      if (fail) throw new Error('down');
      return operation === 'listFailedRuns' ? failedList : { items: [], nextCursor: null, snapshotAt: 'x', latestObservationId: null };
    });
    await service.load(custom);
    fail = true;
    await service.load(custom);
    expect(service.failed().state).toBe('stale');
    expect(service.failed().list).toBe(failedList);
    expect(service.slow().state).toBe('stale');
    await service.load({ ...custom, from: '2026-11-10T00:00:00.000Z' });
    expect(service.failed().state).toBe('error');
    expect(service.failedCount()).toBeNull();
  });

  it('reloads once after a burst of live run updates', async () => {
    vi.useFakeTimers();
    try {
      const runs = signal<RunPage | null>(null);
      const gateway = { execute: vi.fn(async (operation: string) => (operation === 'listFailedRuns' ? failedList : { items: [], nextCursor: null, snapshotAt: 'x', latestObservationId: null })) };
      TestBed.configureTestingModule({
        providers: [
          { provide: OBSERVATORY_GATEWAY, useValue: gateway },
          { provide: ObservatoryStore, useValue: { requireSession: vi.fn(), snapshot: () => ({ runs: runs() }) } },
          ObsPeriodService,
          ProblemsDataService,
        ],
      });
      TestBed.inject(ProblemsDataService);
      TestBed.tick();
      const before = gateway.execute.mock.calls.length;
      runs.set({ items: [], nextCursor: null, snapshotAt: 'a', latestObservationId: '1' });
      TestBed.tick();
      runs.set({ items: [], nextCursor: null, snapshotAt: 'b', latestObservationId: '2' });
      TestBed.tick();
      expect(gateway.execute.mock.calls.length).toBe(before);
      await vi.advanceTimersByTimeAsync(LIVE_RELOAD_DELAY_MS);
      expect(gateway.execute.mock.calls.length).toBe(before + 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands an ended session to the store', async () => {
    const { service, store } = setup(async () => { throw new ObservatorySessionRequiredError(); });
    await service.load(custom);
    expect(store.requireSession).toHaveBeenCalled();
  });
});
