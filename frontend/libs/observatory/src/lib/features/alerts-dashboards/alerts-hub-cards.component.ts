import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraPreferencesService, ButtonComponent, CardComponent, PillComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { alertRuleRows, liveAlertsSummary, PROBLEMS_ALERTS_ROUTE, PROBLEMS_INCIDENTS_ROUTE } from './alerts-view-models';

/** Hub side cards (OBS-M-11): live alerts and incidents (in Problems) and the alert rules gap. */
@Component({
  selector: 'obs-alerts-hub-cards',
  standalone: true,
  imports: [RouterLink, ButtonComponent, CardComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <h2 class="card-title">Live alerts and incidents</h2>
      <p class="text">{{ summary() }}</p>
      <div class="actions">
        <a auraButton size="sm" variant="primary" [routerLink]="alertsRoute">Open Problems › Alerts</a>
        <a auraButton size="sm" variant="ghost" [routerLink]="incidentsRoute">Incidents</a>
      </div>
    </aura-card>

    <aura-card>
      <h2 class="card-title">
        Alert rules
        <aura-pill tone="neutral" [dot]="false">Not available yet</aura-pill>
      </h2>
      <p class="text">Aura uses built-in rules, such as "Slow answers in the last hour". Changing when you're warned needs backend work.</p>
      @if (rules().length) {
        <h3 class="list-title">Rules in use</h3>
        <ul class="rules" role="list">
          @for (rule of rules(); track rule.id) {
            <li>
              <span class="rule-name">{{ rule.name }}</span>
              <span class="rule-meta">
                <aura-pill [tone]="rule.severityTone" [dot]="false">{{ rule.severity }}</aura-pill>
                <span class="state">{{ rule.stateLabel }}</span>
              </span>
              @if (showIds()) { <code class="raw">{{ rule.id }} · v{{ rule.version }}</code> }
            </li>
          }
        </ul>
      }
    </aura-card>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .card-title { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-card-title); gap: var(--space-2); margin: 0 0 var(--space-2); }
    .text { color: var(--text-muted); margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-4); }
    .list-title { font: var(--text-label); margin: var(--space-4) 0 var(--space-2); }
    .rules { display: flex; flex-direction: column; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .rules li { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); justify-content: space-between; }
    .rule-name { min-width: 0; overflow-wrap: anywhere; }
    .rule-meta { align-items: center; display: inline-flex; gap: var(--space-2); }
    .state { color: var(--text-muted); font: var(--text-meta); }
    .raw { color: var(--text-muted); flex-basis: 100%; font-family: var(--font-mono); font-size: .75rem; overflow-wrap: anywhere; }
  `],
})
export class ObsAlertsHubCardsComponent {
  private readonly store = inject(OperationsWorkspaceStore);
  private readonly preferences = inject(AuraPreferencesService);
  readonly alertsRoute = PROBLEMS_ALERTS_ROUTE;
  readonly incidentsRoute = PROBLEMS_INCIDENTS_ROUTE;

  readonly summary = computed(() => {
    const data = this.store.data();
    return liveAlertsSummary(data.instances ? this.store.alertCount() : null, data.incidents ? this.store.openIncidentCount() : null);
  });
  readonly rules = computed(() => alertRuleRows(this.store.data().rules?.items ?? []));
  readonly showIds = computed(() => this.preferences.showTechnicalDetails());
}
