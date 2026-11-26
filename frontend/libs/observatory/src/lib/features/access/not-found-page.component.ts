import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A1 shell. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-not-found-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Page not found</p>`,
})
export class ObsNotFoundPageComponent {}
