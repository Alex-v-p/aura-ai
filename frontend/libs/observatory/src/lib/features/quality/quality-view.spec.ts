import { describe, expect, it } from 'vitest';
import { checkRunGroups, checkSetOptions, dayLabel, setupChangeRows } from './check-history-view';
import { madeOf, resultHeading, resultSummary, scoreRows } from './check-result-view';
import { attributionCause } from './quality-change';
import { aGotWorse, aHistoryEntry, aResult, aRollup, aScore, aSeries, aSuite, caseId, QIDS } from './quality-fixtures';
import { changedQuestions, gotWorseRow, latestCheckRows, newlyFailingCount, overallTrend, qualityQuery, questionNumbers, scoreCard } from './quality-view';

describe('rollup view models (OBS-Q-01)', () => {
  it('sums every check set per bucket, oldest first, counting pass and fail only', () => {
    const a = aSeries([0.9, 0.8]);
    const b = aSeries([1, null], { suiteId: 'other' });
    const trend = overallTrend([b, a]);
    expect(trend.map((point) => point.passed)).toEqual([190, 80]);
    expect(trend[0].passRate).toBeCloseTo(0.95);
    expect(trend[1].passRate).toBeCloseTo(0.8);
  });

  it('builds the score card from the latest bucket and compares with the one before', () => {
    const rollup = aRollup();
    const card = scoreCard(rollup, overallTrend(rollup.series), 'day');
    expect(card.value).toBe('92%');
    expect(card.comparison).toBe('was 94% on 20 Nov · Slightly worse');
    expect(card.counts).toBe('92 of 100 test questions passed');
    expect(card.tone).toBe('warning');
    const empty = scoreCard(aRollup({ series: [], overall: { passRate: null, passed: 0, failed: 0, inconclusive: 0 } }), [], 'week');
    expect(empty.value).toBe('—');
    expect(empty.comparison).toBeNull();
  });

  it('asks for 30 days by day and 13 weeks by week', () => {
    const now = Date.parse('2026-11-26T00:00:00Z');
    expect(qualityQuery('day', now).from).toBe('2026-10-27T00:00:00.000Z');
    expect(qualityQuery('week', now)).toMatchObject({ bucket: 'week', from: '2026-08-27T00:00:00.000Z' });
  });

  it('turns a Got worse entry into a row with before and after', () => {
    const row = gotWorseRow(aGotWorse({ regressedMetricCount: 2 }));
    expect(row).toMatchObject({ title: 'Right tool used', meta: '2 measures got worse', before: '88%', after: '81%' });
    expect(gotWorseRow(aGotWorse({ worst: null, regressedMetricCount: 0, modelId: null })).title).toBe('A check');
  });

  it('builds Latest checks rows linked to the newest check run of each set', () => {
    const older = aResult({ resultId: '00000000-0000-4000-8000-000000000001', completedAt: '2026-11-20T06:00:00.000Z' });
    const rows = latestCheckRows([aSeries([0.88, 0.81])], [aSuite()], [older, aResult()]);
    expect(rows[0]).toMatchObject({ name: 'Using tools', passed: '81 / 100', passRate: '81%', result: 'Worse', resultTone: 'danger', change: '\u22127 pts', latestResultId: QIDS.result, showModel: false });
    expect(rows[0].lastRun).toMatch(/^(\d\d:\d\d|26 Nov, \d\d:\d\d)$/);
    const twoModels = latestCheckRows([aSeries([0.9]), aSeries([0.8], { modelId: 'gpt-5' })], [aSuite()], []);
    expect(twoModels.map((row) => [row.showModel, row.lastRun])).toEqual([[true, '19 Nov'], [true, '19 Nov']]);
  });
});

describe('changed questions (OBS-Q-02/03)', () => {
  const before = [
    aScore({ caseId: caseId(1), outcome: 'pass', value: 1, resultId: QIDS.baselineResult }),
    aScore({ caseId: caseId(2), outcome: 'pass', value: 1, resultId: QIDS.baselineResult }),
    aScore({ caseId: caseId(3), outcome: 'fail', value: 0, resultId: QIDS.baselineResult }),
  ];
  const now = [
    aScore({ caseId: caseId(1), outcome: 'pass', value: 1 }),
    aScore({ caseId: caseId(3), outcome: 'pass', value: 1 }),
    aScore({ caseId: caseId(2), outcome: 'fail', value: 0 }),
    aScore({ caseId: caseId(4), outcome: 'fail', value: 0 }),
    aScore({ caseId: caseId(5), outcome: 'pass', value: 1 }),
  ];

  it('lists newly failing first, then newly passing, and skips unchanged or new passes', () => {
    const rows = changedQuestions(before, now);
    expect(rows.map((row) => [row.caseId, row.kind])).toEqual([
      [caseId(2), 'newly_failing'],
      [caseId(4), 'newly_failing'],
      [caseId(3), 'newly_passing'],
    ]);
    expect(rows[0]).toMatchObject({ before: 'pass', now: 'fail', beforeResultId: QIDS.baselineResult, resultId: QIDS.result, measure: 'Right tool used' });
    expect(rows[1].before).toBeNull();
    expect(newlyFailingCount(rows)).toBe(2);
  });

  it('numbers questions by first appearance', () => {
    const numbers = questionNumbers(now);
    expect(numbers.get(caseId(1))).toBe(1);
    expect(numbers.get(caseId(2))).toBe(3);
  });

  it('turns the best attribution candidate into a sentence', () => {
    expect(attributionCause(null)).toBeNull();
    const attribution = { availability: 'available', candidates: [
      { rank: 2, bindingKind: 'prompt', componentId: null },
      { rank: 1, bindingKind: 'model', componentId: null },
    ] } as never;
    expect(attributionCause(attribution)).toBe('The AI model used for these questions changed.');
    expect(attributionCause({ availability: 'insufficient_evidence', candidates: [] } as never)).toBeNull();
  });
});

describe('check history view (OBS-Q-04)', () => {
  const now = Date.parse('2026-11-26T12:00:00');

  it('groups runs by local day, newest first, and filters by check set', () => {
    const results = [
      aResult({ resultId: '00000000-0000-4000-8000-000000000001', completedAt: new Date('2026-11-25T06:00:00').toISOString(), status: 'failed' }),
      aResult({ completedAt: new Date('2026-11-26T06:00:00').toISOString(), partialEvidence: true }),
      aResult({ resultId: '00000000-0000-4000-8000-000000000002', completedAt: new Date('2026-11-20T06:00:00').toISOString(), provenance: { ...aResult().provenance, suite: { resourceId: 'f0000000-0000-4000-8000-000000000000', resourceVersion: '1.0.0' } } }),
    ];
    const groups = checkRunGroups(results, [aSuite()], null, now);
    expect(groups.map((group) => group.label)).toEqual(['Today', 'Yesterday', dayLabel(new Date('2026-11-20T06:00:00').toISOString(), now)]);
    expect(groups[0].rows[0]).toMatchObject({ name: 'Using tools', status: 'Finished', scores: '3 scores', partial: true });
    expect(groups[1].rows[0]).toMatchObject({ status: "Didn't finish", statusTone: 'danger' });
    expect(checkRunGroups(results, [aSuite()], QIDS.suite, now).flatMap((group) => group.rows)).toHaveLength(2);
    expect(checkSetOptions(results, [aSuite()]).map((option) => option.label)).toEqual(['Check set f0000000', 'Using tools']);
  });

  it('describes setup changes in plain words with the raw values kept', () => {
    const rows = setupChangeRows([aHistoryEntry(), aHistoryEntry({ historyId: 'x', resourceType: 'qualification', resourceId: 'b4d0e2aa-1111-4111-8111-111111111111', change: 'revoked', resourceVersion: null, occurredAt: '2026-11-25T10:00:00.000Z' })], [aSuite()]);
    expect(rows[0]).toMatchObject({ title: 'Judge qualification: b4d0e2aa', change: 'Revoked', changeTone: 'warning' });
    expect(rows[1]).toMatchObject({ title: 'Check suite: Using tools 1.4.0', change: 'Created', changeTone: 'success' });
    expect(rows[1].raw).toContain(`suite ${QIDS.suite} 1.4.0 · created · state active`);
  });
});

describe('check run results view (OBS-Q-05)', () => {
  it('heads the page with the set, time, duration and judge', () => {
    const heading = resultHeading(aResult(), [aSuite()]);
    expect(heading.title).toMatch(/^Using tools · Thu 26 Nov, \d\d:\d\d$/);
    expect(heading.description).toBe('Finished in 4m 00s · marked by Rule-based judge 1.2.0');
    expect(resultHeading(aResult({ status: 'failed' })).description).toMatch(/^Didn't finish/);
  });

  it('summarises scores and builds plain table rows', () => {
    const scores = [
      aScore({ caseId: caseId(1), outcome: 'pass' }),
      aScore({ caseId: caseId(2), outcome: 'fail', value: 0 }),
      aScore({ caseId: caseId(3), outcome: null, value: null, scoreDisposition: 'advisory_only', metric: 'answer_quality' }),
    ];
    expect(resultSummary(scores)).toMatchObject({ passRate: '50%', passNote: '1 of 2 passed · 1 not sure', questions: 3, scoresNote: '3 scores · 1 per question' });
    const rows = scoreRows(scores);
    expect(rows[2]).toMatchObject({ question: 'Question 3', measure: 'Answer quality', value: 'No result', result: 'Not sure', countedAs: 'Advice only', metric: 'answer_quality' });
    expect(resultSummary([]).passRate).toBe('—');
  });

  it('keeps the raw run details for How this run was made', () => {
    const rows = madeOf(aResult(), [aScore()]);
    const byLabel = Object.fromEntries(rows.map((row) => [row.label, row.value]));
    expect(byLabel['Model']).toBe('qwen3:8b · 1.0.0 · cccc…cccc');
    expect(byLabel['Seed']).toBe('4127 · fixed clock');
    expect(byLabel['Measure keys']).toBe('tool_call_match');
    expect(byLabel['Raw values']).toBe('status completed · partialEvidence false · reproducible true');
  });
});
