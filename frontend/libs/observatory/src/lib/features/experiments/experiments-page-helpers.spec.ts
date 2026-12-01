// Some helpers live next to their components, which need the JIT compiler to load.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import {
  baseline,
  experiment,
  page,
  regression,
  RESULT_A,
  RESULT_B,
  RESULT_C,
  result,
  suite,
  workspaceData,
} from './experiment-fixtures.spec-utils';
import { buildCandidateRequest, buildComparisonRequest, buildExperimentRequest, canCompare, comparableVariants, resultsForExperiment, resultsForSuite } from './experiment-requests';
import { hubCards, pageCount, runningJobsBadge } from './experiments-hub-summary';
import { baselineRunsLabel, candidateDraftProblems, candidateSourceLine, comparisonMeta, sortBaselines, variantBindingLine } from './experiments-page-helpers';
import { experimentDraftProblems, hasSomethingToCompare } from './new-experiment-form';
import { passMarkLabel, repeatSettingsLabel } from './promote-baseline-dialog.component';
import { attributionGap, regressionDetailHeading } from './regression-detail-view.component';
import { regressionsEndLabel, sortRegressions } from './regressions-view.component';

const data = workspaceData();
const draft = (overrides = {}) => ({
  experimentId: '2c7e0000-0000-4000-8000-000000006b88',
  experimentVersion: '1.0.0',
  suite: suite(),
  cohortId: 'tools-core',
  caseIds: ['c1'],
  variants: [{ variantId: 'current-gpt5', sourceResultId: RESULT_C }, { variantId: 'try-qwen3', sourceResultId: RESULT_A }],
  ...overrides,
});

describe('experiment selection rules (moved from the old workspace)', () => {
  it('only offers finished, metadata-only results of the suite', () => {
    const failed = { ...result('ffff0000-0000-4000-8000-000000000001', 'gpt-5', '41'), status: 'failed' } as never;
    const withFailed = { ...data, results: page([...(data.results?.items ?? []), failed]) };
    expect(resultsForSuite(withFailed, suite()).map((item) => item.resultId)).toEqual([RESULT_A, RESULT_B, RESULT_C]);
  });

  it("matches a declared version's runs by every binding", () => {
    expect(resultsForExperiment(data, experiment(), 'try-qwen3').map((item) => item.resultId)).toEqual([RESULT_A, RESULT_B]);
    expect(resultsForExperiment(data, experiment(), 'current-gpt5').map((item) => item.resultId)).toEqual([RESULT_C]);
  });

  it('builds the experiment request with bindings copied from the picked runs', () => {
    const request = buildExperimentRequest(data, draft());
    expect(request?.variants[1]).toMatchObject({ variantId: 'try-qwen3', deploymentRevision: '42', promptRevision: 'p-17', policyRevision: 'pol-9' });
    expect(request?.captureAuthorization.captureClassification).toBe('metadata_only');
    expect(request?.cohorts).toEqual([{ cohortId: 'tools-core', caseIds: ['c1'] }]);
  });

  it('builds a candidate with the source range and a relative mean threshold', () => {
    const request = buildCandidateRequest(data, {
      experiment: experiment(), variantId: 'try-qwen3', cohortIds: ['tools-core'], resultIds: [RESULT_A, RESULT_B],
      evaluatorKey: '5a1e0000-0000-4000-8000-00000000e001@1.2.0', metric: 'tool_call_match', thresholdValue: '0.85',
    });
    expect(request?.sourceResultFrom).toBe('2026-11-26T06:00:00Z');
    expect(request?.sourceResultTo).toBe('2026-11-26T08:15:00Z');
    expect(request?.thresholds[0]).toMatchObject({ metric: 'tool_call_match', aggregation: 'mean', comparisonMode: 'relative', thresholdValue: 0.85 });
  });

  it('compares only with a baseline in use and a different version', () => {
    const promoted = baseline('promoted');
    expect(comparableVariants(experiment(), promoted).map((item) => item.variantId)).toEqual(['try-qwen3']);
    expect(canCompare(data, { baseline: baseline('candidate'), variantId: 'try-qwen3', cohortIds: ['tools-core'], resultIds: [RESULT_A] })).toBe(false);
    expect(canCompare(data, { baseline: promoted, variantId: 'current-gpt5', cohortIds: ['tools-core'], resultIds: [RESULT_C] })).toBe(false);
    const request = buildComparisonRequest(data, { baseline: promoted, variantId: 'try-qwen3', cohortIds: ['tools-core'], resultIds: [RESULT_A] });
    expect(request?.baselineResultIds).toEqual(promoted.sourceResultIds);
    expect(request?.thresholds).toEqual(promoted.thresholds);
  });
});

describe('new experiment form rules', () => {
  it('needs something to compare', () => {
    expect(hasSomethingToCompare(data)).toBe(true);
    expect(hasSomethingToCompare(workspaceData({ empty: true }))).toBe(false);
  });

  it('accepts a complete draft and names each problem plainly', () => {
    expect(experimentDraftProblems(data, draft())).toEqual([]);
    const titles = experimentDraftProblems(data, draft({ variants: [{ variantId: 'a b', sourceResultId: RESULT_A }, { variantId: 'b', sourceResultId: RESULT_A }] })).map((item) => item.title);
    expect(titles).toContain('Version 1: use a name without spaces');
    expect(titles).toContain('Each version needs its own check run');
    const one = experimentDraftProblems(data, draft({ variants: [{ variantId: 'a', sourceResultId: RESULT_A }, { variantId: '', sourceResultId: '' }] }));
    expect(one.find((item) => item.field === 'versions')?.message).toBe('You have 1 version. Add another with a different check run.');
  });

  it('checks candidate drafts', () => {
    const base = { experiment: experiment(), variantId: 'try-qwen3', cohortIds: ['tools-core'], resultIds: [], evaluatorKey: 'x', metric: 'tool_call_match', thresholdValue: '1.5' };
    const titles = candidateDraftProblems(data, base).map((item) => item.title);
    expect(titles).toEqual(['Pick at least one check run', 'Set a pass mark between 0 and 1']);
  });
});

describe('page wording', () => {
  it('words baselines, pass marks and repeat settings', () => {
    expect(baselineRunsLabel(baseline('candidate'))).toMatch(/^Check runs from .+ to .+ · 1 run$/);
    expect(sortBaselines([baseline('promoted'), baseline('candidate')]).map((item) => item.state)).toEqual(['candidate', 'promoted']);
    expect(passMarkLabel(baseline('candidate').thresholds[0])).toBe('Right tool used at least 0.85 (compared with the baseline), averaged, at least 1 question; missing results count as not sure');
    expect(repeatSettingsLabel(baseline('candidate'))).toBe('measure tool_call_match · seed 4127 · fixed clock · fixture fx-8 / prompt p-17 / policy pol-9');
    expect(candidateSourceLine(baseline('candidate'))).toBe('results 8a12…c001 · tool_call_match ≥ 0.85');
  });

  it('words comparisons and regressions', () => {
    expect(comparisonMeta(regression())).toBe('1 baseline run vs 2 runs of this version · groups tools-core and tools-calendar · all results present');
    expect(regressionDetailHeading(regression())).toBe('try-qwen3 got worse');
    expect(attributionGap({ availability: 'incompatible', candidates: [] })?.message).toBe('These versions are too different to name one cause.');
    expect(attributionGap({ availability: 'available', candidates: [] })?.title).toBe('Not enough evidence to name a cause');
    expect(regressionsEndLabel(4)).toBe("That's all 4");
    const older = regression({ regressionId: 'r-old', createdAt: '2026-11-20T00:00:00Z' });
    expect(sortRegressions([older, regression()])[0].regressionId).not.toBe('r-old');
    expect(variantBindingLine(experiment().variants[0])).toContain('component aura-tools 3.2.0');
  });

  it('counts the hub cards from list pages, with + when more pages exist', () => {
    expect(pageCount(page([1, 2]), 'judge')).toBe('2 judges');
    expect(pageCount(page([1], 'next'), 'judge')).toBe('1+ judges');
    expect(pageCount(null, 'judge')).toBeNull();
    const cards = hubCards(data, { datasets: page([]) as never, jobs: page([{ status: 'running' }, { status: 'queued' }]) as never, reviews: null, qualifications: page([]) as never });
    expect(cards.map((card) => card.group.label)).toEqual(['Test setup', 'Running checks', 'Checking the judges', 'Experiments']);
    expect(cards[1].facts.map((item) => item.text)).toEqual(['1 running', '1 waiting', '0 failed']);
    expect(cards[2].facts[0].text).toBe("Couldn't load reviews");
    expect(runningJobsBadge(page([{ status: 'running' }]) as never)).toBe('1 running');
  });
});
