import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationExperiment } from '@aura/observatory-api-client';
import { ButtonComponent, EmptyStateComponent, LoadMoreComponent, PillComponent } from '@aura/shared/ui';
import { experimentTitle, historyStateLabel, historyStateTone, shortId } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import { versionKey } from './experiment-requests';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { EXPERIMENTS_PAGE_SIZE as LIST_PAGE_SIZE, experimentMeta } from './experiments-page-helpers';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';

/** Experiments (OBS-Q-23, boards W2ObsQExpList, W2ObsQStatesExp4). */
@Component({
  selector: 'obs-experiments-list-page',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, LoadMoreComponent, PillComponent, ObsExperimentsLayoutComponent, ObsExperimentsStatusComponent],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="list"
      heading="Experiments"
      description="Each experiment runs two or more versions of Aura on the same questions."
    >
      <a pageActions auraButton variant="primary" icon="plus" routerLink="/more/experiments/new">New experiment</a>

      <obs-experiments-status [store]="store" what="experiments" />

      @if (view() === 'ready') {
        @if (experiments().length) {
          <ul class="rows" aria-label="Experiments">
            @for (item of shown(); track item.experimentId + item.experimentVersion) {
              <li class="row">
                <div class="row-main">
                  <h2 class="row-title">{{ experimentTitle(item) }}</h2>
                  <p class="muted">{{ experimentMeta(item) }}</p>
                </div>
                <aura-pill [tone]="historyStateTone(item.state)">{{ historyStateLabel(item.state) }}</aura-pill>
                <a
                  auraButton
                  size="sm"
                  variant="secondary"
                  routerLink="/more/experiments/baselines/new"
                  [queryParams]="{ experiment: key(item) }"
                  [attr.aria-label]="'Make a baseline candidate from ' + experimentTitle(item)"
                >Make baseline candidate</a>
              </li>
            }
          </ul>
          <aura-load-more
            [shown]="shown().length"
            itemLabel="experiments"
            [hasMore]="hasMore()"
            [loading]="store.loadingMore() === 'experiments'"
            (loadMore)="showMore()"
          />
          <p class="muted">
            Results show up in <a routerLink="/more/experiments/compare">Compare with baseline</a>
            and <a routerLink="/more/experiments/regressions">Regressions</a>.
          </p>
          <details class="advanced">
            <summary>Advanced</summary>
            <p class="muted">Names are built from the versions' models (or their names when the models are the same). Each experiment also has an ID and version.</p>
            <ul class="exact">
              @for (item of shown(); track item.experimentId + item.experimentVersion) {
                <li>
                  <strong>{{ experimentTitle(item) }}</strong>:
                  experiment <code>{{ item.experimentId }}</code> · {{ item.experimentVersion }} ·
                  suite <code>{{ item.suite.resourceId }}</code> · {{ item.suite.resourceVersion }} ·
                  {{ item.variants.length }} versions · {{ item.cohorts.length }} question groups ·
                  stored as <code>{{ item.captureClassification }}</code> · state <code>{{ item.state }}</code>
                </li>
              }
            </ul>
          </details>
        } @else {
          <aura-empty-state
            icon="list-checks"
            title="No experiments yet"
            message="Compare two versions of Aura on the same questions before you switch."
          >
            <a auraButton variant="primary" routerLink="/more/experiments/new">New experiment</a>
          </aura-empty-state>
        }
      }
    </obs-experiments-layout>
  `,
  styles: [`
    :host { display: block; }
    ul { list-style: none; margin: 0; padding: 0; }
    .muted { color: var(--text-muted); margin: 0; }
    .rows { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); }
    .row {
      align-items: center; display: grid; gap: var(--space-2) var(--space-4);
      grid-template-columns: minmax(0, 1fr) auto auto; padding: var(--space-4);
    }
    .row + .row { border-top: 1px solid var(--border); }
    .row-main { min-width: 0; }
    .row-title { font: var(--text-card-title); margin: 0 0 var(--space-1); overflow-wrap: anywhere; }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .exact { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
    .exact li { font: var(--text-meta); overflow-wrap: anywhere; }
    code { font-family: var(--font-mono); font-size: .8125rem; }
    a:not([auraButton]) { color: var(--accent-text); }
    @media (max-width: 760px) {
      .row { grid-template-columns: minmax(0, 1fr) auto; }
      .row a[auraButton] { grid-column: 1 / -1; justify-self: start; }
    }
  `],
})
export class ObsExperimentsListPageComponent {
  readonly store = inject(ExperimentWorkspaceStore);
  readonly limit = signal(LIST_PAGE_SIZE);

  readonly view = computed(() => experimentPageView(this.store));
  readonly experiments = computed(() =>
    [...(this.store.data().experiments?.items ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
  readonly shown = computed(() => this.experiments().slice(0, this.limit()));
  readonly hasMore = computed(() => this.experiments().length > this.limit() || Boolean(this.store.data().experiments?.nextCursor));

  readonly experimentTitle = experimentTitle;
  readonly experimentMeta = experimentMeta;
  readonly historyStateLabel = historyStateLabel;
  readonly historyStateTone = historyStateTone;
  readonly shortId = shortId;

  constructor() {
    connectExperimentStore(this.store);
  }

  key(item: EvaluationExperiment): string {
    return versionKey(item.experimentId, item.experimentVersion);
  }

  async showMore(): Promise<void> {
    const next = this.limit() + LIST_PAGE_SIZE;
    if (this.experiments().length < next && this.store.data().experiments?.nextCursor) await this.store.loadMore('experiments');
    this.limit.set(next);
  }
}
