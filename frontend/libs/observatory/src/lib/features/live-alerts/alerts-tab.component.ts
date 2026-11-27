import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { AlertAcknowledgementReason } from '@aura/observatory-api-client';
import {
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingStateComponent,
  PillComponent,
  StatusMessageComponent,
  TableBoxComponent,
} from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ObsPeriodService } from '../../ui/obs-period';
import { ObsAlertActionDialogComponent, type AlertAction, type AlertActionDone } from './alert-action-dialog.component';
import { ObsNewIncidentDialogComponent } from './new-incident-dialog.component';
import { ObsLiveAlertCounts, useLiveAlertsLifecycle } from './live-alert-counts';
import { alertRows, alertSummary, liveAlertsView, liveBanner, type AlertRow } from './live-alerts.view-model';

/** Router state key: open Alerts with this alert instance highlighted (from an incident card or run page). */
export const HIGHLIGHT_ALERT_STATE = 'highlightAlert';

/**
 * Problems › Alerts (OBS-P-05, OBS-P-06, OBS-M-14, OBS-M-17 dialogs 1-2): live alert triage with
 * acknowledge (reason), pause (suppress) and "Open incident". Rendered inside the Problems page.
 */
@Component({
  selector: 'obs-alerts-tab',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingStateComponent,
    PillComponent,
    StatusMessageComponent,
    TableBoxComponent,
    ObsAlertActionDialogComponent,
    ObsNewIncidentDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tab" aria-labelledby="obs-alerts-heading">
      <div class="intro">
        <p class="aura-muted">
          An alert fires when something crosses a rule, and recovers on its own. Acknowledge means
          "I've seen it"; it doesn't fix anything.
        </p>
        <a class="setup-link" routerLink="/more/alerts">Alert rules and quiet periods</a>
      </div>

      <div class="heading-row">
        <h2 id="obs-alerts-heading">Alerts in this period</h2>
        @if (summary(); as text) { <p class="summary">{{ text }}</p> }
      </div>

      @switch (view()) {
        @case ('unauthorized') {
          <aura-status-message tone="warning" title="Your session ended">
            Sign in again to see alerts. Nothing was changed.
          </aura-status-message>
        }
        @case ('loading') {
          <aura-loading-state label="Loading alerts" skeleton="row" [count]="4" />
        }
        @case ('error') {
          <aura-error-state
            title="Couldn't load alerts"
            message="The alert service didn't answer. Nothing was changed."
            (retry)="store.refresh()"
          />
        }
        @default {
          @if (banner(); as b) {
            <aura-status-message [tone]="b.tone" [title]="b.title">
              {{ b.message }}
              @if (b.action) {
                <button auraButton type="button" size="sm" variant="secondary" icon="refresh" (click)="store.refresh()">{{ b.action }}</button>
              }
            </aura-status-message>
          }
          @if (!rows().length) {
            <aura-empty-state
              icon="bell"
              [headingLevel]="3"
              title="No alerts open"
              message="Nothing crossed an alert rule in this period. That's the normal, quiet state."
            >
              <a auraButton variant="secondary" routerLink="/more/alerts">See alert rules</a>
            </aura-empty-state>
          } @else {
            <aura-table-box label="Alerts in this period">
              <table class="aura-table">
                <thead>
                  <tr>
                    <th scope="col">Alert</th>
                    <th scope="col">How serious</th>
                    <th scope="col">State</th>
                    <th scope="col">What was seen</th>
                    <th scope="col">How often</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of rows(); track row.id) {
                    <tr [class.highlight]="row.id === highlighted()" [attr.data-alert-id]="row.id">
                      <th scope="row" class="alert-cell">
                        <a class="alert-name" routerLink="/more/alerts" [state]="{ highlightRule: row.ruleId }">{{ row.name }}</a>
                        <span class="group" [title]="'Group ' + row.groupFull">Group {{ row.groupShort }}</span>
                      </th>
                      <td><aura-pill [tone]="row.severityTone">{{ row.severity }}</aura-pill></td>
                      <td>
                        <aura-pill [tone]="row.stateTone">{{ row.state }}</aura-pill>
                        @if (row.ackNote) { <span class="ack">{{ row.ackNote }}</span> }
                      </td>
                      <td>{{ row.seen }}</td>
                      <td class="often">{{ row.howOften }}</td>
                      <td>
                        <div class="actions">
                          @if (row.acknowledged) {
                            <span class="done">Acknowledged</span>
                          } @else {
                            <button
                              auraButton
                              type="button"
                              size="sm"
                              [disabled]="!!store.busyAction()"
                              [attr.aria-label]="'Acknowledge ' + row.name"
                              (click)="openAction('acknowledge', row)"
                            >Acknowledge</button>
                          }
                          @if (row.paused) {
                            <a class="paused-link" routerLink="/more/alerts/quiet">Paused · Clear in More</a>
                          } @else {
                            <button
                              auraButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              icon="pause"
                              [disabled]="!!store.busyAction()"
                              [attr.aria-label]="'Pause ' + row.name"
                              (click)="openAction('pause', row)"
                            >Pause</button>
                          }
                          @if (row.firing) {
                            <button
                              auraButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              icon="plus"
                              [disabled]="!!store.busyAction()"
                              [attr.aria-label]="'Open an incident for ' + row.name"
                              (click)="openIncident(row)"
                            >Open incident</button>
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </aura-table-box>
            <p class="footnote">
              Paused alerts stay recorded but don't warn you. Clear a pause in
              <a routerLink="/more/alerts/quiet">More › Alerts and dashboards › Quiet periods</a>.
            </p>
            <details class="advanced">
              <summary>Advanced</summary>
              <p class="aura-meta">Repeats are grouped by a content-free key. Raw values from the alert service:</p>
              <ul>
                @for (row of rows(); track row.id) {
                  <li class="mono">
                    rule {{ row.ruleId }} · group {{ row.groupFull }} · instance {{ row.id }} · v{{ row.instance.instanceVersion }}
                    · state {{ row.instance.state }} · evidence {{ row.instance.evidenceState }} · samples {{ row.instance.sampleSize }}
                  </li>
                }
              </ul>
            </details>
          }
        }
      }
    </section>

    <obs-alert-action-dialog [action]="action()" (closed)="closeAction($event)" (done)="actionDone($event)" />
    <obs-new-incident-dialog
      [open]="incidentFor() !== null"
      [preselect]="incidentFor()"
      (closed)="incidentFor.set(null)"
      (created)="incidentCreated()"
    />
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tab { display: grid; gap: var(--space-4); min-width: 0; }
    .intro { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .intro p { margin: 0; max-width: 64ch; }
    .setup-link, .paused-link, .footnote a, .alert-name { color: var(--accent-text); }
    .heading-row { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
    h2 { font: var(--text-card-title); margin: 0; }
    .summary { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    table { min-width: 860px; }
    .alert-cell { font-weight: 600; max-width: 280px; }
    .alert-name { display: block; overflow-wrap: anywhere; }
    .group, .ack { color: var(--text-muted); display: block; font: var(--text-meta); margin-top: 2px; }
    .often { color: var(--text-muted); }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .done { color: var(--text-muted); font: var(--text-meta); }
    tr.highlight { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    .footnote { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .advanced summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced ul { margin: var(--space-2) 0 0; padding-left: var(--space-4); }
    .mono { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    @media (forced-colors: active) { tr.highlight { outline: 2px solid Highlight; } }
  `],
})
export class ObsAlertsTabComponent {
  readonly store = inject(OperationsWorkspaceStore);
  private readonly counts = inject(ObsLiveAlertCounts);
  private readonly period = inject(ObsPeriodService, { optional: true });
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);

  /** Reasons picked but not saved (Cancel or an error), so reopening shows the same choice. */
  private readonly draftReasons = new Map<string, AlertAcknowledgementReason>();

  readonly action = signal<AlertAction | null>(null);
  readonly incidentFor = signal<string | null>(null);
  readonly highlighted = signal<string | null>(readHighlight(this.router));

  readonly rows = computed(() => alertRows(
    this.store.data().instances?.items ?? [],
    this.store.data().rules?.items ?? [],
    this.period?.period() ?? null,
    this.counts.ackReasons(),
  ));
  readonly summary = computed(() => (this.view() === 'ready' ? alertSummary(this.rows()) : ''));
  readonly view = computed(() => liveAlertsView(this.store.state(), this.store.data().instances !== null));
  readonly banner = computed(() => liveBanner(
    this.store.state(),
    Object.values(this.store.data()).some((value) => value !== null),
    this.store.data().instances !== null,
    this.store.lastUpdatedAt(),
  ));

  constructor() {
    useLiveAlertsLifecycle(this.store);
  }

  openAction(kind: AlertAction['kind'], row: AlertRow): void {
    this.action.set({ kind, row, reason: this.draftReasons.get(row.id) });
  }

  closeAction(reason: AlertAcknowledgementReason | null): void {
    const action = this.action();
    if (action && reason) this.draftReasons.set(action.row.id, reason);
    this.action.set(null);
  }

  actionDone(result: AlertActionDone): void {
    this.action.set(null);
    if (result.kind === 'acknowledge') {
      this.draftReasons.delete(result.row.id);
      this.counts.rememberReason(result.row.id, result.reason);
      this.toast.show({ message: 'Alert acknowledged', tone: 'success' });
    } else {
      this.toast.show({
        message: 'Alert paused.',
        tone: 'success',
        actionLabel: 'See quiet periods',
        action: () => void this.router.navigate(['/more/alerts/quiet']),
      });
    }
  }

  openIncident(row: AlertRow): void {
    this.incidentFor.set(row.id);
  }

  incidentCreated(): void {
    this.incidentFor.set(null);
    this.toast.show({
      message: 'Incident opened',
      tone: 'success',
      actionLabel: 'See incidents',
      action: () => void this.router.navigate(['/problems/incidents'], { queryParamsHandling: 'preserve' }),
    });
  }
}

function readHighlight(router: Router): string | null {
  const fromNavigation = router.currentNavigation()?.extras.state?.[HIGHLIGHT_ALERT_STATE];
  const fromHistory = typeof history !== 'undefined' ? (history.state as Record<string, unknown> | null)?.[HIGHLIGHT_ALERT_STATE] : undefined;
  const value = fromNavigation ?? fromHistory;
  return typeof value === 'string' ? value : null;
}
