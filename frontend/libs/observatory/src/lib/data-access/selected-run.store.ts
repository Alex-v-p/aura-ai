import { signal } from '@angular/core';
import type { RunEvidenceManifest } from '@aura/observatory-api-client';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import { hasSessionRequiredRejection, inspectionEvidenceIsCurrent, isApprovedRunEvidenceMedia, matchesSelectedRunInvalidation, needsSelectedRunReconciliation, SELECTED_RUN_LOAD_TIMEOUT_MS, selectedRunLoadError, shouldPreserveRunEvidenceDeletionState, type SelectedRun } from '../observatory-models';
import { isRunDetailProjection, isRunInspectionProjection, isTraceProjection } from './run-projections';
import { MAX_RUN_RECONCILIATION_ATTEMPTS, RUN_RECONCILIATION_DELAY_MS, SELECTED_RUN_TRAILING_REFRESH_DELAY_MS, SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

export type SelectedRunState = 'idle' | 'loading' | 'ready' | 'error';
export type SelectedRunInspectionFreshness = 'fresh' | 'stale' | 'loading' | 'unavailable';
export type SelectedRunEvidence = { readonly runId: string; readonly evidenceId: string; readonly manifest: RunEvidenceManifest; readonly blob: Blob };
export type SelectedRunEvidenceState = 'idle' | 'loading' | 'ready' | 'error' | 'deleting' | 'deleted';

export const EVIDENCE_DELETION_POLL_MS = 500;
export const MAX_EVIDENCE_DELETION_POLLS = 10;

const emptyRun = (): SelectedRun => ({ detail: null, trace: null, inspection: null });

/**
 * The selected run (detail, trace, inspection), its disclosed evidence and the
 * evidence deletion lifecycle. State lives in the root store; refreshes only
 * run while the run page is mounted.
 */
export class SelectedRunStore {
  readonly selectedRun = signal<SelectedRun>(emptyRun());
  readonly selectedRunId = signal<string | null>(null);
  readonly selectedRunState = signal<SelectedRunState>('idle');
  readonly selectedRunError = signal<string | null>(null);
  readonly selectedRunInspectionFreshness = signal<SelectedRunInspectionFreshness>('loading');
  readonly selectedRunEvidence = signal<SelectedRunEvidence | null>(null);
  readonly selectedRunEvidenceState = signal<SelectedRunEvidenceState>('idle');
  readonly selectedRunEvidenceError = signal<string | null>(null);
  private reconciliationTimer: ReturnType<typeof setTimeout> | null = null;
  private reconciliationAttempts = 0;
  private viewActive = false;
  /** The active selected-run request owns the next invalidation; do not supersede it. */
  private loadInFlightSequence: number | null = null;
  /** The promise of the request identified by loadInFlightSequence, joined by a repeated openRun. */
  private activeLoad: { readonly runId: string; readonly sequence: number; readonly promise: Promise<void> } | null = null;
  private abort: AbortController | null = null;
  private refreshPending = false;
  private retryPending = false;
  private evidenceRequest = 0;
  private evidenceAbort: AbortController | null = null;
  private readonly evidenceDeletionKeys = new Map<string, string>();
  private evidenceDeletionPoll: ReturnType<typeof setTimeout> | null = null;
  private openRunSequence = 0;

  constructor(
    private readonly ctx: ObservatoryStoreContext,
    /** A failed load is also reported on the shared snapshot. */
    private readonly reportError: (message: string) => void,
  ) {}

  /** Resume loading (and a pending evidence deletion) when the run page mounts. Idempotent. */
  activateView(): void {
    this.viewActive = true;
    const runId = this.selectedRunId();
    if (runId && this.loadInFlightSequence === null && this.selectedRunState() !== 'ready') void this.openRun(runId);
    if (runId && this.selectedRunEvidenceState() === 'deleting' && this.evidenceDeletionKeys.has(runId) && !this.evidenceDeletionPoll) this.pollEvidenceDeletion(runId, 0);
  }

  /** Stop requests, polls and recovery when the run page unmounts. Idempotent. */
  deactivateView(): void {
    this.viewActive = false;
    this.openRunSequence += 1;
    this.loadInFlightSequence = null;
    this.abort?.abort();
    this.abort = null;
    this.clearDeletionPoll();
    this.resetReconciliation();
  }

  /**
   * Select a run and load it. A repeated call for the same run while its load
   * is still in flight joins that load instead of restarting it.
   */
  openRun(runId: string): Promise<void> {
    // Selecting a run is the route transition into Trace. Mark the selected
    // view active before the first await so an invalidation delivered in the
    // same turn is retained for the trailing refresh instead of being lost
    // between Runs destruction and Trace creation.
    this.viewActive = true;
    const active = this.activeLoad;
    if (active && active.runId === runId && this.selectedRunId() === runId && active.sequence === this.loadInFlightSequence) return active.promise;
    this.resetReconciliation();
    this.abort?.abort();
    this.abort = null;
    const previousRun = this.selectedRun();
    const preserveSelectedRun = this.selectedRunId() === runId && Boolean(previousRun.detail || previousRun.trace || previousRun.inspection);
    const preserveDeletionStatus = this.selectedRunId() === runId && this.evidenceDeletionKeys.has(runId) && this.selectedRunEvidenceState() === 'deleting';
    if (this.selectedRunId() !== runId) {
      this.evidenceDeletionKeys.delete(this.selectedRunId() ?? '');
      this.clearDeletionPoll();
    }
    this.selectedRunId.set(runId);
    this.selectedRunInspectionFreshness.set('loading');
    this.clearRunEvidence();
    if (preserveDeletionStatus) this.selectedRunEvidenceState.set('deleting');
    if (!preserveSelectedRun) this.selectedRun.set(emptyRun());
    return this.loadSelectedRun(runId, preserveSelectedRun);
  }

  private loadSelectedRun(runId: string, preserveSelectedRun: boolean): Promise<void> {
    const promise = this.runLoad(runId, preserveSelectedRun);
    // runLoad claims its sequence synchronously, before its first await.
    this.activeLoad = { runId, sequence: this.openRunSequence, promise };
    return promise;
  }

  private async runLoad(runId: string, preserveSelectedRun: boolean): Promise<void> {
    const { gateway, session } = this.ctx;
    const sequence = ++this.openRunSequence;
    this.loadInFlightSequence = sequence;
    this.selectedRunState.set('loading');
    this.selectedRunError.set(null);
    this.selectedRunInspectionFreshness.set('loading');
    this.abort?.abort();
    const controller = new AbortController();
    let timedOut = false;
    let inspectionFresh = false;
    this.abort = controller;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, SELECTED_RUN_LOAD_TIMEOUT_MS);
    try {
      const [detailResult, inspectionResult] = await Promise.allSettled([
        gateway.execute('getRun', { ...blankInput('getRun'), path: { run_id: runId }, query: {} }, controller.signal),
        gateway.execute('getRunInspection', { ...blankInput('getRunInspection'), path: { run_id: runId }, query: {} }, controller.signal),
      ]);
      if (sequence !== this.openRunSequence) return;
      // Both projections share the same owner session. Inspect the settled
      // results before preferring a metadata error so an inspection-only 401
      // still purges the authenticated surface globally.
      if (hasSessionRequiredRejection([detailResult, inspectionResult], (reason) => reason instanceof ObservatorySessionRequiredError)) {
        throw new ObservatorySessionRequiredError();
      }
      const validInspection = inspectionResult.status === 'fulfilled' && isRunInspectionProjection(inspectionResult.value) ? inspectionResult.value : null;
      // Inspection is authoritative for disclosed evidence. Reconcile it as
      // soon as it is available, even when detail or trace is delayed, so a
      // captured-to-deleted transition cannot leave old bytes rendered.
      if (validInspection) {
        inspectionFresh = true;
        this.selectedRunInspectionFreshness.set('fresh');
        const current = this.selectedRun();
        const disclosedEvidence = this.selectedRunEvidence();
        if (disclosedEvidence && !inspectionEvidenceIsCurrent(validInspection, disclosedEvidence.manifest)) this.clearRunEvidence();
        this.selectedRun.set({ ...current, inspection: validInspection });
      } else if (inspectionResult.status === 'fulfilled') {
        this.selectedRunInspectionFreshness.set('unavailable');
      }
      if (detailResult.status === 'rejected') throw detailResult.reason;
      const detail = detailResult.value;
      if (!isRunDetailProjection(detail)) throw new Error('The selected run metadata is unavailable.');
      const inspection = validInspection ?? this.selectedRun().inspection;
      this.selectedRunInspectionFreshness.set(validInspection ? 'fresh' : inspection ? 'stale' : 'unavailable');
      const previousTrace = this.selectedRun().trace;
      this.selectedRun.set({ detail, trace: previousTrace, inspection });
      const traceResponse = detail.traceId ? await gateway.execute('getTrace', { ...blankInput('getTrace'), path: { trace_id: detail.traceId }, query: {} }, controller.signal) : previousTrace;
      const trace = traceResponse && isTraceProjection(traceResponse) ? traceResponse : previousTrace;
      if (sequence !== this.openRunSequence) return;
      this.selectedRun.set({ detail, trace, inspection });
      if (inspectionResult.status === 'rejected') this.selectedRunError.set('The governed run inspection is unavailable; metadata remains visible.');
      const retryScheduled = needsSelectedRunReconciliation(detail, trace) && this.queueReconciliation(runId);
      this.selectedRunState.set(retryScheduled ? 'loading' : needsSelectedRunReconciliation(detail, trace) ? 'error' : 'ready');
      // A live invalidation can arrive while either snapshot request is in
      // flight. Preserve that pending bit through a converged response so the
      // finally block can schedule exactly one trailing projection refresh.
      if (!needsSelectedRunReconciliation(detail, trace)) this.resetReconciliation(false);
      if (!retryScheduled && needsSelectedRunReconciliation(detail, trace)) this.selectedRunError.set('The selected run trace is not available yet.');
    } catch (error) {
      if (sequence !== this.openRunSequence) return;
      if (error instanceof ObservatorySessionRequiredError) { this.ctx.signOut(SESSION_REQUIRED_MESSAGE); return; }
      const message = timedOut ? selectedRunLoadError(true) : error instanceof Error ? error.message : selectedRunLoadError(false);
      const hasSelectedEvidence = preserveSelectedRun || Boolean(this.selectedRun().detail || this.selectedRun().trace || this.selectedRun().inspection);
      this.selectedRunInspectionFreshness.set(inspectionFresh ? 'fresh' : this.selectedRun().inspection ? 'stale' : 'unavailable');
      if (!hasSelectedEvidence) this.selectedRun.set(emptyRun());
      this.selectedRunError.set(message);
      this.reportError(message);
      // A previously rendered trace remains actionable with an explicit
      // manual retry. Only an initially uncaptured trace gets automatic
      // projection reconciliation; this preserves true refresh failures.
      const retryNeeded = !timedOut && !this.selectedRun().trace;
      const retryScheduled = retryNeeded && this.queueReconciliation(runId);
      this.selectedRunState.set(retryScheduled ? 'loading' : 'error');
      if (!retryScheduled && retryNeeded) this.selectedRunError.set('The selected run trace is not available yet.');
    } finally {
      clearTimeout(timeout);
      if (this.abort === controller) this.abort = null;
      if (this.loadInFlightSequence === sequence) {
        this.loadInFlightSequence = null;
        if ((this.refreshPending || this.retryPending) && this.selectedRunId() === runId && !session.sessionRequired()) {
          const liveRefreshPending = this.refreshPending;
          this.refreshPending = false;
          this.retryPending = false;
          // A live invalidation is already coalesced while the active request
          // was in flight. Give that one trailing refresh the live cadence;
          // projection-gap retries retain the slower bounded recovery delay.
          this.queueReconciliation(runId, liveRefreshPending);
        }
      }
    }
  }

  /** Fetch one manifest only after the owner explicitly discloses it. */
  async loadRunEvidence(manifest: RunEvidenceManifest): Promise<void> {
    const runId = this.selectedRunId();
    if (!runId || manifest.captureState !== 'captured') return;
    this.evidenceAbort?.abort();
    const controller = new AbortController();
    this.evidenceAbort = controller;
    const request = ++this.evidenceRequest;
    this.selectedRunEvidence.set(null);
    this.selectedRunEvidenceState.set('loading');
    this.selectedRunEvidenceError.set(null);
    try {
      const blob = await this.ctx.gateway.execute('getRunEvidence', { ...blankInput('getRunEvidence'), path: { run_id: runId, evidence_id: manifest.evidenceId }, query: {} }, controller.signal);
      if (!(blob instanceof Blob)) throw new Error('Evidence response was unavailable.');
      if (!isApprovedRunEvidenceMedia(manifest, blob.size, blob.type)) throw new Error('Evidence media did not satisfy the governed manifest bounds.');
      if (this.selectedRunId() !== runId || request !== this.evidenceRequest) return;
      this.selectedRunEvidence.set({ runId, evidenceId: manifest.evidenceId, manifest, blob });
      this.selectedRunEvidenceState.set('ready');
    } catch (error) {
      if (error instanceof ObservatorySessionRequiredError) { this.ctx.signOut(SESSION_REQUIRED_MESSAGE); return; }
      if (this.selectedRunId() !== runId || request !== this.evidenceRequest) return;
      if (controller.signal.aborted) return;
      this.selectedRunEvidenceError.set(error instanceof Error ? error.message : 'Evidence is unavailable.');
      this.selectedRunEvidenceState.set('error');
    }
  }

  clearRunEvidence(): void {
    const runId = this.selectedRunId();
    const preserveDeletionState = shouldPreserveRunEvidenceDeletionState(this.selectedRunEvidenceState(), Boolean(runId && this.evidenceDeletionKeys.has(runId)));
    this.evidenceAbort?.abort();
    this.evidenceAbort = null;
    this.evidenceRequest += 1;
    this.selectedRunEvidence.set(null);
    this.selectedRunEvidenceError.set(null);
    if (!preserveDeletionState) this.selectedRunEvidenceState.set('idle');
  }

  async deleteRunEvidence(): Promise<void> {
    const { gateway } = this.ctx;
    const runId = this.selectedRunId();
    if (!runId || this.selectedRunEvidenceState() === 'deleting' || this.selectedRunEvidenceState() === 'loading') return;
    this.clearRunEvidence();
    this.selectedRunEvidenceState.set('deleting');
    this.selectedRunEvidenceError.set(null);
    try {
      await gateway.ensureSession();
      const idempotencyKey = this.evidenceDeletionKeys.get(runId) ?? crypto.randomUUID();
      this.evidenceDeletionKeys.set(runId, idempotencyKey);
      const deletion = await gateway.execute('deleteRunEvidence', { ...blankInput('deleteRunEvidence'), path: { run_id: runId }, headers: { 'X-Observatory-CSRF': '', 'Idempotency-Key': idempotencyKey, 'X-Observatory-Confirmation': 'DELETE_RUN_EVIDENCE' } });
      if (this.selectedRunId() !== runId) return;
      this.selectedRunEvidenceState.set(deletion.status === 'failed' ? 'error' : deletion.status === 'completed' ? 'deleted' : 'deleting');
      if (deletion.status === 'failed') { this.selectedRunEvidenceError.set('Evidence deletion could not be completed.'); this.evidenceDeletionKeys.delete(runId); }
      void this.loadSelectedRun(runId, true);
      if (deletion.status === 'accepted' || deletion.status === 'in_progress') this.pollEvidenceDeletion(runId, 0);
    } catch (error) {
      if (error instanceof ObservatorySessionRequiredError) { this.ctx.signOut(SESSION_REQUIRED_MESSAGE); return; }
      if (this.selectedRunId() !== runId) return;
      this.selectedRunEvidenceError.set(error instanceof Error ? error.message : 'Evidence deletion failed.');
      this.selectedRunEvidenceState.set('error');
    }
  }

  private pollEvidenceDeletion(runId: string, attempt: number): void {
    const { session } = this.ctx;
    if (this.evidenceDeletionPoll) clearTimeout(this.evidenceDeletionPoll);
    if (attempt >= MAX_EVIDENCE_DELETION_POLLS) { if (this.selectedRunId() === runId && this.selectedRunEvidenceState() === 'deleting') { this.selectedRunEvidenceState.set('error'); this.selectedRunEvidenceError.set('Deletion status did not converge within the bounded retry window. Retry safely with the same command.'); } return; }
    if (!this.viewActive || this.selectedRunId() !== runId || session.sessionRequired()) return;
    this.evidenceDeletionPoll = setTimeout(() => {
      this.evidenceDeletionPoll = null;
      if (!this.viewActive || this.selectedRunId() !== runId || session.sessionRequired()) return;
      if (this.loadInFlightSequence !== null) { this.pollEvidenceDeletion(runId, attempt); return; }
      void this.loadSelectedRun(runId, true).then(() => {
        if (!this.viewActive || this.selectedRunId() !== runId || session.sessionRequired()) return;
        const inspection = this.selectedRun().inspection;
        if (inspection?.completeness.state === 'deleted') { this.selectedRunEvidenceState.set('deleted'); this.evidenceDeletionKeys.delete(runId); return; }
        this.selectedRunEvidenceState.set('deleting');
        this.pollEvidenceDeletion(runId, attempt + 1);
      });
    }, EVIDENCE_DELETION_POLL_MS);
  }

  /** A live frame for the selected run schedules one trailing refresh while the view is mounted. */
  handleLiveInvalidation(eventType: string, resourceType: string | null, resourceId: string | null): void {
    if (this.viewActive && matchesSelectedRunInvalidation(eventType, resourceType, resourceId, this.selectedRunId())) {
      const selectedRunId = this.selectedRunId();
      if (selectedRunId) this.queueReconciliation(selectedRunId, true);
    }
  }

  /** Retry an initially unavailable selected-run projection for the same bounded recovery window. */
  private queueReconciliation(runId: string, fromLiveInvalidation = false): boolean {
    // The initial detail/trace load is intentionally still marked loading when
    // it discovers a projection gap. The timer is the concurrency gate; using
    // selectedRunState here would reject the first retry and strand the run in
    // an error state after a single trace request.
    if (this.ctx.session.sessionRequired() || this.selectedRunId() !== runId) return false;
    if (this.loadInFlightSequence !== null) {
      if (fromLiveInvalidation) {
        // A live event is external to the bounded self-reconciliation window.
        // Preserve it even while the final allowed retry is in flight so a
        // successful final snapshot still receives one trailing refresh.
        this.refreshPending = true;
        return true;
      }
      // Projection-gap recovery is the bounded retry itself. It may ask the
      // finally boundary to schedule the next attempt, but it must not bypass
      // the cap or turn the terminal attempt back into loading.
      if (this.reconciliationAttempts >= MAX_RUN_RECONCILIATION_ATTEMPTS) return false;
      this.retryPending = true;
      return true;
    }
    if (this.reconciliationAttempts >= MAX_RUN_RECONCILIATION_ATTEMPTS) return false;
    if (this.reconciliationTimer) return false;
    this.reconciliationAttempts += 1;
    const delayMs = fromLiveInvalidation ? SELECTED_RUN_TRAILING_REFRESH_DELAY_MS : RUN_RECONCILIATION_DELAY_MS;
    this.reconciliationTimer = setTimeout(() => {
      this.reconciliationTimer = null;
      if (this.selectedRunId() !== runId || this.ctx.session.sessionRequired()) return;
      void this.loadSelectedRun(runId, true);
    }, delayMs);
    return true;
  }

  private resetReconciliation(clearPending = true): void {
    if (this.reconciliationTimer) clearTimeout(this.reconciliationTimer);
    this.reconciliationTimer = null;
    this.reconciliationAttempts = 0;
    if (clearPending) this.refreshPending = false;
    if (clearPending) this.retryPending = false;
  }

  private clearDeletionPoll(): void {
    if (this.evidenceDeletionPoll) { clearTimeout(this.evidenceDeletionPoll); this.evidenceDeletionPoll = null; }
  }

  /** First half of a destructive boundary (sign-out or retention): stop in-flight work. */
  cancelInFlight(): void {
    this.abort?.abort();
    this.abort = null;
    this.clearDeletionPoll();
    this.evidenceDeletionKeys.clear();
  }

  clearForSignOut(): void {
    this.viewActive = false;
    this.resetReconciliation();
    this.openRunSequence += 1;
    this.selectedRun.set(emptyRun());
    this.selectedRunInspectionFreshness.set('loading');
    this.selectedRunId.set(null);
    this.selectedRunState.set('idle');
    this.selectedRunError.set(null);
    this.clearRunEvidence();
  }

  /** Retention deleted data: drop the selection but keep the view mounted. */
  clearForRetention(): void {
    this.openRunSequence += 1;
    this.resetReconciliation();
    this.selectedRun.set(emptyRun());
    this.selectedRunId.set(null);
    this.selectedRunState.set('idle');
    this.selectedRunError.set(null);
    this.clearRunEvidence();
  }
}
