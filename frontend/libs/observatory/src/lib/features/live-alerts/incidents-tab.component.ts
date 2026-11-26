import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A5 live-alerts. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-incidents-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Incidents</p>`,
})
export class ObsIncidentsTabComponent {}
