import { signal } from '@angular/core';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import { DEFAULT_ANALYTICS_FILTERS, isRunCorrelatedInvalidation, LiveRefreshCoordinator, parseAnalyticsMetricCatalogue, parseOperationalAnalyticsSnapshot, type AnalyticsFilters, type AnalyticsResource } from '../observatory-models';
import { alignAnalyticsFilters, analyticsQueryFor } from './analytics-query';
import { LIVE_REFRESH_CADENCE_MS, SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

/** Operational analytics: kept in memory, but only follows live run events while its view is mounted. */
export class AnalyticsStore {
  readonly analytics = signal<AnalyticsResource>({ catalogue: null, snapshot: null, state: 'loading', error: null });
  readonly analyticsFilters = signal<AnalyticsFilters>(DEFAULT_ANALYTICS_FILTERS);
  private viewActive = false;
  private loadSequence = 0;
  private readonly refresh = new LiveRefreshCoordinator(LIVE_REFRESH_CADENCE_MS);

  constructor(private readonly ctx: ObservatoryStoreContext) {}

  activateView(): void { this.viewActive = true; }
  deactivateView(): void { this.viewActive = false; this.loadSequence += 1; this.refresh.cancel(); }

  setFilters(filters: AnalyticsFilters): void {
    this.analyticsFilters.set(filters);
    this.queueRefresh();
  }

  /** Coalesced refresh; it only runs while the view is active and the session is authenticated. */
  queueRefresh(): void {
    this.refresh.request(() => this.load(), () => this.viewActive && this.ctx.session.isActive());
  }

  private async load(): Promise<void> {
    const { gateway, session } = this.ctx;
    const sequence = ++this.loadSequence;
    const generation = session.generation;
    const previous = this.analytics();
    this.analytics.update((value) => ({ ...value, state: value.snapshot ? 'stale' : 'loading', error: null }));
    try {
      await gateway.ensureSession();
      if (sequence !== this.loadSequence || generation !== session.generation || session.sessionRequired()) return;
      const rawCatalogue = previous.catalogue ?? await gateway.execute('listAnalyticsMetrics', { ...blankInput('listAnalyticsMetrics'), query: { focus: this.analyticsFilters().focus } });
      const catalogue = parseAnalyticsMetricCatalogue(rawCatalogue);
      if (!catalogue) throw new Error('Operational analytics catalogue is malformed.');
      const requestedFilters = this.analyticsFilters();
      const filters = alignAnalyticsFilters(catalogue.items, requestedFilters);
      if (filters !== requestedFilters) this.analyticsFilters.set(filters);
      const rawSnapshot = await gateway.execute('queryOperationalAnalytics', { ...blankInput('queryOperationalAnalytics'), query: analyticsQueryFor(filters) });
      const snapshot = parseOperationalAnalyticsSnapshot(rawSnapshot);
      if (!snapshot) throw new Error('Operational analytics response is malformed.');
      if (sequence !== this.loadSequence || generation !== session.generation || session.sessionRequired()) return;
      this.analytics.set({ catalogue, snapshot, state: snapshot.series.length ? 'ready' : 'empty', error: null });
    } catch (error) {
      if (sequence !== this.loadSequence || generation !== session.generation || session.sessionRequired()) return;
      if (error instanceof ObservatorySessionRequiredError) {
        this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
        return;
      }
      this.analytics.set({ catalogue: previous.catalogue, snapshot: previous.snapshot, state: previous.snapshot ? 'stale' : 'error', error: error instanceof Error ? error.message : 'Operational analytics are unavailable.' });
    }
  }

  handleLiveInvalidation(eventType: string, resourceType: string | null): void {
    if (this.viewActive && isRunCorrelatedInvalidation(eventType, resourceType) && (this.analytics().catalogue || this.analytics().snapshot)) this.queueRefresh();
  }

  handleLiveOpen(): void {
    if (this.viewActive && this.analytics().state === 'disconnected') {
      this.analytics.update((value) => ({ ...value, state: value.snapshot ? 'stale' : 'loading', error: null }));
      this.queueRefresh();
    }
  }

  handleLiveError(): void {
    if (this.analytics().snapshot) this.analytics.update((value) => ({ ...value, state: 'disconnected', error: 'Live updates are disconnected. Showing the last known analytics snapshot.' }));
  }

  cancelForSignOut(): void {
    this.viewActive = false;
    this.refresh.cancel();
  }

  clearForSignOut(): void {
    this.loadSequence += 1;
    this.analytics.set({ catalogue: null, snapshot: null, state: 'error', error: null });
    this.analyticsFilters.set(DEFAULT_ANALYTICS_FILTERS);
  }

  /** Retention deleted data: keep the metric catalogue, drop the snapshot. */
  clearForRetention(): void {
    this.loadSequence += 1;
    this.analytics.set({ catalogue: this.analytics().catalogue, snapshot: null, state: 'loading', error: null });
  }
}
