import type { FailedRun, RunSummary } from '@aura/observatory-api-client';
import { describe, expect, it } from 'vitest';
import {
  AURA_PARTS, failedWindow, groupFailedRuns, hasMissingDetails, isSlowRun, localDateTimeToUtc, missingDetailsReason, partOfComponent, partOfRun,
  periodCount, periodPhrase, pickDatesDraftFor, rangeLabel, runTitle, runningForLabel, slowBarPercent, slowRuns, startedLabel, validatePickDates,
  widerPreset,
} from './problems-view';

const NOW = new Date(2026, 10, 26, 15, 0, 0).getTime();

function failed(runId: string, errorClass: string | null, failedAt: string, extra: Partial<FailedRun> = {}): FailedRun {
  return {
    runId, failedAt, startedAt: failedAt, durationMs: 30_600, model: 'qwen3:8b', traceId: 'trace', errorClass,
    errorSummary: errorClass === 'model_timeout' ? 'The model took too long to reply' : 'A tool stopped working',
    componentId: 'aura.runtime.model_inference', operation: 'generate', ...extra,
  };
}

function run(runId: string, durationMs: number | null, extra: Partial<RunSummary> = {}): RunSummary {
  return {
    runId, status: 'succeeded', startedAt: new Date(NOW - 3_600_000).toISOString(), finishedAt: null, durationMs, model: 'qwen3:8b',
    deploymentId: 'dep-1', componentIds: ['aura.runtime.model_inference', 'aura.interaction.conversation_persistence'], traceId: 'trace', ...extra,
  };
}

describe('parts of Aura', () => {
  it('names the part of a run by its most specific component', () => {
    expect(partOfRun(['aura.runtime.model_inference', 'aura.knowledge.memory_retrieval']).label).toBe('Chat answers');
    expect(partOfRun(['aura.runtime.model_inference', 'aura.research.coordinator']).label).toBe('Research');
    expect(partOfRun(['aura.automation.workflow_state', 'aura.runtime.model_inference']).label).toBe('Workflows');
    expect(partOfRun(['aura.execution.briefing_admission']).label).toBe('Briefings');
    expect(partOfRun(['aura.knowledge.document_processing']).label).toBe('File reading');
    expect(partOfRun(['aura.knowledge.memory_extraction']).label).toBe('Memory');
    expect(partOfRun([]).label).toBe('Other background work');
  });

  it('maps single components and builds plain titles', () => {
    expect(partOfComponent('aura.research.static_fetch')).toBe('research');
    expect(partOfComponent('aura.knowledge.document_retrieval')).toBe('chat');
    expect(runTitle(AURA_PARTS.chat, 'failed')).toBe('Chat answer failed');
    expect(runTitle(AURA_PARTS.briefings, 'succeeded')).toBe('Briefing');
  });
});

describe('times and details', () => {
  it('labels started times and running runs', () => {
    expect(startedLabel(new Date(2026, 10, 26, 14, 5).toISOString(), NOW)).toBe('Today 14:05');
    expect(startedLabel(new Date(2026, 10, 24, 9, 15).toISOString(), NOW)).toBe('24 Nov, 09:15');
    expect(runningForLabel(new Date(NOW - 6 * 60_000).toISOString(), NOW)).toBe('6 min so far');
  });

  it('keeps the limited projection cue for runs without a model or step tree', () => {
    expect(hasMissingDetails({ model: null, traceId: 't' })).toBe(true);
    expect(hasMissingDetails({ model: 'm', traceId: 't' })).toBe(false);
    expect(missingDetailsReason({ model: 'm', traceId: null })).toContain('step tree');
    expect(missingDetailsReason({ model: null, traceId: null })).toContain('model and the step tree');
  });
});

describe('period wording', () => {
  it('names the period in plain words', () => {
    const from = new Date(2026, 10, 18).toISOString();
    const to = new Date(2026, 10, 25).toISOString();
    expect(periodPhrase({ preset: 'today', from, to })).toBe('today');
    expect(periodPhrase({ preset: '7d', from, to })).toBe('in the last 7 days');
    expect(periodPhrase({ preset: 'custom', from, to })).toBe('between 18 Nov and 24 Nov');
    expect(rangeLabel(from, to)).toBe('18 Nov – 24 Nov');
    expect(periodCount(2, { preset: 'today', from, to })).toBe('2 today');
    expect(widerPreset('today')?.label).toBe('Show last 7 days');
    expect(widerPreset('30d')).toBeNull();
  });
});

describe('Failed', () => {
  it('clamps windows longer than 7 days to their last 7 days', () => {
    const to = '2026-11-26T15:00:00.000Z';
    expect(failedWindow({ from: '2026-11-20T00:00:00.000Z', to })).toEqual({ from: '2026-11-20T00:00:00.000Z', to, clamped: false });
    expect(failedWindow({ from: '2026-10-27T15:00:00.000Z', to })).toEqual({ from: '2026-11-19T15:00:00.000Z', to, clamped: true });
  });

  it('groups by kind of error, biggest group first, newest run first', () => {
    const groups = groupFailedRuns([
      failed('a', 'tool_error', '2026-11-26T08:03:00Z', { componentId: 'aura.research.static_fetch', model: null }),
      failed('b', 'model_timeout', '2026-11-26T09:15:00Z'),
      failed('c', 'model_timeout', '2026-11-26T10:42:00Z'),
    ], NOW);
    expect(groups.map((group) => [group.title, group.count])).toEqual([['The model took too long to reply', 2], ['A tool stopped working', 1]]);
    expect(groups[0].rows.map((row) => row.runId)).toEqual(['c', 'b']);
    expect(groups[0].icon).toBe('clock');
    expect(groups[1].rows[0].title).toBe('Research failed');
    expect(groups[1].rows[0].meta).toContain('Research');
  });

  it('puts runs without an error kind in one group', () => {
    const groups = groupFailedRuns([failed('a', null, '2026-11-26T08:03:00Z'), failed('b', null, '2026-11-26T08:04:00Z')], NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('unknown');
  });
});

describe('Slow', () => {
  it('counts finished answers over 20 s, not research, workflows or failures', () => {
    expect(isSlowRun(run('a', 21_000))).toBe(true);
    expect(isSlowRun(run('b', 20_000))).toBe(false);
    expect(isSlowRun(run('c', 40_000, { status: 'failed' }))).toBe(false);
    expect(isSlowRun(run('d', 40_000, { componentIds: ['aura.research.coordinator'] }))).toBe(false);
    expect(isSlowRun(run('e', 40_000, { componentIds: ['aura.automation.workflow_state'] }))).toBe(false);
    expect(isSlowRun(run('f', null))).toBe(false);
  });

  it('sorts slowest first and drops duplicates', () => {
    expect(slowRuns([run('a', 21_300), run('b', 27_800), run('a', 21_300), run('c', 24_000)]).map((item) => item.runId)).toEqual(['b', 'c', 'a']);
  });

  it('scales bars to 30 s', () => {
    expect(slowBarPercent(27_800)).toBe(93);
    expect(slowBarPercent(45_000)).toBe(100);
    expect(slowBarPercent(null)).toBe(0);
  });
});

describe('Pick dates', () => {
  it('reads the fields in local time and includes the whole last minute', () => {
    const result = validatePickDates({ fromDate: '2026-11-18', fromTime: '00:00', toDate: '2026-11-24', toTime: '23:59' });
    expect(result).toEqual({ ok: true, from: new Date(2026, 10, 18).toISOString(), to: new Date(2026, 10, 25).toISOString() });
  });

  it('says plainly when To is before From', () => {
    expect(validatePickDates({ fromDate: '2026-11-24', fromTime: '00:00', toDate: '2026-11-18', toTime: '23:59' }))
      .toEqual({ ok: false, field: 'to', message: '"To" must be after "From".' });
    expect(validatePickDates({ fromDate: '', fromTime: '00:00', toDate: '2026-11-18', toTime: '23:59' })).toMatchObject({ ok: false, field: 'from' });
  });

  it('rejects impossible dates and fills the dialog from the current period', () => {
    expect(localDateTimeToUtc('2026-02-31', '10:00')).toBeNull();
    const draft = pickDatesDraftFor({ from: new Date(2026, 10, 18).toISOString(), to: new Date(2026, 10, 25).toISOString() });
    expect(draft).toEqual({ fromDate: '2026-11-18', fromTime: '00:00', toDate: '2026-11-24', toTime: '23:59' });
  });
});
