import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ButtonComponent, IconComponent, PageHeaderComponent, TabsComponent } from '@aura/shared/ui';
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
  imports: [RouterLink, ButtonComponent, IconComponent, PageHeaderComponent, TabsComponent],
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
      <!-- Changing the select only picks; "Go" navigates (WCAG 3.2.2, no change of context on input). -->
      <form class="show-menu" (submit)="go($event)">
        <label for="alerts-show-select">Show</label>
        <select id="alerts-show-select" class="aura-input" (change)="pick($event)">
          @for (tab of tabs(); track tab.id) {
            <option [value]="tab.id" [selected]="tab.id === chosen()">{{ tab.label }}{{ tab.count !== undefined ? ' (' + tab.count + ')' : '' }}</option>
          }
        </select>
        <button auraButton type="submit" size="sm">Go</button>
      </form>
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
      .show-menu select { flex: 1; min-height: 44px; min-width: 0; }
      .show-menu button { min-height: 44px; }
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

  /** Section picked in the phone "Show" menu; null until the owner changes it. */
  private readonly picked = signal<AlertsHubSection | null>(null);
  readonly chosen = computed(() => this.picked() ?? this.sectionState());

  pick(event: Event): void {
    this.picked.set((event.target as HTMLSelectElement).value as AlertsHubSection);
  }

  go(event: Event): void {
    event.preventDefault();
    const value = this.chosen();
    if (value === this.sectionState()) return;
    void this.router.navigateByUrl(hubSectionRoute(value));
  }
}
