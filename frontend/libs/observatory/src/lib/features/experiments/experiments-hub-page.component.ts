import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A9 experiments. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-experiments-hub-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Experiments and baselines</p>`,
})
export class ObsExperimentsHubPageComponent {}
