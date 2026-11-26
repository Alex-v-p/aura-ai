import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A12 alerts-dashboards. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-dashboards-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Dashboards</p>`,
})
export class ObsDashboardsPageComponent {}
