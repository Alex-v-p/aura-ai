import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraPreferencesService, AuraToastService, ButtonComponent, EmptyStateComponent, PageComponent, PillComponent, SkeletonComponent, TableBoxComponent,
} from '@aura/shared/ui';
import { ObsAlertsConfirmDialogComponent } from './alerts-confirm-dialog.component';
import { ObsAlertsHeaderComponent } from './alerts-header.component';
import { useAlertsPageLive } from './alerts-live';
import { ObsAlertsStatusComponent } from './alerts-status.component';
import { PROBLEMS_ALERTS_ROUTE, quietPeriodRows, quietPeriodsSummary, type QuietPeriodRow } from './alerts-view-models';

/**
 * Quiet periods (OBS-M-15, `/more/alerts/quiet`): the alerts you paused ("suppressions" in the
 * API). Lists them and clears one after a confirm (OBS-M-17 dialog 3). New pauses are made from
 * Problems › Alerts.
 */
@Component({
  selector: 'obs-quiet-periods-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, PageComponent, PillComponent, SkeletonComponent, TableBoxComponent,
    ObsAlertsConfirmDialogComponent, ObsAlertsHeaderComponent, ObsAlertsStatusComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-alerts-header section="quiet" />
      <obs-alerts-status errorTitle="We couldn't load quiet periods" />
      @if (live.pageState() !== 'error' && live.pageState() !== 'signed-out') {
        <p class="intro">
          Alerts you paused. Aura still records them, it just doesn't warn you.
          To pause an alert, use Pause on it in <a [routerLink]="alertsRoute">Problems › Alerts</a>.
        </p>
        @if (!loaded() && live.store.state() === 'loading') {
          <div aria-busy="true">
            <span class="sr-only">Loading quiet periods</span>
            <aura-skeleton variant="row" [count]="3" />
          </div>
        } @else if (!loaded()) {
          <p class="muted">We couldn't load quiet periods. Use Refresh to try again.</p>
        } @else if (!rows().length) {
          <aura-empty-state
            icon="pause"
            title="No quiet periods"
            message="You haven't paused any alerts. Pause a noisy one from Problems › Alerts."
          >
            <a auraButton variant="primary" [routerLink]="alertsRoute">Open Problems › Alerts</a>
          </aura-empty-state>
        } @else {
          <aura-table-box label="Quiet periods">
            <table class="aura-table">
              <thead>
                <tr>
                  <th scope="col">What's paused</th>
                  <th scope="col">Covers</th>
                  <th scope="col">Why</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span class="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                @for (row of rows(); track row.id) {
                  <tr>
                    <th scope="row" class="what">
                      <span class="name">{{ row.what }}</span>
                      <span class="when">{{ row.when }}</span>
                      @if (showIds()) { <code class="raw">{{ row.rawScope }} · {{ row.rawTarget }}</code> }
                    </th>
                    <td>{{ row.covers }}</td>
                    <td><span class="why">{{ row.why }}</span></td>
                    <td><aura-pill [tone]="row.statusTone">{{ row.statusLabel }}</aura-pill></td>
                    <td class="action">
                      @if (row.canClear) {
                        <button auraButton type="button" size="sm" [disabled]="!!live.store.busyAction()" (click)="ask(row)">
                          Clear<span class="sr-only"> the pause on {{ row.what }}</span>
                        </button>
                      } @else {
                        <span class="muted">Nothing to do</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </aura-table-box>
          <p class="muted">{{ summary() }}</p>
        }
        <details class="advanced">
          <summary>Advanced</summary>
          <p>
            Raw scope names: <code>group</code>, <code>rule</code>, <code>instance</code>.
            Quiet periods are called "suppressions" in the API. Clearing is recorded in the audit log.
          </p>
          @if (rows().length) {
            <ul>
              @for (row of rows(); track row.id) {
                <li><code>{{ row.id }}</code> · {{ row.rawScope }} · target <code>{{ row.rawTarget }}</code></li>
              }
            </ul>
          }
        </details>
      }
      <obs-alerts-confirm-dialog
        [open]="!!pending()"
        title="Start warning you again?"
        confirmLabel="Clear pause"
        busyLabel="Clearing…"
        errorTitle="Couldn't clear the pause"
        [busy]="busy()"
        [error]="error()"
        (confirmed)="confirm()"
        (cancelled)="cancel()"
      >
        <p>This clears the pause on “{{ pending()?.what }}”. If it fires again, you'll be warned.</p>
      </obs-alerts-confirm-dialog>
    </aura-page>
  `,
  styles: [`
    .intro { color: var(--text-muted); margin: 0; max-width: 65ch; }
    .intro a { color: var(--accent-text); }
    .what { font-weight: 400; min-width: 14rem; }
    .name { display: block; font: var(--text-label); }
    .when, .muted { color: var(--text-muted); font: var(--text-meta); }
    .when { display: block; }
    .muted { margin: 0; }
    .why { -webkit-box-orient: vertical; -webkit-line-clamp: 2; display: -webkit-box; max-width: 22rem; overflow: hidden; }
    .action { text-align: right; white-space: nowrap; }
    .raw { color: var(--text-muted); display: block; font-family: var(--font-mono); font-size: .75rem; overflow-wrap: anywhere; }
    .advanced { color: var(--text-muted); font: var(--text-meta); }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced code { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `],
})
export class ObsQuietPeriodsPageComponent {
  readonly live = useAlertsPageLive();
  private readonly toast = inject(AuraToastService);
  private readonly preferences = inject(AuraPreferencesService);
  readonly alertsRoute = PROBLEMS_ALERTS_ROUTE;

  readonly loaded = computed(() => this.live.store.data().suppressions !== null);
  readonly rows = computed(() => {
    const data = this.live.store.data();
    return quietPeriodRows(data.suppressions?.items ?? [], data.rules?.items ?? [], data.instances?.items ?? []);
  });
  readonly summary = computed(() => quietPeriodsSummary(this.rows()));
  readonly showIds = computed(() => this.preferences.showTechnicalDetails());

  readonly pending = signal<QuietPeriodRow | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  ask(row: QuietPeriodRow): void {
    this.error.set(null);
    this.pending.set(row);
  }

  cancel(): void {
    if (this.busy()) return;
    this.pending.set(null);
    this.error.set(null);
  }

  async confirm(): Promise<void> {
    const row = this.pending();
    if (!row || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.live.store.clearSuppression(row.suppression);
      this.pending.set(null);
      this.toast.show({ message: 'Pause cleared. You\'ll be warned again.', tone: 'success' });
    } catch {
      this.error.set('Nothing was changed. Try again in a moment.');
    } finally {
      this.busy.set(false);
    }
  }
}
