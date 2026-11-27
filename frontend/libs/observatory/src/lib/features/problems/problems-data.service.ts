import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { FailedRunList, RunPage, RunSummary } from '@aura/observatory-api-client';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError, blankInput } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { ObsPeriodService, resolvePeriod, type ObsPeriod } from '../../ui/obs-period';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { FAILED_LIMIT, failedWindow, groupFailedRuns, slowRuns, type FailedWindow } from './problems-view';

/**
 * loading: first load for this period, nothing to show yet.
 * refreshing: reloading the same period, the last list stays.
 * stale: a reload failed, the last list stays with a banner.
 * error: nothing could be loaded.
 */
export type ProblemsLoadState = 'loading' | 'ready' | 'refreshing' | 'stale' | 'error';

export interface FailedData {
  readonly state: ProblemsLoadState;
  readonly list: FailedRunList | null;
  readonly window: FailedWindow | null;
  readonly loadedAt: string | null;
}

export interface SlowData {
  readonly state: ProblemsLoadState;
  /** Slow runs, slowest first. */
  readonly runs: ReadonlyArray<RunSummary>;
  /** How many finished runs were looked at. */
  readonly scanned: number;
  /** True when the scan stopped at its bound and older runs were not looked at. */
  readonly partial: boolean;
  readonly loadedAt: string | null;
}

/** Runs read per request and the most requests per load for the Slow tab (2,000 runs). */
export const SLOW_SCAN_PAGE_SIZE = 200;
export const SLOW_SCAN_MAX_PAGES = 10;
/** Bursts of live run updates become one reload after this quiet time. */
export const LIVE_RELOAD_DELAY_MS = 2_000;

/** Presets keep their data across reloads; a picked range is its own period. */
export function periodKey(period: ObsPeriod): string {
  return period.preset === 'custom' ? `custom|${period.from}|${period.to}` : period.preset;
}

/** Presets end "now" at every load, so a refresh also picks up the newest runs. */
export function effectiveWindow(period: ObsPeriod, now: Date = new Date()): ObsPeriod {
  return period.preset === 'custom' ? period : resolvePeriod(period.preset, now);
}

function nextState(previous: ProblemsLoadState, hasData: boolean): ProblemsLoadState {
  if (!hasData) return 'loading';
  return previous === 'error' ? 'loading' : 'refreshing';
}

/**
 * Failed and Slow data for the selected period. Provided by the Problems page so the tab
 * counts and the tab bodies share one load. Reloads when the period changes and when the
 * header Refresh button asks (ObsRefreshService.revision).
 */
@Injectable()
export class ProblemsDataService {
  private readonly gateway = inject(OBSERVATORY_GATEWAY);
  private readonly store = inject(ObservatoryStore);
  private readonly periods = inject(ObsPeriodService);
  private readonly refresh = inject(ObsRefreshService);
  private abort: AbortController | null = null;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private loadedKey: string | null = null;

  readonly failed = signal<FailedData>({ state: 'loading', list: null, window: null, loadedAt: null });
  readonly slow = signal<SlowData>({ state: 'loading', runs: [], scanned: 0, partial: false, loadedAt: null });

  readonly failedGroups = computed(() => groupFailedRuns(this.failed().list?.items ?? []));
  /** Tab counts; null while unknown (loading or error without earlier data). */
  readonly failedCount = computed(() => this.failed().list?.totalFailed ?? null);
  readonly slowCount = computed(() => {
    const slow = this.slow();
    return slow.loadedAt === null ? null : slow.runs.length;
  });

  constructor() {
    effect(() => {
      const period = this.periods.period();
      this.refresh.revision();
      untracked(() => void this.load(period));
    });
    // Live run updates reach the store's runs snapshot; follow them, coalesced into one reload.
    let lastRuns: string | null | undefined;
    effect(() => {
      const runs = this.store.snapshot?.().runs;
      const key = runs ? `${runs.snapshotAt}|${runs.latestObservationId ?? ''}` : null;
      untracked(() => {
        if (lastRuns !== undefined && key !== null && key !== lastRuns) this.queueLiveReload();
        lastRuns = key;
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.abort?.abort();
      if (this.liveTimer) clearTimeout(this.liveTimer);
    });
  }

  /** Loads both lists for the period. Same period: keeps the last lists while reloading. */
  async load(selected: ObsPeriod = this.periods.period()): Promise<void> {
    const period = effectiveWindow(selected);
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const key = periodKey(period);
    if (key !== this.loadedKey) {
      this.loadedKey = key;
      this.failed.set({ state: 'loading', list: null, window: null, loadedAt: null });
      this.slow.set({ state: 'loading', runs: [], scanned: 0, partial: false, loadedAt: null });
    } else {
      this.failed.update((value) => ({ ...value, state: nextState(value.state, value.list !== null) }));
      this.slow.update((value) => ({ ...value, state: nextState(value.state, value.loadedAt !== null) }));
    }
    await Promise.allSettled([this.loadFailed(period, abort.signal), this.loadSlow(period, abort.signal)]);
    if (!abort.signal.aborted) this.refresh.settled();
  }

  private queueLiveReload(): void {
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = setTimeout(() => {
      this.liveTimer = null;
      void this.load();
    }, LIVE_RELOAD_DELAY_MS);
  }

  /** Try again on one tab reloads both, so the counts stay in step. */
  retry(): void {
    void this.load();
  }

  private async loadFailed(period: ObsPeriod, signal: AbortSignal): Promise<void> {
    const window = failedWindow(period);
    try {
      const list = await this.gateway.execute(
        'listFailedRuns',
        { ...blankInput('listFailedRuns'), query: { from: window.from, to: window.to, limit: FAILED_LIMIT } },
        signal,
      );
      if (signal.aborted) return;
      this.failed.set({ state: 'ready', list, window, loadedAt: new Date().toISOString() });
    } catch (error) {
      if (signal.aborted) return;
      this.handleError(error);
      this.failed.update((value) => ({ ...value, state: value.list ? 'stale' : 'error' }));
    }
  }

  private async loadSlow(period: ObsPeriod, signal: AbortSignal): Promise<void> {
    try {
      const runs: RunSummary[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: RunPage = await this.gateway.execute(
          'listRuns',
          {
            ...blankInput('listRuns'),
            query: { from: period.from, to: period.to, status: 'succeeded', page_size: SLOW_SCAN_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
          },
          signal,
        );
        if (signal.aborted) return;
        runs.push(...page.items);
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor && pages < SLOW_SCAN_MAX_PAGES);
      this.slow.set({ state: 'ready', runs: slowRuns(runs), scanned: runs.length, partial: cursor !== null, loadedAt: new Date().toISOString() });
    } catch (error) {
      if (signal.aborted) return;
      this.handleError(error);
      this.slow.update((value) => ({ ...value, state: value.loadedAt ? 'stale' : 'error' }));
    }
  }

  private handleError(error: unknown): void {
    if (error instanceof ObservatorySessionRequiredError) this.store.requireSession();
  }
}
