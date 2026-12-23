import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/**
 * Long text that must not overflow: one line with an ellipsis, or `lines` lines clamped.
 * The full text is the native tooltip (`title`) and stays in the DOM for screen readers.
 */
@Component({
  selector: 'aura-truncate',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.title]': 'text || null' },
  template: `<span [class]="clampLines > 1 ? 'clamp' : 'single'" [style.-webkit-line-clamp]="clampLines > 1 ? clampLines : null">{{ text }}</span>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .single { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .clamp { -webkit-box-orient: vertical; display: -webkit-box; overflow: hidden; overflow-wrap: anywhere; }
  `],
})
export class TruncateComponent {
  @Input({ required: true }) text!: string;
  @Input() lines = 1;

  get clampLines(): number { return Math.max(1, Math.floor(Number(this.lines) || 1)); }
}
