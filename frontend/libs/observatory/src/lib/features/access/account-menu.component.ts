import { CdkMenuGroup, CdkMenuItemRadio } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import {
  AuraThemeService, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent,
  MenuTriggerDirective, type ThemePreference,
} from '@aura/shared/ui';

/**
 * Account menu behind the 44px "O" button (OBS-H-11, boards W2ObsHAccountMenu and
 * W2ObsHAccountMenuPhone): who is signed in, theme, Open Aura (only when an address is
 * configured) and Sign out. A sheet from the bottom on phones. CDK gives arrow keys, Escape and
 * focus return to the button.
 */
@Component({
  selector: 'obs-account-menu',
  standalone: true,
  imports: [CdkMenuGroup, CdkMenuItemRadio, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button class="acct" type="button" [auraMenuTriggerFor]="menu" [auraMenuPosition]="position"
      [attr.aria-label]="'Account menu, ' + name" [attr.aria-disabled]="signingOut ? 'true' : null"
      [disabled]="signingOut" (auraMenuOpened)="open.set(true)" (auraMenuClosed)="open.set(false)">
      <span class="avatar" aria-hidden="true">{{ initial }}</span>
    </button>
    @if (open()) { <div class="scrim" aria-hidden="true"></div> }

    <ng-template #menu>
      <aura-menu class="account-menu" aria-label="Account">
        <div class="head" role="presentation">
          <span class="avatar avatar-lg" aria-hidden="true">{{ initial }}</span>
          <span class="head-text">
            <span class="head-name">{{ name }}</span>
            <span class="head-meta">Signed in to the Observatory</span>
          </span>
        </div>
        <aura-menu-separator />
        <aura-menu-label>Theme</aura-menu-label>
        <div class="theme-row" cdkMenuGroup aria-label="Theme">
          @for (option of themeOptions; track option.value) {
            <button type="button" class="theme-option" cdkMenuItemRadio [cdkMenuItemChecked]="theme.preference() === option.value"
              [cdkMenuItemDisabled]="signingOut" (cdkMenuItemTriggered)="theme.setPreference(option.value)">
              <aura-icon [name]="option.icon" [size]="15" /><span>{{ option.label }}</span>
            </button>
          }
        </div>
        @if (auraUrl; as url) {
          <a auraMenuItem icon="external-link" [href]="url" target="_blank" rel="noopener noreferrer" [disabled]="signingOut">
            Open Aura <span class="aside">New tab</span>
          </a>
        }
        <aura-menu-separator />
        <button auraMenuItem type="button" icon="log-out" [disabled]="signingOut" (triggered)="signOut.emit()">
          {{ signingOut ? 'Signing out…' : 'Sign out' }}
        </button>
      </aura-menu>
    </ng-template>
  `,
  styles: [`
    :host { display: inline-flex; }
    .acct { align-items: center; background: none; border: 0; border-radius: 999px; cursor: pointer; display: inline-flex; flex: 0 0 auto; font: inherit; height: 44px; justify-content: center; padding: 0; width: 44px; -webkit-tap-highlight-color: transparent; }
    .acct:focus-visible { outline: 2px solid var(--focus); outline-offset: 0; }
    .acct[disabled] { cursor: progress; opacity: .6; }
    .acct[aria-expanded='true'] .avatar { box-shadow: 0 0 0 2px var(--accent); }
    .avatar { align-items: center; background: var(--accent-subtle); border-radius: 999px; color: var(--accent-text); display: inline-flex; flex: 0 0 32px; font-size: 13px; font-weight: 700; height: 32px; justify-content: center; width: 32px; }
    .scrim { display: none; }
    .account-menu { width: 300px; }
    .head { align-items: center; display: flex; gap: 10px; padding: 8px 10px 10px; }
    .head-text { display: flex; flex-direction: column; min-width: 0; }
    .head-name { font-size: .875rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head-meta { color: var(--text-muted); font: var(--text-meta); }
    .theme-row { background: var(--surface-sunken); border-radius: var(--r-sm); display: grid; gap: 4px; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0 6px 6px; padding: 3px; }
    .theme-option { align-items: center; background: none; border: 0; border-radius: 6px; color: var(--text-muted); cursor: pointer; display: inline-flex; font: inherit; font-size: .8125rem; font-weight: 600; gap: 6px; justify-content: center; min-height: 34px; padding: 0 8px; }
    .theme-option:hover { color: var(--text); }
    .theme-option[aria-checked='true'] { background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text); }
    .theme-option:focus-visible { outline: 2px solid var(--focus); outline-offset: 0; }
    .theme-option[aria-disabled='true'] { cursor: not-allowed; opacity: .6; }
    .aside { color: var(--text-muted); font: var(--text-meta); margin-left: auto; }
    @media (pointer: coarse) { .theme-option { min-height: 44px; } }
    @media (max-width: 760px) {
      .scrim { background: var(--scrim); display: block; inset: 0; position: fixed; z-index: 900; }
      .account-menu { border-radius: var(--r-lg) var(--r-lg) 0 0; bottom: 0; left: 0; margin: 0; max-height: 85dvh; max-width: none; padding: 8px 8px calc(20px + env(safe-area-inset-bottom)); position: fixed; right: 0; width: auto; }
      .account-menu [auraMenuItem], .account-menu .theme-option { min-height: 48px; }
    }
    @media (forced-colors: active) { .theme-option[aria-checked='true'] { outline: 2px solid Highlight; } }
  `],
})
export class ObsAccountMenuComponent {
  readonly theme = inject(AuraThemeService);
  /** Signed-in account name; the session API does not return one today, so "Owner" is shown. */
  @Input() accountName: string | null = null;
  /** Where "Open Aura" goes; no address is configured today, so the item is left out. */
  @Input() auraUrl: string | null = null;
  @Input() signingOut = false;
  @Output() readonly signOut = new EventEmitter<void>();

  readonly open = signal(false);
  get name(): string { return this.accountName?.trim() || 'Owner'; }
  get initial(): string { return this.accountName?.trim() ? this.name.charAt(0).toUpperCase() : 'O'; }
  readonly position = [{ originX: 'end' as const, originY: 'bottom' as const, overlayX: 'end' as const, overlayY: 'top' as const, offsetY: 4 }];
  readonly themeOptions: ReadonlyArray<{ value: ThemePreference; label: string; icon: 'monitor' | 'sun' | 'moon' }> = [
    { value: 'system', label: 'Automatic', icon: 'monitor' },
    { value: 'light', label: 'Light', icon: 'sun' },
    { value: 'dark', label: 'Dark', icon: 'moon' },
  ];
}
