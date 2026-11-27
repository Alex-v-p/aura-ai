import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { RunSummary } from '@aura/observatory-api-client';
import {
  AuraPreferencesService, BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, PageComponent, PageHeaderComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError, blankInput } from '../../observatory-gateway';
import type { RunFilters } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { activeFilterCount, filterSummary, filtersFromQuery, filtersToQuery } from './all-runs-filters';
import { ObsAllRunsFiltersComponent } from './all-runs-filters.component';
import { ObsAllRunsTableComponent, allRunsRow } from './all-runs-table.component';

export const ALL_RUNS_PAGE_SIZE = 50;

interface ExtraPages {
  /** The filters these pages belong to. */
  readonly key: string;
  readonly items: ReadonlyArray<RunSummary>;
  /** undefined: no extra page loaded yet, so the store's first page decides. */
  readonly cursor: string | null | undefined;
  readonly loading: boolean;
  readonly error: boolean;
}

/** Each run once (the first copy wins, so fresh data beats older pages), newest first. */
export function mergeRuns(first: ReadonlyArray<RunSummary>, more: ReadonlyArray<RunSummary>): ReadonlyArray<RunSummary> {
  const seen = new Set<string>();
  return [...first, ...more]
    .filter((run) => (seen.has(run.runId) ? false : (seen.add(run.runId), true)))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

/**
 * All runs (OBS-P-10, was Runs): every run with filters, paging by 50 and live updates. The
 * first page and the filters live in ObservatoryStore; later pages are loaded here by cursor.
 */
@Component({
  selector: 'obs-all-runs-page',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, BadgeComponent, EmptyStateComponent, ErrorStateComponent,
    StatusMessageComponent, ObsAllRunsTableComponent, ObsAllRunsFiltersComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <div class="head">
        <nav class="crumb" aria-label="Breadcrumb">
          <a routerLink="/problems">Problems</a>
          <span aria-hidden="true">›</span>
          <span aria-current="page">All runs</span>
        </nav>
        <aura-page-header title="All runs" description="Every answer and background job Aura ran, newest first.">
          <button auraButton type="button" icon="filter" aria-haspopup="dialog" [attr.aria-expanded]="filtersOpen()" (click)="filtersOpen.set(true)">
            Filters
            @if (filterCount() > 0) { <aura-badge [count]="filterCount()" [label]="filterCount() + ' on'" /> }
          </button>
        </aura-page-header>
      </div>

      <div class="summary">
        <p class="summary-text" role="status" aria-live="polite">{{ summary() }}</p>
        @if (filterCount() > 0) {
          <button auraButton type="button" variant="ghost" size="sm" (click)="applyFilters({})">Clear filters</button>
        }
      </div>

      @if (disconnected()) {
        <aura-status-message tone="info" live="polite">Live updates are paused. Reconnecting…</aura-status-message>
      }

      @switch (view()) {
        @case ('loading') {
          <div aria-busy="true">
            <span class="sr-only">Loading runs</span>
            <obs-all-runs-table [rows]="[]" [loading]="true" />
          </div>
        }
        @case ('error') {
          <aura-error-state title="Recent runs are unavailable" message="The Observatory couldn't load runs. Nothing was lost." (retry)="reload()" />
        }
        @case ('empty') {
          @if (filterCount() > 0) {
            <aura-empty-state filtered title="Nothing matches these filters" message="Try fewer filters or a longer period." (clearFilters)="applyFilters({})" />
          } @else {
            <aura-empty-state
              icon="inbox"
              title="No recent runs"
              message="Aura hasn't sent any runs to the Observatory yet. They appear here a few seconds after a chat or job."
            >
              <button auraButton type="button" variant="secondary" icon="refresh" (click)="reload()">Refresh runs</button>
            </aura-empty-state>
          }
        }
        @default {
          @if (stale()) {
            <aura-status-message tone="warning" live="polite">
              Couldn't refresh runs. Showing what we had at {{ staleAt() }}.@if (staleForOtherFilters()) { These rows may not match the filters. }
              The Observatory may be restarting.
              <button auraButton type="button" size="sm" variant="secondary" class="inline-action" (click)="reload()">Try again</button>
            </aura-status-message>
          }
          <div [attr.aria-busy]="applying() ? 'true' : null">
            <obs-all-runs-table [rows]="rows()" [technical]="technical()" [loading]="extra().loading || applying()" />
          </div>
          <div class="pager">
            <span class="count" aria-live="polite">Showing the {{ shown() }} most recent</span>
            @if (extra().error) {
              <span class="pager-error" role="alert">Couldn't load more runs.</span>
              <button auraButton type="button" variant="secondary" size="sm" (click)="loadMore()">Try again</button>
            } @else if (cursor()) {
              <button auraButton type="button" variant="secondary" size="sm" [busy]="extra().loading" (click)="loadMore()">
                {{ extra().loading ? 'Loading…' : 'Load 50 more' }}
              </button>
            }
          </div>
        }
      }
    </aura-page>

    <obs-all-runs-filters
      [open]="filtersOpen()"
      [filters]="filters()"
      [componentIds]="componentIds()"
      [models]="models()"
      [deployments]="deployments()"
      [busy]="applying()"
      [technical]="technical()"
      (apply)="applyFilters($event)"
      (clear)="applyFilters({})"
      (closed)="filtersOpen.set(false)"
    />
  `,
  styles: [`
    :host { display: block; }
    .head { display: flex; flex-direction: column; gap: var(--space-2); }
    .crumb { align-items: center; color: var(--text-muted); display: flex; font: var(--text-meta); gap: 6px; }
    .crumb a { align-items: center; color: var(--text-muted); display: inline-flex; min-height: 24px; }
    @media (pointer: coarse) { .crumb a { min-height: 44px; } }
    .crumb a:hover { color: var(--text); }
    .summary { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; margin-top: calc(var(--space-2) * -1); }
    .summary-text { color: var(--text-muted); font: var(--text-meta); margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .pager { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .count { color: var(--text-muted); font: var(--text-meta); }
    .pager-error { color: var(--danger-text); font: var(--text-meta); margin-left: auto; }
    .inline-action { margin-left: var(--space-2); }
  `],
})
export class ObsAllRunsPageComponent {
  private readonly store = inject(ObservatoryStore);
  private readonly gateway = inject(OBSERVATORY_GATEWAY);
  private readonly refresh = inject(ObsRefreshService);
  private readonly preferences = inject(AuraPreferencesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private viewActive = false;
  /** True when new filters failed to load, so the rows shown are from earlier filters. */
  readonly staleForOtherFilters = signal(false);

  readonly filtersOpen = signal(false);
  readonly applying = signal(false);
  readonly extra = signal<ExtraPages>({ key: '', items: [], cursor: undefined, loading: false, error: false });

  readonly filters = computed(() => this.store.filters());
  private readonly filtersKey = computed(() => JSON.stringify(this.filters()));
  readonly filterCount = computed(() => activeFilterCount(this.filters()));
  readonly technical = computed(() => this.preferences.showTechnicalDetails());
  readonly deployments = computed(() => this.store.snapshot().deployments?.items ?? []);
  readonly componentIds = computed(() => this.store.components().map((component) => component.componentId));
  readonly summary = computed(() => filterSummary(this.filters(), this.deployments()));
  readonly disconnected = computed(() => this.store.snapshot().state === 'disconnected');

  private readonly ownExtra = computed(() => {
    const extra = this.extra();
    return extra.key === this.filtersKey() ? extra : null;
  });
  readonly runs = computed(() => mergeRuns(this.store.snapshot().runs?.items ?? [], this.ownExtra()?.items ?? []));
  readonly rows = computed(() => this.runs().map((run) => allRunsRow(run, this.deployments())));
  readonly shown = computed(() => formatCount(this.runs().length));
  readonly models = computed(() => [...new Set(this.runs().map((run) => run.model).filter((model): model is string => Boolean(model)))]);
  readonly cursor = computed(() => {
    const own = this.ownExtra();
    return own && own.cursor !== undefined ? own.cursor : (this.store.snapshot().runs?.nextCursor ?? null);
  });

  readonly view = computed<'loading' | 'error' | 'empty' | 'list'>(() => {
    const state = this.store.resourceState('runs');
    const hasRuns = this.runs().length > 0;
    if (hasRuns) return 'list';
    if (state === 'loading') return 'loading';
    if (state === 'error' || (state === 'stale' && !this.store.snapshot().runs)) return 'error';
    return 'empty';
  });
  readonly stale = computed(() => this.store.resourceState('runs') === 'stale');

  readonly staleAt = computed(() => formatClockTime(this.store.snapshot().runs?.snapshotAt ?? this.store.snapshot().lastUpdatedAt));

  constructor() {
    // Problems › Failed links here with ?status=failed&from=…&to= for periods longer than 7 days.
    const query = this.route.snapshot.queryParamMap;
    // The URL holds the filters (written on Apply / Clear), so Back from a run restores the list.
    const fromQuery = filtersFromQuery({
      status: query.get('status'), component: query.get('component'), model: query.get('model'),
      deployment: query.get('deployment'), from: query.get('from'), to: query.get('to'),
    });
    if (JSON.stringify(fromQuery) !== JSON.stringify(this.store.filters())) this.store.setFilters(fromQuery);

    // Live updates and Refresh replace the first page. Keep its earlier rows once more pages are
    // loaded, so nothing between page 1 and page 2 drops out of the list.
    let previousFirst: ReadonlyArray<RunSummary> = [];
    effect(() => {
      const first = this.store.snapshot().runs?.items ?? [];
      untracked(() => {
        const own = this.ownExtra();
        if (own && own.cursor !== undefined && previousFirst.length) {
          this.extra.update((extra) => ({ ...extra, items: mergeRuns(previousFirst, extra.items) }));
        }
        previousFirst = first;
      });
    });

    // Live updates and the bounded run catalogue recovery follow this page while it is open.
    effect(() => {
      if (this.store.authState() !== 'authenticated' || this.viewActive) return;
      untracked(() => {
        this.viewActive = true;
        this.store.activateRunsView();
        // Parts of Aura and deployments for the filter pickers and the Deployment column.
        this.store.refreshCatalog();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.viewActive) this.store.deactivateRunsView();
      // The store's filters are shared (Compare, "Compare with a good run"): leave them as found.
      if (activeFilterCount(this.store.filters()) > 0) this.store.setFilters({});
    });

    // Header Refresh reloads in place.
    let firstRevision = true;
    effect(() => {
      this.refresh.revision();
      untracked(() => {
        if (firstRevision) { firstRevision = false; return; }
        void this.reload().then(() => this.refresh.settled());
      });
    });
  }

  async reload(): Promise<void> {
    await this.store.load();
    if (this.loadedFine()) this.staleForOtherFilters.set(false);
  }

  private loadedFine(): boolean {
    const state = this.store.resourceState('runs');
    return state === 'ready' || state === 'empty';
  }

  /** Apply filters / Clear filters: reload the list, then close the panel. */
  async applyFilters(filters: RunFilters): Promise<void> {
    this.applying.set(true);
    this.store.filters.set(filters);
    void this.router.navigate([], { queryParams: filtersToQuery(filters), queryParamsHandling: 'merge', replaceUrl: true });
    try {
      await this.store.load();
      this.staleForOtherFilters.set(!this.loadedFine());
    } finally {
      this.applying.set(false);
      this.filtersOpen.set(false);
    }
  }

  async loadMore(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor || this.extra().loading) return;
    const key = this.filtersKey();
    const filters = this.filters();
    const previous = this.ownExtra();
    this.extra.set({ key, items: previous?.items ?? [], cursor: previous?.cursor, loading: true, error: false });
    try {
      const page = await this.gateway.execute('listRuns', {
        ...blankInput('listRuns'),
        query: { ...filters, cursor, page_size: ALL_RUNS_PAGE_SIZE },
      });
      if (key !== this.filtersKey()) return;
      this.extra.update((extra) => ({ key, items: [...extra.items, ...page.items], cursor: page.nextCursor, loading: false, error: false }));
    } catch (error) {
      if (error instanceof ObservatorySessionRequiredError) this.store.requireSession();
      if (key !== this.filtersKey()) return;
      this.extra.update((extra) => ({ ...extra, loading: false, error: true }));
    }
  }
}
