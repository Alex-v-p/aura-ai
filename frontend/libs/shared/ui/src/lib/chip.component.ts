import { ChangeDetectionStrategy, Component, Input, booleanAttribute } from '@angular/core';
import { IconComponent, type AuraIconName } from './icon.component';

/** Toggleable filter chip: `<button auraChip [selected]="on" (click)="on = !on">Unread</button>`. */
@Component({
  selector: 'button[auraChip]',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { type: 'button', '[attr.aria-pressed]': 'selected', '[class.on]': 'selected' },
  template: `@if (icon) { <aura-icon [name]="icon" [size]="14" /> }<ng-content />`,
  styles: [`
    :host { align-items: center; background: var(--surface); border: 1px solid var(--control-border); border-radius: 999px; box-sizing: border-box; color: var(--text); cursor: pointer; display: inline-flex; flex: 0 0 auto; font: var(--text-label); font-size: .8125rem; font-weight: 500; gap: 6px; height: 32px; padding: 0 12px; position: relative; transition: background-color .15s, color .15s; white-space: nowrap; -webkit-tap-highlight-color: transparent; }
    :host::before { content: ''; inset: -4px 0; position: absolute; }
    :host(:hover) { background: var(--surface-subtle); }
    :host(.on) { background: var(--text); border-color: var(--text); color: var(--canvas); }
    :host(:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
    :host([disabled]) { cursor: not-allowed; opacity: .5; }
    @media (pointer: coarse) { :host::before { inset: -6px 0; } }
    @media (prefers-reduced-motion: reduce) { :host { transition: none; } }
    @media (forced-colors: active) { :host(.on) { outline: 2px solid Highlight; } }
  `],
})
export class ChipComponent {
  @Input({ transform: booleanAttribute }) selected = false;
  @Input() icon?: AuraIconName;
}
