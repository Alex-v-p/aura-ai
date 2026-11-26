import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A3 health. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-health-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Health</p>`,
})
export class ObsHealthPageComponent {}
