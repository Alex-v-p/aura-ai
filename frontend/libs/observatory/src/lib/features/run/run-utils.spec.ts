import { describe, expect, it } from 'vitest';
import { GOOD_RUN_ID, RUN_ID, manifest, runDetail, runInspection, runSummary, runTrace } from './run.fixtures';
import { isNotFoundMessage, pickGoodRun } from './run-context';
import { continuationCountLabel, formatContinuationRange, logEventValue, logLevelWord, logPartialNote, phaseLimitLabel, preciseClock, recordedLabel, spanAriaLabel } from './run-details.utils';
import { compareLink, partOfAuraLabel, runSubtitle } from './run-page.utils';
import { canDisclose, captureStateDescription, deleteSummary, evidenceMetaLine, exactSizeTitle, notPreviewableText, showingLabel, stepCategoryWord, stepLineageWord } from './run-steps.utils';

describe('run page helpers', () => {
  it('picks a recent good run with the same model and part of Aura', () => {
    const run = { model: 'qwen3:8b', componentIds: ['aura.chat'] };
    const older = runSummary({ runId: 'older', startedAt: '2026-11-26T08:00:00.000Z' });
    const otherModel = runSummary({ runId: 'other-model', model: 'gpt-5', startedAt: '2026-11-26T10:00:00.000Z' });
    const failed = runSummary({ runId: 'failed', status: 'failed', startedAt: '2026-11-26T10:30:00.000Z' });
    expect(pickGoodRun(RUN_ID, run, [older, otherModel, failed, runSummary()])?.runId).toBe(GOOD_RUN_ID);
    expect(pickGoodRun(RUN_ID, run, [otherModel])).toBeNull();
    expect(pickGoodRun(RUN_ID, run, [runSummary({ runId: RUN_ID })])).toBeNull();
    expect(pickGoodRun(RUN_ID, null, [older, runSummary()])?.runId).toBe(GOOD_RUN_ID);
  });

  it('links Compare to /more/compare with both runs, or only this run when no good run exists', () => {
    expect(compareLink(RUN_ID, runSummary())).toMatchObject({ path: '/more/compare', queryParams: { left: RUN_ID, right: GOOD_RUN_ID }, label: 'Compare with a good run' });
    expect(compareLink(RUN_ID, null)).toMatchObject({ queryParams: { left: RUN_ID }, label: 'Compare runs' });
  });

  it('recognises a missing run and words the header', () => {
    expect(isNotFoundMessage('Observatory request failed (404)')).toBe(true);
    expect(isNotFoundMessage('Observatory request failed (500)')).toBe(false);
    expect(isNotFoundMessage(null)).toBe(false);
    const now = Date.parse('2026-11-26T12:00:00.000Z');
    expect(runSubtitle(runDetail(), now)).toMatch(/^Started .+ · took 30\.6 s$/);
    expect(runSubtitle(runDetail({ status: 'running', durationMs: null, startedAt: '2026-11-26T11:54:00.000Z' }), now)).toMatch(/6m 00s so far$/);
    expect(partOfAuraLabel(['aura.chat', 'aura.memory_search'])).toBe('Chat, Memory search');
    expect(partOfAuraLabel([])).toBe('Not recorded');
  });

  it('words steps and captured content for the Steps tab', () => {
    const steps = runInspection().steps;
    expect(stepCategoryWord('retrieval')).toBe('Search');
    expect(stepLineageWord(steps[4], steps)).toBe('inside: Writing the answer');
    expect(stepLineageWord(steps[0], steps)).toBe('inside: the run');
    expect(stepLineageWord({ parentStepId: 'gone', parentSpanId: null }, steps)).toBe('inside: a step that was not loaded');
    const pdf = manifest({ mediaClassification: 'document', mediaType: 'application/pdf', byteCount: 482_113 });
    expect(notPreviewableText(pdf)).toBe('Kept as a PDF, 471 KB. There is no preview for this type of file.');
    expect(exactSizeTitle(pdf)).toBe('application/pdf · 482,113 bytes');
    expect(evidenceMetaLine(manifest())).toBe('text · 1.2 KB');
    expect(evidenceMetaLine(manifest({ captureState: 'excluded' }))).toBe('text');
    expect(captureStateDescription(manifest({ captureState: 'excluded', reason: null }))).toBe('Not kept: the capture rules leave this out.');
    expect(captureStateDescription(manifest({ captureState: 'dropped', reason: 'transport_failure' }))).toBe('Lost before it was stored: it got lost on the way.');
    expect(captureStateDescription(manifest({ captureState: 'deleted' }))).toBe('Deleted by you. Nothing can be loaded.');
    expect(canDisclose(manifest())).toBe(true);
    expect(canDisclose(manifest({ captureState: 'partial' }))).toBe(false);
    expect(showingLabel(8, 12, 'steps')).toBe('Showing 8 of 12 steps');
  });

  it('says exactly what deleting captured content removes', () => {
    const summary = deleteSummary(runInspection().steps.flatMap((step) => step.evidence));
    expect(summary.keptCount).toBe(3);
    expect(summary.sentence).toBe('Aura kept the exact text and files used in this run: file passages used, attached file and prompt text (3 kept items). Deleting removes them for good. You can\'t undo this.');
    expect(deleteSummary([]).keptCount).toBe(0);
  });

  it('words the Details tab', () => {
    expect(recordedLabel({ detail: runDetail(), trace: runTrace(), inspection: runInspection() })).toBe('6 records, 1 partly recorded');
    expect(recordedLabel({ detail: null, trace: null, inspection: null })).toBe('Nothing recorded');
    expect(logLevelWord('warning')).toBe('Warning');
    expect(logEventValue({ measurement: { name: 'duration_ms', value: 29_500, unit: 'milliseconds' }, outcome: 'failed' })).toBe('duration ms 29.5 s · failed');
    expect(logPartialNote(200, 1204)).toBe('Showing the first 200 of 1,204 events.');
    expect(continuationCountLabel({ count: 3, startedAt: null, endedAt: null, outcomes: [], partial: false })).toBe('3 records');
    expect(continuationCountLabel({ count: 3, startedAt: null, endedAt: null, outcomes: [], partial: true })).toBe('3+ loaded records');
    expect(formatContinuationRange({ count: 0, startedAt: null, endedAt: null, outcomes: [], partial: false })).toBe('Time range unavailable');
    expect(formatContinuationRange({ count: 2, startedAt: '2026-11-26T10:42:38.000Z', endedAt: '2026-11-26T10:42:41.000Z', outcomes: [], partial: false })).toMatch(/ to /);
    expect(phaseLimitLabel(12, 12)).toBe('12 records · all records shown');
    expect(phaseLimitLabel(48, 20)).toBe('48 records · 20 of 48 shown');
    expect(preciseClock('nope')).toBe('time unknown');
    expect(preciseClock('2026-11-26T10:42:07.031Z')).toMatch(/^\d{2}:\d{2}:\d{2}\.031$/);
    expect(spanAriaLabel(runTrace().spans[1], runDetail().startedAt)).toBe('model.generate; level 2; parent sp-1; starts +1.07 s; 29500 milliseconds; failed');
  });
});
