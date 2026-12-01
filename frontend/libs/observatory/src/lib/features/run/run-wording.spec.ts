import { describe, expect, it } from 'vitest';
import { runDetail, runInspection, runLog } from './run.fixtures';
import {
  captureStateWord,
  evidenceKindLabel,
  formatBytes,
  manifestCountLabel,
  offsetLabel,
  phaseDefinition,
  reasonWords,
  runHeadline,
  runStatusTone,
  runStatusWord,
  runStory,
  stepStateTone,
  stepStateWord,
} from './run-wording';

describe('run wording', () => {
  it('names every status in words with a matching tone', () => {
    expect(runStatusWord('failed')).toBe('Failed');
    expect(runStatusWord('queued')).toBe('Waiting to start');
    expect(runStatusWord('something-new')).toBe('Unknown');
    expect(runStatusTone('failed')).toBe('danger');
    expect(runStatusTone('succeeded')).toBe('success');
    expect(runStatusTone('running')).toBe('info');
  });

  it('builds the headline from the failure summary', () => {
    expect(runHeadline(runDetail(), runLog().failure)).toBe('Run failed: the model took too long to reply');
    expect(runHeadline(runDetail(), null)).toBe('This run failed');
    expect(runHeadline(runDetail({ status: 'succeeded', durationMs: 8_800 }), null)).toBe('Run finished in 8.80 s');
    expect(runHeadline(runDetail({ status: 'cancelled' }), null)).toBe('This run was cancelled');
  });

  it('tells a plain story per status, honest about the missing error message', () => {
    const failed = runStory({ run: runDetail(), failure: runLog().failure, failedStage: 'Writing the answer', inspection: runInspection() });
    expect(failed[0]).toBe('The model took too long to reply.');
    expect(failed[1]).toBe('It went wrong while writing the answer, after 29.5 s of 30.6 s.');
    expect(failed).toContain('The exact error message is not recorded yet, only the kind of error.');
    expect(failed.at(-1)).toBe("Finished, but some steps weren't fully recorded.");
    expect(runStory({ run: runDetail({ status: 'succeeded', durationMs: 8_800 }), failure: null, failedStage: null, inspection: null })).toEqual(['Nothing went wrong. It took 8.80 s.']);
    expect(runStory({ run: runDetail({ status: 'running', partial: true }), failure: null, failedStage: null, inspection: null })[0]).toMatch(/Still running/);
  });

  it('uses words for step states, never colour alone', () => {
    expect(stepStateWord('succeeded')).toBe('done');
    expect(stepStateWord('succeeded', true)).toBe('partly recorded');
    expect(stepStateWord('unavailable')).toBe('not recorded');
    expect(stepStateTone('failed')).toBe('danger');
    expect(stepStateTone('succeeded', true)).toBe('warning');
  });

  it('turns reason codes and evidence kinds into plain words', () => {
    expect(reasonWords(['payload_limit_exceeded', 'payload_limit_exceeded', 'late_delivery'])).toBe('it was too large to keep, it arrived late');
    expect(reasonWords([])).toBe('only part of it was recorded');
    expect(evidenceKindLabel('document_chunk')).toBe('File passages used');
    expect(evidenceKindLabel('brand_new_kind')).toBe('brand new kind');
    expect(captureStateWord('excluded')).toBe('Not kept (capture rules)');
    expect(phaseDefinition('generation').label).toBe('Writing the answer');
  });

  it('formats sizes, offsets and manifest counts', () => {
    expect(formatBytes(482_113)).toBe('471 KB');
    expect(formatBytes(1228)).toBe('1.2 KB');
    expect(formatBytes(640)).toBe('640 bytes');
    expect(formatBytes(null)).toBe('Unknown size');
    expect(offsetLabel('2026-11-26T10:42:07.350Z', '2026-11-26T10:42:07.000Z')).toBe('+350 ms');
    expect(offsetLabel('nope', '2026-11-26T10:42:07.000Z')).toBe('time unknown');
    expect(manifestCountLabel([{ captureState: 'captured' }, { captureState: 'excluded' }, { captureState: 'captured' }])).toBe('3 (2 kept, 1 not kept)');
    expect(manifestCountLabel([])).toBe('None');
  });
});
