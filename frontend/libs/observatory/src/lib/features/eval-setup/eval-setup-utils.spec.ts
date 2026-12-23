// The fixtures module pulls in the router, which needs the JIT compiler in this pure spec.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { ConfirmFlow } from './eval-setup-confirm';
import { aCalibration, aDataset, anArtifact, anEvaluator, aResult, aReview, aScore, aSuite, IDS } from './eval-setup-testing';
import {
  artifactPurposeLabel, artifactStatusPill, formatBytes, isSha256, isUuid, jobFailureCause, jobProgress, judgeLabel, limitsSummary,
  measureLabel, mediaTypeLabel, outcomeLabel, passMarkLabel, reviewLabelPill, sampleDatasetRequest, scopeStatus, shortDigest, shortId, suiteLabel,
} from './eval-setup-wording';
import { buildSuiteRequest, defaultSuiteDraft, missingSummary, validateSuiteDraft, type SuiteDraft } from './new-suite.utils';
import { approvalReason, buildQualifyRequest, emptyQualificationDraft, qualifyDisabledReason, withCalibration } from './qualification.utils';
import { APPROVAL_MISSING, buildReviewRequest, emptyReviewDraft, reviewDisabledReason, reviewTitle, type ReviewContext } from './reviews.utils';
import { createdSuiteFacts, suiteMetaLine } from './suites.utils';

describe('eval-setup wording', () => {
  it('truncates ids and fingerprints for tooltips', () => {
    expect(shortId('3f9a12c4-1111')).toBe('3f9a12c4…');
    expect(shortId('short')).toBe('short');
    expect(shortDigest('a3f2' + '0'.repeat(56) + '9c10')).toBe('a3f2…9c10');
  });

  it('formats sizes, pass marks and limits', () => {
    expect(formatBytes(410)).toBe('410 bytes');
    expect(formatBytes(3174)).toBe('3.1 KB');
    expect(formatBytes(49_152)).toBe('48 KB');
    expect(formatBytes(-1)).toBe('Unknown size');
    expect(passMarkLabel(0.85)).toBe('85%');
    expect(limitsSummary({ timeoutMs: 600_000, maxConcurrency: 4, maxAttempts: 2 })).toBe('10 min per run · 4 at once · 2 tries');
    expect(limitsSummary({ timeoutMs: 30_000, maxConcurrency: 1, maxAttempts: 1 })).toBe('30 s per run · 1 at once · 1 try');
  });

  it('uses plain names for measures, judges, sets and suites', () => {
    expect(measureLabel('tool_call_match')).toBe('Right tool used');
    expect(measureLabel('latency.p95_ms')).toBe('Latency p95 ms');
    expect(judgeLabel(anEvaluator())).toBe('Right tool used judge');
    expect(judgeLabel(anEvaluator({ kind: 'human_review' }))).toBe('Human review');
    expect(suiteLabel(aSuite(), [aDataset({ sourceKind: 'synthetic' })])).toBe('Sample set checks');
    expect(suiteLabel(aSuite(), [])).toBe('Check suite');
  });

  it('words job status, causes (never raw codes) and progress', () => {
    expect(jobFailureCause({ status: 'failed', failureCode: 'provider_unavailable' })).toBe("The model wasn't available.");
    expect(jobFailureCause({ status: 'cancelled', failureCode: null })).toBe('Stopped by the owner.');
    expect(jobFailureCause({ status: 'failed', failureCode: 'stack_trace_here' })).toBe("We don't know why it stopped.");
    expect(jobProgress({ resultCount: 120 }, 100)).toEqual({ done: 100, total: 100, label: '100 of 100 questions' });
    expect(jobProgress({ resultCount: 1 }, null).label).toBe('1 question checked');
  });

  it('words files and reviews', () => {
    expect(artifactPurposeLabel('judge_rubric')).toBe('Scoring guide');
    expect(mediaTypeLabel('application/json')).toBe('JSON');
    expect(artifactStatusPill('retained')).toEqual({ label: 'Kept', tone: 'neutral' });
    expect(outcomeLabel('inconclusive')).toBe('Not sure');
    expect(reviewLabelPill('needs_review').label).toBe('Needs another look');
  });

  it('validates ids', () => {
    expect(isUuid(IDS.approval)).toBe(true);
    expect(isUuid('not-an-id')).toBe(false);
    expect(isSha256('a'.repeat(64))).toBe(true);
    expect(isSha256('a'.repeat(63))).toBe(false);
  });

  it('keeps a loaded list visible when a later load fails', () => {
    const listPage = { partial: false };
    expect(scopeStatus('loading', null).view).toBe('loading');
    expect(scopeStatus('rejected', null).view).toBe('error');
    expect(scopeStatus('error', listPage)).toEqual({ view: 'ready', stale: true, partial: false });
    expect(scopeStatus('ready', { partial: true })).toEqual({ view: 'ready', stale: false, partial: true });
  });

  it('builds the metadata-only sample set request', () => {
    expect(sampleDatasetRequest({ datasetId: 'd', caseId: 'c' })).toEqual({
      datasetId: 'd', datasetVersion: '1.0.0', sourceKind: 'synthetic', scopeIds: ['environment'], captureClassification: 'metadata_only',
      cases: [{ caseId: 'c', caseVersion: '1.0.0', artifactIds: [], captureClassification: 'metadata_only' }], retentionMode: 'manual_only',
    });
  });
});

describe('ConfirmFlow', () => {
  it('closes on success and stays open with the error on failure', async () => {
    const flow = new ConfirmFlow<string>();
    flow.open('job');
    expect(await flow.run(async () => { throw new Error('x'); }, 'Nothing was deleted.')).toBe(false);
    expect(flow.target()).toBe('job');
    expect(flow.error()).toBe('Nothing was deleted.');
    expect(await flow.run(async () => undefined, 'x')).toBe(true);
    expect(flow.target()).toBeNull();
  });
});

describe('new suite form rules (ported from the old workspace validation)', () => {
  const datasets = [aDataset()];
  const evaluators = [anEvaluator(), anEvaluator({ evaluatorId: IDS.judge, kind: 'local_judge' })];
  const valid = (): SuiteDraft => ({ ...defaultSuiteDraft(datasets, evaluators, [aSuite()], null), sourceDigest: 'd'.repeat(64) });

  it('defaults to a ready set, a rule-based judge, board limits and the newest part of Aura', () => {
    const draft = defaultSuiteDraft(datasets, evaluators, [aSuite()], evaluators[1]);
    expect(draft.evaluatorKey).toBe(`${IDS.evaluator}|1.2.0`);
    expect(draft.maxTokens).toBe('4096');
    expect(draft.componentId).toBe('aura-tools');
    expect(validateSuiteDraft(valid(), datasets, evaluators)).toEqual({});
  });

  it('rejects out-of-range limits, bad versions and digests, and non rule-based judges', () => {
    const errors = validateSuiteDraft({
      ...valid(), evaluatorKey: `${IDS.judge}|1.2.0`, version: '1.0', passMark: '1.5', timeoutMinutes: '61', maxConcurrency: '129',
      maxAttempts: '0', maxCases: '10001', maxTokens: '1000001', imageDigest: 'abc', componentVersion: 'x', sourceDigest: '',
    }, datasets, evaluators);
    expect(Object.keys(errors).sort()).toEqual([
      'componentVersion', 'evaluatorKey', 'imageDigest', 'maxAttempts', 'maxCases', 'maxConcurrency', 'maxTokens', 'passMark', 'sourceDigest', 'timeoutMinutes', 'version',
    ].sort());
    expect(missingSummary(errors)?.title).toBe('11 things to fix before you can create this suite');
    expect(missingSummary({ passMark: 'x' })?.message).toBe('Pass mark needs attention. The first one is selected.');
  });

  it('builds the request with KB and minutes converted and the threshold keyed by the judge metric', () => {
    const request = buildSuiteRequest(valid(), datasets, evaluators, 'suite-1', 'now');
    expect(request?.limits).toEqual({ timeoutMs: 600_000, maxConcurrency: 4, maxAttempts: 2, maxCases: 100, maxInputBytes: 65_536, maxOutputBytes: 65_536, maxTokens: 4096 });
    expect(request?.manualThresholds).toEqual({ tool_call_match: 0.85 });
    expect(request?.provenance).toEqual({ createdByComponent: 'aura.observatory.evaluation_api', createdByVersion: '1.0.0', sourceDigest: 'd'.repeat(64) });
    expect(buildSuiteRequest({ ...valid(), sourceDigest: '' }, datasets, evaluators, 'suite-1')).toBeNull();
  });

  it('describes suites and the created card without inventing a pass mark', () => {
    expect(suiteMetaLine(aSuite(), datasets, evaluators)).toBe('Your question set 1.3.0 · marked by Right tool used judge · up to 100 questions');
    const withoutRequest = createdSuiteFacts(aSuite(), null, datasets, evaluators);
    expect(withoutRequest.facts.map((fact) => fact.label)).toEqual(['Questions', 'Marked by', 'Limits']);
    const request = buildSuiteRequest(valid(), datasets, evaluators, IDS.suite);
    const withRequest = createdSuiteFacts(aSuite({ suiteVersion: '1.0.0' }), request, datasets, evaluators);
    expect(withRequest.facts.find((fact) => fact.label === 'Pass mark')?.value).toBe('85% or more of answers pass (averaged)');
    expect(withRequest.exact).toContain('component aura-tools 3.2.0');
  });
});

describe('review rules', () => {
  const context = (overrides: Partial<ReviewContext> = {}): ReviewContext => ({
    results: [aResult()], scores: [aScore()], selectedResultId: IDS.result, calibrations: [aCalibration()], datasets: [aDataset()], fallbackDataset: null, ...overrides,
  });
  const ready = { ...emptyReviewDraft(), resultId: IDS.result, scoreId: IDS.score, calibrationId: 'answer-quality-calibration', approvalId: IDS.approval };

  it('gives one plain reason at a time, the approval last', () => {
    expect(reviewDisabledReason(emptyReviewDraft(), context({ results: [] }))).toBe('There are no check runs to review yet.');
    expect(reviewDisabledReason(emptyReviewDraft(), context())).toBe('Pick a check run.');
    expect(reviewDisabledReason({ ...ready, scoreId: '' }, context())).toBe('Pick a score to review.');
    expect(reviewDisabledReason({ ...ready, reviewScore: '1.2' }, context())).toBe('Your score must be a number from 0 to 1.');
    expect(reviewDisabledReason({ ...ready, approvalId: '' }, context())).toBe(APPROVAL_MISSING);
    expect(reviewDisabledReason({ ...ready, approvalId: 'abc' }, context())).toContain("doesn't look right");
    expect(reviewDisabledReason(ready, context({ datasets: [] }))).toBe('The question set of this check run is no longer listed.');
    expect(reviewDisabledReason(ready, context())).toBeNull();
  });

  it('builds the old request and resolves review titles', () => {
    expect(buildReviewRequest(ready, context(), 'r-1', 'now')).toMatchObject({ reviewId: 'r-1', disagreement: 'none', reviewScore: 0.5, provenance: aDataset().provenance });
    expect(buildReviewRequest({ ...ready, approvalId: '' }, context(), 'r-1')).toBeNull();
  });

  it('names reviews from what is loaded', () => {
    expect(reviewTitle(aReview(), [aScore()], [aResult()], [aSuite()], [aDataset()])).toBe('Right tool used · Your question set checks');
    expect(reviewTitle(aReview(), [], [], [], [])).toBe('Review of question 7b0e55d1…');
  });
});

describe('qualification rules', () => {
  const context = { calibrations: [aCalibration()], artifacts: [anArtifact(), anArtifact({ artifactId: 'rubric-1', purpose: 'judge_rubric' as const })], datasets: [aDataset()] };
  const ready = {
    ...withCalibration(emptyQualificationDraft(), aCalibration()), modelName: 'qwen3:8b', promptArtifactId: IDS.artifact, rubricArtifactId: 'rubric-1',
    approvalId: IDS.approval, calibrationResultId: IDS.result, modelVersion: '1.0.0', modelDigest: 'e'.repeat(64),
  };

  it('fills the judge definition from the calibration and explains what is missing', () => {
    expect(ready.judgeDefinitionId).toBe(IDS.judge);
    expect(qualifyDisabledReason(emptyQualificationDraft(), { ...context, calibrations: [aCalibration({ eligibility: 'ineligible' })] })).toContain('No calibration can be trusted yet');
    expect(qualifyDisabledReason({ ...ready, approvalId: '' }, context)).toBe('Add your owner approval ID to qualify or revoke a judge.');
    expect(qualifyDisabledReason({ ...ready, modelDigest: 'x' }, context)).toBe('Add the 64-character model digest under Advanced.');
    expect(qualifyDisabledReason(ready, context)).toBeNull();
    expect(approvalReason(IDS.approval)).toBeNull();
  });

  it('builds the old qualify request', () => {
    expect(buildQualifyRequest(ready, context, 'q-1', 'now')).toMatchObject({
      qualificationId: 'q-1', qualificationVersion: '1.0.0', qualifiedAt: 'now', createdAt: 'now', retentionMode: 'manual_only', provenance: aDataset().provenance,
    });
  });
});
