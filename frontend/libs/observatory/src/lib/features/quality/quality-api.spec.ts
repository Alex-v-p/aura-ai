import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { parseQualityRollup, QualityApi, QualityNotFoundError } from './quality-api';
import { FULL_LIMITS, loadQualityChange } from './quality-change';
import { aDecision, aGotWorse, aResult, aRollup, aScore, caseId, fakeGateway, page, QIDS } from './quality-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function api(handlers: Parameters<typeof fakeGateway>[0]) {
  const fake = fakeGateway(handlers);
  TestBed.configureTestingModule({ providers: [{ provide: OBSERVATORY_GATEWAY, useValue: fake.gateway }] });
  return { api: TestBed.inject(QualityApi), calls: fake.calls };
}

describe('QualityApi', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('checks the rollup shape', () => {
    expect(parseQualityRollup(aRollup())).not.toBeNull();
    expect(parseQualityRollup({ ...aRollup(), series: [{}] })).toBeNull();
    expect(parseQualityRollup(null)).toBeNull();
  });

  it('asks for the rollup window and rejects a malformed answer', async () => {
    const { api: quality, calls } = api({ getQualityRollup: () => aRollup() });
    await quality.rollup('week');
    expect(calls[0].input).toMatchObject({ query: { bucket: 'week' } });
    TestBed.resetTestingModule();
    const broken = api({ getQualityRollup: () => ({ nope: true }) });
    await expect(broken.api.rollup('day')).rejects.toThrow('malformed');
  });

  it('finds the full decision through the filtered regression list, following the cursor', async () => {
    const { api: quality, calls } = api({
      listRegressions: (input) => (input.query['cursor'] ? page([aDecision()]) : page([aDecision({ regressionId: QIDS.baseline })], 'next')),
    });
    const decision = await quality.regression(aGotWorse());
    expect(decision?.regressionId).toBe(QIDS.regression);
    expect(calls.map((call) => call.input)).toMatchObject([
      { query: { experiment_id: QIDS.experiment, baseline_id: QIDS.baseline, page_size: 50 } },
      { query: { cursor: 'next' } },
    ]);
  });

  it('turns a 404 check run into QualityNotFoundError', async () => {
    const { api: quality } = api({});
    await expect(quality.result(QIDS.result)).rejects.toBeInstanceOf(QualityNotFoundError);
  });

  it('loads every score page up to the bound and marks the cut', async () => {
    let calls = 0;
    const { api: quality } = api({ listEvaluationScores: () => { calls += 1; return page([aScore()], 'more'); } });
    const all = await quality.allScores([QIDS.result], undefined, 2);
    expect(calls).toBe(2);
    expect(all.scores).toHaveLength(2);
    expect(all.partial).toBe(true);
  });

  it('builds the change: decision, cause, changed questions and the Problems run', async () => {
    const { api: quality } = api({
      listRegressions: () => page([aDecision()]),
      getRegressionAttribution: () => ({ availability: 'available', candidates: [{ rank: 1, bindingKind: 'model', componentId: null, beforeRevision: 'gpt-5', afterRevision: 'qwen3:8b', affectedCohortIds: [], unaffectedCohortIds: [], evidence: [] }] }),
      listEvaluationScores: (input) => page(input.path['result_id'] === QIDS.baselineResult
        ? [aScore({ caseId: caseId(1), outcome: 'pass', resultId: QIDS.baselineResult })]
        : [aScore({ caseId: caseId(1), outcome: 'fail', value: 0 })]),
      getEvaluationResult: () => aResult(),
    });
    const change = await loadQualityChange(quality, aGotWorse(), new AbortController().signal, FULL_LIMITS);
    expect(change.cause).toBe('The AI model used for these questions changed.');
    expect(change.questions?.map((question) => question.kind)).toEqual(['newly_failing']);
    expect(change.runId).toBe('run-4711');
    expect(change.partial).toBe(false);
  });

  it('returns an empty change when the decision is not listed', async () => {
    const { api: quality } = api({ listRegressions: () => page([]) });
    const change = await loadQualityChange(quality, aGotWorse(), new AbortController().signal, FULL_LIMITS);
    expect(change).toMatchObject({ decision: null, questions: null, cause: null });
  });
});
