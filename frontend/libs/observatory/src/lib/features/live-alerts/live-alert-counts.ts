import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { AlertAcknowledgementReason } from '@aura/observatory-api-client';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ObsRefreshService } from '../../ui/obs-refresh';

/**
 * Live alert numbers for the Problems tab strip (A4): `firing()` counts firing alerts that are not
 * paused, `openIncidents()` counts incidents that are not fixed or closed. Both read null until the
 * alerts snapshot has loaded, so a count is never shown as a made-up 0.
 *
 * It reads the root `OperationsWorkspaceStore` (one snapshot for More › Alerts and these tabs).
 */
@Injectable({ providedIn: 'root' })
export class ObsLiveAlertCounts {
  private readonly store = inject(OperationsWorkspaceStore, { optional: true });
  private readonly reasons = signal<ReadonlyMap<string, AlertAcknowledgementReason>>(new Map());

  readonly firing = computed<number | null>(() => (this.store?.data().instances ? this.store.alertCount() : null));
  readonly openIncidents = computed<number | null>(() => (this.store?.data().incidents ? this.store.openIncidentCount() : null));

  /** Reasons chosen in this visit. The API reports only that an alert was acknowledged, not why. */
  readonly ackReasons = this.reasons.asReadonly();

  /**
   * Loads the snapshot once for the counts, if nothing is loaded and no page holds live updates
   * (a holding page has already started its own load). Safe to call on every Problems visit.
   */
  ensureLoaded(): void {
    const store = this.store;
    if (!store || store.liveHolds() > 0) return;
    if (!Object.values(store.data()).some((value) => value !== null)) void store.load();
  }

  /** Forget the reasons remembered in this visit (call on sign-out). */
  reset(): void {
    this.reasons.set(new Map());
  }

  rememberReason(instanceId: string, reason: AlertAcknowledgementReason): void {
    this.reasons.update((current) => new Map(current).set(instanceId, reason));
  }
}

/**
 * Shared lifecycle for the Alerts and Incidents tabs (call from a constructor): holds the store's
 * live updates while the tab is open (`retainLive()` / `releaseLive()`; the first hold loads),
 * reloads on the header Refresh, reports `settled()`, and stops live updates when the owner
 * session ends, like the old workspace did.
 */
export function useLiveAlertsLifecycle(store: OperationsWorkspaceStore): void {
  const refresh = inject(ObsRefreshService);
  let destroyed = false;
  store.retainLive();
  inject(DestroyRef).onDestroy(() => {
    destroyed = true;
    store.releaseLive();
  });

  const reload = async (): Promise<void> => {
    await store.load();
    if (!destroyed) refresh.settled(store.lastFetchedAt() ?? undefined);
  };

  // First load (started by retainLive, or already done): report it once it settles.
  let firstSettled = false;
  effect(() => {
    if (firstSettled || store.state() === 'loading') return;
    firstSettled = true;
    untracked(() => refresh.settled(store.lastFetchedAt() ?? undefined));
  });

  let firstRevision = true;
  effect(() => {
    refresh.revision();
    untracked(() => {
      if (firstRevision) { firstRevision = false; return; }
      void reload();
    });
  });

  effect(() => {
    if (store.state() === 'unauthorized') untracked(() => store.disconnect());
  });
}
