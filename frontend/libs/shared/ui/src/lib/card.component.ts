import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/**
 * Content surface: `<aura-card>…</aura-card>`, or `<a class="aura-card" …>` / `.aura-card.interactive`
 * from aura-ui.css for plain markup such as a whole-card link.
 */
@Component({
  selector: 'aura-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': '"variant-" + variant + " padding-" + padding' },
  template: '<ng-content />',
  styles: [`
    :host { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-sizing: border-box; color: var(--text); display: block; min-width: 0; padding: 20px; }
    :host(.padding-sm) { padding: 16px; }
    :host(.padding-none) { overflow: hidden; padding: 0; }
    :host(.variant-flat) { background: var(--surface-subtle); border-color: transparent; }
    :host(.variant-interactive) { transition: border-color .15s; }
    :host(.variant-interactive:hover) { border-color: var(--control-border); }
    :host(.variant-interactive:focus-within) { outline: 2px solid var(--focus); outline-offset: 2px; }
    @media (forced-colors: active) { :host { border-color: CanvasText; } }
  `],
})
export class CardComponent {
  @Input() variant: 'default' | 'flat' | 'interactive' = 'default';
  @Input() padding: 'md' | 'sm' | 'none' = 'md';
}
