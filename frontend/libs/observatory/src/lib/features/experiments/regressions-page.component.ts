import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { connectExperimentStore } from './experiment-page-data';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';
import { ObsRegressionsViewComponent, sortRegressions } from './regressions-view.component';

/**
 * Regressions (OBS-Q-27): the list, with the newest comparison open beside it on desktop.
 * On phones only the list shows; a row opens /regressions/:id with the detail under it.
 */
@Component({
  selector: 'obs-regressions-page',
  standalone: true,
  imports: [ObsExperimentsLayoutComponent, ObsExperimentsStatusComponent, ObsRegressionsViewComponent],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="regressions"
      heading="Regressions"
      description="Every comparison with a baseline, and what most likely caused a change."
    >
      <obs-experiments-status [store]="store" what="regressions" />
      @if (view() === 'ready') {
        <obs-regressions-view [store]="store" [selected]="newest()" [openOnPhone]="false" />
      }
    </obs-experiments-layout>
  `,
  styles: [':host { display: block; }'],
})
export class ObsRegressionsPageComponent {
  readonly store = inject(ExperimentWorkspaceStore);
  readonly view = computed(() => experimentPageView(this.store));
  readonly newest = computed(() => sortRegressions(this.store.data().regressions?.items ?? [])[0] ?? null);

  constructor() {
    connectExperimentStore(this.store);
  }
}
