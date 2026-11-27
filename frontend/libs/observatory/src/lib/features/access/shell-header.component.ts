import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ButtonComponent, IconComponent, PillComponent } from '@aura/shared/ui';
import { Activity } from 'lucide';
import { ObsAccountMenuComponent } from './account-menu.component';
import { obsCountText, type ObsConnectionStatus } from './connection-status';
import { OBS_SHELL_TABS, obsTabLabel, type ObsShellTab } from './shell-tabs';

/**
 * Observatory top bar (OBS-H-01/02, boards ObsHealth, W2ObsHStatesShell). Signed out it shows
 * the brand only. Signed in: brand, the four tabs (desktop), connection badge, "Updated x ago",
 * Refresh and the account menu. At 760px and below the tabs move to <obs-bottom-nav>.
 */
@Component({
  selector: 'obs-shell-header',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, RouterLinkActive, ButtonComponent, IconComponent, PillComponent, ObsAccountMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.has-alert-badge]': 'hasAlertBadge' },
  template: `
    <header class="obs-head">
      @if (signedIn) {
        <a class="brand" routerLink="/health" (click)="tabChosen.emit()">
          <ng-container *ngTemplateOutlet="brand" />
        </a>
      } @else {
        <span class="brand"><ng-container *ngTemplateOutlet="brand" /></span>
      }

      @if (signedIn) {
        <nav class="tabs" aria-label="Observatory sections">
          @for (tab of tabs; track tab.id) {
            <a class="tab" [routerLink]="tab.route" routerLinkActive="on" ariaCurrentWhenActive="page"
              [attr.aria-label]="tabLabel(tab)" (click)="tabChosen.emit()">
              <aura-icon [icon]="tab.icon" [size]="16" />
              <span>{{ tab.label }}</span>
              @if (tab.id === 'problems' && countText) {
                <span class="count" aria-hidden="true">{{ countText }}</span>
              }
            </a>
          }
        </nav>

        <div class="meta">
          @if (connection; as status) {
            <aura-pill class="badge" [class.is-working]="status.kind === 'working'" [tone]="status.tone" [attr.title]="status.tooltip">
              <span class="badge-long">{{ status.label }}</span>
              <span class="badge-short" aria-hidden="true">{{ status.short }}</span>
            </aura-pill>
            @if (status.canReconnect) {
              <button auraButton class="reconnect" type="button" size="sm" (click)="reconnect.emit()">Reconnect</button>
            }
          }
          @if (signingOut) {
            <span class="updated" role="status">Signing out…</span>
          } @else {
            <span class="updated">{{ updatedText }}</span>
          }
          <button auraButton type="button" size="sm" icon="refresh" [busy]="refreshing"
            [disabled]="refreshDisabled || refreshing || signingOut"
            [attr.aria-label]="refreshing ? 'Refreshing' : 'Refresh'" (click)="refresh.emit()">
            <span class="hide-phone">{{ refreshing ? 'Refreshing' : 'Refresh' }}</span>
          </button>
          <obs-account-menu [accountName]="accountName" [auraUrl]="auraUrl" [signingOut]="signingOut"
            (signOut)="signOut.emit()" />
        </div>
      }
    </header>

    <ng-template #brand>
      <span class="brand-mark" aria-hidden="true"><aura-icon [icon]="brandIcon" [size]="16" /></span>
      <span class="brand-copy">
        <b><span class="brand-aura">Aura </span>Observatory</b>
        <span class="sub">How Aura is doing</span>
      </span>
    </ng-template>
  `,
  styles: [`
    :host { display: block; position: relative; z-index: 20; }
    .obs-head { align-items: center; background: var(--surface); border-bottom: 1px solid var(--border); box-sizing: border-box; display: flex; gap: 28px; height: 64px; padding: 0 32px; }
    .brand { align-items: center; border-radius: var(--r-sm); color: var(--text); display: flex; flex: 0 0 auto; gap: 10px; min-height: 44px; text-decoration: none; }
    a.brand:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .brand-mark { align-items: center; background: var(--accent); border-radius: var(--r-sm); color: var(--on-accent); display: flex; height: 28px; justify-content: center; width: 28px; }
    .brand-copy { display: flex; flex-direction: column; min-width: 0; }
    .brand-copy b { font-size: 1rem; font-weight: 700; line-height: 1.2; white-space: nowrap; }
    .sub { color: var(--text-muted); font-size: .75rem; line-height: 1.2; }
    .tabs { align-self: stretch; display: flex; gap: 2px; }
    .tab { align-items: center; border-bottom: 2px solid transparent; color: var(--text-muted); display: inline-flex; font: var(--text-label); font-weight: 500; gap: 8px; padding: 0 14px; text-decoration: none; }
    .tab:hover { color: var(--text); }
    .tab.on { border-bottom-color: var(--accent); color: var(--text); font-weight: 600; }
    .tab:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .count { background: var(--danger-surface); border-radius: 999px; color: var(--danger-text); font-size: 11px; font-variant-numeric: tabular-nums; font-weight: 700; line-height: 18px; padding: 0 7px; }
    .meta { align-items: center; display: flex; gap: 12px; margin-left: auto; min-width: 0; }
    .badge-short { display: none; }
    .updated { color: var(--text-muted); font: var(--text-meta); white-space: nowrap; }
    @media (max-width: 1040px) { .obs-head { gap: 16px; padding: 0 20px; } .sub { display: none; } .tab { padding: 0 10px; } }
    @media (max-width: 900px) { .updated { display: none; } }
    @media (max-width: 760px) {
      .obs-head { gap: 12px; height: 56px; padding: 0 16px; }
      .tabs, .updated, .reconnect, .hide-phone { display: none; }
      .badge.is-working { display: none; }
      .badge-long { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
      .badge-short { display: inline; }
      :host(.has-alert-badge) .brand-aura { display: none; }
      .meta { gap: 8px; }
    }
    @media (forced-colors: active) { .tab.on { border-bottom-color: Highlight; } .brand-mark { border: 1px solid CanvasText; } }
  `],
})
export class ObsShellHeaderComponent {
  @Input() signedIn = false;
  @Input() problemsCount: number | null = null;
  @Input() connection: ObsConnectionStatus | null = null;
  @Input() updatedText = '';
  @Input() refreshing = false;
  @Input() refreshDisabled = false;
  @Input() signingOut = false;
  @Input() accountName: string | null = null;
  /** Where "Open Aura" goes; the item is left out when no address is configured. */
  @Input() auraUrl: string | null = null;

  @Output() readonly refresh = new EventEmitter<void>();
  @Output() readonly reconnect = new EventEmitter<void>();
  @Output() readonly signOut = new EventEmitter<void>();
  /** A tab or the brand was chosen: the shell moves focus to the new page heading. */
  @Output() readonly tabChosen = new EventEmitter<void>();

  readonly tabs = OBS_SHELL_TABS;
  readonly brandIcon = Activity;
  get countText(): string { return obsCountText(this.problemsCount); }
  get hasAlertBadge(): boolean { return this.signedIn && !!this.connection && this.connection.kind !== 'working'; }

  tabLabel(tab: ObsShellTab): string { return obsTabLabel(tab, this.problemsCount); }
}
