import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A4 problems-lists. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-all-runs-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>All runs</p>`,
})
export class ObsAllRunsPageComponent {}
