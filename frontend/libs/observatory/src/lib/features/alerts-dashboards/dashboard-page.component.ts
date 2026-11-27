import { ChangeDetectionStrategy, Component, Input, computed, effect, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DashboardPanel } from '@aura/observatory-api-client';
import {
  ButtonComponent, EmptyStateComponent, IconComponent, PageComponent, PageHeaderComponent, PillComponent, SkeletonComponent,
} from '@aura/shared/ui';
import { dashboardExecutionKey, type DashboardExecution } from '../operations/operations-workspace.store';
import { useAlertsPageLive } from './alerts-live';
import { ObsAlertsStatusComponent } from './alerts-status.component';
import { ALERTS_HUB_ROUTE } from './alerts-view-models';
import { ObsDashboardPanelComponent } from './dashboard-panel.component';
import {
  dashboardDescription, dashboardTitle, findDashboard, findPanelQuery, panelSpansWide, sortedPanels,
} from './dashboard-view-models';

/** Store states after which every panel runs again (a fresh snapshot arrived). */
const RUNNABLE_STATES = new Set(['ready', 'partial', 'rejected', 'disconnected']);

/**
 * Dashboard view (OBS-M-13, `/more/alerts/dashboards/:dashboardId`). Own dashboards run each
 * panel's exact saved query; each panel loads, fails and retries on its own. Ready-made
 * dashboards list their panels honestly: the API has no way to fetch their numbers yet.
 */
@Component({
  selector: 'obs-dashboard-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, IconComponent, PageComponent, PageHeaderComponent, PillComponent, SkeletonComponent,
    ObsAlertsStatusComponent, ObsDashboardPanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <a class="back-link" [routerLink]="hubRoute">
        <aura-icon name="arrow-left" [size]="16" />
        <span>Back to Alerts and dashboards</span>
      </a>
      @if (source(); as source) {
        <aura-page-header [title]="title()" [description]="description()">
          @if (source.kind === 'preset') { <aura-pill tone="accent" [dot]="false">Ready-made</aura-pill> }
        </aura-page-header>
        <obs-alerts-status errorTitle="We couldn't load this dashboard" />
        @if (!panels().length) {
          <aura-empty-state
            icon="list-checks"
            title="This dashboard has no panels"
            message="Its saved view may have been removed. Make a new dashboard from a saved view."
          >
            <a auraButton variant="primary" [routerLink]="hubRoute">Back to dashboards</a>
          </aura-empty-state>
        } @else {
          <div class="panels">
            @for (panel of panels(); track panel.id) {
              <obs-dashboard-panel
                [class.wide]="panel.wide"
                [panelId]="panel.id"
                [title]="panel.title"
                [visualization]="panel.visualization"
                [definition]="panel.definition"
                [execution]="panel.execution"
                [gap]="panel.gap"
                (retry)="retry(panel.id)"
              />
            }
          </div>
        }
        <details class="advanced">
          <summary>Advanced</summary>
          <p>{{ advanced() }}</p>
          <ul>
            @for (panel of panels(); track panel.id) {
              <li><strong>{{ panel.title }}</strong> · {{ panel.visualization }} · {{ panel.raw }}</li>
            }
          </ul>
          <p>Each panel runs its exact saved query; "Data from" is when the numbers were measured, not when this page loaded.</p>
        </details>
      } @else if (searching()) {
        <aura-page-header title="Dashboard" />
        <obs-alerts-status errorTitle="We couldn't load this dashboard" />
        @if (live.pageState() === 'loading') {
          <div class="panels" aria-busy="true">
            <span class="sr-only">Loading the dashboard</span>
            <aura-skeleton variant="card" [count]="2" />
          </div>
        }
      } @else {
        <aura-page-header title="Dashboard" />
        <aura-empty-state icon="circle-help" title="We can't find this dashboard" message="It may have been deleted, or the link is wrong." [headingLevel]="2">
          <a auraButton variant="primary" [routerLink]="hubRoute">Back to Alerts and dashboards</a>
        </aura-empty-state>
      }
    </aura-page>
  `,
  styles: [`
    .back-link {
      align-items: center; align-self: flex-start; color: var(--text-muted); display: inline-flex;
      font: var(--text-label); gap: var(--space-1); min-height: 24px; text-decoration: none;
    }
    .back-link:hover { color: var(--text); text-decoration: underline; }
    .panels { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .panels .wide { grid-column: 1 / -1; }
    .advanced { color: var(--text-muted); font: var(--text-meta); }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced p, .advanced ul { overflow-wrap: anywhere; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (max-width: 760px) { .panels { grid-template-columns: minmax(0, 1fr); } }
    @media (pointer: coarse) { .back-link { min-height: 44px; } }
  `],
})
export class ObsDashboardPageComponent {
  readonly live = useAlertsPageLive();
  /** Route param (component input binding). Decorator input: the vitest JIT setup only sees decorator metadata. */
  readonly dashboardIdState = signal<string | undefined>(undefined);
  @Input() set dashboardId(value: string | undefined) { this.dashboardIdState.set(value); }
  readonly hubRoute = ALERTS_HUB_ROUTE;

  private readonly store = this.live.store;
  readonly source = computed(() => {
    const data = this.store.data();
    return findDashboard(this.dashboardIdState(), data.dashboards?.items ?? [], data.presets?.items ?? []);
  });
  /** Still worth waiting: the lists that could hold this dashboard haven't loaded yet. */
  readonly searching = computed(() => {
    const state = this.live.pageState();
    const listsLoaded = this.store.data().dashboards !== null;
    return !((state === 'ready' || state === 'stale') && listsLoaded);
  });
  readonly title = computed(() => {
    const source = this.source();
    return source ? dashboardTitle(source) : 'Dashboard';
  });
  readonly description = computed(() => {
    const source = this.source();
    return source ? dashboardDescription(source) : '';
  });

  readonly panels = computed(() => {
    const source = this.source();
    if (!source) return [];
    if (source.kind === 'preset') {
      return sortedPanels(source.preset.panels).map((panel) => ({
        id: panel.panelId,
        title: panel.title,
        visualization: panel.visualization,
        definition: panel.query,
        execution: null as DashboardExecution | null,
        gap: 'preset' as const,
        wide: panelSpansWide(panel),
        raw: `query kind ${panel.query.kind}`,
      }));
    }
    const queries = this.store.data().queries?.items ?? [];
    const executions = this.store.dashboardExecutions();
    const queriesLoaded = this.store.data().queries !== null;
    return sortedPanels(source.dashboard.panels).map((panel) => {
      const query = findPanelQuery(panel, queries);
      return {
        id: panel.panelId,
        title: panel.title,
        visualization: panel.visualization,
        definition: query?.definition ?? null,
        execution: query ? executions[dashboardExecutionKey(query, panel.panelId, panel.visualization)] ?? null : null,
        gap: !query && queriesLoaded ? ('missing-query' as const) : null,
        wide: panelSpansWide(panel),
        raw: `saved query ${panel.query.queryId} v${panel.query.queryVersion}${query ? ` (${query.definition.kind})` : ''}`,
      };
    });
  });

  readonly advanced = computed(() => {
    const source = this.source();
    if (!source) return '';
    return source.kind === 'own'
      ? `Dashboard ${source.dashboard.dashboardId} · version ${source.dashboard.dashboardVersion}.`
      : `Preset ${source.preset.presetId} · version ${source.preset.presetVersion} · kind ${source.preset.kind}.`;
  });

  private lastRunKey: string | null = null;

  constructor() {
    // Run every panel when the dashboard opens and again after each fresh snapshot (old workspace behaviour).
    effect(() => {
      const source = this.source();
      const state = this.store.state();
      const fetchedAt = this.store.lastFetchedAt();
      if (!source || source.kind !== 'own' || !RUNNABLE_STATES.has(state) || this.store.data().queries === null) return;
      const key = `${source.dashboard.dashboardId}|${source.dashboard.dashboardVersion}|${fetchedAt}`;
      if (key === this.lastRunKey) return;
      this.lastRunKey = key;
      untracked(() => {
        for (const panel of source.dashboard.panels) this.run(panel);
      });
    });
  }

  retry(panelId: string): void {
    const source = this.source();
    if (source?.kind !== 'own') return;
    const panel = source.dashboard.panels.find((item) => item.panelId === panelId);
    if (panel) this.run(panel);
  }

  private run(panel: DashboardPanel): void {
    const query = findPanelQuery(panel, this.store.data().queries?.items ?? []);
    if (query) void this.store.executeDashboardQuery(query, panel.visualization, panel.panelId);
  }
}
