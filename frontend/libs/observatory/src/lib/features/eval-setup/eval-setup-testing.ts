import { signal, type Provider } from '@angular/core';
import { provideRouter } from '@angular/router';
import type {
  EvaluationArtifact,
  EvaluationCalibration,
  EvaluationCase,
  EvaluationDataset,
  EvaluationEvaluator,
  EvaluationJob,
  EvaluationQualification,
  EvaluationResult,
  EvaluationReview,
  EvaluationScore,
  EvaluationSuite,
} from '@aura/observatory-api-client';
import { ObservatoryStore } from '../../observatory-store';
import {
  EvaluationWorkspaceStore,
  type EvaluationWorkspaceData,
  type EvaluationWorkspaceState,
} from '../evaluation/evaluation-workspace.store';

/**
 * Test-only helpers for the eval-setup page specs (fictional fixtures, no network). Import with a
 * relative path from a spec. The fake store records every method call in `calls`.
 */

const provenance = { createdByComponent: 'observatory-ui', createdByVersion: '0.9.0', sourceDigest: 'a'.repeat(64) } as const;
const at = '2026-11-26T06:00:00.000Z';
const component = { componentId: 'aura-tools', componentVersion: '3.2.0', codeRevision: '9f2e1c4', imageDigest: 'b'.repeat(64), configurationRevision: 'cfg-12' } as const;
const limits = { timeoutMs: 600_000, maxConcurrency: 4, maxAttempts: 2, maxCases: 100, maxInputBytes: 65_536, maxOutputBytes: 65_536, maxTokens: 4096 } as const;
const model = { modelId: 'qwen3:8b', modelVersion: '1.0.0', modelDigest: 'c'.repeat(64) } as const;
const reproducibility = { seed: 7, clockMode: 'fixed', timeZone: 'UTC', locale: 'en-US', fixtureRevision: 'fx-1', promptRevision: 'pr-1', policyRevision: 'po-1' } as const;

export const IDS = {
  dataset: '3f9a12c4-1111-4111-8111-111111111111',
  case1: '7b0e55d1-2222-4222-8222-222222222222',
  suite: '6a0c3e1d-92b4-4f77-8a10-5cde0b2fe91f',
  evaluator: '0e6f3a7c-3333-4333-8333-333333333333',
  judge: '91b4d0e2-4444-4444-8444-444444444444',
  job: '5c2a8f13-5555-4555-8555-555555555555',
  result: 'e7d10b46-6666-4666-8666-666666666666',
  score: 'a21c9f07-7777-4777-8777-777777777777',
  artifact: 'c4d8e2b9-8888-4888-8888-888888888888',
  review: 'd1e2f3a4-9999-4999-8999-999999999999',
  qualification: 'f0e1d2c3-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  approval: '12345678-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
} as const;

export function aDataset(overrides: Partial<EvaluationDataset> = {}): EvaluationDataset {
  return {
    schemaVersion: 1, resourceType: 'dataset', datasetId: IDS.dataset, datasetVersion: '1.3.0', sourceKind: 'owner_supplied',
    scopeIds: ['environment'], captureClassification: 'metadata_only', caseCount: 100, retentionMode: 'manual_only',
    provenance, state: 'active', createdAt: at, ...overrides,
  } as EvaluationDataset;
}

export function aCase(overrides: Partial<EvaluationCase> = {}): EvaluationCase {
  return {
    schemaVersion: 1, resourceType: 'case', caseId: IDS.case1, caseVersion: '1.0.0', dataset: { resourceId: IDS.dataset, resourceVersion: '1.3.0' },
    sourceKind: 'owner_supplied', scopeIds: ['environment'], captureClassification: 'metadata_only', artifactIds: ['x', 'y'],
    retentionMode: 'manual_only', provenance, createdAt: at, ...overrides,
  } as EvaluationCase;
}

export function aSuite(overrides: Partial<EvaluationSuite> = {}): EvaluationSuite {
  return {
    schemaVersion: 1, resourceType: 'suite', suiteId: IDS.suite, suiteVersion: '1.4.0', dataset: { resourceId: IDS.dataset, resourceVersion: '1.3.0' },
    evaluators: [{ evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }], componentIds: ['aura-tools'],
    components: [component], caseBudget: 100, timeoutMs: 600_000, limits, retentionMode: 'manual_only', provenance, state: 'active',
    createdAt: at, ...overrides,
  } as EvaluationSuite;
}

export function anEvaluator(overrides: Partial<EvaluationEvaluator> = {}): EvaluationEvaluator {
  return {
    schemaVersion: 1, resourceType: 'evaluator', evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic',
    metric: 'tool_call_match', componentIds: ['aura-tools'], retentionMode: 'manual_only', provenance, createdAt: at, ...overrides,
  } as EvaluationEvaluator;
}

export function aJob(overrides: Partial<EvaluationJob> = {}): EvaluationJob {
  return {
    schemaVersion: 1, resourceType: 'job', jobId: IDS.job, suite: { resourceId: IDS.suite, resourceVersion: '1.4.0' }, status: 'running',
    captureClassification: 'metadata_only', attemptCount: 1, resultCount: 46, artifactCount: 0, deadlineAt: at, failureCode: null,
    provenance: {
      dataset: { id: IDS.dataset, version: '1.3.0' }, suite: { id: IDS.suite, version: '1.4.0' },
      evaluators: [{ evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }], components: [component], model,
      deploymentRevision: 'deploy-42', reproducibility,
    },
    createdAt: at, updatedAt: at, ...overrides,
  } as EvaluationJob;
}

export function aResult(overrides: Partial<EvaluationResult> = {}): EvaluationResult {
  return {
    schemaVersion: 1, resourceType: 'result', resultId: IDS.result, jobId: IDS.job, attemptId: IDS.job, status: 'completed',
    captureClassification: 'metadata_only', scoreCount: 1, artifactCount: 0, partialEvidence: false, reproducible: true,
    provenance: {
      dataset: { resourceId: IDS.dataset, resourceVersion: '1.3.0' }, suite: { resourceId: IDS.suite, resourceVersion: '1.4.0' },
      evaluators: [{ evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }], components: [component], model,
      deploymentRevision: 'deploy-42', reproducibility,
    },
    createdAt: at, completedAt: at, ...overrides,
  } as EvaluationResult;
}

export function aScore(overrides: Partial<EvaluationScore> = {}): EvaluationScore {
  return {
    schemaVersion: 1, resourceType: 'score', scoreId: IDS.score, resultId: IDS.result, caseId: IDS.case1,
    evaluator: { evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }, component, metric: 'tool_call_match',
    value: 0.81, outcome: 'pass', evidenceStatus: 'observed', scoreDisposition: 'deterministic', createdAt: at, ...overrides,
  } as unknown as EvaluationScore;
}

export function anArtifact(overrides: Partial<EvaluationArtifact> = {}): EvaluationArtifact {
  return {
    schemaVersion: 1, resourceType: 'artifact', artifactId: IDS.artifact, artifactVersion: '3.0.0', jobId: null, resultId: null,
    purpose: 'judge_prompt', mediaClassification: 'evaluation_context', mediaType: 'text/markdown', digest: 'a3f2'.padEnd(60, '0') + '9c10',
    byteCount: 3174, captureClassification: 'metadata_only', authorizationRecordId: IDS.approval, retentionMode: 'manual_only',
    deletionStatus: 'retained', createdAt: at, ...overrides,
  } as unknown as EvaluationArtifact;
}

export function aCalibration(overrides: Partial<EvaluationCalibration> = {}): EvaluationCalibration {
  return {
    calibrationId: 'answer-quality-calibration', calibrationVersion: '2.0.0', dataset: { resourceId: IDS.dataset, resourceVersion: '1.3.0' },
    suite: { resourceId: IDS.suite, resourceVersion: '1.4.0' }, evaluator: { evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'local_judge' },
    judgeDefinition: { resourceId: IDS.judge, resourceVersion: '1.0.0' }, sampleCount: 120, agreementRate: 0.91, meanAbsoluteError: 0.05,
    disagreementRate: 0.09, eligibility: 'eligible', advisory: false, provenance, createdAt: at, ...overrides,
  } as EvaluationCalibration;
}

export function aReview(overrides: Partial<EvaluationReview> = {}): EvaluationReview {
  return {
    schemaVersion: 1, resourceType: 'human_review', reviewId: IDS.review, reviewVersion: '1.0.0',
    calibration: { resourceId: 'answer-quality-calibration', resourceVersion: '2.0.0' }, caseId: IDS.case1, resultId: IDS.result, scoreId: IDS.score,
    reviewScore: 0.86, reviewOutcome: 'pass', reviewLabel: 'accepted', disagreement: 'within_tolerance', authorizationRecordId: IDS.approval,
    commentArtifactId: null, provenance, createdAt: at, ...overrides,
  } as EvaluationReview;
}

export function aQualification(overrides: Partial<EvaluationQualification> = {}): EvaluationQualification {
  return {
    schemaVersion: 1, resourceType: 'judge_qualification', qualificationId: IDS.qualification, qualificationVersion: '1.0.0', state: 'qualified',
    dataset: { resourceId: IDS.dataset, resourceVersion: '1.3.0' }, suite: { resourceId: IDS.suite, resourceVersion: '1.4.0' },
    evaluator: { evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'local_judge' }, judgeDefinition: { resourceId: IDS.judge, resourceVersion: '1.0.0' },
    calibration: { resourceId: 'answer-quality-calibration', resourceVersion: '2.0.0' }, calibrationResultId: IDS.result, authorizationRecordId: IDS.approval,
    scoreDisposition: 'calibrated_enabled', provenance, createdAt: at, ...overrides,
  } as EvaluationQualification;
}

/** A one-page list as the store holds it. */
export function page<T>(items: ReadonlyArray<T>, nextCursor: string | null = null, partial = false) {
  return { items, nextCursor, snapshotAt: at, partial };
}

export function emptyData(overrides: Partial<EvaluationWorkspaceData> = {}): EvaluationWorkspaceData {
  return {
    datasets: null, cases: null, suites: null, evaluators: null, jobs: null, results: null, scores: null, artifacts: null,
    reviews: null, calibrations: null, qualifications: null, history: null, deletion: null, ...overrides,
  };
}

export interface FakeCall { readonly method: string; readonly args: ReadonlyArray<unknown> }

/**
 * A stand-in EvaluationWorkspaceStore with real signals. `results` sets what async methods resolve
 * to (default: true for create/submit/inspect, null for prepareRerun, undefined otherwise).
 */
export function fakeEvaluationStore(options: { readonly state?: EvaluationWorkspaceState; readonly data?: Partial<EvaluationWorkspaceData>; readonly results?: Record<string, unknown> } = {}) {
  const calls: FakeCall[] = [];
  const results: Record<string, unknown> = {
    createDataset: true, createSuite: true, submitReview: true, submitJob: true, loadCases: true, inspectDataset: true, prepareRerun: null,
    ...options.results,
  };
  const record = (method: string) => async (...args: unknown[]) => {
    calls.push({ method, args });
    const value = results[method];
    if (value instanceof Error) throw value;
    return value;
  };
  const recordSync = (method: string) => (...args: unknown[]) => { calls.push({ method, args }); };
  const fake = {
    calls,
    state: signal<EvaluationWorkspaceState>(options.state ?? 'ready'),
    data: signal<EvaluationWorkspaceData>(emptyData(options.data)),
    error: signal<string | null>(null),
    unavailableScopes: signal<ReadonlyArray<string>>([]),
    rejectedScopes: signal<ReadonlyArray<string>>([]),
    notice: signal<string | null>(null),
    activeJobId: signal<string | null>(null),
    busyAction: signal<string | null>(null),
    lastUpdatedAt: signal<string | null>(at),
    selectedDataset: signal<EvaluationDataset | null>(null),
    selectedSuite: signal<EvaluationSuite | null>(null),
    selectedEvaluator: signal<EvaluationEvaluator | null>(null),
    selectedResult: signal<EvaluationResult | null>(null),
    jobBindings: signal(null),
    jobAdmissionReason: signal<string | null>(null),
    hasData: signal(true),
    load: record('load'),
    loadCases: record('loadCases'),
    inspectDataset: record('inspectDataset'),
    inspectSuite: record('inspectSuite'),
    inspectResult: record('inspectResult'),
    createDataset: record('createDataset'),
    createSuite: record('createSuite'),
    submitReview: record('submitReview'),
    qualifyJudge: record('qualifyJudge'),
    revokeQualification: record('revokeQualification'),
    refreshResource: record('refreshResource'),
    retryScope: record('retryScope'),
    loadScores: record('loadScores'),
    loadMore: record('loadMore'),
    submitJob: record('submitJob'),
    prepareRerun: record('prepareRerun'),
    cancelJob: record('cancelJob'),
    delete: record('delete'),
    selectSuite: (suite: EvaluationSuite) => { calls.push({ method: 'selectSuite', args: [suite] }); fake.selectedSuite.set(suite); },
    selectEvaluator: (evaluator: EvaluationEvaluator) => { calls.push({ method: 'selectEvaluator', args: [evaluator] }); fake.selectedEvaluator.set(evaluator); },
    setJobAdmissionBindings: recordSync('setJobAdmissionBindings'),
    setEvaluationLiveDisconnected: recordSync('setEvaluationLiveDisconnected'),
    clear: recordSync('clear'),
  };
  return fake;
}

export type FakeEvaluationStore = ReturnType<typeof fakeEvaluationStore>;

/** Providers for rendering an eval-setup page: the fake store, a signed-in session, and a router. */
export function evalSetupTestProviders(store: FakeEvaluationStore): Provider[] {
  const session = {
    authState: signal('authenticated'),
    evaluationRevision: signal(0),
    evaluationChange: signal(null),
    evaluationLiveDisconnected: signal(false),
  };
  return [
    provideRouter([]),
    { provide: EvaluationWorkspaceStore, useValue: store },
    { provide: ObservatoryStore, useValue: session },
  ] as Provider[];
}

/** Lets the fake store's promises and Angular's change detection settle. */
export async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await Promise.resolve();
  fixture.detectChanges();
}
