import { signal } from '@angular/core';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import { hasSessionRequiredRejection, isCurrentLoadSequence, LiveRefreshCoordinator, needsRunReconciliation, resourceStateFor, type ObservatoryResource, type ObservatoryResourceState, type ObservatorySnapshot, type RunFilters } from '../observatory-models';
import { initialResourceStates, initialSnapshot, rejectedResourceNames, resourceErrorMessage, signedOutResourceStates, signedOutSnapshot, snapshotStateFor } from './snapshot-state';
import { LIVE_REFRESH_CADENCE_MS, MAX_RUN_RECONCILIATION_ATTEMPTS, RUN_RECONCILIATION_DELAY_MS, SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

const isSessionRequired = (reason: unknown): boolean => reason instanceof ObservatorySessionRequiredError;

/**
 * Overview, run catalogue, components and deployments, plus the bounded run
 * projection reconciliation that only runs while the Runs view is mounted.
 */
export class LiveSnapshotStore {
  readonly snapshot = signal<ObservatorySnapshot>(initialSnapshot());
  readonly resourceStates = signal<Record<ObservatoryResource, ObservatoryResourceState>>(initialResourceStates());
  readonly filters = signal<RunFilters>({});
  private runReconciliationTimer: ReturnType<typeof setTimeout> | null = null;
  private runReconciliationAttempts = 0;
  private runsViewActive = false;
  /** A mounted Runs view that asked to be active before the session was ready. */
  private runsViewRequested = false;
  private loadSequence = 0;
  private catalogLoadSequence = 0;
  // Run projections can emit bursts while a request is being materialized.
  // Keep one active refresh and one trailing refresh, with a bounded cadence.
  private readonly liveRefresh = new LiveRefreshCoordinator(LIVE_REFRESH_CADENCE_MS);
  private readonly catalogRefresh = new LiveRefreshCoordinator();
  /** Last successful catalogue pages survive a later refresh failure. */
  private lastKnownComponents: ObservatorySnapshot['components'] = null;
  private lastKnownDeployments: ObservatorySnapshot['deployments'] = null;

  constructor(
    private readonly ctx: ObservatoryStoreContext,
    /** Called after a successful full load; the facade reloads health history. */
    private readonly afterFullLoad: () => void,
  ) {}

  resourceState(resource: ObservatoryResource): ObservatoryResourceState { return this.resourceStates()[resource]; }

  /** Full reload of all four resources. */
  async load(): Promise<void> {
    const { gateway, session } = this.ctx;
    this.catalogLoadSequence += 1;
    this.catalogRefresh.cancel();
    const sequence = ++this.loadSequence;
    const previous = this.snapshot();
    this.resourceStates.update((states) => ({
      overview: previous.overview ? states.overview : 'loading',
      runs: previous.runs ? states.runs : 'loading',
      components: previous.components ? states.components : 'loading',
      deployments: previous.deployments ? states.deployments : 'loading',
    }));
    this.snapshot.update((value) => ({ ...value, state: value.overview ? value.state : 'loading', error: null }));
    try {
      await gateway.ensureSession();
      if (!isCurrentLoadSequence(sequence, this.loadSequence)) return;
      session.markAuthenticated();
      const results = await Promise.allSettled([
        gateway.execute('getOverview', blankInput('getOverview')),
        gateway.execute('listRuns', { ...blankInput('listRuns'), query: this.filters() }),
        gateway.execute('listComponents', blankInput('listComponents')),
        gateway.execute('listDeployments', blankInput('listDeployments')),
      ]);
      if (!isCurrentLoadSequence(sequence, this.loadSequence)) return;
      // A parallel resource request can discover that the BFF session expired
      // after ensureSession() succeeded. Promote that rejection through the
      // lifecycle catch before assembling partial data, so an expired session
      // can never be rendered as an authenticated partial snapshot.
      if (hasSessionRequiredRejection(results, isSessionRequired)) throw new ObservatorySessionRequiredError();
      const resourceErrors = rejectedResourceNames(results, ['overview', 'runs', 'components', 'deployments']);
      const overview = results[0].status === 'fulfilled' ? results[0].value : previous.overview;
      const runs = results[1].status === 'fulfilled' ? results[1].value : previous.runs;
      const components = results[2].status === 'fulfilled' ? results[2].value : previous.components;
      const deployments = results[3].status === 'fulfilled' ? results[3].value : previous.deployments;
      this.resourceStates.set({
        overview: resourceStateFor('overview', overview, results[0].status === 'rejected', overview?.observedAt),
        runs: resourceStateFor('runs', runs, results[1].status === 'rejected'),
        components: resourceStateFor('components', components, results[2].status === 'rejected'),
        deployments: resourceStateFor('deployments', deployments, results[3].status === 'rejected'),
      });
      if (!overview) throw new Error('Observatory overview is unavailable.');
      const latestEventId = this.snapshot().lastEventId ?? runs?.latestObservationId ?? previous.lastEventId;
      this.snapshot.set({ overview, runs, components, deployments, state: resourceErrors.length ? 'stale' : this.stateFor(overview, runs?.items.length ?? 0), lastUpdatedAt: overview.observedAt, lastEventId: latestEventId, error: resourceErrorMessage(resourceErrors), partial: resourceErrors.length > 0, resourceErrors });
      this.afterFullLoad();
    } catch (error) {
      if (!isCurrentLoadSequence(sequence, this.loadSequence)) return;
      this.failLoad(error);
    }
  }

  /** Refresh only observation-driven resources; component health can be slow. */
  async loadLiveSnapshot(): Promise<void> {
    const { gateway, session } = this.ctx;
    const sequence = ++this.loadSequence;
    const generation = session.generation;
    const previous = this.snapshot();
    try {
      await gateway.ensureSession();
      if (!isCurrentLoadSequence(sequence, this.loadSequence) || generation !== session.generation) return;
      session.markAuthenticated();
      const results = await Promise.allSettled([
        gateway.execute('getOverview', blankInput('getOverview')),
        gateway.execute('listRuns', { ...blankInput('listRuns'), query: this.filters() }),
      ]);
      if (!isCurrentLoadSequence(sequence, this.loadSequence) || generation !== session.generation) return;
      if (hasSessionRequiredRejection(results, isSessionRequired)) throw new ObservatorySessionRequiredError();
      const resourceErrors = rejectedResourceNames(results, ['overview', 'runs']);
      const overview = results[0].status === 'fulfilled' ? results[0].value : previous.overview;
      const runs = results[1].status === 'fulfilled' ? results[1].value : previous.runs;
      this.resourceStates.update((states) => ({
        ...states,
        overview: resourceStateFor('overview', overview, results[0].status === 'rejected', overview?.observedAt),
        runs: resourceStateFor('runs', runs, results[1].status === 'rejected'),
      }));
      if (!overview) throw new Error('Observatory overview is unavailable.');
      const preservedErrors = previous.resourceErrors.filter((resource) => resource === 'components' || resource === 'deployments');
      const allResourceErrors = [...resourceErrors, ...preservedErrors];
      const latestEventId = this.snapshot().lastEventId ?? runs?.latestObservationId ?? previous.lastEventId;
      this.snapshot.update((value) => ({
        ...value,
        overview,
        runs,
        state: this.ctx.liveDisconnected() ? 'disconnected' : allResourceErrors.length ? 'stale' : this.stateFor(overview, runs?.items.length ?? 0),
        lastUpdatedAt: overview.observedAt,
        lastEventId: latestEventId,
        error: resourceErrorMessage(allResourceErrors),
        partial: allResourceErrors.length > 0,
        resourceErrors: allResourceErrors,
      }));
      const runsResourceUnavailable = this.resourceState('runs') === 'error' || this.resourceState('runs') === 'stale';
      // A selected Runs workspace owns a fresh bounded recovery generation.
      // Overview is deliberately passive: a count/identity mismatch or a
      // transient stream error is not permission to poll the projection while
      // the user is not inspecting Runs. The next live snapshot remains the
      // normal convergence path, and Runs activation starts recovery when it
      // is actually needed.
      const shouldReconcile = this.runsViewActive && (this.ctx.liveDisconnected() || runsResourceUnavailable || needsRunReconciliation(overview, runs));
      if (shouldReconcile) this.queueRunReconciliation();
      else if (results[1].status === 'fulfilled') this.resetRunReconciliation();
    } catch (error) {
      if (!isCurrentLoadSequence(sequence, this.loadSequence) || generation !== session.generation) return;
      this.failLoad(error);
    }
  }

  private failLoad(error: unknown): void {
    if (error instanceof ObservatorySessionRequiredError) this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
    else if (!this.ctx.session.hadAuthenticatedSession) this.ctx.signOut('Owner Observatory identity is unavailable.', 'identity_unavailable');
    if (!this.snapshot().overview) this.resourceStates.update((states) => ({ ...states, overview: 'error' }));
    this.snapshot.update((value) => ({ ...value, state: value.overview ? 'stale' : 'error', error: error instanceof Error ? error.message : 'Observatory is unavailable.' }));
  }

  /** Load the slower catalog resources independently after the live surface is ready. */
  private async loadCatalogResources(): Promise<void> {
    const { gateway, session } = this.ctx;
    const sequence = ++this.catalogLoadSequence;
    const generation = session.generation;
    try {
      await gateway.ensureSession();
      if (sequence !== this.catalogLoadSequence || generation !== session.generation) return;
      const results = await Promise.allSettled([
        gateway.execute('listComponents', blankInput('listComponents')),
        gateway.execute('listDeployments', blankInput('listDeployments')),
      ]);
      if (sequence !== this.catalogLoadSequence || generation !== session.generation) return;
      if (hasSessionRequiredRejection(results, isSessionRequired)) throw new ObservatorySessionRequiredError();
      const resourceErrors = rejectedResourceNames(results, ['components', 'deployments']);
      const current = this.snapshot();
      if (results[0].status === 'fulfilled') this.lastKnownComponents = results[0].value;
      if (results[1].status === 'fulfilled') this.lastKnownDeployments = results[1].value;
      const components = results[0].status === 'fulfilled' ? results[0].value : current.components ?? this.lastKnownComponents;
      const deployments = results[1].status === 'fulfilled' ? results[1].value : current.deployments ?? this.lastKnownDeployments;
      this.resourceStates.update((states) => ({
        ...states,
        components: resourceStateFor('components', components, results[0].status === 'rejected'),
        deployments: resourceStateFor('deployments', deployments, results[1].status === 'rejected'),
      }));
      const preservedErrors = current.resourceErrors.filter((resource) => resource === 'overview' || resource === 'runs');
      const allResourceErrors = [...preservedErrors, ...resourceErrors];
      this.snapshot.update((value) => ({
        ...value,
        components,
        deployments,
        state: this.ctx.liveDisconnected() ? 'disconnected' : allResourceErrors.length ? 'stale' : value.overview && value.runs ? this.stateFor(value.overview, value.runs.items.length) : value.state,
        error: resourceErrorMessage(allResourceErrors),
        partial: allResourceErrors.length > 0,
        resourceErrors: allResourceErrors,
      }));
    } catch (error) {
      if (sequence !== this.catalogLoadSequence || generation !== session.generation) return;
      if (error instanceof ObservatorySessionRequiredError) this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
      else {
        this.resourceStates.update((states) => ({ ...states, components: 'error', deployments: 'error' }));
        this.snapshot.update((value) => {
          const resourceErrors = [...value.resourceErrors.filter((resource) => resource === 'overview' || resource === 'runs'), 'components', 'deployments'];
          return { ...value, components: value.components ?? this.lastKnownComponents, deployments: value.deployments ?? this.lastKnownDeployments, state: value.overview ? 'stale' : 'error', error: error instanceof Error ? error.message : 'Observatory catalog is unavailable.', partial: true, resourceErrors };
        });
      }
    }
  }

  queueLiveRefresh(): void {
    this.liveRefresh.request(() => this.loadLiveSnapshot(), () => this.ctx.session.isActive());
  }

  queueCatalogRefresh(): void {
    this.catalogRefresh.request(() => this.loadCatalogResources(), () => this.ctx.session.isActive());
  }

  /** Start a fresh bounded catalogue recovery when the Runs view becomes active. Idempotent. */
  activateRunsView(): void {
    this.runsViewRequested = true;
    if (this.runsViewActive) return;
    if (!this.ctx.session.isActive()) return;
    this.runsViewActive = true;
    this.resetRunReconciliation();
    this.queueRunReconciliation();
    this.queueLiveRefresh();
  }

  /** Stop a Runs-owned recovery generation when its view is destroyed. Idempotent. */
  deactivateRunsView(): void {
    this.runsViewRequested = false;
    this.runsViewActive = false;
    this.resetRunReconciliation();
  }

  /** Activate a Runs view that was mounted before the session became ready. */
  resumeRequestedViews(): void {
    if (this.runsViewRequested && !this.runsViewActive) this.activateRunsView();
  }

  /** A live frame advanced the stream cursor (heartbeats do not). */
  noteLiveFrame(eventType: string, eventId: string): void {
    this.snapshot.update((value) => ({ ...value, lastEventId: eventType === 'heartbeat' ? value.lastEventId : (eventId || value.lastEventId), lastUpdatedAt: eventType === 'heartbeat' ? value.lastUpdatedAt : new Date().toISOString() }));
  }

  // An EventSource open is only transport state. Keep a pending run recovery
  // window alive until a snapshot actually converges the independently
  // materialized catalogue; flapping open/error callbacks must not starve it.
  handleLiveOpen(): void {
    this.snapshot.update((value) => ({ ...value, state: value.overview && value.runs ? this.stateFor(value.overview, value.runs.items.length) : 'loading', error: null }));
  }

  handleLiveError(): void {
    this.snapshot.update((value) => ({ ...value, state: 'disconnected', error: 'Live updates are disconnected. Reconnecting…' }));
  }

  /** A selected-run failure is also surfaced on the shared snapshot. */
  reportError(message: string): void {
    this.snapshot.update((value) => ({ ...value, error: message, state: 'stale' }));
  }

  /** Cancel all pending work; part of the facade's sign-out boundary. */
  cancelForSignOut(): void {
    this.liveRefresh.cancel();
    this.catalogRefresh.cancel();
    this.runsViewActive = false;
    this.resetRunReconciliation();
    this.catalogLoadSequence += 1;
    this.loadSequence += 1;
  }

  clearForSignOut(message: string): void {
    this.filters.set({});
    this.resourceStates.set(signedOutResourceStates());
    this.snapshot.set(signedOutSnapshot(message));
    this.lastKnownComponents = null;
    this.lastKnownDeployments = null;
  }

  /** Retention deleted data: forget the last known catalogue pages. */
  forgetCatalogue(): void {
    this.lastKnownComponents = null;
    this.lastKnownDeployments = null;
  }

  private stateFor(overview: ObservatorySnapshot['overview'], runCount: number): ObservatorySnapshot['state'] {
    return snapshotStateFor(overview, runCount, this.ctx.liveDisconnected());
  }

  /** Reconcile the independently materialized run projection a bounded number of times. */
  private queueRunReconciliation(): void {
    if (this.runReconciliationTimer || this.runReconciliationAttempts >= MAX_RUN_RECONCILIATION_ATTEMPTS || this.ctx.session.sessionRequired()) return;
    this.runReconciliationAttempts += 1;
    this.runReconciliationTimer = setTimeout(() => {
      this.runReconciliationTimer = null;
      // Route retries through the coordinator so a live-event refresh and a
      // reconciliation can never issue duplicate snapshots concurrently.
      this.queueLiveRefresh();
    }, RUN_RECONCILIATION_DELAY_MS);
  }

  private resetRunReconciliation(): void {
    if (this.runReconciliationTimer) clearTimeout(this.runReconciliationTimer);
    this.runReconciliationTimer = null;
    this.runReconciliationAttempts = 0;
  }
}
