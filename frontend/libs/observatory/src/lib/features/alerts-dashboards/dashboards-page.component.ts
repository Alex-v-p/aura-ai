import { ChangeDetectionStrategy, Component, Input, computed, effect, signal, untracked } from '@angular/core';
import { ButtonComponent, PageComponent } from '@aura/shared/ui';
import { ObsAlertsHeaderComponent } from './alerts-header.component';
import { useAlertsPageLive } from './alerts-live';
import { ObsAlertsStatusComponent } from './alerts-status.component';
import { savedQueryKey } from './alerts-view-models';
import { ObsDashboardsSectionComponent } from './dashboards-section.component';
import { ObsNewDashboardDialogComponent } from './new-dashboard-dialog.component';

/**
 * Dashboards list, New dashboard and ready-made dashboards (OBS-M-12, `/more/alerts/dashboards`).
 * `?view=<queryId>&version=<queryVersion>` (from "Use in a dashboard" in Activity charts) opens
 * New dashboard with that saved view already chosen.
 */
@Component({
  selector: 'obs-dashboards-page',
  standalone: true,
  imports: [ButtonComponent, PageComponent, ObsAlertsHeaderComponent, ObsAlertsStatusComponent, ObsDashboardsSectionComponent, ObsNewDashboardDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-alerts-header section="dashboards">
        <button auraButton type="button" variant="primary" icon="plus" (click)="openNew('')">New dashboard</button>
      </obs-alerts-header>
      <obs-alerts-status errorTitle="We couldn't load dashboards" />
      @if (live.pageState() !== 'error' && live.pageState() !== 'signed-out') {
        <obs-dashboards-section (create)="openNew('')" />
      }
      <obs-new-dashboard-dialog [open]="creating()" [preselect]="preselect()" (closed)="creating.set(false)" />
    </aura-page>
  `,
})
export class ObsDashboardsPageComponent {
  readonly live = useAlertsPageLive();
  readonly creating = signal(false);
  readonly preselect = signal('');

  // Query params (component input binding). Decorator inputs: the vitest JIT setup only sees decorator metadata.
  private readonly viewState = signal<string | null>(null);
  private readonly versionState = signal<string | null>(null);
  @Input() set view(value: string | null | undefined) { this.viewState.set(value || null); }
  @Input() set version(value: string | null | undefined) { this.versionState.set(value || null); }

  private readonly requestedKey = computed(() => {
    const view = this.viewState();
    const version = this.versionState();
    return view && version ? savedQueryKey(view, version) : null;
  });
  private handledKey: string | null = null;

  constructor() {
    // Open New dashboard once per requested saved view, after the saved views have loaded.
    effect(() => {
      const key = this.requestedKey();
      const loaded = this.live.store.data().queries !== null;
      if (!key || !loaded || key === this.handledKey) return;
      this.handledKey = key;
      untracked(() => this.openNew(key));
    });
  }

  openNew(preselect: string): void {
    this.preselect.set(preselect);
    this.creating.set(true);
  }
}
