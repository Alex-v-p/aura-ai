import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { ButtonComponent, ErrorStateComponent, StatusMessageComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { alertsPageState, staleMessage } from './alerts-view-models';

const SCOPE_NAMES: Record<string, string> = {
  'dashboard presets': 'ready-made dashboards',
  dashboards: 'dashboards',
  'saved queries': 'saved views',
  'alert rules': 'alert rules',
  'alert instances': 'alerts',
  suppressions: 'quiet periods',
  incidents: 'incidents',
  annotations: 'notes',
};

/** Plain list of the lists that could not load: "quiet periods and notes". */
export function failedListsLabel(scopes: ReadonlyArray<string>): string {
  const names = scopes.map((scope) => SCOPE_NAMES[scope] ?? scope);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Page-level state for the Alerts and dashboards pages: the full error when nothing loaded,
 * "Live updates stopped" with Reconnect when earlier data stays, a note when some lists failed,
 * and a short message when the session ended (the shell then shows its sign-in card).
 */
@Component({
  selector: 'obs-alerts-status',
  standalone: true,
  imports: [ButtonComponent, ErrorStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (pageState()) {
      @case ('error') {
        <aura-error-state
          [title]="errorTitleState()"
          message="The Observatory's data service isn't answering. Nothing was lost."
          (retry)="store.refresh()"
        />
      }
      @case ('signed-out') {
        <aura-status-message tone="warning" title="Your session ended">
          Sign in again to see alerts and dashboards. Nothing was changed.
        </aura-status-message>
      }
      @case ('stale') {
        <aura-status-message tone="warning" title="Live updates stopped">
          <span>{{ stale() }}</span>
          <button auraButton type="button" size="sm" icon="refresh" class="inline-action" (click)="store.refresh()">Reconnect</button>
        </aura-status-message>
      }
    }
    @if (failedLists(); as lists) {
      <aura-status-message tone="warning" title="Some lists couldn't load">
        <span>We couldn't load {{ lists }}. Everything else is up to date.</span>
        <button auraButton type="button" size="sm" icon="refresh" class="inline-action" (click)="store.refresh()">Try again</button>
      </aura-status-message>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); }
    :host:empty { display: none; }
    .inline-action { margin-left: var(--space-3); }
  `],
})
export class ObsAlertsStatusComponent {
  readonly store = inject(OperationsWorkspaceStore);
  /** "We couldn't load alerts and dashboards" (per page). */
  readonly errorTitleState = signal('We couldn\'t load alerts and dashboards');
  @Input() set errorTitle(value: string) { this.errorTitleState.set(value); }

  private readonly hasData = computed(() => Object.values(this.store.data()).some((value) => value !== null));
  readonly pageState = computed(() => alertsPageState(this.store.state(), this.hasData()));
  readonly stale = computed(() => staleMessage(this.store.lastFetchedAt()));
  readonly failedLists = computed(() => {
    const state = this.pageState();
    if (state !== 'ready' && state !== 'stale') return '';
    if (this.store.state() === 'loading') return '';
    return failedListsLabel([...this.store.unavailableScopes(), ...this.store.rejectedScopes()]);
  });
}
