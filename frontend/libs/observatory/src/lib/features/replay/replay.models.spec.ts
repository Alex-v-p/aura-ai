import { describe, expect, it } from 'vitest';
import {
  buildLongReplay, emptyReplay, ERROR_RUN_IDS, errorReplay, NORMAL_RUN_IDS, normalReplay, PARTIAL_RUN_IDS, partialReplay,
} from './replay.fixtures';
import {
  REPLAY_BASE_INTERVAL_MS, REPLAY_SPEEDS, firstErrorIndex, flattenReplay, replayPositionLabel, speedLabel, turnIndex,
} from './replay.models';

describe('flattenReplay', () => {
  it('lists each turn, then its steps in order, with stable keys and positions', () => {
    const replay = normalReplay();
    const items = flattenReplay(replay.runs);
    expect(items).toHaveLength(3 + 3 + 5 + 5);
    expect(items.map((item) => item.index)).toEqual(items.map((_, i) => i));
    expect(items[0]).toMatchObject({ key: `turn:${NORMAL_RUN_IDS[0]}`, kind: 'turn', turn: 1, category: 'turn', level: 'info', isError: false });
    expect(items[0].run?.runId).toBe(NORMAL_RUN_IDS[0]);
    expect(items[1]).toMatchObject({ kind: 'step', runId: NORMAL_RUN_IDS[0], turn: 1, category: 'message', run: null, gap: null });
    expect(items[1].key).toBe(`step:${replay.runs[0].steps[0].stepId}`);
    expect(items.filter((item) => item.kind === 'turn').map((item) => item.turn)).toEqual([1, 2, 3]);
    expect(items.map((item) => item.category)).toContain('approval');
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });

  it('marks a failed turn and its failing step as errors', () => {
    const items = flattenReplay(errorReplay().runs);
    const turn = items.find((item) => item.key === `turn:${ERROR_RUN_IDS[1]}`);
    expect(turn).toMatchObject({ level: 'error', isError: true });
    const failing = items.filter((item) => item.kind === 'step' && item.isError);
    expect(failing).toHaveLength(1);
    expect(failing[0]).toMatchObject({ category: 'model_call', level: 'error', runId: ERROR_RUN_IDS[1] });
    expect(failing[0].step?.errorSummary).toBe('The step took longer than its time limit.');
  });

  it('puts run gaps right after their turn and numbers repeated kinds', () => {
    const replay = partialReplay();
    const doubled = { ...replay.runs[0], gaps: [...replay.runs[0].gaps, ...replay.runs[0].gaps] };
    const items = flattenReplay([doubled, ...replay.runs.slice(1)]);
    expect(items[1]).toMatchObject({ kind: 'gap', key: `gap:${PARTIAL_RUN_IDS[0]}:missing_parent:0`, category: 'gap', level: 'warning', isError: false });
    expect(items[2].key).toBe(`gap:${PARTIAL_RUN_IDS[0]}:missing_parent:1`);
    const lastTurn = items.find((item) => item.key === `turn:${PARTIAL_RUN_IDS[2]}`);
    expect(lastTurn).toMatchObject({ level: 'warning', at: null });
    expect(items.at(-1)?.key).toBe(`gap:${PARTIAL_RUN_IDS[2]}:missing_lifecycle:0`);
  });

  it('keeps a run once when pages overlap and returns nothing for an empty chat', () => {
    const runs = normalReplay().runs;
    expect(flattenReplay([...runs, runs[2]])).toHaveLength(flattenReplay(runs).length);
    expect(flattenReplay(emptyReplay().runs)).toEqual([]);
  });
});

describe('replay helpers', () => {
  it('finds turns and the first error', () => {
    const items = flattenReplay(errorReplay().runs);
    expect(turnIndex(items, ERROR_RUN_IDS[2])).toBe(items.findIndex((item) => item.key === `turn:${ERROR_RUN_IDS[2]}`));
    expect(turnIndex(items, 'missing')).toBe(-1);
    const index = firstErrorIndex(items);
    expect(items[index]).toMatchObject({ kind: 'step', isError: true, runId: ERROR_RUN_IDS[1] });
    expect(firstErrorIndex(flattenReplay(normalReplay().runs))).toBe(-1);
  });

  it('falls back to the failed turn when no step is marked as an error', () => {
    const run = errorReplay().runs[1];
    const items = flattenReplay([{ ...run, steps: run.steps.map((step) => ({ ...step, level: 'info' as const, outcome: 'succeeded' as const })) }]);
    expect(firstErrorIndex(items)).toBe(0);
  });

  it('writes the position and speed labels', () => {
    expect(replayPositionLabel(11, 48, false)).toBe('Step 12 of 48');
    expect(replayPositionLabel(11, 48, true)).toBe('Step 12 of 48 · more to load');
    expect(replayPositionLabel(0, 1200, false)).toBe('Step 1 of 1,200');
    expect(replayPositionLabel(0, 0, false)).toBe('No steps');
    expect(REPLAY_SPEEDS.map(speedLabel)).toEqual(['0.5x', '1x', '2x', '4x']);
    expect(REPLAY_BASE_INTERVAL_MS).toBe(1200);
  });

  it('builds a long chat over pages with cursors and whole-chat totals', () => {
    const long = buildLongReplay({ turns: 120, errorTurn: 75 });
    expect(long.pages).toHaveLength(6);
    expect(long.pages[0].runCount).toBe(120);
    expect(long.pages[0].totals.errorCount).toBe(1);
    expect(long.pages[0].totals.firstErrorRunId).toBe(long.runIds[74]);
    expect(long.page(long.pages[0].nextCursor).runs[0].turn).toBe(21);
    expect(long.pages[5].nextCursor).toBeNull();
    expect(long.pages[0].nextCursor).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(() => long.page('unknownCursorValue01')).toThrow('(400)');
  });
});
