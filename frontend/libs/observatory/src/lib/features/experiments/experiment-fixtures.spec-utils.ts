import type {
  EvaluationBaseline,
  EvaluationEvaluator,
  EvaluationExperiment,
  EvaluationExperimentVariant,
  EvaluationHistoryEntry,
  EvaluationRegression,
  EvaluationResult,
  EvaluationSuite,
} from '@aura/observatory-api-client';
import type { ObservatoryGatewayPort } from '../../observatory-gateway';
import type { ExperimentWorkspaceData } from './experiment-workspace.store';

/**
 * Test-only fixtures for the Experiments pages (fictional data). Import from specs only.
 * `fakeExperimentGateway()` answers every list call the store makes; override any operation.
 */

export const SUITE_ID = '5a1e0000-0000-4000-8000-00000000a001';
export const DATASET_ID = '5a1e0000-0000-4000-8000-00000000d001';
export const EVALUATOR_ID = '5a1e0000-0000-4000-8000-00000000e001';
export const EXPERIMENT_ID = '2c7e0000-0000-4000-8000-000000006b88';
export const CANDIDATE_ID = 'b77d0000-0000-4000-8000-0000000014ce';
export const PROMOTED_ID = 'b77d0000-0000-4000-8000-0000000014cf';
export const REGRESSION_ID = '5e210000-0000-4000-8000-00000000a9c0';
export const RESULT_A = '6c110000-0000-4000-8000-00000000d0a2';
export const RESULT_B = '0f3b0000-0000-4000-8000-00000000a771';
export const RESULT_C = '8a120000-0000-4000-8000-00000000c001';

const provenance = { createdByComponent: 'aura-observatory', createdByVersion: '1.0.0', sourceDigest: 'sha256:abc' };
const reproducibility = { seed: 4127, clockMode: 'fixed', timeZone: 'UTC', locale: 'en', fixtureRevision: 'fx-8', promptRevision: 'p-17', policyRevision: 'pol-9' } as const;
const component = (configurationRevision = 'cfg-12') => ({ componentId: 'aura-tools', componentVersion: '3.2.0', codeRevision: 'c-1', imageDigest: 'sha256:img', configurationRevision });
const model = (modelId: string) => ({ modelId, modelVersion: '2025-08', modelDigest: `sha256:${modelId}` });

export function variant(variantId: string, modelId: string, deploymentRevision: string): EvaluationExperimentVariant {
  return { variantId, components: [component()], model: model(modelId), configurationRevision: 'cfg-12', promptRevision: 'p-17', policyRevision: 'pol-9', deploymentRevision };
}

export function suite(overrides: Partial<EvaluationSuite> = {}): EvaluationSuite {
  return {
    schemaVersion: 1, resourceType: 'suite', suiteId: SUITE_ID, suiteVersion: '1.4.0',
    dataset: { resourceId: DATASET_ID, resourceVersion: '1.3.0' },
    evaluators: [{ evaluatorId: EVALUATOR_ID, evaluatorVersion: '1.2.0', kind: 'rule_based' }],
    componentIds: ['aura-tools'], caseBudget: 100, timeoutMs: 60000,
    limits: { maxCases: 100, maxAttempts: 1, timeoutMs: 60000 },
    retentionMode: 'manual_only', provenance, state: 'active', createdAt: '2026-11-20T08:00:00Z',
    ...overrides,
  } as unknown as EvaluationSuite;
}

export function evaluator(): EvaluationEvaluator {
  return { schemaVersion: 1, resourceType: 'evaluator', evaluatorId: EVALUATOR_ID, evaluatorVersion: '1.2.0', kind: 'rule_based', metric: 'tool_call_match', componentIds: ['aura-tools'], retentionMode: 'manual_only', provenance, createdAt: '2026-11-20T08:00:00Z' } as unknown as EvaluationEvaluator;
}

export function result(resultId: string, modelId: string, deploymentRevision: string, createdAt = '2026-11-26T06:00:00Z'): EvaluationResult {
  return {
    schemaVersion: 1, resourceType: 'result', resultId, jobId: '10b00000-0000-4000-8000-000000000001', attemptId: '10a00000-0000-4000-8000-000000000001',
    status: 'completed', captureClassification: 'metadata_only', scoreCount: 100, artifactCount: 0, partialEvidence: false, reproducible: true,
    provenance: {
      suite: { resourceId: SUITE_ID, resourceVersion: '1.4.0' }, components: [component()], model: model(modelId), deploymentRevision, reproducibility,
    },
    createdAt, completedAt: createdAt,
  } as unknown as EvaluationResult;
}

export function experiment(overrides: Partial<EvaluationExperiment> = {}): EvaluationExperiment {
  return {
    schemaVersion: 1, resourceType: 'experiment', experimentId: EXPERIMENT_ID, experimentVersion: '1.0.0', state: 'active',
    suite: { resourceId: SUITE_ID, resourceVersion: '1.4.0' },
    variants: [variant('current-gpt5', 'gpt-5', '41'), variant('try-qwen3', 'qwen3:8b', '42')],
    cohorts: [{ cohortId: 'tools-core', caseIds: ['c1', 'c2'] }, { cohortId: 'tools-calendar', caseIds: ['c3'] }],
    captureAuthorization: { captureClassification: 'metadata_only', authorizationPurpose: 'synthetic_benchmark', authorizationContext: 'controlled_evaluation', retentionMode: 'manual_only' },
    limits: { maxCases: 100, maxAttempts: 1, timeoutMs: 60000 }, captureClassification: 'metadata_only', retentionMode: 'manual_only', provenance,
    createdAt: '2026-11-26T09:31:00Z',
    ...overrides,
  } as unknown as EvaluationExperiment;
}

export function baseline(state: 'candidate' | 'promoted', overrides: Partial<EvaluationBaseline> = {}): EvaluationBaseline {
  return {
    schemaVersion: 1, resourceType: 'baseline', baselineId: state === 'candidate' ? CANDIDATE_ID : PROMOTED_ID, baselineVersion: state === 'candidate' ? '1.1.0' : '1.0.0', state,
    experiment: { resourceId: EXPERIMENT_ID, resourceVersion: '1.0.0' }, suite: { resourceId: SUITE_ID, resourceVersion: '1.4.0' },
    variantId: 'current-gpt5', cohortIds: ['tools-core', 'tools-calendar'], sourceResultIds: [RESULT_C],
    sourceResultFrom: '2026-11-26T06:00:00Z', sourceResultTo: '2026-11-26T08:15:00Z',
    thresholds: [{ metric: 'tool_call_match', metricClass: 'quality', evaluator: { evaluatorId: EVALUATOR_ID, evaluatorVersion: '1.2.0', kind: 'rule_based' }, unit: 'score', aggregation: 'mean', direction: 'higher_is_better', comparisonMode: 'relative', thresholdValue: 0.85, minimumSampleSize: 1, missingEvidencePolicy: 'inconclusive' }],
    captureClassification: 'metadata_only', reproducibility, immutable: true, promotionMode: 'manual_owner_action',
    manualPromotionRecordId: state === 'promoted' ? '9a000000-0000-4000-8000-000000000001' : null, promotedAt: state === 'promoted' ? '2026-11-25T18:02:00Z' : null,
    retentionMode: 'manual_only', provenance, createdAt: '2026-11-25T17:00:00Z',
    ...overrides,
  } as unknown as EvaluationBaseline;
}

export function regression(overrides: Partial<EvaluationRegression> = {}): EvaluationRegression {
  const evaluatorRef = { evaluatorId: EVALUATOR_ID, evaluatorVersion: '1.2.0', kind: 'rule_based' } as const;
  const comparison = (metric: string, baselineValue: number, candidateValue: number, outcome: 'regressed' | 'unchanged') => ({
    metric, metricClass: 'quality', evaluator: evaluatorRef, unit: 'score', aggregation: 'mean', direction: 'higher_is_better', comparisonMode: 'relative',
    baselineValue, candidateValue, difference: candidateValue - baselineValue, relativeChange: null, thresholdValue: 0.85, minimumSampleSize: 1,
    baselineSampleSize: 100, candidateSampleSize: 100, missingEvidencePolicy: 'inconclusive', outcome,
  });
  return {
    schemaVersion: 1, resourceType: 'regression_decision', regressionId: REGRESSION_ID, regressionVersion: '1.0.0',
    experiment: { resourceId: EXPERIMENT_ID, resourceVersion: '1.0.0' }, baseline: { resourceId: PROMOTED_ID, resourceVersion: '1.0.0' },
    variant: variant('try-qwen3', 'qwen3:8b', '42'), cohortIds: ['tools-core', 'tools-calendar'],
    baselineResultIds: [RESULT_C], candidateResultIds: [RESULT_A, RESULT_B],
    comparisons: [comparison('tool_call_match', 0.88, 0.81, 'regressed'), comparison('answer_latency_ok', 0.97, 0.98, 'unchanged')],
    decision: 'regressed', evidenceState: 'complete', evidence: [],
    attribution: { attributionId: 'a7000000-0000-4000-8000-000000000001', attributionVersion: '1.0.0', regression: { resourceId: REGRESSION_ID, resourceVersion: '1.0.0' }, availability: 'available', candidates: [], capturePolicy: 'metadata_only', createdAt: '2026-11-26T09:40:00Z' },
    capturePolicy: 'metadata_only', createdAt: '2026-11-26T09:40:00Z',
    ...overrides,
  } as unknown as EvaluationRegression;
}

export function historyEntry(overrides: Partial<EvaluationHistoryEntry> = {}): EvaluationHistoryEntry {
  return { historyId: 'f1000000-0000-4000-8000-000000000001', resourceType: 'regression', resourceId: REGRESSION_ID, resourceVersion: '1.0.0', change: 'comparison_completed', state: 'regressed', occurredAt: '2026-11-26T09:40:00Z', ...overrides };
}

export const page = <T>(items: readonly T[], nextCursor: string | null = null) => ({ items, nextCursor, snapshotAt: '2026-11-26T10:00:00Z', partial: false });

/** Workspace data with every list filled (or empty with `empty: true`). */
export function workspaceData(options: { empty?: boolean } = {}): ExperimentWorkspaceData {
  const empty = options.empty ?? false;
  return {
    experiments: page(empty ? [] : [experiment()]),
    baselines: page(empty ? [] : [baseline('candidate'), baseline('promoted')]),
    regressions: page(empty ? [] : [regression()]),
    history: page(empty ? [] : [historyEntry()]),
    suites: page(empty ? [] : [suite()]),
    evaluators: page(empty ? [] : [evaluator()]),
    results: page(empty ? [] : [result(RESULT_A, 'qwen3:8b', '42'), result(RESULT_B, 'qwen3:8b', '42', '2026-11-26T08:15:00Z'), result(RESULT_C, 'gpt-5', '41', '2026-11-25T06:00:00Z')]),
    cases: page(empty ? [] : [{ caseId: 'c1', caseVersion: '1.0.0' }, { caseId: 'c2', caseVersion: '1.0.0' }]),
    deployments: { items: [] },
    attribution: null,
  } as unknown as ExperimentWorkspaceData;
}

export interface FakeGatewayCall {
  readonly operation: string;
  readonly input: unknown;
}

/**
 * A gateway that answers the store's list calls from `data` and records every call.
 * `overrides[operation]` replaces an answer (return a value, or throw to fail that source).
 */
export function fakeExperimentGateway(
  data: ExperimentWorkspaceData = workspaceData(),
  overrides: Record<string, (input: unknown) => unknown> = {},
): { gateway: ObservatoryGatewayPort; calls: FakeGatewayCall[] } {
  const calls: FakeGatewayCall[] = [];
  const answers: Record<string, () => unknown> = {
    listExperiments: () => data.experiments,
    listBaselines: () => data.baselines,
    listRegressions: () => data.regressions,
    listEvaluationHistory: () => data.history,
    listEvaluationSuites: () => data.suites,
    listEvaluationEvaluators: () => data.evaluators,
    listEvaluationResults: () => data.results,
    listEvaluationCases: () => data.cases,
    listDeployments: () => data.deployments,
    listEvaluationDatasets: () => page([]),
    listEvaluationJobs: () => page([]),
    listEvaluationReviews: () => page([]),
    listEvaluationQualifications: () => page([]),
  };
  const noop = (): void => undefined;
  const gateway = {
    ensureSession: async () => undefined,
    execute: async (operation: string, input: unknown) => {
      calls.push({ operation, input });
      const override = overrides[operation];
      if (override) return override(input);
      const answer = answers[operation];
      if (!answer) throw new Error(`No fake answer for ${operation}`);
      return answer();
    },
    logout: async () => 'confirmed',
    connectLive: noop, reconnectLive: noop, disconnectLive: noop,
    connectEvaluationLive: noop, reconnectEvaluationLive: noop, disconnectEvaluationLive: noop,
    connectOperationsLive: noop, reconnectOperationsLive: noop, disconnectOperationsLive: noop,
  } as unknown as ObservatoryGatewayPort;
  return { gateway, calls };
}

/** Lets pending promises (store loads) settle. */
export const flush = async (times = 3): Promise<void> => {
  for (let index = 0; index < times; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
