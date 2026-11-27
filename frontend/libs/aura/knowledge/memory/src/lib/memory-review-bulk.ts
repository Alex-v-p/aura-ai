import { Injectable, computed, inject, signal } from '@angular/core';
import type { MemoryCandidateSummary } from '@aura/aura-api-client';
import { AuraMemoryApi } from './memory-api';
import { MEMORY_API, isActionableReviewCandidate, type MemoryApi } from './memory-models';
import { DEFAULT_REJECT_REASON, suggestionText } from './memory-review-labels';

/**
 * Keep or forget several suggestions at once (MEM-22). Core has no bulk endpoint, so this loops the
 * existing single approve/reject calls one after another. The summary already carries each
 * candidate's `version`, so no detail fetch is needed for `expectedVersion`; Try again refetches
 * the failed ones first so a version conflict doesn't repeat.
 */

export type BulkDecision = 'keep' | 'reject';

export interface BulkFailure { readonly id: string; readonly text: string; readonly message: string; readonly item: MemoryCandidateSummary }
export interface BulkSkip { readonly id: string; readonly text: string; readonly why: string; /** True when it already left the queue. */ readonly decided: boolean }

export interface BulkOutcome {
  readonly decision: BulkDecision;
  /** How many were selected for this run. */
  readonly selected: number;
  /** Items the loop tried (skipped ones excluded). */
  readonly attempted: number;
  readonly succeeded: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<BulkFailure>;
  readonly skipped: ReadonlyArray<BulkSkip>;
  readonly stopped: boolean;
  /** 401/403 stops the loop; the caller hands it to the store's session reset. */
  readonly authStatus: 401 | 403 | null;
}

export interface BulkProgress { readonly decision: BulkDecision; readonly done: number; readonly total: number }

export interface BulkRunOptions {
  readonly reason?: string;
  readonly onProgress?: (done: number, total: number) => void;
  readonly shouldStop?: () => boolean;
}

/** Which selected items the loop can act on; the others are skipped with a plain reason. */
export function partitionForBulk(items: ReadonlyArray<MemoryCandidateSummary>, decision: BulkDecision): { readonly actionable: ReadonlyArray<MemoryCandidateSummary>; readonly skipped: ReadonlyArray<BulkSkip> } {
  const actionable: MemoryCandidateSummary[] = [];
  const skipped: BulkSkip[] = [];
  for (const item of items) {
    if (item.state !== 'review') skipped.push({ id: item.id, text: suggestionText(item), why: 'Already decided', decided: true });
    else if (decision === 'keep' && !isActionableReviewCandidate(item)) skipped.push({ id: item.id, text: suggestionText(item), why: "Incomplete, so it can't be kept", decided: false });
    else actionable.push(item);
  }
  return { actionable, skipped };
}

export function bulkFailureMessage(error: unknown, decision: BulkDecision = 'keep'): string {
  const status = (error as { readonly status?: unknown } | null)?.status;
  if (status === 401) return 'Your session ended';
  if (status === 403) return "You can't change memory";
  if (status === 409) return 'It changed somewhere else';
  if (status === 404) return 'It was already handled';
  if (status === 422 || status === 400) return "Aura couldn't accept it as it is";
  if (status === 503) return 'Memory is busy right now';
  return decision === 'keep' ? "It couldn't be saved" : "It couldn't be removed";
}

function authStatusOf(error: unknown): 401 | 403 | null {
  const status = (error as { readonly status?: unknown } | null)?.status;
  return status === 401 || status === 403 ? status : null;
}

export async function runBulkDecision(
  api: Pick<MemoryApi, 'approveCandidate' | 'rejectCandidate'>,
  items: ReadonlyArray<MemoryCandidateSummary>,
  decision: BulkDecision,
  options: BulkRunOptions = {},
): Promise<BulkOutcome> {
  const { actionable, skipped } = partitionForBulk(items, decision);
  const reason = (options.reason ?? DEFAULT_REJECT_REASON).trim() || DEFAULT_REJECT_REASON;
  const succeeded: string[] = [];
  const failed: BulkFailure[] = [];
  let stopped = false;
  let authStatus: 401 | 403 | null = null;
  let attempted = 0;
  options.onProgress?.(0, actionable.length);
  for (const item of actionable) {
    if (options.shouldStop?.()) { stopped = true; break; }
    attempted += 1;
    try {
      if (decision === 'keep') await api.approveCandidate(item.id, item.version);
      else await api.rejectCandidate(item.id, item.version, reason);
      succeeded.push(item.id);
    } catch (error: unknown) {
      authStatus = authStatusOf(error);
      failed.push({ id: item.id, text: suggestionText(item), message: bulkFailureMessage(error, decision), item });
      if (authStatus) { stopped = true; break; }
    }
    options.onProgress?.(succeeded.length + failed.length, actionable.length);
  }
  return { decision, selected: items.length, attempted, succeeded, failed, skipped, stopped, authStatus };
}

/** "Keeping 6 suggestions… 4 done". */
export function progressText(progress: BulkProgress): string {
  const verb = progress.decision === 'keep' ? 'Keeping' : 'Removing';
  return `${verb} ${progress.total} ${progress.total === 1 ? 'suggestion' : 'suggestions'}… ${progress.done} done`;
}

/** Banner title: "4 of 6 kept", or "Stopped: 2 of 6 kept" after Stop. */
export function outcomeTitle(outcome: BulkOutcome): string {
  const verb = outcome.decision === 'keep' ? 'kept' : 'not kept';
  const counts = `${outcome.succeeded.length} of ${outcome.selected} ${verb}`;
  return outcome.stopped && !outcome.authStatus && outcome.failed.length === 0 ? `Stopped: ${counts}` : counts;
}

/** Toast text with counts. */
export function outcomeToast(outcome: BulkOutcome): string {
  const ok = outcome.succeeded.length;
  if (needsAttention(outcome)) return `${outcomeTitle(outcome)}.`;
  if (outcome.decision === 'keep') return ok === 1 ? 'Kept 1 memory.' : `Kept ${ok} memories.`;
  return `${ok} not kept.`;
}

export function needsAttention(outcome: BulkOutcome): boolean {
  return outcome.failed.length > 0 || outcome.skipped.length > 0 || outcome.stopped;
}

/** Component-level state for the selection bar. Provide it on the page component. */
@Injectable()
export class MemoryReviewBulkService {
  private readonly api: MemoryApi = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);
  readonly selection = signal<ReadonlySet<string>>(new Set());
  readonly progress = signal<BulkProgress | null>(null);
  readonly outcome = signal<BulkOutcome | null>(null);
  readonly running = computed(() => this.progress() !== null);
  private stopRequested = false;
  /** Bumped by reset(); a run that started before a session reset leaves no outcome or selection behind. */
  private generation = 0;

  isSelected(id: string): boolean { return this.selection().has(id); }
  toggle(id: string, on: boolean): void {
    this.selection.update((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  }
  selectAll(ids: ReadonlyArray<string>): void { this.selection.set(new Set(ids)); }
  clear(): void { this.selection.set(new Set()); this.outcome.set(null); }
  dismissOutcome(): void { this.outcome.set(null); }
  stop(): void { this.stopRequested = true; }

  /** Runs the loop over `items`; afterwards only failed (and not-reached) items stay selected. */
  async run(items: ReadonlyArray<MemoryCandidateSummary>, decision: BulkDecision, reason?: string): Promise<BulkOutcome | null> {
    if (this.running() || items.length === 0) return null;
    const generation = this.generation;
    this.stopRequested = false;
    this.outcome.set(null);
    this.progress.set({ decision, done: 0, total: items.length });
    try {
      const outcome = await runBulkDecision(this.api, items, decision, {
        reason,
        onProgress: (done, total) => { if (generation === this.generation) this.progress.set({ decision, done, total }); },
        shouldStop: () => this.stopRequested,
      });
      if (generation !== this.generation) return null;
      const decided = new Set(outcome.succeeded);
      const skippedIds = new Set(outcome.skipped.map((item) => item.id));
      this.selection.update((current) => new Set([...current].filter((id) => !decided.has(id) && !skippedIds.has(id))));
      this.outcome.set(needsAttention(outcome) ? outcome : null);
      return outcome;
    } finally {
      if (generation === this.generation) this.progress.set(null);
    }
  }

  /**
   * The failed items of the last run with fresh versions. They come from the outcome itself, so
   * Try again still works when they are on a page the list no longer holds.
   */
  async failedForRetry(): Promise<ReadonlyArray<MemoryCandidateSummary>> {
    const failed = this.outcome()?.failed ?? [];
    const fresh: MemoryCandidateSummary[] = [];
    for (const failure of failed) {
      try { fresh.push(await this.api.getCandidate(failure.id)); } catch { fresh.push(failure.item); }
    }
    return fresh;
  }

  reset(): void { this.generation += 1; this.stopRequested = true; this.selection.set(new Set()); this.progress.set(null); this.outcome.set(null); }
}
