import { ChangeDetectionStrategy, Component, Input, booleanAttribute } from '@angular/core';
import { IconComponent, type AuraIconName } from './icon.component';

export type AuraButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type AuraButtonSize = 'md' | 'sm';

const buttonStyles = `
  :host { align-items: center; border: 1px solid transparent; border-radius: var(--r-sm); box-sizing: border-box; cursor: pointer; display: inline-flex; flex: 0 0 auto; font: var(--text-label); gap: 8px; justify-content: center; min-height: var(--control-height); padding: 0 16px; position: relative; text-decoration: none; transition: background-color .15s, border-color .15s, color .15s; white-space: nowrap; -webkit-tap-highlight-color: transparent; }
  :host(.size-sm) { font-size: .8125rem; min-height: var(--control-height-sm); padding: 0 12px; }
  :host(.variant-primary) { background: var(--accent); color: var(--on-accent); }
  :host(.variant-primary:hover) { background: var(--accent-hover); }
  :host(.variant-secondary) { background: var(--surface); border-color: var(--control-border); color: var(--text); }
  :host(.variant-secondary:hover) { background: var(--surface-subtle); }
  :host(.variant-ghost) { background: transparent; color: var(--text); }
  :host(.variant-ghost:hover) { background: var(--surface-subtle); }
  :host(.variant-danger) { background: var(--danger); color: var(--on-danger); }
  :host(.variant-danger:hover) { background: var(--danger-text); color: var(--surface); }
  :host(:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
  :host([disabled]), :host([aria-disabled='true']) { cursor: not-allowed; opacity: .5; pointer-events: none; }
  :host(.is-busy) { cursor: progress; }
  .busy { animation: aura-spin 1s linear infinite; }
  @keyframes aura-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .busy { animation: none; } }
  @media (forced-colors: active) { :host { border-color: ButtonText; } }
`;

/**
 * Button for <button> and <a>: `<button auraButton variant="primary" icon="plus">New chat</button>`.
 * Icons are 16px and decorative; the projected text names the button.
 */
@Component({
  selector: 'button[auraButton], a[auraButton]',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': '"variant-" + variant + " size-" + size + (busy ? " is-busy" : "")',
    '[attr.aria-busy]': 'busy ? "true" : null',
  },
  template: `
    @if (busy) { <aura-icon class="busy" name="loader" [size]="16" /> }
    @else if (icon) { <aura-icon [name]="icon" [size]="16" /> }
    <ng-content />
    @if (iconEnd) { <aura-icon [name]="iconEnd" [size]="16" /> }
  `,
  styles: [buttonStyles],
})
export class ButtonComponent {
  @Input() variant: AuraButtonVariant = 'secondary';
  @Input() size: AuraButtonSize = 'md';
  @Input() icon?: AuraIconName;
  @Input() iconEnd?: AuraIconName;
  /** Shows a spinner in place of the icon and sets aria-busy; pair with [disabled] if needed. */
  @Input({ transform: booleanAttribute }) busy = false;
}

/**
 * Icon-only button with a required accessible name:
 * `<button auraIconButton icon="menu" label="Open menu"></button>`. 36px (44px on touch), 20px icon.
 * `badge` shows a small count dot (include the count in `label` too).
 */
@Component({
  selector: 'button[auraIconButton], a[auraIconButton]',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.aria-label]': 'label', '[attr.title]': 'tooltip ? label : null', '[class.size-sm]': 'size === "sm"' },
  template: `<aura-icon [name]="icon" [size]="size === 'sm' ? 18 : 20" />@if (badge !== null && badge !== undefined && badge !== '' && badge !== 0) { <span class="badge" aria-hidden="true">{{ badgeText }}</span> }<ng-content />`,
  styles: [`
    :host { align-items: center; background: transparent; border: 0; border-radius: var(--r-sm); color: var(--text); cursor: pointer; display: inline-flex; flex: 0 0 auto; height: 36px; justify-content: center; padding: 0; position: relative; text-decoration: none; width: 36px; -webkit-tap-highlight-color: transparent; }
    :host(.size-sm) { height: 32px; width: 32px; color: var(--text-muted); }
    :host(:hover) { background: var(--surface-sunken); color: var(--text); }
    :host(:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
    :host([disabled]) { cursor: not-allowed; opacity: .5; }
    .badge { background: var(--accent); border-radius: 999px; color: var(--on-accent); font-size: 11px; font-weight: 700; height: 16px; line-height: 16px; min-width: 16px; padding: 0 4px; position: absolute; right: 2px; text-align: center; top: 2px; }
    @media (pointer: coarse) { :host, :host(.size-sm) { height: 44px; width: 44px; } }
  `],
})
export class IconButtonComponent {
  @Input({ required: true }) icon!: AuraIconName;
  @Input({ required: true }) label!: string;
  @Input() size: 'md' | 'sm' = 'md';
  @Input() badge: number | string | null = null;
  /** Also show the label as a native tooltip. */
  @Input({ transform: booleanAttribute }) tooltip = false;
  get badgeText(): string { return typeof this.badge === 'number' && this.badge > 99 ? '99+' : String(this.badge); }
}
