/** Load sequencing, live refresh coalescing and live invalidation predicates. */

/** Keep an async snapshot from mutating state after a newer load starts. */
export function isCurrentLoadSequence(sequence: number, currentSequence: number): boolean {
  return sequence === currentSequence;
}

/** Identify an authentication loss without class-coupling this state module to a transport. */
export function hasSessionRequiredRejection(
  results: ReadonlyArray<PromiseSettledResult<unknown>>,
  isSessionRequired: (reason: unknown) => boolean,
): boolean {
  return results.some((result) => result.status === 'rejected' && isSessionRequired(result.reason));
}

/**
 * Coalesce bursty live notifications into one active refresh and one trailing
 * refresh. This is deliberately timer-free: the active request provides the
 * backpressure boundary and the trailing request guarantees the latest event
 * is eventually reflected without creating an unbounded queue.
 */
export class LiveRefreshCoordinator {
  private running = false;
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastStartedAt: number | null = null;

  constructor(private readonly cadenceMs = 0) {}

  get isRunning(): boolean { return this.running; }
  get hasPending(): boolean { return this.pending; }

  request(run: () => Promise<void>, canRun: () => boolean = () => true): void {
    if (!canRun()) return;
    if (this.running) {
      this.pending = true;
      return;
    }
    const elapsed = this.lastStartedAt === null ? this.cadenceMs : Date.now() - this.lastStartedAt;
    if (this.cadenceMs > 0 && elapsed < this.cadenceMs) {
      this.pending = true;
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null;
          if (!this.pending) return;
          this.pending = false;
          this.request(run, canRun);
        }, Math.max(0, this.cadenceMs - elapsed));
      }
      return;
    }
    this.lastStartedAt = Date.now();
    this.running = true;
    void run().then(() => undefined, () => undefined).finally(() => {
      this.running = false;
      if (!this.pending) return;
      this.pending = false;
      if (canRun()) this.request(run, canRun);
    });
  }

  cancel(): void {
    this.pending = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** Comparison data changes only; health and keepalive events cannot alter run evidence. */
export function isComparisonInvalidationEvent(eventType: string): boolean {
  return eventType === 'observation.changed' || eventType === 'retention.changed';
}

/**
 * Only run-correlated metadata changes invalidate the live run projection.
 * Observatory's own health observations are deliberately not a reason to
 * read the same projection again: doing so would create a self-observation
 * request loop.
 */
export function isRunProjectionInvalidation(eventType: string, resourceType: string | null): boolean {
  return eventType === 'retention.changed'
    || (eventType === 'observation.changed' && (resourceType === 'run' || resourceType === 'trace'));
}

/** Analytics and comparison snapshots follow the same run-scoped boundary. */
export function isRunCorrelatedInvalidation(eventType: string, resourceType: string | null): boolean {
  return eventType === 'observation.changed' && (resourceType === 'run' || resourceType === 'trace');
}

/** A selected-run refresh requires an explicit metadata-only run target. */
export function matchesSelectedRunInvalidation(eventType: string, resourceType: string | null, resourceId: string | null, selectedRunId: string | null): boolean {
  return isComparisonInvalidationEvent(eventType) && resourceType === 'run' && resourceId !== null && resourceId === selectedRunId;
}
