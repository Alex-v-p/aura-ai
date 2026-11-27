import { Injectable, computed, inject, signal } from '@angular/core';
import type { RunLog, RunSummary } from '@aura/observatory-api-client';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError, blankInput, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { stageRows } from './run-records';

export const RUN_LOG_LIMIT = 200;

export type RunLogState = {
  readonly state: 'idle' | 'loading' | 'ready' | 'error' | 'not-found';
  readonly log: RunLog | null;
  readonly error: string | null;
};

/** True when an error message from the gateway reports an HTTP 404. */
export function isNotFoundMessage(message: string | null | undefined): boolean {
  return Boolean(message && /\(404\)/.test(message));
}

/**
 * Picks a recent good run to compare with (OBS-P-23): the newest succeeded run other than this
 * one with the same model and an overlapping part of Aura, from the runs the store has loaded.
 */
export function pickGoodRun(
  runId: string,
  run: { readonly model: string | null; readonly componentIds: ReadonlyArray<string> } | null,
  runs: ReadonlyArray<RunSummary>,
): RunSummary | null {
  const candidates = runs
    .filter((item) => item.runId !== runId && item.status === 'succeeded')
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
  if (!candidates.length) return null;
  if (!run) return candidates[0];
  const sameModel = (item: RunSummary) => run.model === null || item.model === run.model;
  const samePart = (item: RunSummary) => !run.componentIds.length || item.componentIds.some((id) => run.componentIds.includes(id));
  return candidates.find((item) => sameModel(item) && samePart(item)) ?? null;
}

/**
 * Per-run page state shared by the run page and its tabs. Provided by ObsRunPageComponent, so
 * each visit to /problems/:runId gets a fresh instance. The run itself lives in ObservatoryStore
 * (selectedRun, evidence); this holds only what the store does not: the run log
 * (getRunLog, for What happened and Details › Logs), the not-found flag and the good run.
 */
@Injectable()
export class ObsRunContext {
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;
  private readonly store = inject(ObservatoryStore);
  private readonly runIdState = signal<string | null>(null);
  private readonly logState = signal<RunLogState>({ state: 'idle', log: null, error: null });
  private readonly storeSawNotFound = signal<string | null>(null);
  private logAbort: AbortController | null = null;
  private logSequence = 0;

  private readonly loadedAtState = signal<string | null>(null);

  readonly runId = this.runIdState.asReadonly();
  readonly log = this.logState.asReadonly();
  /** When this run last loaded successfully ("You're seeing the last version from 10:44"). */
  readonly lastLoadedAt = this.loadedAtState.asReadonly();

  markLoaded(at: string = new Date().toISOString()): void {
    this.loadedAtState.set(at);
  }

  /** The store's view of the run, but only when it is this page's run. */
  readonly run = computed(() => (this.store.selectedRunId() === this.runIdState() ? this.store.selectedRun() : { detail: null, trace: null, inspection: null }));
  readonly detail = computed(() => this.run().detail);
  readonly inspection = computed(() => this.run().inspection);
  readonly trace = computed(() => this.run().trace);
  readonly failure = computed(() => this.logState().log?.failure ?? null);
  /** Aggregate stages (Steps list, "Where it went wrong"). */
  readonly stages = computed(() => stageRows(this.run()));

  /** The run is unknown (or no longer kept): both the log and the store say so, or the log 404s with nothing loaded. */
  readonly notFound = computed(() => {
    const runId = this.runIdState();
    if (!runId || this.detail()) return false;
    return this.logState().state === 'not-found' || this.storeSawNotFound() === runId;
  });

  readonly goodRun = computed(() => {
    const runId = this.runIdState();
    if (!runId) return null;
    const detail = this.detail();
    return pickGoodRun(runId, detail ? { model: detail.model, componentIds: detail.componentIds } : null, this.store.snapshot().runs?.items ?? []);
  });

  /** Called by the run page when the route's runId changes. */
  setRunId(runId: string | null): void {
    if (runId === this.runIdState()) return;
    this.runIdState.set(runId);
    this.logAbort?.abort();
    this.logState.set({ state: 'idle', log: null, error: null });
    this.storeSawNotFound.set(null);
    this.loadedAtState.set(null);
  }

  /** The store reports a 404 for the selected run (its retry loop later rewrites the message). */
  noteStoreError(runId: string | null, message: string | null): void {
    if (runId && runId === this.runIdState() && isNotFoundMessage(message)) this.storeSawNotFound.set(runId);
  }

  async loadLog(): Promise<void> {
    const runId = this.runIdState();
    if (!runId) return;
    this.logAbort?.abort();
    const controller = new AbortController();
    this.logAbort = controller;
    const sequence = ++this.logSequence;
    const previous = this.logState();
    this.logState.set({ state: 'loading', log: previous.log, error: null });
    try {
      const log = await this.gateway.execute('getRunLog', { ...blankInput('getRunLog'), path: { run_id: runId }, query: { limit: RUN_LOG_LIMIT } }, controller.signal);
      if (sequence !== this.logSequence) return;
      this.logState.set({ state: 'ready', log, error: null });
    } catch (error) {
      if (sequence !== this.logSequence || controller.signal.aborted) return;
      if (error instanceof ObservatorySessionRequiredError) {
        this.logState.set({ state: 'error', log: null, error: null });
        return;
      }
      const message = error instanceof Error ? error.message : 'The run log is unavailable.';
      this.logState.set({ state: isNotFoundMessage(message) ? 'not-found' : 'error', log: previous.log, error: message });
    } finally {
      if (this.logAbort === controller) this.logAbort = null;
    }
  }

  /** "Try again" on any run-level error: reload the run and its log. */
  retry(): void {
    const runId = this.runIdState();
    if (!runId) return;
    void this.store.openRun(runId);
    void this.loadLog();
  }

  dispose(): void {
    this.logAbort?.abort();
    this.logAbort = null;
    this.logSequence += 1;
  }
}
