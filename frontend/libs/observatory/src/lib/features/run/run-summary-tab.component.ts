import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A6 run. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-run-summary-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>What happened</p>`,
})
export class ObsRunSummaryTabComponent {}
