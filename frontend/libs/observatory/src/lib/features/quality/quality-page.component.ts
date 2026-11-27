import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { QualityRollup } from '@aura/observatory-api-client';
import {
  ButtonComponent,
  EmptyStateComponent,
  LoadingStateComponent,
  PageComponent,
  PageHeaderComponent,
  SegmentedComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { formatClockTime } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { QualityApi } from './quality-api';
import { ObsQualityDataBannerComponent } from './quality-data-banner.component';
import { ObsQualityGotWorseComponent } from './quality-got-worse.component';
import { ObsQualityLatestChecksComponent } from './quality-latest-checks.component';
import { ObsQualityScoreComponent } from './quality-score.component';
import { gotWorseRow, latestCheckRows, overallTrend, scoreCard, type QualityBucket } from './quality-view';
import { ObsRunChecksDialogComponent } from './run-checks-dialog.component';

type RollupState = 'loading' | 'ready' | 'error';

/**
 * Quality (OBS-Q-01, 02, 06, 17, 18; boards ObsQuality, W2ObsQStatesQuality): pass rate and trend,
 * Got worse with its "what changed" panel, Latest checks, Run checks now and the Advanced link to
 * the setup in More › Experiments and baselines.
 */
@Component({
  selector: 'obs-quality-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    LoadingStateComponent,
    PageComponent,
    PageHeaderComponent,
    SegmentedComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsQualityDataBannerComponent,
    ObsQualityGotWorseComponent,
    ObsQualityLatestChecksComponent,
    ObsQualityScoreComponent,
    ObsRunChecksDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header
        title="Quality"
        description="How good Aura's answers are, measured by test questions with known good answers."
      >
        <a auraButton routerLink="/quality/history">Check history</a>
        <button auraButton variant="primary" type="button" icon="play" (click)="openDialog()">Run checks now</button>
      </aura-page-header>

      <obs-quality-data-banner />

      @if (state() === 'error') {
        <aura-status-message tone="danger" title="Couldn't load the latest checks" live="assertive">
          <p class="msg">
            The Observatory didn't answer.
            @if (rollup()) { Below is the last good result. } @else { Nothing was lost. }
          </p>
          <div class="acts"><button auraButton size="sm" type="button" (click)="reload()">Try again</button></div>
        </aura-status-message>
      }
      @if (rollup()?.partial) {
        <aura-status-message tone="info" title="Some scores were left out">
          There were more check results than Quality reads at once, so these numbers may be incomplete.
        </aura-status-message>
      }

      @if (state() === 'loading' && !rollup()) {
        <section class="card" aria-label="Loading quality" aria-busy="true">
          <aura-skeleton variant="block" height="44px" width="160px" />
          <aura-skeleton variant="block" height="120px" />
        </section>
        <aura-loading-state label="Loading quality" skeleton="row" [count]="4" />
      } @else if (rollup(); as data) {
        @if (isEmpty()) {
          <aura-empty-state
            icon="list-checks"
            title="No check runs yet"
            message="Checks ask Aura test questions with known good answers and count how many it gets right. The first run takes about 5 minutes."
          >
            <button auraButton variant="primary" type="button" (click)="openDialog()">Run checks now</button>
            <a auraButton routerLink="/more/experiments/datasets">Set up test questions in More</a>
          </aura-empty-state>
        } @else {
          <section class="card" aria-labelledby="quality-score-title">
            <div class="card-head">
              <h2 id="quality-score-title" class="sr-only">Pass rate</h2>
              <aura-segmented
                label="Trend by"
                [options]="bucketOptions"
                [value]="bucket()"
                (valueChange)="setBucket($event)"
              />
            </div>
            <obs-quality-score [card]="card()!" [trend]="trend()" [bucket]="data.bucket" [stale]="state() === 'error'" />
          </section>

          @if (worseRows().length) {
            <section class="block" aria-labelledby="quality-worse-title">
              <div class="block-head">
                <h2 id="quality-worse-title">Got worse</h2>
                <span class="count">{{ worseRows().length }} {{ worseRows().length === 1 ? 'check set' : 'check sets' }}</span>
              </div>
              <obs-quality-got-worse [rows]="worseRows()" [selectedId]="selectedId()" (selectRow)="select($event)" />
            </section>
          }

          <section class="block" aria-labelledby="quality-latest-title">
            <div class="block-head">
              <h2 id="quality-latest-title">Latest checks</h2>
              <a class="link" routerLink="/quality/history">Check history</a>
            </div>
            <obs-quality-latest-checks [rows]="latestRows()" />
          </section>
        }

        <details class="advanced">
          <summary>Advanced</summary>
          <p>
            Baselines, judges and calibration, human reviews, datasets and evaluator versions live in
            <a routerLink="/more/experiments">More › Experiments and baselines</a>.
          </p>
          <p>
            Raw outcomes on this page: <code>pass</code>, <code>fail</code>, <code>inconclusive</code>, <code>needs_review</code>.
            Pass rate counts pass and fail only.
          </p>
          <p class="meta">
            Window {{ when(data.window.from) }} to {{ when(data.window.to) }}, by {{ data.bucket }} ·
            {{ data.scannedScores.toLocaleString('en-GB') }} scores read · capture {{ data.capturePolicy }}.
          </p>
        </details>
      }

      <obs-run-checks-dialog [open]="dialogOpen()" [suiteId]="dialogSuite()" (closed)="closeDialog()" />
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: var(--space-6); display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .card-head { display: flex; justify-content: flex-end; }
    .block { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .block-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
    .block-head h2 { margin: 0; font: var(--text-section); }
    .count { color: var(--text-muted); font: var(--text-meta); margin-right: auto; }
    .link, .advanced a { color: var(--accent-text); min-height: 24px; display: inline-flex; align-items: center; }
    .msg { margin: 2px 0 0; }
    .acts { margin-top: var(--space-3); display: flex; gap: var(--space-2); }
    .advanced { color: var(--text-muted); font: var(--text-meta); border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { cursor: pointer; color: var(--text); font: var(--text-label); min-height: 24px; display: inline-flex; align-items: center; }
    .advanced p { margin: var(--space-2) 0 0; }
    .advanced code { font-family: var(--font-mono); font-size: 12px; }
    .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    @media (max-width: 760px) { .card { padding: var(--space-4); } .link, .advanced a { min-height: 44px; } }
  `],
})
export class ObsQualityPageComponent {
  /** `?run=checks` opens Run checks now (links from Check history and elsewhere). */
  @Input() set run(value: string | null | undefined) { if (value === 'checks') this.dialogOpen.set(true); }
  /** `?runChecks=1` from the setup pages (Run checks / Run again): the dialog keeps the store's selection. */
  @Input() set runChecks(value: string | null | undefined) { if (value) this.dialogOpen.set(true); }
  /** `?change=<regressionId>` opens that Got worse row (Back from the what-changed pages). */
  @Input() set change(value: string | null | undefined) { if (value) this.selectedId.set(value); }
  /** `?suite=<suiteId>` preselects the suite in Run checks now. */
  @Input() set suite(value: string | null | undefined) { this.dialogSuite.set(value || null); }

  readonly store = connectEvaluationWorkspace();
  private readonly api = inject(QualityApi);
  private readonly refresh = inject(ObsRefreshService);
  private readonly router = inject(Router);

  readonly bucketOptions = [{ value: 'day', label: 'Daily' }, { value: 'week', label: 'Weekly' }];
  readonly bucket = signal<QualityBucket>('day');
  readonly state = signal<RollupState>('loading');
  readonly rollup = signal<QualityRollup | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly dialogOpen = signal(false);
  readonly dialogSuite = signal<string | null>(null);
  private readonly reloadTick = signal(0);
  private controller: AbortController | null = null;

  readonly trend = computed(() => overallTrend(this.rollup()?.series ?? []));
  readonly card = computed(() => {
    const data = this.rollup();
    return data ? scoreCard(data, this.trend(), data.bucket) : null;
  });
  readonly worseRows = computed(() => (this.rollup()?.gotWorse ?? []).map(gotWorseRow));
  readonly latestRows = computed(() => latestCheckRows(
    this.rollup()?.series ?? [],
    this.store.data().suites?.items,
    this.store.data().results?.items,
  ));
  readonly isEmpty = computed(() => {
    const data = this.rollup();
    if (!data) return false;
    return !data.series.length && !data.gotWorse.length && data.overall.passed + data.overall.failed + data.overall.inconclusive === 0;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
    effect(() => {
      const bucket = this.bucket();
      this.refresh.revision();
      this.reloadTick();
      untracked(() => void this.load(bucket));
    });
    // Keep a Got worse row selected on desktop: the first one, unless a deep link chose another.
    effect(() => {
      const rows = this.worseRows();
      const selected = this.selectedId();
      if (rows.length && !rows.some((row) => row.regressionId === selected)) untracked(() => this.selectedId.set(rows[0].regressionId));
    });
  }

  when(iso: string): string { return formatClockTime(iso); }
  reload(): void { this.reloadTick.update((value) => value + 1); }
  setBucket(value: string): void { this.bucket.set(value === 'week' ? 'week' : 'day'); }
  select(regressionId: string): void { this.selectedId.set(regressionId); }

  openDialog(): void { this.dialogOpen.set(true); }
  closeDialog(): void {
    this.dialogOpen.set(false);
    void this.router.navigate([], { queryParams: { run: null, runChecks: null, suite: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private async load(bucket: QualityBucket): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.state.set('loading');
    try {
      const data = await this.api.rollup(bucket, controller.signal);
      if (controller.signal.aborted) return;
      this.rollup.set(data);
      this.state.set('ready');
    } catch {
      if (controller.signal.aborted) return;
      this.state.set('error');
    } finally {
      if (!controller.signal.aborted) this.refresh.settled();
    }
  }
}
