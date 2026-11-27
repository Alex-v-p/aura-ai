import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import type { RunPage, RunSummary } from '@aura/observatory-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import type { ObservatoryResourceState, ObservatorySnapshot, RunFilters } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsAllRunsPageComponent, mergeRuns } from './all-runs-page.component';
import { allRunsRow } from './all-runs-table.component';

function run(runId: string, extra: Partial<RunSummary> = {}): RunSummary {
  return {
    runId, status: 'succeeded', startedAt: new Date().toISOString(), finishedAt: null, durationMs: 27_800, model: 'qwen3:8b', deploymentId: 'dep-24',
    componentIds: ['aura.runtime.model_inference'], traceId: 'trace', ...extra,
  };
}

function page(items: RunSummary[], nextCursor: string | null = null): RunPage {
  return { items, nextCursor, snapshotAt: '2026-11-26T10:40:00Z', latestObservationId: null };
}

function fakeStore(runs: RunPage | null, state: ObservatoryResourceState) {
  const runsState = signal(state);
  const snapshot = signal<ObservatorySnapshot>({
    overview: null, runs, components: null, deployments: { items: [], snapshotAt: 'x' }, state: 'ready', lastUpdatedAt: null, lastEventId: null, error: null, partial: false, resourceErrors: [],
  });
  return {
    snapshot,
    runsState,
    filters: signal<RunFilters>({}),
    authState: signal('authenticated'),
    components: signal([{ componentId: 'aura.research.search' }]),
    resourceState: () => runsState(),
    load: vi.fn(async () => undefined),
    setFilters: vi.fn(),
    activateRunsView: vi.fn(),
    refreshCatalog: vi.fn(),
    deactivateRunsView: vi.fn(),
    requireSession: vi.fn(),
  };
}

function render(store: ReturnType<typeof fakeStore>, gateway = { execute: vi.fn() }, query: Record<string, string> = {}) {
  TestBed.configureTestingModule({
    imports: [ObsAllRunsPageComponent],
    providers: [
      provideRouter([]),
      { provide: ObservatoryStore, useValue: store },
      { provide: OBSERVATORY_GATEWAY, useValue: gateway },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
    ],
  });
  const fixture = TestBed.createComponent(ObsAllRunsPageComponent);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const buttonNamed = (root: HTMLElement, name: string) => [...root.querySelectorAll('button')].find((button) => button.textContent?.includes(name)) as HTMLButtonElement;

describe('All runs page', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('maps runs to plain rows, with the limited record cue and Steps only when a step tree exists', () => {
    const row = allRunsRow(run('a', { model: null, traceId: null, status: 'failed' }), []);
    expect(row).toMatchObject({ title: 'Chat answer failed', part: 'Chat answers', statusLabel: 'Failed', tone: 'danger', model: '–', hasSteps: false, deployment: 'dep-24' });
    expect(row.missing).toContain("weren't recorded");
    expect(allRunsRow(run('b', { status: 'running', durationMs: null }), []).took).toMatch(/so far$/);
    const at = (minute: number) => ({ startedAt: `2026-11-26T10:${String(minute).padStart(2, '0')}:00Z` });
    const merged = mergeRuns([run('a', at(30)), run('b', { ...at(20), status: 'failed' })], [run('b', at(20)), run('c', at(10)), run('d', at(40))]);
    expect(merged.map((item) => item.runId)).toEqual(['d', 'a', 'b', 'c']);
    expect(merged.find((item) => item.runId === 'b')?.status).toBe('failed');
  });

  it('shows the table with run and steps links, activates live updates and summarises filters', () => {
    const store = fakeStore(page([run('r1'), run('r2', { traceId: null })]), 'ready');
    const { root, fixture } = render(store);
    expect(root.querySelector('h1')?.textContent).toBe('All runs');
    expect(root.querySelector('nav[aria-label="Breadcrumb"] a')?.getAttribute('href')).toBe('/problems');
    expect(root.querySelectorAll('tbody tr').length).toBe(2);
    expect(root.querySelector('tbody a')?.getAttribute('href')).toBe('/problems/r1');
    expect(root.querySelectorAll('a[href$="/steps"]').length).toBe(1);
    expect(root.textContent).toContain('No filters on');
    expect(store.activateRunsView).toHaveBeenCalledTimes(1);
    expect(store.refreshCatalog).toHaveBeenCalled();
    fixture.destroy();
    expect(store.deactivateRunsView).toHaveBeenCalled();
    expect(store.setFilters).not.toHaveBeenCalled();
  });

  it('loads 50 more by cursor and appends them', async () => {
    const store = fakeStore(page([run('r1')], 'cursor-1'), 'ready');
    const gateway = { execute: vi.fn(async () => page([run('r2'), run('r1')], null)) };
    const { root, fixture } = render(store, gateway);
    buttonNamed(root, 'Load 50 more').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(gateway.execute).toHaveBeenCalledWith('listRuns', expect.objectContaining({ query: expect.objectContaining({ cursor: 'cursor-1', page_size: 50 }) }));
    expect(root.querySelectorAll('tbody tr').length).toBe(2);
    expect(root.textContent).toContain('Showing the 2 most recent');
    expect(buttonNamed(root, 'Load 50 more')).toBeUndefined();
  });

  it('shows empty, filtered empty, error and stale states', async () => {
    const empty = fakeStore(page([]), 'empty');
    const first = render(empty);
    expect(first.root.textContent).toContain('No recent runs');
    buttonNamed(first.root, 'Refresh runs').click();
    expect(empty.load).toHaveBeenCalled();
    empty.filters.set({ status: 'cancelled' });
    first.fixture.detectChanges();
    expect(first.root.textContent).toContain('Nothing matches these filters');
    expect(first.root.textContent).toContain('1 filter on: Cancelled');
    buttonNamed(first.root.querySelector('aura-empty-state') as HTMLElement, 'Clear filters').click();
    await first.fixture.whenStable();
    expect(empty.filters()).toEqual({});
    TestBed.resetTestingModule();

    const broken = fakeStore(null, 'error');
    const second = render(broken);
    expect(second.root.textContent).toContain('Recent runs are unavailable');
    TestBed.resetTestingModule();

    const stale = fakeStore(page([run('r1')]), 'stale');
    const third = render(stale);
    expect(third.root.textContent).toContain("Couldn't refresh runs.");
    expect(third.root.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('restores filters from the URL on enter (Back from a run, or the Failed link)', () => {
    const store = fakeStore(page([]), 'empty');
    render(store, { execute: vi.fn() }, { status: 'failed', from: '2026-11-01T00:00:00Z' });
    expect(store.setFilters).toHaveBeenCalledWith({ status: 'failed', from: '2026-11-01T00:00:00.000Z' });
  });

  it('applies filters from the panel and reloads', async () => {
    const store = fakeStore(page([run('r1')]), 'ready');
    const { root, fixture } = render(store);
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    buttonNamed(root, 'Filters').click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Filter runs');
    const failedChip = [...root.querySelectorAll('button[auraChip]')].find((chip) => chip.textContent?.trim() === 'Failed') as HTMLButtonElement;
    failedChip.click();
    fixture.detectChanges();
    buttonNamed(root, 'Apply filters').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(store.filters()).toEqual({ status: 'failed' });
    expect(store.load).toHaveBeenCalled();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: expect.objectContaining({ status: 'failed', model: null }), replaceUrl: true }));
    expect(root.textContent).not.toContain('Filter runs');
    fixture.destroy();
    expect(store.setFilters).toHaveBeenCalledWith({});
  });
});
