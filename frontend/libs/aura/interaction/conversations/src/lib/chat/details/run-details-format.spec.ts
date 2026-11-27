import { describe, expect, it } from 'vitest';
import type { ToolStatusData } from '@aura/aura-api-client';
import {
  formatDuration, formatWhen, friendlyToolName, lastAnswerSummary, runTimingLine, runWhatHappened, safeErrorCode, sortRunsNewestFirst, toolActivityRows,
} from './run-details-format';
import { run } from './details-test-store';

const tool = (callId: string, status: ToolStatusData['status'], extra: Partial<ToolStatusData> = {}): ToolStatusData => ({ callId, toolId: 'memory.search', toolVersion: 1, status, ...extra });

describe('run details format', () => {
  it('formats durations in plain units', () => {
    expect(formatDuration(14_200)).toBe('14 s');
    expect(formatDuration(125_000)).toBe('2 min 5 s');
    expect(formatDuration(120_000)).toBe('2 min');
    expect(formatDuration(3_780_000)).toBe('1 h 3 min');
    expect(formatDuration(-5)).toBe('0 s');
  });

  it('names today and yesterday', () => {
    const now = new Date(2026, 10, 26, 12, 0).getTime();
    expect(formatWhen(new Date(2026, 10, 26, 10, 21).toISOString(), now)).toBe('Today 10:21');
    expect(formatWhen(new Date(2026, 10, 25, 21, 40).toISOString(), now)).toBe('Yesterday 21:40');
    expect(formatWhen(new Date(2026, 9, 12, 9, 5).toISOString(), now)).toBe('12 Oct 09:05');
    expect(formatWhen(null, now)).toBe('');
  });

  it('says how long an answer took, is taking, or ran before failing', () => {
    const now = Date.parse('2026-11-26T10:12:06Z');
    expect(runTimingLine(run({ id: 'a' }), now)).toMatch(/ · took 14 s$/);
    expect(runTimingLine(run({ id: 'b', status: 'running', finishedAt: null }), now)).toMatch(/ · 6 s so far$/);
    expect(runTimingLine(run({ id: 'c', status: 'failed', finishedAt: '2026-11-26T10:13:00Z' }), now)).toMatch(/ · after 1 min$/);
    expect(lastAnswerSummary(run({ id: 'a' }), now)).toBe('Finished in 14 s');
    expect(lastAnswerSummary(run({ id: 'c', status: 'failed', finishedAt: '2026-11-26T10:13:00Z' }), now)).toBe('Failed after 1 min');
    expect(lastAnswerSummary(run({ id: 'b', status: 'running', finishedAt: null }), now)).toBe('Answering now, 6 s so far');
  });

  it('explains failures without showing server text', () => {
    const failed = run({ id: 'f', status: 'failed', error: { code: 'MODEL_TIMEOUT', message: '<script>secret</script>', retryable: true, traceId: 'x' } });
    expect(runWhatHappened(failed)).toBe('The model took too long to answer.');
    expect(runWhatHappened(run({ id: 'g', status: 'failed', error: { code: 'weird code!', message: 'internal', retryable: false, traceId: '' } }))).toBe("Aura couldn't finish this answer.");
    expect(safeErrorCode(failed)).toBe('MODEL_TIMEOUT');
    expect(safeErrorCode(run({ id: 'g', error: { code: 'bad code', message: '', retryable: false, traceId: '' } }))).toBeNull();
    expect(runWhatHappened(run({ id: 'h' }))).toBeNull();
  });

  it('shows each tool call once with its latest state', () => {
    const rows = toolActivityRows([tool('1', 'pending'), tool('1', 'executing'), tool('2', 'executing', { toolId: 'web.page_reader' }), tool('1', 'completed', { resultCount: 3 })]);
    expect(rows.map((row) => [row.name, row.status, row.detail])).toEqual([
      ['Memory search', 'Done', '3 results'],
      ['Web page reader', 'Running', null],
    ]);
    expect(toolActivityRows([tool('3', 'failed', { errorClass: 'timeout', errorCode: 'X' })])[0].detail).toBe('took too long');
    expect(friendlyToolName('documentSearch')).toBe('Document search');
  });

  it('sorts runs newest first', () => {
    const sorted = sortRunsNewestFirst([run({ id: 'old', createdAt: '2026-11-25T10:00:00Z' }), run({ id: 'new', createdAt: '2026-11-26T10:00:00Z' })]);
    expect(sorted.map((item) => item.id)).toEqual(['new', 'old']);
  });
});
