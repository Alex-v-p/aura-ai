/**
 * Test-only fictional fixtures for the Quality specs. They pass the evaluation DTO parsers.
 * No Angular imports, so pure specs stay light. Import with a relative path from a spec only.
 */
import type {
  EvaluationDataset,
  EvaluationEvaluator,
  EvaluationHistoryEntry,
  EvaluationJob,
  EvaluationRegression,
  EvaluationResult,
  EvaluationScore,
  EvaluationSuite,
  QualityRegression,
  QualityRollup,
  QualitySeries,
} from '@aura/observatory-api-client';

export const AT = '2026-11-26T06:00:00.000Z';
const provenance = { createdByComponent: 'observatory-ui', createdByVersion: '0.9.0', sourceDigest: 'a'.repeat(64) } as const;
const component = { componentId: 'aura-tools', componentVersion: '3.2.0', codeRevision: '9f2e1c4', imageDigest: 'b'.repeat(64), configurationRevision: 'cfg-12' } as const;
export const LIMITS = { timeoutMs: 600_000, maxConcurrency: 4, maxAttempts: 2, maxCases: 100, maxInputBytes: 65_536, maxOutputBytes: 65_536, maxTokens: 4096 } as const;
const model = { modelId: 'qwen3:8b', modelVersion: '1.0.0', modelDigest: 'c'.repeat(64) } as const;
const reproducibility = { seed: 4127, clockMode: 'fixed', timeZone: 'UTC', locale: 'en-US', fixtureRevision: 'fx-8', promptRevision: 'p-17', policyRevision: 'pol-9' } as const;

export const QIDS = {
  dataset: '3f9a12c4-1111-4111-8111-111111111111',
  suite: '6a0c3e1d-92b4-4f77-8a10-5cde0b2fe91f',
  judge: '0e6f3a7c-3333-4333-8333-333333333333',
  otherJudge: '0e6f3a7c-3333-4333-8333-444444444444',
  job: '5c2a8f13-5555-4555-8555-555555555555',
  result: 'e7d10b46-6666-4666-8666-666666666666',
  baselineResult: 'e7d10b46-6666-4666-8666-777777777777',
  regression: 'd5e21000-aaaa-4aaa-8aaa-00000000a9c0',
  experiment: 'b1e2c3d4-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  baseline: 'c1e2c3d4-cccc-4ccc-8ccc-cccccccccccc',
} as const;

export const caseId = (n: number): string => `7b0e55d1-2222-4222-8222-${String(n).padStart(12, '0')}`;

export function aDataset(overrides: Partial<EvaluationDataset> = {}): EvaluationDataset {
  return {
    schemaVersion: 1, resourceType: 'dataset', datasetId: QIDS.dataset, datasetVersion: '1.3.0', sourceKind: 'owner_supplied',
    scopeIds: ['environment'], captureClassification: 'metadata_only', caseCount: 100, retentionMode: 'manual_only',
    provenance, state: 'active', createdAt: AT, ...overrides,
  } as EvaluationDataset;
}

export function aSuite(overrides: Partial<EvaluationSuite> = {}): EvaluationSuite {
  return {
    schemaVersion: 1, resourceType: 'suite', suiteId: QIDS.suite, suiteVersion: '1.4.0', dataset: { resourceId: QIDS.dataset, resourceVersion: '1.3.0' },
    evaluators: [{ evaluatorId: QIDS.judge, evaluatorVersion: '1.2.0', kind: 'deterministic' }], componentIds: ['using_tools'],
    components: [component], caseBudget: 100, timeoutMs: 600_000, limits: LIMITS, retentionMode: 'manual_only', provenance, state: 'active',
    createdAt: AT, ...overrides,
  } as EvaluationSuite;
}

export function aJudge(overrides: Partial<EvaluationEvaluator> = {}): EvaluationEvaluator {
  return {
    schemaVersion: 1, resourceType: 'evaluator', evaluatorId: QIDS.judge, evaluatorVersion: '1.2.0', kind: 'deterministic',
    metric: 'tool_call_match', componentIds: ['aura-tools'], retentionMode: 'manual_only', provenance, createdAt: AT, ...overrides,
  } as EvaluationEvaluator;
}

export function aJob(overrides: Partial<EvaluationJob> = {}): EvaluationJob {
  return {
    schemaVersion: 1, resourceType: 'job', jobId: QIDS.job, suite: { resourceId: QIDS.suite, resourceVersion: '1.4.0' }, status: 'succeeded',
    captureClassification: 'metadata_only', attemptCount: 1, resultCount: 1, artifactCount: 0, deadlineAt: AT, failureCode: null,
    provenance: {
      dataset: { id: QIDS.dataset, version: '1.3.0' }, suite: { id: QIDS.suite, version: '1.4.0' },
      evaluators: [{ evaluatorId: QIDS.judge, evaluatorVersion: '1.2.0', kind: 'deterministic' }], components: [component], model,
      deploymentRevision: 'deploy-42', reproducibility,
    },
    createdAt: AT, updatedAt: AT, ...overrides,
  } as EvaluationJob;
}

export function aResult(overrides: Partial<EvaluationResult> = {}): EvaluationResult {
  return {
    schemaVersion: 1, resourceType: 'result', resultId: QIDS.result, jobId: QIDS.job, attemptId: QIDS.job, status: 'completed',
    captureClassification: 'metadata_only', scoreCount: 3, artifactCount: 0, partialEvidence: false, reproducible: true,
    provenance: {
      dataset: { resourceId: QIDS.dataset, resourceVersion: '1.3.0' }, suite: { resourceId: QIDS.suite, resourceVersion: '1.4.0' },
      evaluators: [{ evaluatorId: QIDS.judge, evaluatorVersion: '1.2.0', kind: 'deterministic' }], components: [component], model,
      deploymentRevision: 'deploy-42', reproducibility,
    },
    createdAt: '2026-11-26T05:56:00.000Z', completedAt: AT, ...overrides,
  } as EvaluationResult;
}

let scoreSeq = 1;
export function aScore(overrides: Partial<EvaluationScore> = {}): EvaluationScore {
  const scoreId = `a21c9f07-7777-4777-8777-${String(scoreSeq++).padStart(12, '0')}`;
  return {
    schemaVersion: 1, resourceType: 'score', scoreId, resultId: QIDS.result, caseId: caseId(1),
    evaluator: { evaluatorId: QIDS.judge, evaluatorVersion: '1.2.0', kind: 'deterministic' }, component, metric: 'tool_call_match',
    value: 1, outcome: 'pass', evidenceStatus: 'observed', uncertainty: { method: 'none', lower: 0, upper: 0 },
    scoreDisposition: 'deterministic', provenance: aResult().provenance, createdAt: AT, ...overrides,
  } as EvaluationScore;
}

export function aHistoryEntry(overrides: Partial<EvaluationHistoryEntry> = {}): EvaluationHistoryEntry {
  return {
    historyId: '9d9d9d9d-dddd-4ddd-8ddd-dddddddddddd', resourceType: 'suite', resourceId: QIDS.suite, resourceVersion: '1.4.0',
    change: 'created', state: 'active', occurredAt: '2026-11-24T14:02:00.000Z', ...overrides,
  } as EvaluationHistoryEntry;
}

export function page<T>(items: ReadonlyArray<T>, nextCursor: string | null = null, partial = false) {
  return { items, nextCursor, snapshotAt: AT, partial };
}

export function aSeries(rates: ReadonlyArray<number | null>, overrides: Partial<QualitySeries> = {}): QualitySeries {
  const points = rates.map((rate, index) => {
    const passed = rate === null ? 0 : Math.round(rate * 100);
    const failed = rate === null ? 0 : 100 - passed;
    return { bucketStart: `2026-11-${String(19 + index).padStart(2, '0')}T00:00:00Z`, passed, failed, inconclusive: 0, passRate: rate };
  });
  const scored = rates.filter((rate): rate is number => rate !== null);
  return {
    suiteId: QIDS.suite, suiteVersion: '1.4.0', modelId: 'qwen3:8b', passRate: scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null,
    latestPassRate: scored[scored.length - 1] ?? null, previousPassRate: scored[scored.length - 2] ?? null, trend: 'worse',
    passed: points.reduce((sum, point) => sum + point.passed, 0), failed: points.reduce((sum, point) => sum + point.failed, 0), inconclusive: 0,
    points, ...overrides,
  } as QualitySeries;
}

export function aGotWorse(overrides: Partial<QualityRegression> = {}): QualityRegression {
  return {
    regressionId: QIDS.regression, createdAt: AT, experimentId: QIDS.experiment, baselineId: QIDS.baseline, baselineVersion: '1.0.0',
    variantId: 'qwen3-8b', modelId: 'qwen3:8b', regressedMetricCount: 1,
    worst: { metric: 'tool_call_match', metricClass: 'quality', direction: 'higher_is_better', baselineValue: 0.88, candidateValue: 0.81, difference: -0.07, relativeChange: -0.08 },
    exampleResultIds: [QIDS.result], ...overrides,
  } as QualityRegression;
}

export function aRollup(overrides: Partial<QualityRollup> = {}): QualityRollup {
  const series = [aSeries([0.93, 0.94, 0.92])];
  return {
    window: { from: '2026-10-27T06:00:00.000Z', to: AT }, bucket: 'day',
    overall: { passRate: 0.93, passed: 279, failed: 21, inconclusive: 0 }, series, gotWorse: [aGotWorse()],
    scannedScores: 300, partial: false, capturePolicy: 'metadata_only', ...overrides,
  } as QualityRollup;
}

export function aDecision(overrides: Partial<EvaluationRegression> = {}): EvaluationRegression {
  return {
    schemaVersion: 1, resourceType: 'regression_decision', regressionId: QIDS.regression, regressionVersion: '1.0.0',
    experiment: { resourceId: QIDS.experiment, resourceVersion: '1.0.0' }, baseline: { resourceId: QIDS.baseline, resourceVersion: '1.0.0' },
    variant: { variantId: 'qwen3-8b', components: [component], model, configurationRevision: 'cfg-12', promptRevision: 'p-17', policyRevision: 'pol-9', deploymentRevision: 'deploy-42' },
    cohortIds: ['all'], baselineResultIds: [QIDS.baselineResult], candidateResultIds: [QIDS.result], comparisons: [],
    decision: 'regressed', evidenceState: 'complete', evidence: [{ kind: 'run', id: 'run-4711', digest: 'd'.repeat(64), version: '1.0.0' }],
    attribution: {} as EvaluationRegression['attribution'], capturePolicy: 'metadata_only', createdAt: AT, ...overrides,
  } as EvaluationRegression;
}

