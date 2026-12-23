import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationBaseline } from '@aura/observatory-api-client';
import { AuraToastService, ButtonComponent, EmptyStateComponent, IconComponent, LoadMoreComponent, PillComponent } from '@aura/shared/ui';
import { baselineName, baselineStateLabel, baselineStateTone } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import { versionKey } from './experiment-requests';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { baselineExperimentLabel, baselineRunsLabel, EXPERIMENTS_PAGE_SIZE as LIST_PAGE_SIZE, sortBaselines } from './experiments-page-helpers';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';
import { ObsPromoteBaselineDialogComponent } from './promote-baseline-dialog.component';

/** Baselines (OBS-Q-24) with the Make baseline dialog (OBS-Q-25). */
@Component({
  selector: 'obs-baselines-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    IconComponent,
    LoadMoreComponent,
    PillComponent,
    ObsExperimentsLayoutComponent,
    ObsExperimentsStatusComponent,
    ObsPromoteBaselineDialogComponent,
  ],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="baselines"
      heading="Baselines"
      description="A baseline is a known-good version. Only baselines in use can be compared against."
    >
      <a pageActions auraButton variant="primary" icon="plus" routerLink="/more/experiments/baselines/new">New candidate</a>

      <obs-experiments-status [store]="store" what="baselines" [showActionErrors]="false" />

      @if (view() === 'ready') {
        @if (baselines().length) {
          <ul class="rows" aria-label="Baselines">
            @for (item of shown(); track item.baselineId + item.baselineVersion) {
              <li class="row">
                <div class="row-main">
                  <h2 class="row-title">{{ baselineName(item) }}</h2>
                  <p class="muted">{{ experimentLabel(item) }}</p>
                  <p class="muted">{{ runsLabel(item) }}</p>
                </div>
                <div class="row-state">
                  <aura-pill [tone]="baselineStateTone(item.state)">{{ baselineStateLabel(item.state) }}</aura-pill>
                  @if (item.state === 'promoted') {
                    <span class="locked"><aura-icon name="lock" [size]="14" /> Locked</span>
                  }
                </div>
                <div class="row-action">
                  @if (item.state === 'candidate') {
                    <button auraButton type="button" size="sm" variant="secondary" (click)="openPromotion(item)">Make baseline…</button>
                  } @else {
                    <a
                      auraButton
                      size="sm"
                      variant="ghost"
                      routerLink="/more/experiments/compare"
                      [queryParams]="{ baseline: key(item) }"
                      [attr.aria-label]="'Compare with this: ' + baselineName(item)"
                    >Compare with this</a>
                  }
                </div>
              </li>
            }
          </ul>
          <aura-load-more
            [shown]="shown().length"
            itemLabel="baselines"
            [hasMore]="hasMore()"
            [loading]="store.loadingMore() === 'baselines'"
            (loadMore)="showMore()"
          />
          <details class="advanced">
            <summary>Advanced</summary>
            <p class="muted">Raw states: <code>candidate</code>, <code>promoted</code> (shown as "In use", locked).</p>
            <ul class="exact">
              @for (item of shown(); track item.baselineId + item.baselineVersion) {
                <li>
                  <strong>{{ baselineName(item) }}</strong>: baseline <code>{{ item.baselineId }}</code> · {{ item.baselineVersion }} ·
                  state <code>{{ item.state }}</code> · experiment <code>{{ item.experiment.resourceId }}</code> · {{ item.experiment.resourceVersion }} ·
                  suite <code>{{ item.suite.resourceId }}</code> · {{ item.suite.resourceVersion }} · {{ item.sourceResultIds.length }} source result(s)
                  {{ item.sourceResultFrom }} – {{ item.sourceResultTo }}
                  @if (item.promotedAt) { · promoted {{ item.promotedAt }} }
                </li>
              }
            </ul>
          </details>
        } @else {
          <aura-empty-state
            icon="shield-check"
            title="No baselines yet"
            message="Create a candidate from an experiment version, then make it the baseline."
          >
            <a auraButton variant="primary" routerLink="/more/experiments/baselines/new">New candidate</a>
          </aura-empty-state>
        }
      }
    </obs-experiments-layout>

    <obs-promote-baseline-dialog
      [store]="store"
      [target]="promotionTarget()"
      (closed)="promotionTarget.set(null)"
      (promoted)="onPromoted($event)"
    />
  `,
  styles: [`
    :host { display: block; }
    ul { list-style: none; margin: 0; padding: 0; }
    .muted { color: var(--text-muted); margin: 0; }
    .rows { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); }
    .row {
      align-items: center; display: grid; gap: var(--space-2) var(--space-4);
      grid-template-columns: minmax(0, 1fr) auto 10rem; padding: var(--space-4);
    }
    .row + .row { border-top: 1px solid var(--border); }
    .row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .row-title { font: var(--text-card-title); margin: 0 0 var(--space-1); overflow-wrap: anywhere; }
    .row-state { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .row-action { display: flex; justify-content: flex-end; }
    .locked { align-items: center; color: var(--text-muted); display: inline-flex; font: var(--text-meta); gap: var(--space-1); }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .advanced p { margin-top: var(--space-2); }
    .exact { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
    .exact li { font: var(--text-meta); overflow-wrap: anywhere; }
    code { font-family: var(--font-mono); font-size: .8125rem; }
    @media (max-width: 760px) {
      .row { grid-template-columns: minmax(0, 1fr); }
      .row-action { justify-content: flex-start; }
    }
  `],
})
export class ObsBaselinesPageComponent {
  readonly store = inject(ExperimentWorkspaceStore);
  private readonly toast = inject(AuraToastService);
  readonly limit = signal(LIST_PAGE_SIZE);
  readonly promotionTarget = signal<EvaluationBaseline | null>(null);

  readonly view = computed(() => experimentPageView(this.store));
  readonly baselines = computed(() => sortBaselines(this.store.data().baselines?.items ?? []));
  readonly shown = computed(() => this.baselines().slice(0, this.limit()));
  readonly hasMore = computed(() => this.baselines().length > this.limit() || Boolean(this.store.data().baselines?.nextCursor));

  readonly baselineName = baselineName;
  readonly baselineStateLabel = baselineStateLabel;
  readonly baselineStateTone = baselineStateTone;
  readonly runsLabel = baselineRunsLabel;

  constructor() {
    connectExperimentStore(this.store);
  }

  experimentLabel(item: EvaluationBaseline): string { return baselineExperimentLabel(this.store.data(), item); }
  key(item: EvaluationBaseline): string { return versionKey(item.baselineId, item.baselineVersion); }
  openPromotion(item: EvaluationBaseline): void { this.promotionTarget.set(item); }

  onPromoted(item: EvaluationBaseline): void {
    this.promotionTarget.set(null);
    this.toast.show({ message: `${baselineName(item)} is now the baseline.`, tone: 'success' });
  }

  async showMore(): Promise<void> {
    const next = this.limit() + LIST_PAGE_SIZE;
    if (this.baselines().length < next && this.store.data().baselines?.nextCursor) await this.store.loadMore('baselines');
    this.limit.set(next);
  }
}
