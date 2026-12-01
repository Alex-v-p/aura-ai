import type {
  ConversationReplayGap, ConversationReplayRun, ConversationReplayStep, ConversationReplayStepCategory,
} from '@aura/observatory-api-client';

/**
 * Shared view models for the conversation replay (worker E owns this file; the pages, timeline and
 * player import from here and never redefine these shapes). Metadata only: a replay item carries
 * timing, sizes, outcomes and fixed-catalogue error summaries, never message or tool text.
 */

export type ReplayItemKind = 'turn' | 'step' | 'gap';
export type ReplayItemLevel = 'info' | 'warning' | 'error';

/** One row on the flat timeline; the player moves over these. */
export interface ReplayItem {
  /** Stable: `turn:<runId>` | `step:<stepId>` | `gap:<runId>:<kind>:<n>`. */
  readonly key: string;
  readonly kind: ReplayItemKind;
  /** Position in the flat list. */
  readonly index: number;
  readonly runId: string | null;
  readonly turn: number | null;
  readonly at: string | null;
  readonly category: ConversationReplayStepCategory | 'turn' | 'gap';
  readonly level: ReplayItemLevel;
  readonly isError: boolean;
  /** Set on 'turn' items. */
  readonly run: ConversationReplayRun | null;
  /** Set on 'step' items. */
  readonly step: ConversationReplayStep | null;
  /** Set on 'gap' items. */
  readonly gap: ConversationReplayGap | null;
}

export type ReplaySpeed = 0.5 | 1 | 2 | 4;
export const REPLAY_SPEEDS: ReadonlyArray<ReplaySpeed> = [0.5, 1, 2, 4];
/** Time per item at 1x. */
export const REPLAY_BASE_INTERVAL_MS = 1200;
/** Runs (turns) requested per page. */
export const REPLAY_PAGE_LIMIT = 20;
/** Upper bound on pages read while seeking a start run or the first error (20 x 50 = 1,000 turns). */
export const REPLAY_MAX_SEEK_PAGES = 50;

/** The contract's Uuid pattern (lowercase); chat and run ids in links must match it. */
export const REPLAY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isReplayId(value: string | null | undefined): value is string {
  return typeof value === 'string' && REPLAY_ID_PATTERN.test(value);
}

/** "0.5x", "1x", "2x", "4x". */
export function speedLabel(speed: ReplaySpeed): string {
  return `${speed}x`;
}

/** A run reads as an error when it failed or carries a failure. */
export function runIsError(run: ConversationReplayRun): boolean {
  return run.status === 'failed' || run.failure !== null;
}

export function stepIsError(step: ConversationReplayStep): boolean {
  return step.level === 'error' || step.outcome === 'failed';
}

function runLevel(run: ConversationReplayRun): ReplayItemLevel {
  if (runIsError(run)) return 'error';
  if (run.status === 'cancelled' || run.status === 'unknown') return 'warning';
  return 'info';
}

function runAt(run: ConversationReplayRun): string | null {
  return run.startedAt ?? run.steps[0]?.at ?? null;
}

/**
 * Flattens loaded runs into timeline items: per run its turn item, then its gaps, then its steps
 * in order. Runs repeated across pages (same runId) are kept once, so keys stay unique.
 */
export function flattenReplay(runs: ReadonlyArray<ConversationReplayRun>): ReplayItem[] {
  const items: ReplayItem[] = [];
  const seenRuns = new Set<string>();
  const seenSteps = new Set<string>();
  for (const run of runs) {
    if (seenRuns.has(run.runId)) continue;
    seenRuns.add(run.runId);
    const level = runLevel(run);
    items.push({
      key: `turn:${run.runId}`, kind: 'turn', index: items.length, runId: run.runId, turn: run.turn, at: runAt(run),
      category: 'turn', level, isError: level === 'error', run, step: null, gap: null,
    });
    const gapCounts = new Map<string, number>();
    for (const gap of run.gaps) {
      const n = gapCounts.get(gap.kind) ?? 0;
      gapCounts.set(gap.kind, n + 1);
      items.push({
        key: `gap:${run.runId}:${gap.kind}:${n}`, kind: 'gap', index: items.length, runId: run.runId, turn: run.turn,
        at: gap.at, category: 'gap', level: 'warning', isError: false, run: null, step: null, gap,
      });
    }
    for (const step of run.steps) {
      if (seenSteps.has(step.stepId)) continue;
      seenSteps.add(step.stepId);
      const isError = stepIsError(step);
      items.push({
        key: `step:${step.stepId}`, kind: 'step', index: items.length, runId: run.runId, turn: run.turn, at: step.at,
        category: step.category, level: isError ? 'error' : step.level, isError, run: null, step, gap: null,
      });
    }
  }
  return items;
}

/** Index of the turn item for a run, or -1. */
export function turnIndex(items: ReadonlyArray<ReplayItem>, runId: string): number {
  return items.findIndex((item) => item.kind === 'turn' && item.runId === runId);
}

/**
 * Where "Jump to first error" lands: the first error step of the first run that has an error,
 * or that run's turn item when no step in it is marked as an error. -1 when nothing is an error.
 * With `runId`, only that run is considered.
 */
export function firstErrorIndex(items: ReadonlyArray<ReplayItem>, runId?: string | null): number {
  const first = items.find((item) => item.isError && (!runId || item.runId === runId));
  if (!first) return -1;
  if (first.kind === 'step') return first.index;
  const step = items.find((item) => item.kind === 'step' && item.isError && item.runId === first.runId);
  return step ? step.index : first.index;
}

/** "Step 12 of 48" plus " · more to load" when more pages exist; "No steps" when empty. */
export function replayPositionLabel(index: number, total: number, canLoadMore: boolean): string {
  if (total <= 0) return canLoadMore ? 'No steps loaded · more to load' : 'No steps';
  const position = Math.min(Math.max(index, 0), total - 1) + 1;
  return `Step ${position.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}${canLoadMore ? ' · more to load' : ''}`;
}
