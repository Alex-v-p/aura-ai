import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A9 experiments. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-experiment-history-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Experiment history</p>`,
})
export class ObsExperimentHistoryPageComponent {}
