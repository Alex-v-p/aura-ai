import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A4 problems-lists. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-problems-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Problems</p>`,
})
export class ObsProblemsPageComponent {}
