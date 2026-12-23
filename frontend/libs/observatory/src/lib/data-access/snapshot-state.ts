import { isOverviewStale, type ObservatoryResource, type ObservatoryResourceState, type ObservatorySnapshot } from '../observatory-models';

/** Fresh objects on every call so each reset still notifies signal readers. */
export const initialSnapshot = (): ObservatorySnapshot => ({ overview: null, runs: null, components: null, deployments: null, state: 'loading', lastUpdatedAt: null, lastEventId: null, error: null, partial: false, resourceErrors: [] });
export const initialResourceStates = (): Record<ObservatoryResource, ObservatoryResourceState> => ({ overview: 'loading', runs: 'loading', components: 'loading', deployments: 'loading' });
export const signedOutResourceStates = (): Record<ObservatoryResource, ObservatoryResourceState> => ({ overview: 'error', runs: 'error', components: 'error', deployments: 'error' });

/** The empty, failed surface shown after the owner session ends. */
export function signedOutSnapshot(message: string): ObservatorySnapshot {
  return { overview: null, runs: null, components: null, deployments: null, state: 'error', lastUpdatedAt: null, lastEventId: null, error: message, partial: false, resourceErrors: [] };
}

/** Overall view state of a loaded overview plus its run page. */
export function snapshotStateFor(overview: ObservatorySnapshot['overview'], runCount: number, liveDisconnected: boolean, now = Date.now()): ObservatorySnapshot['state'] {
  if (!overview) return 'loading';
  if (liveDisconnected) return 'disconnected';
  if (isOverviewStale(overview.observedAt, now)) return 'stale';
  return runCount ? 'ready' : 'empty';
}

/** Plain summary of the resources that could not be loaded, or null when all loaded. */
export function resourceErrorMessage(resourceErrors: ReadonlyArray<string>): string | null {
  return resourceErrors.length ? `Some Observatory data is unavailable: ${resourceErrors.join(', ')}.` : null;
}

/** Names of the rejected requests, in request order. */
export function rejectedResourceNames(results: ReadonlyArray<PromiseSettledResult<unknown>>, names: ReadonlyArray<string>): string[] {
  return results.flatMap((result, index) => result.status === 'rejected' ? [names[index]] : []);
}
