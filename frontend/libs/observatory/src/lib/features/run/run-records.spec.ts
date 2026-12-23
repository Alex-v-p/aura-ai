import { describe, expect, it } from 'vitest';
import { manifest, runDetail, runInspection, runTrace } from './run.fixtures';
import {
  allManifests,
  continuationPreview,
  coverageItems,
  coverageStateWord,
  coverageSummary,
  currentManifest,
  errorCount,
  failingStage,
  inspectionFingerprint,
  isParallelSpan,
  longestStage,
  outcomeCount,
  phaseRecords,
  recordValue,
  runContinuation,
  spanBarOffset,
  spanBarWidth,
  stageRows,
  traceWindow,
} from './run-records';

const projection = () => ({ detail: runDetail(), trace: runTrace(), inspection: runInspection() });

describe('run records', () => {
  it('aggregates stages from inspection steps in time order with plain names', () => {
    const stages = stageRows(projection());
    expect(stages.map((stage) => stage.key)).toEqual(['request', 'context', 'prompt', 'generation', 'persistence']);
    expect(stages.find((stage) => stage.key === 'generation')).toMatchObject({ label: 'Writing the answer', state: 'failed', count: 2, failedCount: 2, durationMs: 29_500, branched: true });
    expect(stages.find((stage) => stage.key === 'persistence')).toMatchObject({ state: 'partial', partialReasons: ['late_delivery'] });
    expect(failingStage(stages)?.key).toBe('generation');
    expect(longestStage(stages)?.key).toBe('generation');
    expect(errorCount(stages)).toBe(2);
    expect(outcomeCount(stages, 'partial')).toBe(1);
  });

  it('falls back to span and measurement records when the inspection is missing', () => {
    const stages = stageRows({ detail: runDetail(), trace: runTrace(), inspection: null });
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.every((stage) => stage.count > 0)).toBe(true);
  });

  it('fences detail measurements at the end of the answer but keeps spans', () => {
    const records = (['request', 'context', 'generation', 'persistence', 'other'] as const).flatMap((key) => phaseRecords(projection(), key));
    expect(records.some((item) => item.id === 'measurement-o-2')).toBe(false);
    expect(records.some((item) => item.id === 'span-sp-3')).toBe(true);
  });

  it('summarizes background work after the answer', () => {
    expect(runContinuation(runDetail())).toMatchObject({ count: 1, outcomes: ['succeeded'], partial: false });
    expect(continuationPreview(runDetail()).map((item) => item.id)).toEqual(['measurement-o-2']);
    expect(recordValue(continuationPreview(runDetail())[0])).toBe('1.90 s');
    expect(runContinuation(null)).toEqual({ count: 0, startedAt: null, endedAt: null, outcomes: [], partial: false });
  });

  it('reports what Aura kept per evidence group, with mixed sets as partly kept', () => {
    const items = coverageItems(runInspection());
    const byKey = Object.fromEntries(items.map((item) => [item.key, item]));
    expect(byKey['context']).toMatchObject({ state: 'captured', count: 2 });
    expect(coverageStateWord(byKey['context'])).toBe('Kept (2)');
    expect(byKey['generation'].state).toBe('dropped');
    expect(byKey['request'].state).toBe('not-observed');
    expect(coverageStateWord(byKey['request'])).toBe('Not in this run');
    expect(coverageItems(null).every((item) => item.state === 'unavailable')).toBe(true);
    expect(coverageSummary(items)).toBe('2 of 6 kept · 3 not in this run');
    const mixed = runInspection({ steps: [{ ...runInspection().steps[0], evidence: [manifest(), manifest({ evidenceId: 'e0000000-0000-4000-8000-000000000009', captureState: 'excluded' })] }] });
    expect(coverageItems(mixed).find((item) => item.key === 'prompt')?.state).toBe('partial');
  });

  it('finds manifests and changes the fingerprint when a manifest changes', () => {
    const inspection = runInspection();
    expect(allManifests(inspection)).toHaveLength(4);
    expect(currentManifest(inspection, 'e0000000-0000-4000-8000-000000000003')?.mediaType).toBe('application/pdf');
    expect(currentManifest(null, 'x')).toBeNull();
    const revoked = runInspection({ steps: inspection.steps.map((step) => ({ ...step, evidence: step.evidence.map((item) => ({ ...item, captureState: 'deleted' as const })) })) });
    expect(inspectionFingerprint(inspection)).not.toBe(inspectionFingerprint(revoked));
    expect(inspectionFingerprint(null)).toBeNull();
  });

  it('draws span bars on the trace window and marks overlapping siblings as parallel', () => {
    const spans = runTrace().spans;
    expect(traceWindow(spans).durationMs).toBe(30_600);
    expect(spanBarWidth(spans[0], spans)).toBe(100);
    expect(spanBarOffset(spans[0], spans)).toBe(0);
    expect(spanBarOffset(spans[2], spans) + spanBarWidth(spans[2], spans)).toBeLessThanOrEqual(100);
    expect(spanBarOffset(spans[2], spans)).toBeGreaterThan(90);
    const parallel = [
      { ...spans[1], spanId: 'a', parentSpanId: 'sp-1' },
      { ...spans[1], spanId: 'b', parentSpanId: 'sp-1' },
    ];
    expect(isParallelSpan(parallel[0], parallel)).toBe(true);
    expect(isParallelSpan(spans[0], spans)).toBe(false);
  });
});
