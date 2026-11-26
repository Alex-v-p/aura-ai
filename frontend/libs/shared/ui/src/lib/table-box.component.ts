import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/**
 * Scrollable, keyboard-reachable frame for a data table (styles for `.aura-table` live in aura-ui.css):
 * `<aura-table-box label="Recent runs"><table class="aura-table">…</table></aura-table-box>`.
 */
@Component({
  selector: 'aura-table-box',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="box" role="region" tabindex="0" [attr.aria-label]="label" [style.max-height]="maxHeight || null"><ng-content /></div>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .box { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); max-width: 100%; overflow: auto; }
    .box:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  `],
})
export class TableBoxComponent {
  /** Accessible name of the scroll region. */
  @Input({ required: true }) label!: string;
  /** Optional CSS max-height, e.g. '480px'; the table header stays visible while scrolling. */
  @Input() maxHeight?: string | null;
}
