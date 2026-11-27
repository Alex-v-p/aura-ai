import type {
  ConversationList,
  ConversationReplay,
  ConversationReplayRun,
  ConversationReplayStep,
  EvaluationAttribution,
  EvaluationExecutionProvenance,
  EvaluationRegression,
  EvaluationRegressionPage,
  EvaluationResult,
  EvaluationScore,
  EvaluationScorePage,
  FailedRunList,
  HealthLandingSummary,
  HealthVerdict,
  ModelPriceTable,
  QualityRollup,
  RunLog,
  RunPage,
  RunSummary,
  UsageReport,
} from '@aura/observatory-api-client';
import type { Route } from '@playwright/test';

/**
 * Mocked responses for the summary endpoints the four-tab Observatory reads (Health, Problems,
 * Quality): getHealthSummary, getUsageReport, getModelPriceTable, listFailedRuns, getRunLog,
 * getQualityRollup, the regression/result reads behind Quality › Got worse, and More › Replay a
 * chat (listRecentConversations, getConversationReplay). The older
 * endpoints (session, overview, runs, inspection, traces, comparisons, parts, charts, storage)
 * stay in observatory-web-fixture.ts, which calls handleInsightsRequest first.
 *
 * Every value is fictional and metadata-only, typed against the generated contract so a
 * contract change breaks the type-check instead of silently drifting.
 */

const now = Date.now();
const iso = (offsetMs: number): string => new Date(now - offsetMs).toISOString();
const dayStart = (): string => {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
};

export const insightsObservedAt = iso(30_000);
export const failedRunId = '9f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a04';
export const failedTraceId = '3123456789abcdef0123456789abcdef';
export const goodRunId = 'af4f1d14-2adf-4e6d-9cc8-67a9ad4e9a05';
export const goodTraceId = '4123456789abcdef0123456789abcdef';
export const slowRunId = 'bf4f1d14-2adf-4e6d-9cc8-67a9ad4e9a06';
export const missingRunId = 'cf4f1d14-2adf-4e6d-9cc8-67a9ad4e9a07';
export const qualityRegressionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const qualityExperimentId = '11111111-1111-4111-8111-111111111112';
export const qualityBaselineId = '22222222-2222-4222-8222-222222222223';
export const qualitySuiteId = '33333333-3333-4333-8333-333333333334';
export const qualityDatasetId = '66666666-6666-4666-8666-666666666667';
export const qualityEvaluatorId = '77777777-7777-4777-8777-777777777778';
export const beforeResultId = '44444444-4444-4444-8444-444444444445';
export const afterResultId = '55555555-5555-4555-8555-555555555556';
export const changedCaseId = '88888888-8888-4888-8888-888888888889';
/** The one recent chat: turn 1 is goodRun, turn 2 is failedRun (a tool step timed out). */
export const replayConversationId = 'abababab-0ab0-4ab0-8ab0-abababababab';
export const missingConversationId = 'cdcdcdcd-0cd0-4cd0-8cd0-cdcdcdcdcdcd';

/** The fixture parts of Aura. Plain names are the frontend's job; ids stay technical. */
export const chatComponents = ['aura.core.api', 'aura.runtime.model_inference'] as const;

export type InsightsFixtureOptions = {
  /** Health verdict; 'needs_look' also adds one failed run to Problems › Failed. */
  verdict?: HealthVerdict;
  /** Problems › Failed and All runs show one failed and one good run of the same model and part. */
  problems?: boolean;
  /** Quality › Got worse lists one check set whose pass rate dropped. */
  qualityRegressed?: boolean;
  /** The summary endpoints answer 503 (Can't check right now). */
  insightsUnavailable?: boolean;
};

export type InsightsRequestLog = {
  runListQueries: URLSearchParams[];
  failedRunQueries: URLSearchParams[];
  healthSummaryRequests: number;
  qualityRequests: number;
};

export function createInsightsRequestLog(): InsightsRequestLog {
  return { runListQueries: [], failedRunQueries: [], healthSummaryRequests: 0, qualityRequests: 0 };
}

const failedAt = iso(4 * 60_000);

export const failedRun: RunSummary = {
  runId: failedRunId,
  status: 'failed',
  startedAt: iso(4 * 60_000 + 30_600),
  finishedAt: failedAt,
  durationMs: 30_600,
  model: 'fixture-chat',
  deploymentId: 'dev-local',
  componentIds: [...chatComponents],
  traceId: failedTraceId,
};

export const goodRun: RunSummary = {
  runId: goodRunId,
  status: 'succeeded',
  startedAt: iso(50 * 60_000 + 8_800),
  finishedAt: iso(50 * 60_000),
  durationMs: 8_800,
  model: 'fixture-chat',
  deploymentId: 'dev-local',
  componentIds: [...chatComponents],
  traceId: goodTraceId,
};

export const slowRun: RunSummary = {
  ...goodRun,
  runId: slowRunId,
  startedAt: iso(90 * 60_000 + 24_000),
  finishedAt: iso(90 * 60_000),
  durationMs: 24_000,
  traceId: null,
};

function usageModels(): HealthLandingSummary['usageLast7Days']['models'] {
  return [
    { model: 'fixture-chat', pricing: 'local', inputTokens: 12_000, outputTokens: 40_000, outputWordsEstimate: 30_000, modelCalls: 180, cost: null },
    { model: 'fixture-chat-large', pricing: 'unpriced', inputTokens: 4_000, outputTokens: 14_000, outputWordsEstimate: 10_500, modelCalls: 34, cost: null },
  ];
}

const usageTotals: HealthLandingSummary['usageLast7Days']['totals'] = {
  inputTokens: 16_000,
  outputTokens: 54_000,
  outputWordsEstimate: 40_500,
  cost: null,
  knownCost: 0,
  costComplete: false,
  unpricedModels: ['fixture-chat-large'],
};

const window7Days = { from: iso(7 * 24 * 3_600_000), to: insightsObservedAt };

export function healthSummary(options: InsightsFixtureOptions): HealthLandingSummary {
  const verdict: HealthVerdict = options.verdict ?? (options.problems ? 'needs_look' : 'ok');
  const failing = verdict === 'needs_look' || options.problems === true;
  return {
    observedAt: insightsObservedAt,
    dayStartedAt: dayStart(),
    verdict,
    reasons: verdict === 'ok' ? [] : verdict === 'cannot_check' ? ['stale_data'] : ['high_failure_rate'],
    freshness: {
      latestObservationAt: verdict === 'cannot_check' ? iso(34 * 60_000) : iso(40_000),
      dataAgeMs: verdict === 'cannot_check' ? 34 * 60_000 : 40_000,
      staleAfterMs: 300_000,
      stale: verdict === 'cannot_check',
      observatoryState: verdict === 'cannot_check' ? 'delayed' : 'healthy',
    },
    today: { answers: 96, failures: failing ? 1 : 0, cancelled: 0 },
    speed: { sampleCount: 96, p50Ms: 1_200, p95Ms: 4_800, firstReplyP50Ms: 400, firstReplyP95Ms: 900 },
    work: {
      waiting: 0,
      inProgress: 0,
      stuck: 0,
      background: [{ componentId: 'aura.core.worker', metric: 'backlog', value: 0, observedAt: iso(8_000) }],
    },
    parts: [
      {
        componentId: 'aura.runtime.model_inference',
        state: failing ? 'degraded' : 'ok',
        observations: 120,
        failures: failing ? 1 : 0,
        lastSeenAt: iso(8_000),
      },
    ],
    needsLook: failing ? [{ kind: 'failed_runs', count: 1, componentId: null, runId: failedRunId }] : [],
    usageLast7Days: { window: window7Days, currency: 'EUR', models: usageModels(), totals: usageTotals, partial: false },
    partial: false,
    capturePolicy: 'metadata_only',
  };
}

export function usageReport(): UsageReport {
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(now - (6 - index) * 24 * 3_600_000).toISOString().slice(0, 10);
    const outputTokens = 4_000 + index * 1_000;
    return { day, inputTokens: 1_000, outputTokens, cost: null, knownCost: 0, costComplete: false, models: [] };
  });
  return {
    window: window7Days,
    currency: 'EUR',
    estimator: 'chars_div_4_ceil',
    days,
    models: usageModels(),
    totals: usageTotals,
    partial: false,
    capturePolicy: 'metadata_only',
  };
}

export const modelPriceTable: ModelPriceTable = {
  currency: 'EUR',
  unit: 'per_million_estimated_tokens',
  source: 'default',
  localDefault: { pricing: 'local', inputPerMillion: 0, outputPerMillion: 0, providers: ['fixture-local'] },
  models: [],
  estimator: 'chars_div_4_ceil',
  capturePolicy: 'metadata_only',
};

export function failedRunList(options: InsightsFixtureOptions, query: URLSearchParams): FailedRunList {
  const items: FailedRunList['items'] = options.problems
    ? [
        {
          runId: failedRunId,
          failedAt,
          startedAt: failedRun.startedAt,
          durationMs: failedRun.durationMs,
          model: failedRun.model,
          traceId: failedTraceId,
          errorClass: 'model_timeout',
          errorSummary: 'The model did not reply in time.',
          componentId: 'aura.runtime.model_inference',
          operation: 'generate',
        },
      ]
    : [];
  return {
    window: { from: query.get('from') ?? dayStart(), to: query.get('to') ?? insightsObservedAt },
    items,
    totalFailed: items.length,
    partial: false,
    capturePolicy: 'metadata_only',
  };
}

export function runPage(query: URLSearchParams): RunPage {
  const status = query.get('status');
  const model = query.get('model');
  const component = query.get('component');
  const items = [failedRun, goodRun, slowRun].filter(
    (item) =>
      (!status || item.status === status) &&
      (!model || item.model === model) &&
      (!component || item.componentIds.includes(component)),
  );
  return { items, nextCursor: null, snapshotAt: insightsObservedAt, latestObservationId: null };
}

export function runLog(runId: string): RunLog {
  const failed = runId === failedRunId;
  return {
    runId,
    status: failed ? 'failed' : 'succeeded',
    traceId: failed ? failedTraceId : goodTraceId,
    failure: failed
      ? {
          errorClass: 'model_timeout',
          errorSummary: 'The model did not reply in time.',
          componentId: 'aura.runtime.model_inference',
          operation: 'generate',
          at: failedAt,
        }
      : null,
    events: [
      {
        observationId: 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1',
        at: failedRun.startedAt,
        level: 'info',
        kind: 'span',
        componentId: 'aura.core.api',
        operation: 'request',
        measurement: { name: 'duration', value: failed ? 30_600 : 8_800, unit: 'milliseconds' },
        outcome: failed ? 'failed' : 'succeeded',
        errorClass: null,
        errorSummary: null,
        dependency: null,
        spanId: 'aaaaaaaaaaaaaaa1',
        parentSpanId: null,
      },
      {
        observationId: 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2',
        at: failedAt,
        level: failed ? 'error' : 'info',
        kind: 'span',
        componentId: 'aura.runtime.model_inference',
        operation: 'generate',
        measurement: { name: 'duration', value: failed ? 29_500 : 7_600, unit: 'milliseconds' },
        outcome: failed ? 'failed' : 'succeeded',
        errorClass: failed ? 'model_timeout' : null,
        errorSummary: failed ? 'The model did not reply in time.' : null,
        dependency: 'fixture-chat',
        spanId: 'aaaaaaaaaaaaaaa2',
        parentSpanId: 'aaaaaaaaaaaaaaa1',
      },
    ],
    eventCount: 2,
    limit: 200,
    partial: false,
    capturePolicy: 'metadata_only',
    conversationId: runId === failedRunId || runId === goodRunId ? replayConversationId : null,
  };
}

/** The error text comes from the fixed ERROR_SUMMARIES catalogue (errorClass "timeout"). */
export const replayErrorSummary = 'The step took too long and was stopped.';

type ReplayStepSeed = Pick<ConversationReplayStep, 'category' | 'componentId' | 'operation'> &
  Partial<ConversationReplayStep> & { offsetMs: number };

function replaySteps(run: RunSummary, prefix: string, seeds: ReadonlyArray<ReplayStepSeed>): ConversationReplayStep[] {
  const start = Date.parse(run.startedAt ?? insightsObservedAt);
  return seeds.map((seed, index): ConversationReplayStep => ({
    stepId: `${prefix}-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    at: new Date(start + seed.offsetMs).toISOString(),
    durationMs: null,
    level: 'info',
    model: null,
    inputTokens: null,
    outputTokens: null,
    outcome: 'succeeded',
    errorClass: null,
    errorSummary: null,
    spanId: `${prefix}${String(index + 1).padStart(8, '0')}`,
    parentSpanId: index === 0 ? null : `${prefix}${'1'.padStart(8, '0')}`,
    ...seed,
  }));
}

function replayRun(run: RunSummary, turn: number, steps: ConversationReplayStep[]): ConversationReplayRun {
  const inputTokens = steps.reduce((sum, step) => sum + (step.inputTokens ?? 0), 0);
  const outputTokens = steps.reduce((sum, step) => sum + (step.outputTokens ?? 0), 0);
  const failedStep = steps.find((step) => step.level === 'error');
  return {
    runId: run.runId,
    turn,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: run.durationMs,
    model: run.model,
    traceId: run.traceId,
    inputTokens,
    outputTokens,
    cost: null,
    failure: failedStep
      ? {
          errorClass: failedStep.errorClass ?? 'timeout',
          errorSummary: failedStep.errorSummary ?? replayErrorSummary,
          componentId: failedStep.componentId,
          operation: failedStep.operation,
          at: failedStep.at,
        }
      : null,
    steps,
    stepCount: steps.length,
    partial: false,
    gaps: [],
  };
}

const message = { category: 'message', componentId: 'aura.interaction.conversation_persistence', operation: 'message.persist' } as const;
const lifecycle = { category: 'run', componentId: 'aura.execution', operation: 'run.started' } as const;
const modelCall = { category: 'model_call', componentId: 'aura.runtime.model_inference', operation: 'model.generate', model: 'fixture-chat' } as const;
const toolCall = { category: 'tool_call', componentId: 'aura.runtime.tool_execution', operation: 'tool.execute' } as const;
const delivery = { category: 'delivery', componentId: 'aura.runtime.stream_delivery', operation: 'stream.deliver' } as const;

/**
 * Two turns, 11 items on the flat timeline (each turn item plus its steps):
 * turn 1 (goodRun) = items 1-5, turn 2 (failedRun) = items 6-11, the first error is item 10.
 */
export function conversationReplay(): ConversationReplay {
  const turn1 = replayRun(
    goodRun,
    1,
    replaySteps(goodRun, 'a1a1a1a1', [
      { ...message, offsetMs: 0, durationMs: 30 },
      { ...lifecycle, offsetMs: 0 },
      { ...modelCall, offsetMs: 200, durationMs: 7_600, inputTokens: 820, outputTokens: 190 },
      { ...delivery, offsetMs: 7_900, durationMs: 300 },
    ]),
  );
  const turn2 = replayRun(
    failedRun,
    2,
    replaySteps(failedRun, 'b2b2b2b2', [
      { ...message, offsetMs: 0, durationMs: 30 },
      { ...lifecycle, offsetMs: 0 },
      { ...modelCall, offsetMs: 100, durationMs: 1_200, inputTokens: 650, outputTokens: 52 },
      {
        ...toolCall,
        offsetMs: 1_400,
        durationMs: 29_000,
        level: 'error',
        outcome: 'failed',
        errorClass: 'timeout',
        errorSummary: replayErrorSummary,
      },
      { ...delivery, offsetMs: 30_400, durationMs: 200 },
    ]),
  );
  return {
    conversationId: replayConversationId,
    firstAt: goodRun.startedAt,
    lastAt: failedAt,
    runCount: 2,
    totals: {
      durationMs: (goodRun.durationMs ?? 0) + (failedRun.durationMs ?? 0),
      inputTokens: (turn1.inputTokens ?? 0) + (turn2.inputTokens ?? 0),
      outputTokens: (turn1.outputTokens ?? 0) + (turn2.outputTokens ?? 0),
      cost: null,
      currency: 'EUR',
      errorCount: 1,
      firstErrorRunId: failedRunId,
    },
    runs: [turn1, turn2],
    nextCursor: null,
    partial: false,
    gaps: [],
    capturePolicy: 'metadata_only',
  };
}

export function conversationList(): ConversationList {
  return {
    window: window7Days,
    items: [
      {
        conversationId: replayConversationId,
        firstAt: goodRun.startedAt ?? insightsObservedAt,
        lastAt: failedAt,
        runCount: 2,
        failedRunCount: 1,
        latestRunId: failedRunId,
        models: ['fixture-chat'],
      },
    ],
    partial: false,
    capturePolicy: 'metadata_only',
  };
}

const component = {
  componentId: 'aura.runtime.model_inference',
  componentVersion: '1.0.0',
  codeRevision: 'code-1',
  imageDigest: 'a'.repeat(64),
  configurationRevision: 'config-1',
};

const reproducibility = {
  seed: 7,
  clockMode: 'fixed',
  timeZone: 'UTC',
  locale: 'en-US',
  fixtureRevision: 'fixture-1',
  promptRevision: 'prompt-1',
  policyRevision: 'policy-1',
} as const;

const evaluatorRef = { evaluatorId: qualityEvaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' } as const;

function provenance(modelId: string, deploymentRevision: string): EvaluationExecutionProvenance {
  return {
    dataset: { resourceId: qualityDatasetId, resourceVersion: '1.0.0' },
    suite: { resourceId: qualitySuiteId, resourceVersion: '1.0.0' },
    evaluators: [evaluatorRef],
    components: [component],
    model: { modelId, modelVersion: '1.0.0', modelDigest: 'b'.repeat(64) },
    deploymentRevision,
    reproducibility,
  };
}

export function qualityRollup(options: InsightsFixtureOptions): QualityRollup {
  const points = [0.94, 0.95, 0.94, 0.88].map((passRate, index) => ({
    bucketStart: iso((4 - index) * 24 * 3_600_000),
    passed: Math.round(passRate * 100),
    failed: 100 - Math.round(passRate * 100),
    inconclusive: 0,
    passRate,
  }));
  const latest = options.qualityRegressed ? 0.81 : 0.94;
  return {
    window: { from: iso(28 * 24 * 3_600_000), to: insightsObservedAt },
    bucket: 'day',
    overall: { passRate: latest, passed: Math.round(latest * 100), failed: 100 - Math.round(latest * 100), inconclusive: 0 },
    series: [
      {
        suiteId: qualitySuiteId,
        suiteVersion: '1.0.0',
        modelId: 'fixture-chat',
        passRate: latest,
        latestPassRate: latest,
        previousPassRate: 0.88,
        trend: options.qualityRegressed ? 'worse' : 'steady',
        passed: Math.round(latest * 100),
        failed: 100 - Math.round(latest * 100),
        inconclusive: 0,
        points,
      },
    ],
    gotWorse: options.qualityRegressed
      ? [
          {
            regressionId: qualityRegressionId,
            createdAt: insightsObservedAt,
            experimentId: qualityExperimentId,
            baselineId: qualityBaselineId,
            baselineVersion: '1.0.0',
            variantId: 'candidate',
            modelId: 'fixture-chat',
            regressedMetricCount: 1,
            worst: {
              metric: 'quality.pass_rate',
              metricClass: 'quality',
              direction: 'higher_is_better',
              baselineValue: 0.88,
              candidateValue: 0.81,
              difference: -0.07,
              relativeChange: -0.08,
            },
            exampleResultIds: [afterResultId],
          },
        ]
      : [],
    scannedScores: 400,
    partial: false,
    capturePolicy: 'metadata_only',
  };
}

const attribution: EvaluationAttribution = {
  attributionId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddde',
  attributionVersion: '1.0.0',
  regression: { resourceId: qualityRegressionId, resourceVersion: '1.0.0' },
  availability: 'available',
  candidates: [
    {
      rank: 1,
      bindingKind: 'model',
      componentId: null,
      beforeRevision: 'fixture-chat-large',
      afterRevision: 'fixture-chat',
      affectedCohortIds: ['cohort-1'],
      unaffectedCohortIds: [],
      evidence: [{ kind: 'result', id: afterResultId, digest: 'f'.repeat(64), version: '1.0.0' }],
    },
  ],
  capturePolicy: 'metadata_only',
  createdAt: insightsObservedAt,
};

export const qualityRegression: EvaluationRegression = {
  schemaVersion: 1,
  resourceType: 'regression_decision',
  regressionId: qualityRegressionId,
  regressionVersion: '1.0.0',
  experiment: { resourceId: qualityExperimentId, resourceVersion: '1.0.0' },
  baseline: { resourceId: qualityBaselineId, resourceVersion: '1.0.0' },
  variant: {
    variantId: 'candidate',
    components: [component],
    model: { modelId: 'fixture-chat', modelVersion: '1.0.0', modelDigest: 'b'.repeat(64) },
    configurationRevision: 'config-1',
    promptRevision: 'prompt-1',
    policyRevision: 'policy-1',
    deploymentRevision: 'deployment-candidate',
  },
  cohortIds: ['cohort-1'],
  baselineResultIds: [beforeResultId],
  candidateResultIds: [afterResultId],
  comparisons: [
    {
      metric: 'quality.pass_rate',
      metricClass: 'quality',
      evaluator: evaluatorRef,
      unit: 'ratio',
      aggregation: 'mean',
      direction: 'higher_is_better',
      comparisonMode: 'absolute',
      baselineValue: 0.88,
      candidateValue: 0.81,
      difference: -0.07,
      relativeChange: -0.08,
      thresholdValue: 0.05,
      minimumSampleSize: 1,
      baselineSampleSize: 100,
      candidateSampleSize: 100,
      missingEvidencePolicy: 'inconclusive',
      outcome: 'regressed',
    },
  ],
  decision: 'regressed',
  evidenceState: 'complete',
  evidence: [
    { kind: 'result', id: beforeResultId, digest: 'd'.repeat(64), version: '1.0.0' },
    { kind: 'result', id: afterResultId, digest: 'f'.repeat(64), version: '1.0.0' },
    { kind: 'run', id: failedRunId, digest: 'e'.repeat(64), version: '1.0.0' },
  ],
  attribution,
  capturePolicy: 'metadata_only',
  createdAt: insightsObservedAt,
};

export function evaluationResult(resultId: string): EvaluationResult {
  const before = resultId === beforeResultId;
  return {
    schemaVersion: 1,
    resourceType: 'result',
    resultId,
    jobId: '99999999-9999-4999-8999-99999999999a',
    attemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    status: 'completed',
    captureClassification: 'metadata_only',
    scoreCount: 1,
    artifactCount: 0,
    partialEvidence: false,
    reproducible: true,
    provenance: provenance(before ? 'fixture-chat-large' : 'fixture-chat', before ? 'deployment-control' : 'deployment-candidate'),
    createdAt: iso(before ? 2 * 24 * 3_600_000 : 3_600_000),
    completedAt: iso(before ? 2 * 24 * 3_600_000 - 60_000 : 3_540_000),
  };
}

export function evaluationScores(resultId: string): EvaluationScorePage {
  const before = resultId === beforeResultId;
  const score: EvaluationScore = {
    schemaVersion: 1,
    resourceType: 'score',
    scoreId: before ? '12121212-1212-4121-8121-121212121212' : '13131313-1313-4131-8131-131313131313',
    resultId,
    caseId: changedCaseId,
    evaluator: evaluatorRef,
    component,
    metric: 'quality.pass_rate',
    value: before ? 1 : 0,
    outcome: before ? 'pass' : 'fail',
    evidenceStatus: 'observed',
    uncertainty: { method: 'none', lower: before ? 1 : 0, upper: before ? 1 : 0 },
    scoreDisposition: 'deterministic',
    provenance: evaluationResult(resultId).provenance,
    createdAt: insightsObservedAt,
  };
  return { items: [score], nextCursor: null, snapshotAt: insightsObservedAt, partial: false };
}

export function regressionPage(options: InsightsFixtureOptions): EvaluationRegressionPage {
  return {
    items: options.qualityRegressed ? [qualityRegression] : [],
    nextCursor: null,
    snapshotAt: insightsObservedAt,
    partial: false,
  };
}

const unavailable = { status: 503, json: { code: 'service_unavailable', message: 'temporarily unavailable', retryable: true } };

/**
 * Serves the summary endpoints. Returns true when it answered the request. Runs, run detail,
 * inspection and traces for the problem runs are built by the caller (it owns those builders),
 * so only the paths below are answered here.
 */
export async function handleInsightsRequest(
  route: Route,
  path: string,
  url: URL,
  method: string,
  options: InsightsFixtureOptions,
  log: InsightsRequestLog,
): Promise<boolean> {
  if (method !== 'GET') return false;
  const answer = async (json: unknown): Promise<true> => {
    await route.fulfill(options.insightsUnavailable ? unavailable : { json });
    return true;
  };
  if (path.endsWith('/insights/health')) {
    log.healthSummaryRequests += 1;
    return answer(healthSummary(options));
  }
  if (path.endsWith('/insights/usage')) return answer(usageReport());
  if (path.endsWith('/insights/model-prices')) return answer(modelPriceTable);
  if (path.endsWith('/insights/failures')) {
    log.failedRunQueries.push(url.searchParams);
    return answer(failedRunList(options, url.searchParams));
  }
  const logMatch = /\/runs\/([^/]+)\/log$/.exec(path);
  if (logMatch) {
    const runId = decodeURIComponent(logMatch[1] ?? '');
    if (runId === missingRunId) {
      await route.fulfill({ status: 404, json: { code: 'not_found', message: 'run not found', retryable: false } });
      return true;
    }
    return answer(runLog(runId));
  }
  if (path.endsWith('/insights/conversations')) return answer(conversationList());
  const replayMatch = /\/insights\/conversations\/([^/]+)\/replay$/.exec(path);
  if (replayMatch) {
    if (decodeURIComponent(replayMatch[1] ?? '') !== replayConversationId) {
      await route.fulfill({ status: 404, json: { code: 'not_found', message: 'conversation not found', retryable: false } });
      return true;
    }
    return answer(conversationReplay());
  }
  if (path.endsWith('/evaluation/quality')) {
    log.qualityRequests += 1;
    return answer(qualityRollup(options));
  }
  if (path.endsWith('/evaluation/regressions')) return answer(regressionPage(options));
  if (path.endsWith(`/evaluation/regressions/${qualityRegressionId}`)) return answer(qualityRegression);
  if (path.endsWith(`/evaluation/regressions/${qualityRegressionId}/attribution`)) return answer(attribution);
  const scoresMatch = /\/evaluation\/results\/([^/]+)\/scores$/.exec(path);
  if (scoresMatch) return answer(evaluationScores(decodeURIComponent(scoresMatch[1] ?? '')));
  const resultMatch = /\/evaluation\/results\/([^/]+)$/.exec(path);
  if (resultMatch && [beforeResultId, afterResultId].includes(decodeURIComponent(resultMatch[1] ?? ''))) {
    return answer(evaluationResult(decodeURIComponent(resultMatch[1] ?? '')));
  }
  return false;
}
