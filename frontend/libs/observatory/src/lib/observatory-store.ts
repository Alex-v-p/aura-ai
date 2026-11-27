/**
 * ObservatoryStore: the root Observatory data facade (FRON-3). It owns the owner session and the
 * live event streams, and delegates each data area to a focused sub-store in `./data-access/`.
 * Every signal below is the sub-store's own signal, so reading it here is the same as reading it there.
 *
 * Page-facing API (all safe to call from a component constructor or `DestroyRef.onDestroy`):
 *
 * Session and live snapshot (any page)
 * - `snapshot()`, `resourceStates()`, `resourceState(r)`, `components()`, `filters()`: overview, runs,
 *   components and deployments. `start()` is called once by the app shell; pages never call it.
 * - `refresh(): Promise<void>`: reload the live snapshot (overview + runs). Used by the header
 *   Refresh button; resolves when done, no-op while signed out.
 * - `load()`: full reload including components and deployments. `setFilters(f)`: run filters + full reload.
 * - `authState()`, `sessionRequired()`, `liveDisconnected()`, `requireSession(msg)`, `retryAuthentication()`, `logout()`.
 *
 * Runs list
 * - `activateRunsView()` on enter / `deactivateRunsView()` on leave: bounded run-projection recovery
 *   while mounted. Idempotent; a call made before the session is ready is applied once it is.
 *
 * One run (`/runs/:runId`)
 * - `openRun(runId)`: select and load detail, inspection and trace. Calling it again for the same run
 *   while its load is in flight joins that load. Call it again (for example after an error) to reload.
 * - `activateSelectedRunView()` on enter / `deactivateSelectedRunView()` on leave: live refresh and
 *   evidence-deletion polling only while mounted. Idempotent.
 * - `selectedRun()`, `selectedRunId()`, `selectedRunState()`, `selectedRunError()`, `selectedRunInspectionFreshness()`.
 * - Evidence: `loadRunEvidence(manifest)`, `clearRunEvidence()`, `deleteRunEvidence()`, `selectedRunEvidence*()`.
 *
 * Compare runs
 * - `activateComparisonView()` / `deactivateComparisonView()` (idempotent), `compareRuns(left, right)`,
 *   `resetComparison()`, `comparison()`.
 *
 * Analytics
 * - `activateAnalyticsView()` / `deactivateAnalyticsView()` (idempotent; activation does not load),
 *   then `refreshAnalytics()` to load. `setAnalyticsFilters(f)`, `analytics()`, `analyticsFilters()`.
 *   Refreshes are coalesced: calls while one runs cause at most one more request.
 *
 * Components
 * - `refreshCatalog()` (coalesced) loads components and deployments; `componentHealth(id)` (cached per
 *   session), `isComponentHealthLoading(id)`, `openComponent(id, version)`, `closeComponent()`,
 *   `selectedComponent()`, `componentHealthById()`, `componentHealthErrors()`.
 *
 * Health history: `healthHistory()`, `refreshHealthHistory()` (coalesced).
 * Retention: `createRetention(request)`, `retention()`.
 * Feature-store hooks: `authGenerationRevision()`, `evaluationRevision()`, `evaluationChange()`,
 * `workflowMonitoringRevision()`, `evaluationLiveDisconnected()`, and the stream controls
 * `connectLive()`, `reconnectLive()`, `disconnectLive()` with their evaluation equivalents.
 */
import { Injectable, computed, inject, signal } from '@angular/core';
import type { ComponentHealth, EvaluationLiveEvent, RunEvidenceManifest } from '@aura/observatory-api-client';
import { AnalyticsStore } from './data-access/analytics.store';
import { ComparisonStore } from './data-access/comparison.store';
import { ComponentCatalogueStore } from './data-access/component-catalogue.store';
import { HealthHistoryStore } from './data-access/health-history.store';
import { LiveEventIdWindow, parseLiveInvalidation } from './data-access/live-events';
import { LiveSnapshotStore } from './data-access/live-snapshot.store';
import { RetentionStore } from './data-access/retention.store';
import { SelectedRunStore } from './data-access/selected-run.store';
import { ObservatorySessionState, type ObservatoryStoreContext } from './data-access/store-context';
import { OBSERVATORY_GATEWAY, type ObservatoryGatewayPort } from './observatory-gateway';
import { isRunProjectionInvalidation, type AnalyticsFilters, type ObservatoryAuthState, type ObservatoryResource, type ObservatoryResourceState, type RetentionRequest, type RunFilters } from './observatory-models';
import { parseEvaluationLiveEvent } from './features/evaluation/evaluation-dto-adapter';

@Injectable({ providedIn: 'root' })
export class ObservatoryStore {
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;
  private readonly session = new ObservatorySessionState();
  readonly liveDisconnected = signal(false);
  readonly evaluationLiveDisconnected = signal(false);
  private readonly context: ObservatoryStoreContext = {
    gateway: this.gateway,
    session: this.session,
    liveDisconnected: this.liveDisconnected,
    signOut: (message, explicitState) => this.markSignedOut(message, explicitState),
  };
  private readonly history = new HealthHistoryStore(this.context);
  private readonly live = new LiveSnapshotStore(this.context, () => { void this.history.load(); });
  private readonly runs = new SelectedRunStore(this.context, (message) => this.live.reportError(message));
  private readonly comparisons = new ComparisonStore(this.context);
  private readonly analyticsData = new AnalyticsStore(this.context);
  private readonly catalogue = new ComponentCatalogueStore(this.context);
  private readonly retentions = new RetentionStore(this.context, () => this.refreshAfterRetention());

  readonly snapshot = this.live.snapshot;
  readonly healthHistory = this.history.healthHistory;
  readonly resourceStates = this.live.resourceStates;
  readonly filters = this.live.filters;
  readonly selectedRun = this.runs.selectedRun;
  readonly selectedRunId = this.runs.selectedRunId;
  readonly selectedRunState = this.runs.selectedRunState;
  readonly selectedRunError = this.runs.selectedRunError;
  readonly selectedRunInspectionFreshness = this.runs.selectedRunInspectionFreshness;
  readonly selectedRunEvidence = this.runs.selectedRunEvidence;
  readonly selectedRunEvidenceState = this.runs.selectedRunEvidenceState;
  readonly selectedRunEvidenceError = this.runs.selectedRunEvidenceError;
  readonly retention = this.retentions.retention;
  readonly authState = this.session.authState;
  readonly sessionRequired = this.session.sessionRequired;
  readonly componentHealthById = this.catalogue.componentHealthById;
  readonly componentHealthErrors = this.catalogue.componentHealthErrors;
  readonly componentHealthLoading = this.catalogue.componentHealthLoading;
  readonly selectedComponent = this.catalogue.selectedComponent;
  readonly analytics = this.analyticsData.analytics;
  readonly analyticsFilters = this.analyticsData.analyticsFilters;
  readonly comparison = this.comparisons.comparison;
  /** Monotonic in-memory invalidation for evaluation workspaces sharing the authenticated SSE. */
  readonly evaluationRevision = signal(0);
  readonly evaluationChange = signal<EvaluationLiveEvent | null>(null);
  /** Monotonic session boundary observed by product feature stores. */
  readonly authGenerationRevision = this.session.authGenerationRevision;
  /** Generic metadata-only invalidation for aggregate workflow monitoring. */
  readonly workflowMonitoringRevision = signal(0);
  readonly components = computed(() => this.snapshot().components?.items ?? []);
  private lastEvaluationEventId: string | null = null;
  private readonly liveEventIds = new LiveEventIdWindow();

  async start(initialRecoveryState: ObservatoryAuthState | null = null): Promise<void> {
    await this.runSessionLifecycle(initialRecoveryState);
  }

  private async runSessionLifecycle(initialRecoveryState: ObservatoryAuthState | null = null): Promise<void> {
    if (initialRecoveryState) this.session.rememberRecoveryState(initialRecoveryState);
    if (this.authState() !== 'authenticated') this.authState.set('checking');
    await this.live.loadLiveSnapshot();
    if (this.authState() === 'authenticated' && !this.sessionRequired()) {
      await this.history.load();
      this.connectLive();
      this.connectEvaluationLive();
      this.live.resumeRequestedViews();
    }
  }

  load(): Promise<void> { return this.live.load(); }
  /** Header Refresh: reload the live snapshot (overview and runs). No-op while signed out. */
  refresh(): Promise<void> {
    if (!this.session.isActive()) return Promise.resolve();
    return this.live.loadLiveSnapshot();
  }
  setFilters(filters: RunFilters): void { this.filters.set(filters); void this.load(); }
  resourceState(resource: ObservatoryResource): ObservatoryResourceState { return this.live.resourceState(resource); }
  isComponentHealthLoading(componentId: string): boolean { return this.catalogue.isComponentHealthLoading(componentId); }
  connectLive(): void {
    this.liveDisconnected.set(false);
    this.gateway.connectLive(this.handleLiveOpen, this.handleLiveMessage, this.handleLiveError);
  }
  connectEvaluationLive(): void {
    this.evaluationLiveDisconnected.set(false);
    this.gateway.connectEvaluationLive(this.handleEvaluationLiveOpen, this.handleEvaluationLiveMessage, this.handleEvaluationLiveError);
  }
  reconnectLive(): void { this.liveDisconnected.set(true); this.gateway.reconnectLive(this.handleLiveOpen, this.handleLiveMessage, this.handleLiveError); }
  reconnectEvaluationLive(): void { this.evaluationLiveDisconnected.set(true); this.gateway.reconnectEvaluationLive(this.handleEvaluationLiveOpen, this.handleEvaluationLiveMessage, this.handleEvaluationLiveError); }
  disconnectLive(): void { this.gateway.disconnectLive(); this.gateway.disconnectEvaluationLive(); this.liveDisconnected.set(false); this.evaluationLiveDisconnected.set(false); }
  /** Start a fresh bounded catalogue recovery when the Runs workspace becomes active. Idempotent. */
  activateRunsView(): void { this.live.activateRunsView(); }
  /** Stop a Runs-owned recovery generation when its view is destroyed. Idempotent. */
  deactivateRunsView(): void { this.live.deactivateRunsView(); }
  /** Keep analytics state in memory, but only follow live run events while mounted. */
  activateAnalyticsView(): void { this.analyticsData.activateView(); }
  deactivateAnalyticsView(): void { this.analyticsData.deactivateView(); }
  /** Keep comparison state in memory, but only follow live run events while mounted. */
  activateComparisonView(): void { this.comparisons.activateView(); }
  deactivateComparisonView(): void { this.comparisons.deactivateView(); }
  /** Keep selected-run state in the root store, but only refresh it while Trace is mounted. */
  activateSelectedRunView(): void { this.runs.activateView(); }
  deactivateSelectedRunView(): void { this.runs.deactivateView(); }
  openRun(runId: string): Promise<void> { return this.runs.openRun(runId); }
  /** Fetch one manifest only after the owner explicitly discloses it. */
  loadRunEvidence(manifest: RunEvidenceManifest): Promise<void> { return this.runs.loadRunEvidence(manifest); }
  clearRunEvidence(): void { this.runs.clearRunEvidence(); }
  deleteRunEvidence(): Promise<void> { return this.runs.deleteRunEvidence(); }
  /** Compare exactly two in-memory selections; no route, storage, or URL state is used. */
  compareRuns(leftRunId: string, rightRunId: string): Promise<void> { return this.comparisons.compareRuns(leftRunId, rightRunId); }
  resetComparison(): void { this.comparisons.reset(); }
  componentHealth(componentId: string): Promise<ComponentHealth | null> { return this.catalogue.componentHealth(componentId); }
  openComponent(componentId: string, componentVersion: string): Promise<void> { return this.catalogue.openComponent(componentId, componentVersion); }
  closeComponent(): void { this.catalogue.closeComponent(); }
  createRetention(request: RetentionRequest): Promise<void> { return this.retentions.createRetention(request); }

  async logout(): Promise<void> {
    this.disconnectLive();
    this.liveEventIds.clear();
    try {
      await this.gateway.logout();
      this.markSignedOut('You are signed out of Observatory.', 'explicit_logout');
    } catch {
      this.markSignedOut('Observatory sign-out could not be confirmed.', 'logout_unconfirmed');
    }
  }

  retryAuthentication(): void { void this.runSessionLifecycle(); }
  /** Propagate an authenticated endpoint rejection discovered by a product feature. */
  requireSession(message = 'Owner Observatory session required.'): void { this.markSignedOut(message); }
  refreshCatalog(): void { this.live.queueCatalogRefresh(); }
  refreshHealthHistory(): void { this.history.queueRefresh(); }
  setAnalyticsFilters(filters: AnalyticsFilters): void { this.analyticsData.setFilters(filters); }
  refreshAnalytics(): void { this.analyticsData.queueRefresh(); }

  private readonly handleLiveMessage = (event: Event): void => {
    const message = event as MessageEvent<string>;
    if (!this.liveEventIds.accept(message.lastEventId)) return;
    const { resourceType, resourceId } = parseLiveInvalidation(message.data);
    this.live.noteLiveFrame(event.type, message.lastEventId);
    if (isRunProjectionInvalidation(event.type, resourceType)) this.live.queueLiveRefresh();
    if (event.type === 'observation.changed' || event.type === 'retention.changed') this.workflowMonitoringRevision.update((value) => value + 1);
    this.runs.handleLiveInvalidation(event.type, resourceType, resourceId);
    if (event.type === 'health.changed') this.history.queueRefresh();
    this.analyticsData.handleLiveInvalidation(event.type, resourceType);
    this.comparisons.handleLiveInvalidation(event.type, resourceType);
  };
  private readonly handleEvaluationLiveOpen = (): void => { this.evaluationLiveDisconnected.set(false); };
  private readonly handleEvaluationLiveError = (): void => { this.evaluationLiveDisconnected.set(true); };
  private readonly handleEvaluationLiveMessage = (event: Event): void => {
    const parsed = parseEvaluationLiveEvent((event as MessageEvent<string>).data);
    if (parsed) {
      if (parsed.eventId === this.lastEvaluationEventId) return;
      this.lastEvaluationEventId = parsed.eventId;
      this.evaluationChange.set(parsed);
      this.evaluationRevision.update((value) => value + 1);
    }
  };
  private readonly handleLiveOpen = (): void => {
    this.liveDisconnected.set(false);
    this.live.handleLiveOpen();
    this.analyticsData.handleLiveOpen();
    this.comparisons.handleLiveOpen();
  };
  // EventSource owns reconnect and its Last-Event-ID cursor. An error is only
  // transport state; it must not turn the passive Overview workspace into a
  // REST polling loop. Runs performs its own bounded reconciliation when that
  // workspace is active, while the next live snapshot remains authoritative.
  private readonly handleLiveError = (): void => {
    this.liveDisconnected.set(true);
    this.history.handleLiveError();
    this.live.handleLiveError();
    this.analyticsData.handleLiveError();
    this.comparisons.handleLiveError();
  };

  /** The sign-out boundary: stop all work, advance the session generation and clear every area. */
  private markSignedOut(message: string, explicitState?: ObservatoryAuthState): void {
    this.runs.cancelInFlight();
    this.disconnectLive();
    this.liveEventIds.clear();
    this.live.cancelForSignOut();
    this.analyticsData.cancelForSignOut();
    this.comparisons.cancelForSignOut();
    this.history.cancelForSignOut();
    this.session.advanceGeneration();
    this.retentions.cancelForSignOut();
    this.session.markSignedOut(explicitState);
    this.live.clearForSignOut(message);
    this.history.clearForSignOut();
    this.runs.clearForSignOut();
    this.catalogue.clear();
    this.analyticsData.clearForSignOut();
    this.comparisons.clearForSignOut();
    this.retentions.clearForSignOut();
  }

  private async refreshAfterRetention(): Promise<void> {
    this.runs.cancelInFlight();
    // Retention is a destructive boundary for all product-owned, in-memory
    // selections and idempotency material. Feature stores must discard their
    // rows and command keys before taking the authoritative post-delete view.
    this.session.advanceGeneration();
    this.evaluationRevision.update((value) => value + 1);
    this.runs.clearForRetention();
    this.catalogue.clear();
    this.live.forgetCatalogue();
    this.analyticsData.clearForRetention();
    this.comparisons.clearForRetention();
    await this.live.load();
    this.analyticsData.queueRefresh();
  }
}
