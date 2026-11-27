import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, EmptyStateComponent, SkeletonComponent } from '@aura/shared/ui';
import { regressionTitle } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';
import { ObsRegressionsViewComponent } from './regressions-view.component';

/**
 * One regression (OBS-Q-27, `/more/experiments/regressions/:regressionId`): the list with this
 * comparison selected, its measures, exact versions and likely cause. Same record as Quality ›
 * Got worse (`/quality/regressions/:regressionId`), which shows it in plain words; each links to the other.
 */
@Component({
  selector: 'obs-regression-detail-page',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, SkeletonComponent, ObsExperimentsLayoutComponent, ObsExperimentsStatusComponent, ObsRegressionsViewComponent],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="regressions"
      [heading]="heading()"
      description="A comparison with a baseline, and what most likely caused the change."
    >
      <obs-experiments-status [store]="store" what="this regression" />
      @if (view() === 'ready') {
        @if (selected(); as regression) {
          <obs-regressions-view [store]="store" [selected]="regression" />
        } @else if (missing()) {
          <aura-empty-state icon="circle-help" title="We can't find this comparison" message="It may have been deleted, or the link is wrong.">
            <a auraButton variant="primary" routerLink="/more/experiments/regressions">Back to Regressions</a>
          </aura-empty-state>
        } @else {
          <div aria-busy="true">
            <span class="sr-only">Loading this regression</span>
            <aura-skeleton variant="card" [count]="2" />
          </div>
        }
      }
    </obs-experiments-layout>
  `,
  styles: [':host { display: block; }'],
})
export class ObsRegressionDetailPageComponent {
  readonly store = inject(ExperimentWorkspaceStore);
  private readonly id = signal('');
  readonly missing = signal(false);
  private searching = '';

  /** Route param (`withComponentInputBinding`). */
  @Input() set regressionId(value: string | null | undefined) {
    this.id.set(value ?? '');
    this.missing.set(false);
  }

  readonly view = computed(() => experimentPageView(this.store));
  readonly heading = computed(() => { const r = this.selected(); return r ? regressionTitle(r) : 'Regression'; });
  /** Newest loaded version of this regression. */
  readonly selected = computed(() => {
    const matches = (this.store.data().regressions?.items ?? []).filter((item) => item.regressionId === this.id());
    return matches.length ? [...matches].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : null;
  });

  constructor() {
    connectExperimentStore(this.store);
    // Not on the first page: page through the regressions (bounded) before saying it's missing.
    effect(() => {
      const id = this.id();
      const loaded = Boolean(this.store.data().regressions) && this.store.state() !== 'loading';
      const found = this.selected();
      untracked(() => {
        if (!id || !loaded || found || this.missing() || this.searching === id) return;
        this.searching = id;
        void this.store.ensureRegression(id).then((result) => {
          if (this.id() !== id) return;
          this.searching = '';
          if (!result) this.missing.set(true);
        });
      });
    });
  }
}
