import { effect, inject, untracked } from '@angular/core';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';

/**
 * Every Experiments page provides its own `ExperimentWorkspaceStore` (`providers: [ExperimentWorkspaceStore]`)
 * and calls this from its constructor. It carries over the old workspace's data wiring:
 * - loads on first render;
 * - reloads in place on the header Refresh (`ObsRefreshService.revision()`) and on live evaluation
 *   updates (`ObservatoryStore.evaluationRevision()`), then reports `settled()`;
 * - clears data when the owner session ends and reloads after a new sign-in (auth generation);
 * - marks the data as "live updates disconnected" while the evaluation stream is down.
 */
export function connectExperimentStore(store: ExperimentWorkspaceStore): void {
  const refresh = inject(ObsRefreshService);
  const live = inject(ObservatoryStore, { optional: true });
  let liveRevision = -1;
  let refreshRevision = -1;
  let authGeneration = -1;
  let inFlight = false;

  const run = (): void => {
    inFlight = true;
    void store.load().finally(() => {
      inFlight = false;
      if (live?.evaluationLiveDisconnected()) store.setEvaluationLiveDisconnected(true);
      refresh.settled();
    });
  };

  effect(() => {
    const nextLive = live?.evaluationRevision() ?? 0;
    const disconnected = live?.evaluationLiveDisconnected() ?? false;
    const sessionRequired = live?.sessionRequired() ?? false;
    const nextAuth = live?.authGenerationRevision() ?? 0;
    const nextRefresh = refresh.revision();
    untracked(() => {
      if (sessionRequired) {
        authGeneration = nextAuth;
        store.clear();
        return;
      }
      if (authGeneration >= 0 && nextAuth !== authGeneration) {
        authGeneration = nextAuth;
        liveRevision = nextLive;
        refreshRevision = nextRefresh;
        store.clear();
        run();
        return;
      }
      authGeneration = nextAuth;
      if (disconnected && store.data().experiments) store.setEvaluationLiveDisconnected(true);
      else if (!disconnected && store.state() === 'disconnected') store.setEvaluationLiveDisconnected(false);
      const firstRun = refreshRevision < 0;
      const changed = !firstRun && (nextLive !== liveRevision || nextRefresh !== refreshRevision);
      liveRevision = nextLive;
      refreshRevision = nextRefresh;
      const needsData = !inFlight && store.state() === 'loading' && !store.data().experiments;
      if (firstRun || changed || needsData) run();
    });
  });
}
