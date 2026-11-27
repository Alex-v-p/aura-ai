/** Live snapshot: view and resource states, the snapshot shape, health history and staleness. */
import type { ComponentCollection, DeploymentCollection, HealthHistoryPage, Overview, RunPage } from '@aura/observatory-api-client';

export type ObservatoryViewState = 'loading' | 'ready' | 'empty' | 'stale' | 'disconnected' | 'error';
export type ObservatoryResource = 'overview' | 'runs' | 'components' | 'deployments';
export type ObservatoryResourceState = 'loading' | 'ready' | 'empty' | 'stale' | 'error';
export type ObservatorySnapshot = {
  overview: Overview | null;
  runs: RunPage | null;
  components: ComponentCollection | null;
  deployments: DeploymentCollection | null;
  state: ObservatoryViewState;
  lastUpdatedAt: string | null;
  lastEventId: string | null;
  error: string | null;
  partial: boolean;
  resourceErrors: ReadonlyArray<string>;
};

/**
 * The health history surface is deliberately separate from the observation
 * snapshot. It is bounded by the API page size and is never persisted by the
 * web application.
 */
export type ObservatoryHealthHistory = {
  page: HealthHistoryPage | null;
  state: 'loading' | 'ready' | 'empty' | 'stale' | 'error';
  error: string | null;
};

/** A disconnected stream must not turn an already-empty history into stale data. */
export function healthHistoryAfterDisconnect(history: ObservatoryHealthHistory): ObservatoryHealthHistory {
  const hasCachedSnapshots = Boolean(history.page?.items.length);
  return {
    ...history,
    state: hasCachedSnapshots ? 'stale' : history.state,
    error: hasCachedSnapshots ? 'Live updates are disconnected. Showing the last known health history.' : null,
  };
}
export function resourceStateFor(
  resource: ObservatoryResource,
  value: unknown,
  failed: boolean,
  observedAt?: string,
): ObservatoryResourceState {
  if (failed) return value ? 'stale' : 'error';
  if (!value) return 'loading';
  if (resource === 'overview' && observedAt && isOverviewStale(observedAt)) return 'stale';
  if (resource === 'runs' || resource === 'components' || resource === 'deployments') {
    const items = (value as { items?: ReadonlyArray<unknown> }).items;
    return items?.length ? 'ready' : 'empty';
  }
  return 'ready';
}
export const OBSERVATORY_STALE_AFTER_MS = 5 * 60 * 1000;
export function isOverviewStale(observedAt: string, now = Date.now()): boolean {
  const timestamp = Date.parse(observedAt);
  return !Number.isFinite(timestamp) || now - timestamp > OBSERVATORY_STALE_AFTER_MS;
}
