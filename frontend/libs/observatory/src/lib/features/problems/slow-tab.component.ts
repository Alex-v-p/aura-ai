import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A4 problems-lists. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-slow-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Slow</p>`,
})
export class ObsSlowTabComponent {}
