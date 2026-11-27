import { computed, signal, type Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { FailedRun, FailedRunList, RunSummary } from '@aura/observatory-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { ObsPeriodService, resolvePeriod } from '../../ui/obs-period';
import { ObsLiveAlertCounts } from '../live-alerts';
import { ObsFailedTabComponent } from './failed-tab.component';
import { ProblemsDataService, type FailedData, type SlowData } from './problems-data.service';
import { ObsProblemsPageComponent, samePeriod } from './problems-page.component';
import { groupFailedRuns } from './problems-view';
import { ObsSlowTabComponent } from './slow-tab.component';
import { ObsWhenFilterComponent } from './when-filter.component';

function failedRun(runId: string, errorClass: string, minutesAgo: number): FailedRun {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return {
    runId, failedAt: at, startedAt: at, durationMs: 30_600, model: 'qwen3:8b', traceId: null, errorClass,
    errorSummary: errorClass === 'model_timeout' ? 'The model took too long to reply' : 'A tool stopped working', componentId: 'aura.runtime.model_inference', operation: null,
  };
}

function list(items: FailedRun[], totalFailed = items.length): FailedRunList {
  return { window: { from: 'a', to: 'b' }, items, totalFailed, partial: false, capturePolicy: 'metadata_only' };
}

function slowRun(runId: string, durationMs: number): RunSummary {
  return { runId, status: 'succeeded', startedAt: new Date().toISOString(), finishedAt: null, durationMs, model: 'qwen3:8b', deploymentId: 'dep', componentIds: ['aura.runtime.model_inference'], traceId: 't' };
}

function fakeData(failed: FailedData, slow: SlowData) {
  const failedState = signal(failed);
  const slowState = signal(slow);
  return {
    failed: failedState,
    slow: slowState,
    failedGroups: computed(() => groupFailedRuns(failedState().list?.items ?? [])),
    failedCount: computed(() => failedState().list?.totalFailed ?? null),
    slowCount: computed(() => (slowState().loadedAt === null ? null : slowState().runs.length)),
    retry: vi.fn(),
  };
}

const readySlow: SlowData = { state: 'ready', runs: [], scanned: 0, partial: false, loadedAt: '2026-11-26T10:40:00Z' };

function render<T>(component: Type<T>, data: ReturnType<typeof fakeData>) {
  TestBed.configureTestingModule({
    imports: [component],
    providers: [provideRouter([]), ObsPeriodService, { provide: ProblemsDataService, useValue: data }],
  });
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('Problems tabs', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('Failed groups runs by kind of error with run links and expands a group past 5', () => {
    const items = [
      ...Array.from({ length: 7 }, (_, index) => failedRun(`t${index}`, 'model_timeout', index + 1)),
      failedRun('tool', 'tool_error', 30),
    ];
    const data = fakeData({ state: 'ready', list: list(items), window: { from: 'a', to: 'b', clamped: false }, loadedAt: null }, readySlow);
    const { fixture, root } = render(ObsFailedTabComponent, data);
    const headings = [...root.querySelectorAll('h2')].map((heading) => heading.textContent?.trim());
    expect(headings).toEqual(['The model took too long to reply', 'A tool stopped working']);
    expect(root.querySelectorAll('obs-problem-row').length).toBe(6);
    expect(root.querySelector('obs-problem-row a')?.getAttribute('href')).toBe('/problems/t0');
    expect(root.textContent).toContain('7 today');
    const showAll = [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Show all 7')) as HTMLButtonElement;
    showAll.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('obs-problem-row').length).toBe(8);
    expect(root.querySelector('a[href="/problems/all"]')).not.toBeNull();
  });

  it('Failed says when only the last 7 days are listed and links to All runs with the Failed filter', () => {
    const data = fakeData({ state: 'ready', list: list([failedRun('a', 'model_timeout', 1)], 60), window: { from: '2026-11-19T15:00:00Z', to: '2026-11-26T15:00:00Z', clamped: true }, loadedAt: null }, readySlow);
    const { root } = render(ObsFailedTabComponent, data);
    expect(root.textContent).toContain('Failed runs can be listed 7 days at a time');
    expect(root.textContent).toContain('Showing the 1 most recent of 60.');
    expect(root.querySelector('a[href^="/problems/all?status=failed"]')).not.toBeNull();
  });

  it('Failed shows a calm empty state, the error state and the stale banner', () => {
    const empty = fakeData({ state: 'ready', list: list([]), window: null, loadedAt: null }, readySlow);
    const first = render(ObsFailedTabComponent, empty);
    expect(first.root.textContent).toContain('No problems in this period');
    expect(first.root.textContent).toContain('Show last 7 days');
    empty.slow.set({ ...readySlow, runs: [slowRun('s', 25_000)] });
    first.fixture.detectChanges();
    expect(first.root.textContent).toContain('Nothing failed today');
    TestBed.resetTestingModule();

    const broken = fakeData({ state: 'error', list: null, window: null, loadedAt: null }, readySlow);
    const second = render(ObsFailedTabComponent, broken);
    expect(second.root.textContent).toContain('Recent runs are unavailable');
    (([...second.root.querySelectorAll('button')].find((button) => button.textContent?.includes('Try again'))) as HTMLButtonElement).click();
    expect(broken.retry).toHaveBeenCalled();
    TestBed.resetTestingModule();

    const stale = fakeData({ state: 'stale', list: list([failedRun('a', 'model_timeout', 1)]), window: null, loadedAt: '2026-11-26T10:40:00Z' }, readySlow);
    const third = render(ObsFailedTabComponent, stale);
    expect(third.root.textContent).toContain("Couldn't refresh the problems list");
    expect(third.root.querySelectorAll('obs-problem-row').length).toBe(1);
  });

  it('Slow lists runs slowest first with the threshold note and pages by 50', () => {
    const runs = Array.from({ length: 60 }, (_, index) => slowRun(`s${index}`, 60_000 - index * 100));
    const data = fakeData({ state: 'ready', list: list([]), window: null, loadedAt: null }, { ...readySlow, runs });
    const { fixture, root } = render(ObsSlowTabComponent, data);
    expect(root.textContent).toContain('Slow means it took longer than 20 seconds.');
    expect(root.querySelectorAll('obs-problem-row').length).toBe(50);
    expect(root.textContent).toContain('Showing 50 of 60 today');
    (([...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Load 50 more'))) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('obs-problem-row').length).toBe(60);
    expect(root.querySelector('aura-pill')?.textContent).toContain('Slow');
  });

  it('Slow has a calm empty state', () => {
    const data = fakeData({ state: 'ready', list: list([]), window: null, loadedAt: null }, readySlow);
    const { root } = render(ObsSlowTabComponent, data);
    expect(root.textContent).toContain('Nothing was slow');
    expect(root.textContent).toContain('No answer took longer than 20 seconds today.');
  });
});

describe('When filter and Problems page', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('compares periods by preset, and picked ranges by dates', () => {
    expect(samePeriod(resolvePeriod('7d'), resolvePeriod('7d', new Date(0)))).toBe(true);
    expect(samePeriod({ preset: 'custom', from: 'a', to: 'b' }, { preset: 'custom', from: 'a', to: 'c' })).toBe(false);
  });

  it('emits presets and validates Pick dates before applying', () => {
    TestBed.configureTestingModule({ imports: [ObsWhenFilterComponent], providers: [ObsPeriodService] });
    const fixture = TestBed.createComponent(ObsWhenFilterComponent);
    fixture.detectChanges();
    const chosen: string[] = [];
    fixture.componentInstance.periodChange.subscribe((period) => chosen.push(period.preset));
    const root = fixture.nativeElement as HTMLElement;
    const chips = [...root.querySelectorAll('button[auraChip]')] as HTMLButtonElement[];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual(['Today', 'Last 7 days', 'Last 30 days', 'Pick dates']);
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');
    chips[1].click();
    expect(chosen).toEqual(['7d']);

    const filter = fixture.componentInstance;
    filter.openDates();
    filter.draft.set({ fromDate: '2026-11-24', fromTime: '00:00', toDate: '2026-11-18', toTime: '23:59' });
    filter.apply();
    fixture.detectChanges();
    expect(root.textContent).toContain('"To" must be after "From".');
    expect(chosen).toEqual(['7d']);
    filter.draft.set({ fromDate: '2026-11-18', fromTime: '00:00', toDate: '2026-11-24', toTime: '23:59' });
    filter.apply();
    expect(chosen).toEqual(['7d', 'custom']);
    filter.clear();
    expect(chosen).toEqual(['7d', 'custom', 'today']);
  });

  it('renders the heading, the When filter and route tabs with counts', async () => {
    const gateway = {
      execute: vi.fn(async (operation: string) => (operation === 'listFailedRuns'
        ? list([failedRun('a', 'model_timeout', 1), failedRun('b', 'model_timeout', 2), failedRun('c', 'tool_error', 3)])
        : { items: [slowRun('s', 25_000)], nextCursor: null, snapshotAt: 'x', latestObservationId: null })),
    };
    const alerts = { firing: signal(2), openIncidents: signal(1), ensureLoaded: vi.fn() };
    TestBed.configureTestingModule({
      imports: [ObsProblemsPageComponent],
      providers: [
        provideRouter([]),
        { provide: OBSERVATORY_GATEWAY, useValue: gateway },
        { provide: ObservatoryStore, useValue: { requireSession: vi.fn() } },
        { provide: ObsLiveAlertCounts, useValue: alerts },
      ],
    });
    const fixture = TestBed.createComponent(ObsProblemsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toBe('Problems');
    expect(root.querySelector('[role="group"]')?.textContent).toContain('When');
    const tabs = [...root.querySelectorAll('nav a')].map((link) => [
      link.getAttribute('href'),
      link.querySelector('span')?.textContent?.trim(),
      link.querySelector('.tab-count')?.textContent?.trim(),
    ]);
    expect(tabs).toEqual([
      ['/problems', 'Failed', '3'],
      ['/problems/slow', 'Slow', '1'],
      ['/problems/alerts', 'Alerts', '2'],
      ['/problems/incidents', 'Incidents', '1'],
    ]);
    expect(alerts.ensureLoaded).toHaveBeenCalled();
  });
});
