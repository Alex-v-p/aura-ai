import { DestroyRef, computed, effect, inject, untracked, type Signal } from '@angular/core';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { alertsPageState, type AlertsPageState } from './alerts-view-models';

export interface AlertsPageLive {
  readonly store: OperationsWorkspaceStore;
  readonly pageState: Signal<AlertsPageState>;
  readonly hasData: Signal<boolean>;
  /** Reload everything (Try again, Reconnect). */
  readonly reload: () => void;
}

/**
 * Lifecycle for every page in More › Alerts and dashboards (call from a constructor):
 * holds the store's live updates while the page is open (`retainLive` / `releaseLive`, see the
 * store comment), reloads when the header Refresh asks for it, and reports `settled()` whenever a
 * load finishes so the header can say "Updated just now".
 */
export function useAlertsPageLive(): AlertsPageLive {
  const store = inject(OperationsWorkspaceStore);
  const refresh = inject(ObsRefreshService);

  store.retainLive();
  inject(DestroyRef).onDestroy(() => store.releaseLive());

  let firstRevision = true;
  effect(() => {
    refresh.revision();
    untracked(() => {
      if (firstRevision) { firstRevision = false; return; }
      store.refresh();
    });
  });

  let previous = untracked(() => store.state());
  effect(() => {
    const state = store.state();
    untracked(() => {
      if (previous === 'loading' && state !== 'loading') refresh.settled(store.lastFetchedAt() ?? undefined);
      previous = state;
    });
  });

  const hasData = computed(() => Object.values(store.data()).some((value) => value !== null));
  const pageState = computed(() => alertsPageState(store.state(), hasData()));
  return { store, pageState, hasData, reload: () => store.refresh() };
}
