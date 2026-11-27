import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import type { TileView } from './health-view-model';

/** "Right now" tiles under the verdict (OBS-H-15): Speed, Waiting, Background work. */
@Component({
  selector: 'obs-health-today',
  standalone: true,
  imports: [ObsStatTileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tiles" aria-label="Right now">
      @for (tile of tiles; track tile.label) {
        <obs-stat-tile [label]="tile.label" [value]="tile.value" [note]="tile.note" [tone]="tile.tone" />
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tiles { display: grid; gap: var(--space-4); grid-template-columns: repeat(3, minmax(0, 1fr)); }
    @media (max-width: 760px) { .tiles { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsHealthTodayComponent {
  @Input({ required: true }) tiles: readonly TileView[] = [];
}
