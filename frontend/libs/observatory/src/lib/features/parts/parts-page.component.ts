import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Placeholder route target. Owner: A8 compare-parts. Replace the body; keep the class name and selector. */
@Component({
  selector: 'obs-parts-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p>Parts of Aura</p>`,
})
export class ObsPartsPageComponent {}
