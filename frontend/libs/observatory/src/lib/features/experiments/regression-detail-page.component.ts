import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A9 experiments. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-regression-detail-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Regression</p>`,
})
export class ObsRegressionDetailPageComponent {}
