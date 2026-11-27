import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { Incident } from '@aura/observatory-api-client';
import {
  AuraToastService,
  ButtonComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadMoreComponent,
  LoadingStateComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ObsPeriodService } from '../../ui/obs-period';
import { ObsIncidentCardComponent, incidentTitleId } from './incident-card.component';
import { ObsNewIncidentDialogComponent } from './new-incident-dialog.component';
import { useLiveAlertsLifecycle } from './live-alert-counts';
import {
  incidentCards,
  incidentStateLabel,
  incidentSummary,
  liveAlertsView,
  liveBanner,
  moveToast,
  type IncidentCard,
  type IncidentMove,
} from './live-alerts.view-model';

const PAGE_SIZE = 20;

/**
 * Problems › Incidents (OBS-P-07..09, OBS-M-16, OBS-M-17 dialog 5): the incident lifecycle with
 * "Move to", opening an incident, and a confirm before the final Closed step.
 */
@Component({
  selector: 'obs-incidents-tab',
  standalone: true,
  imports: [
    ButtonComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadMoreComponent,
    LoadingStateComponent,
    StatusMessageComponent,
    ObsIncidentCardComponent,
    ObsNewIncidentDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tab" aria-labelledby="obs-incidents-heading">
      <div class="intro">
        <p class="aura-muted">
          An incident is your note that something is broken, with its status from open to closed.
          Every change is recorded.
        </p>
        <button auraButton type="button" variant="primary" icon="plus" (click)="newOpen.set(true)">Open an incident</button>
      </div>

      <div class="heading-row">
        <h2 id="obs-incidents-heading">Incidents</h2>
        @if (view() === 'ready' && cards().length) { <p class="summary">{{ summary() }}</p> }
      </div>

      @switch (view()) {
        @case ('unauthorized') {
          <aura-status-message tone="warning" title="Your session ended">
            Sign in again to see incidents. Nothing was changed.
          </aura-status-message>
        }
        @case ('loading') {
          <aura-loading-state label="Loading incidents" skeleton="card" [count]="3" />
        }
        @case ('error') {
          <aura-error-state
            title="Couldn't load incidents"
            message="The Observatory didn't answer. Nothing was changed."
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
          @if (!cards().length) {
            <aura-empty-state
              icon="list-checks"
              [headingLevel]="3"
              title="No incidents"
              message="Open an incident when something is broken and you want to track it until it's fixed."
            >
              <button auraButton type="button" variant="secondary" icon="plus" (click)="newOpen.set(true)">Open an incident</button>
            </aura-empty-state>
          } @else {
            <ul class="list" role="list">
              @for (card of shownCards(); track card.id) {
                <li>
                  <obs-incident-card
                    [card]="card"
                    [busy]="busyId() === card.id"
                    [disabled]="!!store.busyAction()"
                    [error]="errors()[card.id] ?? null"
                    [isNew]="card.id === newId()"
                    (move)="requestMove(card, $event)"
                  />
                </li>
              }
            </ul>
            <aura-load-more
              [shown]="shownCards().length"
              [total]="cards().length"
              [hasMore]="shownCards().length < cards().length"
              itemLabel="incidents"
              (loadMore)="limit.set(limit() + pageSize)"
            />
            @if (store.data().incidents?.nextCursor) {
              <p class="aura-meta">Showing the most recent incidents. Older ones aren't loaded here yet.</p>
            }
          }
        }
      }
    </section>

    <aura-dialog
      size="sm"
      role="alertdialog"
      [open]="!!closing()"
      [title]="closeTitle()"
      description="Closing is final: a closed incident can't be reopened or changed. If the problem comes back, open a new incident."
      [dismissible]="!closeBusy()"
      (closed)="cancelClose()"
    >
      <p class="aura-meta">
        Status goes from {{ closingFrom() }} to Closed. The change is recorded with today's time.
      </p>
      @if (closeError(); as message) {
        <p class="dialog-error" role="alert">{{ message }}</p>
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="closeBusy()" (click)="cancelClose()">Cancel</button>
        <button auraButton type="button" variant="danger" [busy]="closeBusy()" [disabled]="closeBusy()" (click)="confirmClose()">
          {{ closeBusy() ? 'Closing…' : 'Close incident' }}
        </button>
      </div>
    </aura-dialog>

    <obs-new-incident-dialog [open]="newOpen()" (closed)="newOpen.set(false)" (created)="incidentCreated($event)" />
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tab { display: grid; gap: var(--space-4); min-width: 0; }
    .intro { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); justify-content: space-between; }
    .intro p { margin: 0; max-width: 64ch; }
    .heading-row { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
    h2 { font: var(--text-card-title); margin: 0; }
    .summary { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .list { display: grid; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .dialog-error { background: var(--danger-surface); border-radius: var(--r-sm); color: var(--danger-text); font: var(--text-meta); margin: var(--space-3) 0 0; padding: var(--space-2) var(--space-3); }
  `],
})
export class ObsIncidentsTabComponent {
  readonly store = inject(OperationsWorkspaceStore);
  private readonly period = inject(ObsPeriodService, { optional: true });
  private readonly toast = inject(AuraToastService);

  readonly pageSize = PAGE_SIZE;
  readonly limit = signal(PAGE_SIZE);
  readonly newOpen = signal(false);
  readonly newId = signal<string | null>(null);
  readonly busyId = signal<string | null>(null);
  readonly errors = signal<Record<string, string>>({});
  readonly closing = signal<Incident | null>(null);
  readonly closeBusy = signal(false);
  readonly closeError = signal<string | null>(null);

  readonly cards = computed(() => incidentCards(
    this.store.data().incidents?.items ?? [],
    this.store.data().instances?.items ?? [],
    this.store.data().rules?.items ?? [],
    this.period?.period() ?? null,
  ));
  readonly shownCards = computed(() => this.cards().slice(0, this.limit()));
  readonly summary = computed(() => incidentSummary(this.cards()));
  readonly view = computed(() => liveAlertsView(this.store.state(), this.store.data().incidents !== null));
  readonly banner = computed(() => liveBanner(
    this.store.state(),
    Object.values(this.store.data()).some((value) => value !== null),
    this.store.data().incidents !== null,
    this.store.lastUpdatedAt(),
  ));
  readonly closeTitle = computed(() => `Close "${this.closing()?.title ?? ''}"?`);
  readonly closingFrom = computed(() => {
    const incident = this.closing();
    return incident ? incidentStateLabel(incident.state) : '';
  });

  constructor() {
    useLiveAlertsLifecycle(this.store);
  }

  requestMove(card: IncidentCard, move: IncidentMove): void {
    if (move.state === 'closed') {
      this.closeError.set(null);
      this.closing.set(card.incident);
      return;
    }
    void this.moveInPlace(card, move);
  }

  private async moveInPlace(card: IncidentCard, move: IncidentMove): Promise<void> {
    if (this.busyId()) return;
    if (this.store.busyAction()) {
      this.setError(card.id, 'Another change is still saving. Try again in a moment.');
      return;
    }
    this.busyId.set(card.id);
    this.setError(card.id, null);
    try {
      await this.transition(card.incident, move);
      this.toast.show({ message: moveToast(move.state, move.back), tone: 'success' });
    } catch {
      this.setError(card.id, `Couldn't change the status. It is still ${card.state}. Try again.`);
    } finally {
      this.busyId.set(null);
    }
  }

  cancelClose(): void {
    if (this.closeBusy()) return;
    this.closing.set(null);
    this.closeError.set(null);
  }

  async confirmClose(): Promise<void> {
    const incident = this.closing();
    if (!incident || this.closeBusy()) return;
    if (this.store.busyAction()) {
      this.closeError.set('Another change is still saving. Try again in a moment.');
      return;
    }
    this.closeBusy.set(true);
    this.closeError.set(null);
    try {
      await this.transition(incident, { state: 'closed', label: 'Closed', back: false });
      this.closeBusy.set(false);
      this.closing.set(null);
      this.toast.show({ message: 'Incident closed', tone: 'success' });
    } catch {
      this.closeBusy.set(false);
      this.closeError.set(`Couldn't close the incident. It is still marked ${incidentStateLabel(incident.state)}. Try again.`);
    }
  }

  incidentCreated(title: string): void {
    this.newOpen.set(false);
    this.toast.show({ message: 'Incident opened', tone: 'success' });
    // The store reloaded before `created`; the newest incident with this title is the new one.
    const created = (this.store.data().incidents?.items ?? [])
      .filter((incident) => incident.title === title)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    if (!created) return;
    this.newId.set(created.incidentId);
    setTimeout(() => document.getElementById(incidentTitleId(created.incidentId))?.focus());
  }

  /** Same call as the old workspace: keeps the impact, and adds its resolution note when fixed. */
  private transition(incident: Incident, move: IncidentMove): Promise<void> {
    const note = move.state === 'resolved' ? 'Resolved through Observatory owner workflow.' : null;
    return this.store.transitionIncident(incident, move.state, incident.impact, note);
  }

  private setError(id: string, message: string | null): void {
    this.errors.update((current) => {
      const next = { ...current };
      if (message) next[id] = message; else delete next[id];
      return next;
    });
  }
}
