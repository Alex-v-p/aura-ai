import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IconComponent, PageHeaderComponent, TabsComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { alertsHubCounts, alertsHubTabs, hubSectionRoute, type AlertsHubSection } from './alerts-view-models';

/**
 * Shared header for the hub and its three tabs (OBS-M-11): "Back to More", the page title, the
 * route tabs with counts and, on phones, one "Show" menu instead of the tab strip.
 * Project the page actions (at most one primary) as content.
 */
@Component({
  selector: 'obs-alerts-header',
  standalone: true,
  imports: [RouterLink, IconComponent, PageHeaderComponent, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="back-link" routerLink="/more">
      <aura-icon name="arrow-left" [size]="16" />
      <span>Back to More</span>
    </a>
    <aura-page-header
      title="Alerts and dashboards"
      description="Build your own dashboards, see which alerts you paused and keep notes. Live alerts and incidents are in Problems."
    >
      <ng-content />
    </aura-page-header>
    <div class="section-nav">
      <aura-tabs class="wide-tabs" [tabs]="tabs()" label="Alerts and dashboards sections" />
      <div class="show-menu">
        <label for="alerts-show-select">Show</label>
        <select id="alerts-show-select" class="aura-input" (change)="go($event)">
          @for (tab of tabs(); track tab.id) {
            <option [value]="tab.id" [selected]="tab.id === sectionState()">{{ tab.label }}{{ tab.count !== undefined ? ' (' + tab.count + ')' : '' }}</option>
          }
        </select>
      </div>
    </div>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .back-link {
      align-items: center; align-self: flex-start; border-radius: var(--r-sm); color: var(--text-muted);
      display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 24px; text-decoration: none;
    }
    .back-link:hover { color: var(--text); text-decoration: underline; }
    .section-nav { margin-top: var(--space-1); min-width: 0; }
    .show-menu { display: none; }
    .show-menu label { color: var(--text-muted); font: var(--text-label); }
    @media (max-width: 560px) {
      .wide-tabs { display: none; }
      .show-menu { align-items: center; display: flex; gap: var(--space-3); }
      .show-menu select { flex: 1; min-height: 44px; }
    }
    @media (pointer: coarse) { .back-link { min-height: 44px; } }
  `],
})
export class ObsAlertsHeaderComponent {
  private readonly router = inject(Router);
  private readonly store = inject(OperationsWorkspaceStore);
  /** The section this page shows; the hub opens on Dashboards. */
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly sectionState = signal<AlertsHubSection>('dashboards');
  readonly onHubState = signal(false);
  @Input() set section(value: AlertsHubSection) { this.sectionState.set(value); }
  /** True on `/more/alerts` itself. */
  @Input() set onHub(value: boolean) { this.onHubState.set(value); }

  readonly tabs = computed(() => alertsHubTabs(alertsHubCounts(this.store.data()), this.onHubState()));

  go(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as AlertsHubSection;
    if (value === this.sectionState()) return;
    void this.router.navigateByUrl(hubSectionRoute(value));
  }
}
