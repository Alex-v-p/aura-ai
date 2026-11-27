import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';
import { obsCountText } from './connection-status';
import { OBS_SHELL_TABS, obsTabLabel, type ObsShellTab } from './shell-tabs';

/**
 * Phone navigation (OBS-H-03, boards ObsPhone and W2ObsHStatesShell): the four tabs in a fixed
 * 64px bar at 760px and below, 44px targets. Hidden on wider screens, where the header has tabs.
 */
@Component({
  selector: 'obs-bottom-nav',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="bnav" aria-label="Observatory sections">
      @for (tab of tabs; track tab.id) {
        <a [routerLink]="tab.route" routerLinkActive="on" ariaCurrentWhenActive="page"
          [attr.aria-label]="tabLabel(tab)" (click)="tabChosen.emit()">
          <aura-icon [icon]="tab.icon" [size]="22" />
          <span>{{ tab.label }}</span>
          @if (tab.id === 'problems' && countText) {
            <span class="count" aria-hidden="true">{{ countText }}</span>
          }
        </a>
      }
    </nav>
  `,
  styles: [`
    :host { display: none; }
    @media (max-width: 760px) {
      :host { bottom: 0; display: block; left: 0; position: fixed; right: 0; z-index: 20; }
      .bnav { align-items: center; background: var(--surface); border-top: 1px solid var(--border); box-sizing: content-box; display: flex; height: 64px; justify-content: space-around; padding-bottom: env(safe-area-inset-bottom); }
      a { align-items: center; border-radius: var(--r-sm); color: var(--text-muted); display: flex; flex-direction: column; font-size: 11px; font-weight: 600; gap: 2px; justify-content: center; min-height: 44px; min-width: 64px; position: relative; text-decoration: none; -webkit-tap-highlight-color: transparent; }
      a.on { color: var(--accent-text); font-weight: 700; }
      /* Not colour alone (WCAG 1.4.1): the current tab also gets a bar along its top edge. */
      a.on::before { background: var(--accent); border-radius: 0 0 3px 3px; content: ''; height: 3px; left: 14px; position: absolute; right: 14px; top: -10px; }
      a:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
      .count { background: var(--danger-surface); border-radius: 999px; color: var(--danger-text); font-size: 11px; font-variant-numeric: tabular-nums; font-weight: 700; line-height: 18px; padding: 0 7px; position: absolute; right: 10px; top: 0; }
    }
    @media (max-width: 760px) and (forced-colors: active) { a.on::before { background: Highlight; } }
  `],
})
export class ObsBottomNavComponent {
  @Input() problemsCount: number | null = null;
  @Output() readonly tabChosen = new EventEmitter<void>();
  readonly tabs = OBS_SHELL_TABS;
  get countText(): string { return obsCountText(this.problemsCount); }
  tabLabel(tab: ObsShellTab): string { return obsTabLabel(tab, this.problemsCount); }
}
