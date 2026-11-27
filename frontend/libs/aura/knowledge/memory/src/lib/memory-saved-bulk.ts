import { Injectable, computed, inject, signal } from '@angular/core';
import type { MemoryDetail, MemorySummary } from '@aura/aura-api-client';
import { AuraMemoryApi } from './memory-api';
import { MEMORY_PURGE_PHRASE } from './memory-detail-words';
import { MEMORY_API, type MemoryApi } from './memory-models';
import { memoryToastText } from './memory-saved-filters';

/**
 * Pin, Unpin, Turn off or Forget several saved memories at once. Core has no bulk endpoint, so
 * this loops the existing single calls one after another (like the To review bulk flow). Each
 * summary carries its `version`; Try again fetches the failed ones first so a conflict doesn't repeat.
 */

export type SavedBulkAction = 'pin' | 'unpin' | 'disable' | 'forget';

export interface SavedBulkFailure { readonly id: string; readonly text: string; readonly message: string; readonly item: MemorySummary }
export interface SavedBulkSkip { readonly id: string; readonly text: string; readonly why: string }

export interface SavedBulkOutcome {
  readonly action: SavedBulkAction;
  /** How many were selected for this run. */
  readonly selected: number;
  /** Items the loop tried (skipped ones excluded). */
  readonly attempted: number;
  readonly succeeded: ReadonlyArray<string>;
  /** What Core returned for each changed memory (Pin, Unpin, Turn off), so an open drawer can be patched in place. */
  readonly changed: ReadonlyArray<MemoryDetail>;
  readonly failed: ReadonlyArray<SavedBulkFailure>;
  readonly skipped: ReadonlyArray<SavedBulkSkip>;
  readonly stopped: boolean;
  /** 401 stops the loop; the caller hands it to the store's session reset. A 403 is a per-memory failure. */
  readonly authStatus: 401 | null;
}

export interface SavedBulkProgress { readonly action: SavedBulkAction; readonly done: number; readonly total: number }

export interface SavedBulkRunOptions {
  readonly onProgress?: (done: number, total: number) => void;
  readonly shouldStop?: () => boolean;
}

type SavedBulkApi = Pick<MemoryApi, 'updatePin' | 'updateStatus' | 'purge'>;

const words: Record<SavedBulkAction, { readonly running: string; readonly done: string; readonly doneLower: string }> = {
  pin: { running: 'Pinning', done: 'Pinned', doneLower: 'pinned' },
  unpin: { running: 'Unpinning', done: 'Unpinned', doneLower: 'unpinned' },
  disable: { running: 'Turning off', done: 'Turned off', doneLower: 'turned off' },
  forget: { running: 'Forgetting', done: 'Forgot', doneLower: 'forgotten' },
};

const noun = (count: number): string => (count === 1 ? 'memory' : 'memories');

function memoryText(item: MemorySummary): string { return `"${memoryToastText(item.currentRevision.content)}"`; }

/** Which selected memories the loop can act on; the others are skipped with a plain reason. */
export function partitionSavedForBulk(items: ReadonlyArray<MemorySummary>, action: SavedBulkAction): { readonly actionable: ReadonlyArray<MemorySummary>; readonly skipped: ReadonlyArray<SavedBulkSkip> } {
  const actionable: MemorySummary[] = [];
  const skipped: SavedBulkSkip[] = [];
  for (const item of items) {
    const why = skipReason(item, action);
    if (why) skipped.push({ id: item.id, text: memoryText(item), why });
    else actionable.push(item);
  }
  return { actionable, skipped };
}

function skipReason(item: MemorySummary, action: SavedBulkAction): string | null {
  if (action === 'pin' && item.pinned) return 'Already pinned';
  if (action === 'unpin' && !item.pinned) return 'Not pinned';
  if (action === 'disable' && item.status === 'disabled') return 'Already off';
  if (action === 'disable' && item.status === 'archived') return "Archived, so Aura doesn't use it already";
  return null;
}

export function savedBulkFailureMessage(error: unknown, action: SavedBulkAction): string {
  const status = (error as { readonly status?: unknown } | null)?.status;
  if (status === 401) return 'Your session ended';
  if (status === 403) return "You can't change this one";
  if (status === 409) return 'It changed somewhere else';
  if (status === 404) return action === 'forget' ? 'It was already gone' : "It isn't there anymore";
  if (status === 422 || status === 400) return "Aura couldn't make this change";
  if (status === 503) return 'Memory is busy right now';
  return action === 'forget' ? "It couldn't be forgotten" : "It couldn't be changed";
}

function isSignedOut(error: unknown): boolean {
  return (error as { readonly status?: unknown } | null)?.status === 401;
}

async function applyOne(api: SavedBulkApi, item: MemorySummary, action: SavedBulkAction): Promise<MemoryDetail | null> {
  if (action === 'pin' || action === 'unpin') return api.updatePin(item.id, action === 'pin', item.version, item.scope);
  if (action === 'disable') return api.updateStatus(item.id, 'disabled', item.version, null, item.scope);
  await api.purge(item.id, item.scope, MEMORY_PURGE_PHRASE, item.version);
  return null;
}

export async function runSavedBulk(api: SavedBulkApi, items: ReadonlyArray<MemorySummary>, action: SavedBulkAction, options: SavedBulkRunOptions = {}): Promise<SavedBulkOutcome> {
  const { actionable, skipped } = partitionSavedForBulk(items, action);
  const succeeded: string[] = [];
  const changed: MemoryDetail[] = [];
  const failed: SavedBulkFailure[] = [];
  let stopped = false;
  let authStatus: 401 | null = null;
  let attempted = 0;
  options.onProgress?.(0, actionable.length);
  for (const item of actionable) {
    if (options.shouldStop?.()) { stopped = true; break; }
    attempted += 1;
    try {
      const detail = await applyOne(api, item, action);
      succeeded.push(item.id);
      if (detail) changed.push(detail);
    } catch (error: unknown) {
      failed.push({ id: item.id, text: memoryText(item), message: savedBulkFailureMessage(error, action), item });
      // Only a signed-out session stops the loop; a refused (403) or changed (409) memory is listed and the rest go on.
      if (isSignedOut(error)) { authStatus = 401; stopped = true; break; }
    }
    options.onProgress?.(succeeded.length + failed.length, actionable.length);
  }
  return { action, selected: items.length, attempted, succeeded, changed, failed, skipped, stopped, authStatus };
}

/** "Pinning 2 of 5…": the item being worked on, for the bar and screen readers. */
export function savedProgressText(progress: SavedBulkProgress): string {
  const current = Math.min(progress.done + 1, Math.max(progress.total, 1));
  return `${words[progress.action].running} ${current} of ${Math.max(progress.total, 1)}…`;
}

export function savedNeedsAttention(outcome: SavedBulkOutcome): boolean {
  return outcome.failed.length > 0 || outcome.skipped.length > 0 || outcome.stopped;
}

/** How many the run could change: the selected ones minus those skipped as already done. */
function changeable(outcome: SavedBulkOutcome): number { return Math.max(outcome.selected - outcome.skipped.length, 0); }

const skipPhrases: Record<string, string> = {
  'Already pinned': 'already pinned', 'Not pinned': 'not pinned', 'Already off': 'already off', "Archived, so Aura doesn't use it already": 'archived',
};

/** "1 was already pinned." or "1 was already off and 2 were archived."; null without skips. */
export function savedSkipText(outcome: SavedBulkOutcome): string | null {
  if (outcome.skipped.length === 0) return null;
  const counts = new Map<string, number>();
  for (const skip of outcome.skipped) { const phrase = skipPhrases[skip.why] ?? 'skipped'; counts.set(phrase, (counts.get(phrase) ?? 0) + 1); }
  const parts = [...counts].map(([phrase, n]) => `${n} ${n === 1 ? 'was' : 'were'} ${phrase}`);
  return `${parts.join(' and ')}.`;
}

/**
 * Summary title as on the board (W3MemoryManager): "Pinned 5 memories.", "Turned off 3 memories.
 * Assistants won't use them.", "Forgot 3 memories."; "Pinned 4 of 5" when some failed (skipped ones
 * are not counted); "Stopped" after Stop; "Nothing was pinned." when every one was skipped.
 */
export function savedOutcomeTitle(outcome: SavedBulkOutcome): string {
  const ok = outcome.succeeded.length;
  const w = words[outcome.action];
  if (outcome.stopped && !outcome.authStatus) return 'Stopped';
  if (outcome.failed.length > 0) return `${w.done} ${ok} of ${changeable(outcome)}`;
  if (ok === 0) return `Nothing was ${w.doneLower}.`;
  const extra = outcome.action === 'disable' ? ` Assistants won't use ${ok === 1 ? 'it' : 'them'}.` : '';
  return `${w.done} ${ok} ${noun(ok)}.${extra}`;
}

/**
 * The sentences under the title: "Pinned 2 of 5. The other 3 weren't changed and are still selected."
 * after Stop, "1 memory couldn't be pinned and is still selected. Nothing else changed." after
 * failures, then the skips ("1 was already pinned.").
 */
export function savedOutcomeBody(outcome: SavedBulkOutcome): string | null {
  const ok = outcome.succeeded.length;
  const w = words[outcome.action];
  const parts: string[] = [];
  if (outcome.stopped && !outcome.authStatus) {
    const total = changeable(outcome);
    const rest = Math.max(total - ok, 0);
    const others = rest === 1 ? "The other one wasn't changed and is still selected." : `The other ${rest} weren't changed and are still selected.`;
    parts.push(`${w.done} ${ok} of ${total}. ${others}`);
  } else if (outcome.failed.length > 0) {
    const failed = outcome.failed.length;
    parts.push(`${failed} ${noun(failed)} couldn't be ${w.doneLower} and ${failed === 1 ? 'is' : 'are'} still selected. Nothing else changed.`);
  }
  const skips = savedSkipText(outcome);
  if (skips) parts.push(skips);
  return parts.length ? parts.join(' ') : null;
}

/** Plain words for the Forget dialog. */
export function forgetDialogWords(count: number): { readonly title: string; readonly body: string; readonly confirm: string } {
  if (count === 1) {
    return {
      title: 'Forget 1 memory?',
      body: "Aura deletes it and its history for good. You can't undo this. To stop using it but keep it, turn it off instead.",
      confirm: 'Forget 1 memory',
    };
  }
  return {
    title: `Forget ${count} memories?`,
    body: "Aura deletes them and their history for good. You can't undo this. To stop using them but keep them, turn them off instead.",
    confirm: `Forget ${count} memories`,
  };
}

/** Selection, progress and the last result for the Saved list. Provide it on the page component. */
@Injectable()
export class MemorySavedBulkService {
  private readonly api: MemoryApi = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);
  readonly selection = signal<ReadonlySet<string>>(new Set());
  readonly progress = signal<SavedBulkProgress | null>(null);
  readonly outcome = signal<SavedBulkOutcome | null>(null);
  readonly running = computed(() => this.progress() !== null);
  /** Stop was pressed; the memory in progress still finishes. */
  readonly stopping = signal(false);
  private stopRequested = false;
  /** Bumped by reset(); a run that started before a session reset leaves no outcome or selection behind. */
  private generation = 0;

  isSelected(id: string): boolean { return this.selection().has(id); }
  toggle(id: string, on: boolean): void {
    this.selection.update((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  }
  /** Adds (or removes) every id shown, keeping the others as they are. */
  setMany(ids: ReadonlyArray<string>, on: boolean): void {
    this.selection.update((current) => { const next = new Set(current); for (const id of ids) { if (on) next.add(id); else next.delete(id); } return next; });
  }
  clear(): void { this.selection.set(new Set()); this.outcome.set(null); }
  dismissOutcome(): void { this.outcome.set(null); }
  stop(): void { if (!this.running()) return; this.stopRequested = true; this.stopping.set(true); }

  /** Runs the loop over `items`; afterwards only failed (and not-reached) memories stay selected. */
  async run(items: ReadonlyArray<MemorySummary>, action: SavedBulkAction): Promise<SavedBulkOutcome | null> {
    if (this.running() || items.length === 0) return null;
    const generation = this.generation;
    this.stopRequested = false;
    this.stopping.set(false);
    this.outcome.set(null);
    this.progress.set({ action, done: 0, total: items.length });
    try {
      const outcome = await runSavedBulk(this.api, items, action, {
        onProgress: (done, total) => { if (generation === this.generation) this.progress.set({ action, done, total }); },
        shouldStop: () => this.stopRequested,
      });
      if (generation !== this.generation) return null;
      const finished = new Set([...outcome.succeeded, ...outcome.skipped.map((item) => item.id)]);
      this.selection.update((current) => new Set([...current].filter((id) => !finished.has(id))));
      this.outcome.set(outcome);
      return outcome;
    } finally {
      if (generation === this.generation) { this.progress.set(null); this.stopping.set(false); }
    }
  }

  /** The failed memories of the last run with fresh versions (the stored copy when the fetch fails). */
  async failedForRetry(): Promise<ReadonlyArray<MemorySummary>> {
    const failed = this.outcome()?.failed ?? [];
    const fresh: MemorySummary[] = [];
    for (const failure of failed) {
      try { fresh.push(await this.api.getMemory(failure.id, failure.item.scope)); } catch { fresh.push(failure.item); }
    }
    return fresh;
  }

  reset(): void { this.generation += 1; this.stopRequested = true; this.stopping.set(false); this.selection.set(new Set()); this.progress.set(null); this.outcome.set(null); }
}
