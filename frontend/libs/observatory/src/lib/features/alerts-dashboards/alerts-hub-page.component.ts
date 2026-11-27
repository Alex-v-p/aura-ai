import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ButtonComponent, PageComponent } from '@aura/shared/ui';
import { ObsAlertsHeaderComponent } from './alerts-header.component';
import { ObsAlertsHubCardsComponent } from './alerts-hub-cards.component';
import { useAlertsPageLive } from './alerts-live';
import { ObsAlertsStatusComponent } from './alerts-status.component';
import { ObsDashboardsSectionComponent } from './dashboards-section.component';
import { ObsNewDashboardDialogComponent } from './new-dashboard-dialog.component';

/**
 * Alerts and dashboards hub (OBS-M-11, `/more/alerts`). Opens on Dashboards; tabs lead to Quiet
 * periods and Notes. Live alerts and incidents live in Problems and are reached through a card;
 * alert rules are listed read-only because there is no rule editor yet.
 */
@Component({
  selector: 'obs-alerts-hub-page',
  standalone: true,
  imports: [
    ButtonComponent, PageComponent, ObsAlertsHeaderComponent, ObsAlertsHubCardsComponent, ObsAlertsStatusComponent,
    ObsDashboardsSectionComponent, ObsNewDashboardDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-alerts-header section="dashboards" [onHub]="true">
        <button auraButton type="button" variant="primary" icon="plus" (click)="creating.set(true)">New dashboard</button>
      </obs-alerts-header>
      <obs-alerts-status />
      @if (live.pageState() !== 'error' && live.pageState() !== 'signed-out') {
        <div class="hub-layout">
          <obs-dashboards-section class="hub-main" (create)="creating.set(true)" />
          <obs-alerts-hub-cards class="hub-side" />
        </div>
      }
      <obs-new-dashboard-dialog [open]="creating()" (closed)="creating.set(false)" />
    </aura-page>
  `,
  styles: [`
    .hub-layout { align-items: start; display: grid; gap: var(--space-8); grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem); }
    @media (max-width: 960px) { .hub-layout { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsAlertsHubPageComponent {
  readonly live = useAlertsPageLive();
  readonly creating = signal(false);
}
