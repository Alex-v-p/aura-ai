import { signal } from '@angular/core';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import { isComparisonInvalidationEvent, isRunCorrelatedInvalidation, LiveRefreshCoordinator, parseRunComparison, type ObservatoryComparison, type ObservatoryComparisonState } from '../observatory-models';
import { LIVE_REFRESH_CADENCE_MS, SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

/** Map a failed comparison request to a view state from the HTTP status in its message. */
export function comparisonFailureState(message: string, hasPrevious: boolean): ObservatoryComparisonState {
  if (/\(503\)|\(502\)|\(504\)/.test(message)) return 'service_down';
  if (/\(400\)|\(409\)|\(422\)/.test(message)) return 'rejected';
  return hasPrevious ? 'stale' : 'error';
}

/** Whether a live frame can change an open comparison. */
export function isComparisonLiveInvalidation(eventType: string, resourceType: string | null): boolean {
  return isComparisonInvalidationEvent(eventType) && (isRunCorrelatedInvalidation(eventType, resourceType) || eventType === 'retention.changed');
}

const emptyComparison = (state: ObservatoryComparisonState): ObservatoryComparison => ({ leftRunId: null, rightRunId: null, result: null, state, error: null, updatedAt: null });

/** Exactly two in-memory run selections; no route, storage or URL state is used. */
export class ComparisonStore {
  readonly comparison = signal<ObservatoryComparison>(emptyComparison('idle'));
  private viewActive = false;
  private loadSequence = 0;
  private readonly refresh = new LiveRefreshCoordinator(LIVE_REFRESH_CADENCE_MS);

  constructor(private readonly ctx: ObservatoryStoreContext) {}

  activateView(): void { this.viewActive = true; }
  deactivateView(): void { this.viewActive = false; this.loadSequence += 1; this.refresh.cancel(); }

  async compareRuns(leftRunId: string, rightRunId: string): Promise<void> {
    if (!leftRunId || !rightRunId || leftRunId === rightRunId) {
      this.comparison.set({ leftRunId, rightRunId, result: null, state: 'rejected', error: 'Choose two different runs to compare.', updatedAt: null });
      return;
    }
    const generation = ++this.loadSequence;
    this.refresh.cancel();
    this.comparison.set({ leftRunId, rightRunId, result: null, state: 'loading', error: null, updatedAt: null });
    await this.load(generation);
  }

  reset(): void {
    this.loadSequence += 1;
    this.refresh.cancel();
    this.comparison.set(emptyComparison('idle'));
  }

  private queueRefresh(): void {
    this.refresh.request(() => this.load(this.loadSequence), () => this.viewActive && this.ctx.session.isActive() && Boolean(this.comparison().leftRunId && this.comparison().rightRunId));
  }

  private async load(sequence: number): Promise<void> {
    const { gateway, session } = this.ctx;
    const selection = this.comparison();
    if (!selection.leftRunId || !selection.rightRunId) return;
    const generation = session.generation;
    const previous = selection.result;
    if (!previous) this.comparison.update((value) => ({ ...value, state: 'loading', error: null }));
    else this.comparison.update((value) => ({ ...value, state: 'refreshing', error: null }));
    try {
      await gateway.ensureSession();
      const raw = await gateway.execute('compareRuns', { ...blankInput('compareRuns'), body: { leftRunId: selection.leftRunId, rightRunId: selection.rightRunId } });
      if (sequence !== this.loadSequence || generation !== session.generation || session.sessionRequired()) return;
      const result = parseRunComparison(raw);
      if (!result) { this.comparison.update((value) => ({ ...value, result: previous, state: previous ? 'stale' : 'malformed', error: 'The comparison response was malformed or contained unsupported metadata.', updatedAt: previous?.snapshotAt ?? null })); return; }
      const state: ObservatoryComparisonState = this.ctx.liveDisconnected() ? 'disconnected' : result.freshness.state === 'unavailable' ? 'unavailable' : result.partial ? 'partial' : 'ready';
      this.comparison.set({ leftRunId: selection.leftRunId, rightRunId: selection.rightRunId, result, state, error: null, updatedAt: result.snapshotAt });
    } catch (error) {
      if (sequence !== this.loadSequence || generation !== session.generation) return;
      if (error instanceof ObservatorySessionRequiredError) { this.ctx.signOut(SESSION_REQUIRED_MESSAGE); return; }
      const message = error instanceof Error ? error.message : 'Run comparison is unavailable.';
      this.comparison.update((value) => ({ ...value, state: comparisonFailureState(message, Boolean(previous)), error: message }));
    }
  }

  handleLiveInvalidation(eventType: string, resourceType: string | null): void {
    const comparison = this.comparison();
    if (this.viewActive && isComparisonLiveInvalidation(eventType, resourceType) && comparison.state !== 'loading' && comparison.leftRunId && comparison.rightRunId) this.queueRefresh();
  }

  handleLiveOpen(): void {
    if (this.viewActive && this.comparison().state === 'disconnected') {
      this.comparison.update((value) => ({ ...value, state: value.result ? 'refreshing' : 'loading', error: null }));
      this.queueRefresh();
    }
  }

  handleLiveError(): void {
    if (this.comparison().result) this.comparison.update((value) => ({ ...value, state: 'disconnected', error: 'Live updates are disconnected. Showing the last comparison until refresh.' }));
  }

  cancelForSignOut(): void { this.viewActive = false; }

  clearForSignOut(): void {
    this.loadSequence += 1;
    this.refresh.cancel();
    this.comparison.set(emptyComparison('error'));
  }

  /** Retention deleted data: drop the selection. */
  clearForRetention(): void { this.reset(); }
}
