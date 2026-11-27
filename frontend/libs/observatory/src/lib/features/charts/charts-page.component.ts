import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { AnalyticsFocus } from '@aura/observatory-api-client';
import {
  AuraPreferencesService,
  AuraToastService,
  ButtonComponent,
  ChipComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingStateComponent,
  PageComponent,
  PageHeaderComponent,
  StatusMessageComponent,
  TableBoxComponent,
} from '@aura/shared/ui';
import { DEFAULT_ANALYTICS_FILTERS, type AnalyticsFilters } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { aggregationShortLabel, metricLabel } from './charts-labels';
import {
  DEFAULT_CHART_PERIOD,
  analyticsFailureCopy,
  applyDraft,
  breakdownRows,
  dataNotice,
  draftFromFilters,
  emptyMessage,
  filtersForFocus,
  focusOptionsFor,
  isAnalyticsSettled,
  metricsForFocus,
  periodFromFilters,
  querySummaryParts,
  resolvePeriod,
  sameQuery,
  seriesView,
  technicalQueryLines,
  validateFilters,
  type ChartPeriod,
  type ChartQueryDraft,
} from './charts-query';
import { ObsChartOptionsSheetComponent } from './chart-options-sheet.component';
import { ObsChartSeriesCardComponent } from './chart-series-card.component';
import { ObsSaveViewDialogComponent } from './save-view-dialog.component';
import { saveDefaultsFor } from './saved-views-model';

/** Lines shown before "Show N more lines". */
const VISIBLE_LINES = 4;

/** The period last chosen on this page in this session, so a custom range survives navigation. */
let rememberedPeriod: ChartPeriod | null = null;

/** Activity charts (OBS-M-08), with chart options (OBS-M-09) and Save view (OBS-M-10). Was: Analytics. */
@Component({
  selector: 'obs-charts-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, ChipComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, PageComponent,
    PageHeaderComponent, StatusMessageComponent, TableBoxComponent, ObsChartOptionsSheetComponent, ObsChartSeriesCardComponent,
    ObsSaveViewDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <aura-page-header eyebrow="More" title="Activity charts" description="How busy and how fast Aura has been. Pick an area, then change what the chart shows.">
        <a auraButton routerLink="/more/charts/saved">Saved views</a>
        <button auraButton variant="primary" type="button" icon="plus" (click)="saveOpen.set(true)">Save view</button>
      </aura-page-header>

      <section class="controls" aria-label="What the chart shows">
        <div class="chips" role="group" aria-label="Area">
          @for (option of focusOptions(); track option.value) {
            <button auraChip type="button" [selected]="filters().focus === option.value" (click)="setFocus(option.value)">{{ option.label }}</button>
          }
        </div>
        <p class="focus-note">{{ focusDescription() }}</p>

        <div class="summary" role="group" aria-label="Applied chart options">
          <p class="summary-text" aria-live="polite">
            @for (part of summaryParts(); track $index) {
              <span class="part">{{ part }}</span>
            }
            @if (updating()) { <span class="part updating">Updating…</span> }
          </p>
          <button auraButton size="sm" type="button" icon="sliders" aria-label="Change chart options" (click)="optionsOpen.set(true)">Change</button>
        </div>
      </section>

      @let resource = store.analytics();
      @if (resource.snapshot; as snapshot) {
        @if (resource.state === 'stale' && resource.error) {
          <aura-status-message tone="warning" title="Showing earlier charts">
            {{ failure().message }}
            <button auraButton size="sm" type="button" class="inline-action" (click)="reload()">Try again</button>
          </aura-status-message>
        }
        @if (resource.state === 'disconnected') {
          <aura-status-message tone="info" title="Live updates are paused">
            These charts were correct when they loaded. Refresh to see newer records.
            <button auraButton size="sm" type="button" class="inline-action" (click)="reload()">Refresh</button>
          </aura-status-message>
        }
        @if (notice(); as missing) {
          <aura-status-message tone="warning" [title]="missing.title">
            @for (line of missing.lines; track line) { <span class="notice-line">{{ line }}</span> }
          </aura-status-message>
        }

        @if (!snapshot.series.length) {
          <aura-empty-state icon="clock" title="No measurements in this period" [message]="emptyText()">
            @if (period() !== 'last_7_days') {
              <button auraButton type="button" (click)="showLastSevenDays()">Show last 7 days</button>
            }
          </aura-empty-state>
        } @else {
          <section class="lines" aria-labelledby="lines-title">
            <div class="section-head">
              <h2 id="lines-title">{{ chartTitle() }}</h2>
              <p class="section-note">{{ lineCountText() }}</p>
            </div>
            <div class="series-grid">
              @for (item of visibleSeries(); track item.key) {
                <obs-chart-series-card [series]="item" [unitWord]="valueWord()" />
              }
            </div>
            @if (series().length > visibleLimit) {
              <button auraButton type="button" class="more" [attr.aria-expanded]="showAllLines()" (click)="showAllLines.set(!showAllLines())">
                {{ showAllLines() ? 'Show fewer lines' : 'Show ' + hiddenLines() + ' more ' + (hiddenLines() === 1 ? 'line' : 'lines') }}
              </button>
            }
          </section>
        }

        @if (breakdown().length) {
          <section class="breakdown" aria-labelledby="breakdown-title">
            <div class="section-head">
              <h2 id="breakdown-title">Results and errors</h2>
              <p class="section-note">Same period, {{ breakdownScope() }}</p>
            </div>
            <aura-table-box label="Results and errors" maxHeight="420px">
              <table class="aura-table">
                <caption class="sr-only">Results and errors in this period</caption>
                <thead><tr><th scope="col">Grouped by</th><th scope="col">Value</th><th scope="col" class="r">Count</th><th scope="col">Data</th></tr></thead>
                <tbody>
                  @for (row of breakdown(); track row.key) {
                    <tr><th scope="row">{{ row.group }}</th><td>{{ row.value }}</td><td class="num">{{ row.count }}</td><td>{{ row.state }}</td></tr>
                  }
                </tbody>
              </table>
            </aura-table-box>
          </section>
        }

        <details class="technical" [open]="showTechnical()">
          <summary>Show technical details</summary>
          @for (line of technicalLines(); track $index) { <p class="mono">{{ line }}</p> }
          <p class="hint">Only metadata is counted. What people asked or wrote is never shown here.</p>
        </details>
      } @else if (resource.state === 'error') {
        <aura-error-state [title]="failure().title" [message]="failure().message" [details]="resource.error ?? ''" (retry)="reload()" />
      } @else {
        <aura-loading-state label="Loading activity charts" skeleton="card" [count]="2" />
      }
    </aura-page>

    <obs-chart-options-sheet [open]="optionsOpen()" [value]="draft()" [defaults]="defaultDraft()" [metrics]="metricOptions()"
      (closed)="optionsOpen.set(false)" (apply)="applyOptions($event)" />
    <obs-save-view-dialog [open]="saveOpen()" [initialMetric]="saveDefaults().metric" [initialWindow]="saveDefaults().window"
      (closed)="saveOpen.set(false)" (saved)="onSaved($event)" />
  `,
  styles: [`
    :host { display: block; }
    .controls { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .focus-note { color: var(--text-muted); margin: 0; max-width: 70ch; }
    .summary { align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; padding: var(--space-3) var(--space-4); }
    .summary-text { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); margin: 0; min-width: 0; }
    .part { font: var(--text-label); }
    .part + .part::before { color: var(--text-muted); content: '·'; margin-right: var(--space-2); }
    .updating { color: var(--text-muted); font-weight: 400; }
    .inline-action { margin-left: var(--space-2); }
    .notice-line { display: block; }
    .section-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); justify-content: space-between; margin-bottom: var(--space-3); }
    h2 { font: var(--text-section); margin: 0; }
    .section-note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .series-grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(min(100%, 26rem), 1fr)); }
    .more { margin-top: var(--space-4); }
    .technical { border-top: 1px solid var(--border); padding-top: var(--space-4); }
    .technical summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .mono { font-family: var(--font-mono); font-size: 13px; margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    .hint { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; }
    @media (pointer: coarse) { .technical summary { align-items: center; display: flex; min-height: 44px; } }
  `],
})
export class ObsChartsPageComponent {
  readonly store = inject(ObservatoryStore);
  private readonly refresh = inject(ObsRefreshService);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  private readonly preferences = inject(AuraPreferencesService);

  readonly filters = this.store.analyticsFilters;
  readonly period = signal<ChartPeriod>(DEFAULT_CHART_PERIOD);
  readonly optionsOpen = signal(false);
  readonly saveOpen = signal(false);
  readonly showAllLines = signal(false);
  private settlePending = true;

  private readonly catalogue = computed(() => this.store.analytics().catalogue);
  readonly focusOptions = computed(() => focusOptionsFor(this.catalogue()));
  readonly focusDescription = computed(() => this.focusOptions().find((option) => option.value === this.filters().focus)?.description ?? '');
  readonly metricOptions = computed(() => metricsForFocus(this.catalogue(), this.filters().focus));
  readonly summaryParts = computed(() => querySummaryParts(this.filters(), this.period(), this.store.analytics().snapshot));
  readonly updating = computed(() => { const resource = this.store.analytics(); return resource.snapshot !== null && resource.state === 'stale' && resource.error === null; });
  readonly failure = computed(() => analyticsFailureCopy(this.store.analytics().error));
  readonly notice = computed(() => { const snapshot = this.store.analytics().snapshot; return snapshot ? dataNotice(snapshot) : null; });
  readonly series = computed(() => { const snapshot = this.store.analytics().snapshot; return snapshot ? snapshot.series.map((item) => seriesView(item, snapshot)) : []; });
  readonly visibleSeries = computed(() => this.showAllLines() ? this.series() : this.series().slice(0, VISIBLE_LINES));
  readonly hiddenLines = computed(() => this.series().length - VISIBLE_LINES);
  readonly visibleLimit = VISIBLE_LINES;
  readonly breakdown = computed(() => { const snapshot = this.store.analytics().snapshot; return snapshot ? breakdownRows(snapshot) : []; });
  readonly technicalLines = computed(() => { const snapshot = this.store.analytics().snapshot; return snapshot ? technicalQueryLines(snapshot) : []; });
  readonly chartTitle = computed(() => metricLabel(this.store.analytics().snapshot?.query.metric ?? this.filters().metric));
  readonly valueWord = computed(() => aggregationShortLabel(this.store.analytics().snapshot?.query.aggregation ?? this.filters().aggregation));
  readonly lineCountText = computed(() => { const count = this.series().length; return count === 1 ? 'One line' : `${count} lines`; });
  readonly breakdownScope = computed(() => this.filters().focus === 'all' ? 'every part of Aura' : (this.focusOptions().find((option) => option.value === this.filters().focus)?.label ?? '').toLowerCase());
  readonly emptyText = computed(() => emptyMessage(this.filters().focus, this.period()));
  readonly draft = computed(() => draftFromFilters(this.filters(), this.period()));
  readonly defaultDraft = computed<ChartQueryDraft>(() => draftFromFilters(validateFilters(this.catalogue(), { ...DEFAULT_ANALYTICS_FILTERS, focus: this.filters().focus, metric: this.filters().metric }), DEFAULT_CHART_PERIOD));
  readonly saveDefaults = computed(() => saveDefaultsFor(this.filters().metric, this.period()));
  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());

  constructor() {
    this.store.activateAnalyticsView();
    const filters = this.filters();
    this.period.set(rememberedPeriod === 'custom' && filters.from && filters.to ? 'custom' : periodFromFilters(filters));
    this.reload();
    inject(DestroyRef).onDestroy(() => this.store.deactivateAnalyticsView());

    // Once the catalogue is known, keep only choices the measurement supports (as the old explorer did).
    effect(() => {
      const catalogue = this.catalogue();
      if (!catalogue) return;
      const current = untracked(this.filters);
      const next = validateFilters(catalogue, current);
      if (!sameQuery(next, current)) untracked(() => this.store.setAnalyticsFilters(next));
    });

    // Header Refresh: reload in place, then report back.
    let lastRevision = this.refresh.revision();
    effect(() => {
      const revision = this.refresh.revision();
      if (revision === lastRevision) return;
      lastRevision = revision;
      untracked(() => { this.settlePending = true; this.reload(); });
    });
    effect(() => {
      const resource = this.store.analytics();
      if (this.settlePending && isAnalyticsSettled(resource)) {
        this.settlePending = false;
        untracked(() => this.refresh.settled());
      }
    });
  }

  /** Re-resolve a preset period so "Last 7 days" always ends now. */
  reload(): void {
    const period = this.period();
    if (period === 'custom') this.store.refreshAnalytics();
    else this.store.setAnalyticsFilters({ ...this.filters(), ...resolvePeriod(period) });
  }

  setFocus(focus: AnalyticsFocus): void {
    if (this.filters().focus === focus) return;
    this.showAllLines.set(false);
    this.store.setAnalyticsFilters(this.withPeriod(filtersForFocus(this.catalogue(), this.filters(), focus)));
  }

  applyOptions(draft: ChartQueryDraft): void {
    const result = applyDraft(this.catalogue(), this.filters(), draft);
    if ('error' in result) return;
    this.optionsOpen.set(false);
    this.showAllLines.set(false);
    this.period.set(draft.period);
    rememberedPeriod = draft.period;
    this.store.setAnalyticsFilters(result.filters);
  }

  showLastSevenDays(): void {
    this.period.set('last_7_days');
    rememberedPeriod = 'last_7_days';
    this.reload();
  }

  onSaved(name: string): void {
    this.saveOpen.set(false);
    this.toast.show({ message: `Saved "${name}".`, tone: 'success', actionLabel: 'Use in a dashboard', action: () => void this.router.navigate(['/more/alerts/dashboards']) });
  }

  private withPeriod(filters: AnalyticsFilters): AnalyticsFilters {
    const period = this.period();
    return period === 'custom' ? filters : { ...filters, ...resolvePeriod(period) };
  }
}
