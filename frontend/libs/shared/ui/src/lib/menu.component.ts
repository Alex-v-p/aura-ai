import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, Directive, Input } from '@angular/core';
import { IconComponent, type AuraIconName } from './icon.component';

/**
 * Opens a menu from a button. Keyboard (Enter/Space/arrows, Escape returns focus) comes from CDK:
 * `<button auraButton [auraMenuTriggerFor]="menu">More</button>
 *  <ng-template #menu><aura-menu><button auraMenuItem icon="pencil">Rename</button></aura-menu></ng-template>`.
 */
@Directive({
  selector: '[auraMenuTriggerFor]',
  standalone: true,
  hostDirectives: [{
    directive: CdkMenuTrigger,
    inputs: ['cdkMenuTriggerFor: auraMenuTriggerFor', 'cdkMenuPosition: auraMenuPosition', 'cdkMenuTriggerData: auraMenuTriggerData'],
    outputs: ['cdkMenuOpened: auraMenuOpened', 'cdkMenuClosed: auraMenuClosed'],
  }],
  host: { 'aria-haspopup': 'menu' },
})
export class MenuTriggerDirective {}

/** Floating menu panel; put it inside the `ng-template` given to `auraMenuTriggerFor`. */
@Component({
  selector: 'aura-menu',
  standalone: true,
  hostDirectives: [CdkMenu],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<ng-content />',
  styles: [`
    :host { background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-md); box-sizing: border-box; color: var(--text); display: flex; flex-direction: column; margin: 4px 0; max-height: min(420px, 80vh); max-width: calc(100vw - 32px); min-width: 220px; overflow: auto; padding: 6px; }
    :host(:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
    @media (forced-colors: active) { :host { border-color: CanvasText; } }
  `],
})
export class MenuComponent {}

/** Menu row: `<button auraMenuItem icon="trash" tone="danger">Delete</button>`. */
@Component({
  selector: 'button[auraMenuItem], a[auraMenuItem]',
  standalone: true,
  imports: [IconComponent],
  hostDirectives: [{ directive: CdkMenuItem, inputs: ['cdkMenuItemDisabled: disabled'], outputs: ['cdkMenuItemTriggered: triggered'] }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.tone-danger]': 'tone === "danger"' },
  template: `@if (icon) { <aura-icon [name]="icon" [size]="16" /> }<span class="text"><ng-content /></span>`,
  styles: [`
    :host { align-items: center; background: none; border: 0; border-radius: var(--r-sm); box-sizing: border-box; color: var(--text); cursor: pointer; display: flex; flex: 0 0 auto; font: var(--text-body); font-size: .875rem; gap: 10px; min-height: 40px; padding: 0 10px; text-align: left; text-decoration: none; width: 100%; -webkit-tap-highlight-color: transparent; }
    :host(:hover), :host(:focus) { background: var(--surface-subtle); outline: none; }
    :host(:focus-visible) { outline: 2px solid var(--focus); outline-offset: -2px; }
    aura-icon { color: var(--text-muted); }
    .text { flex: 1 1 auto; min-width: 0; }
    :host(.tone-danger), :host(.tone-danger) aura-icon { color: var(--danger-text); }
    :host(.cdk-menu-item-disabled) { color: var(--text-muted); cursor: not-allowed; opacity: .6; }
    @media (pointer: coarse) { :host { min-height: 44px; } }
  `],
})
export class MenuItemComponent {
  @Input() icon?: AuraIconName;
  @Input() tone: 'default' | 'danger' = 'default';
}

/** Divider between groups of menu rows. */
@Component({
  selector: 'aura-menu-separator',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'separator' },
  template: '',
  styles: [':host { border-top: 1px solid var(--border); display: block; margin: 6px -6px; }'],
})
export class MenuSeparatorComponent {}

/** Small heading above a group of menu rows (not focusable). */
@Component({
  selector: 'aura-menu-label',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'presentation' },
  template: '<ng-content />',
  styles: [':host { color: var(--text-muted); display: block; font: var(--text-nav-section); padding: 8px 10px 4px; }'],
})
export class MenuLabelComponent {}
