import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  createInsightsRequestLog,
  failedRun,
  goodRun,
  handleInsightsRequest,
  missingRunId,
  runPage as problemRunPage,
  slowRun,
  type InsightsFixtureOptions,
  type InsightsRequestLog,
} from './observatory-insights-fixture';
import { openDestination, pageHeading, sectionTabs } from './observatory-nav';

// Keep the normal fixture inside the freshness window. Stale-state coverage
// opts into the explicitly old timestamp below instead of making every live
// update test depend on the calendar date.
export const observedAt = new Date(Date.now() - 30_000).toISOString();
export const oldObservedAt = new Date(Date.now() - 10 * 60_000).toISOString();
export const runId = '6f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a01';
export const comparisonRunId = '7f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a02';
export const traceId = '0123456789abcdef0123456789abcdef';
export const actionId = 'fda9d3fb-79c7-472b-bf18-1c76a9ec4f25';
export const fixtureCsrfToken = 'fixture-observatory-csrf-token-0123456789abcdef';

export type FixtureHealthState = 'healthy' | 'delayed' | 'partial' | 'degraded' | 'unavailable';

export const overview = (
  state: 'healthy' | 'degraded' | 'unavailable' = 'healthy',
  stale = false,
  healthState: FixtureHealthState = state === 'healthy' ? 'healthy' : 'degraded',
  runCount = 1,
) => ({
  observedAt: stale ? oldObservedAt : observedAt,
  systemState: state,
  ingest: {
    state,
    counts: {
      accepted: 12,
      rejected: 1,
      duplicate: 2,
      malformed: 1,
      storageFailure: state === 'degraded' ? 1 : 0,
    },
    lastAcceptedAt: observedAt,
    lastFailureAt: state === 'healthy' ? null : observedAt,
  },
  observationCount: 12,
  runCount,
  latestObservationId: 'b8fb4c57-95a8-46b4-9d8f-5c11fb8c7c22',
  health: {
    snapshotId: '3cbd2a62-8a4e-4596-9e59-9fd2d52a5de5',
    observedAt: stale ? oldObservedAt : observedAt,
    state: healthState,
    intakeLagMs: healthState === 'healthy' ? 120 : 7200,
    visibilityWatermark: 10,
    visibilityLagCount: state === 'healthy' ? 0 : 2,
    rejectionReasons: [{ reason: 'schema_validation', count: 1 }],
    duplicateCount: 2,
    storageLatency: { sampleCount: 12, latestMs: 18, p50Ms: 20, p95Ms: 42 },
    queryLatency: { sampleCount: 6, latestMs: 11, p50Ms: 12, p95Ms: 24 },
    queryFreshnessLagMs: healthState === 'healthy' ? 160 : 7400,
    workerHeartbeatAt: observedAt,
    workerHeartbeatAgeMs: healthState === 'healthy' ? 500 : 80000,
    backlogCount: healthState === 'healthy' ? 0 : 4,
    oldestBacklogAgeMs: healthState === 'healthy' ? null : 120000,
  },
});

export const healthHistory = {
  items: [
    overview('healthy').health,
    { ...overview('degraded').health, snapshotId: '0baf6fc7-2c63-49e3-8740-0b707aaeb2dd' },
  ],
  nextCursor: null,
  snapshotAt: observedAt,
};

export const run = {
  runId,
  status: 'succeeded',
  startedAt: '2026-10-15T08:59:55.000Z',
  finishedAt: observedAt,
  durationMs: 5000,
  model: 'fixture-chat',
  deploymentId: 'dev-local',
  componentIds: ['aura.core.api', 'aura.core.worker'],
  traceId,
};
export const comparisonRun = {
  ...run,
  runId: comparisonRunId,
  status: 'failed',
  durationMs: 6200,
  model: 'fixture-chat-v2',
  deploymentId: 'dev-canary',
  traceId: '1123456789abcdef0123456789abcdef',
};
export const staleCatalogueRun = {
  ...run,
  runId: '8f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a03',
  traceId: '2123456789abcdef0123456789abcdef',
};

export const componentHealth = {
  sampleCount: 4,
  latencyP50Ms: 21,
  latencyP95Ms: 44,
  errorRate: 0.25,
  outcomes: { succeeded: 3, failed: 1, cancelled: 0, unknown: 0 },
};

export const analyticsCatalogue = {
  snapshotAt: observedAt,
  capturePolicy: 'metadata_only',
  limits: {
    defaultWindowHours: 24,
    maximumWindowDays: 31,
    maximumPointsPerSeries: 200,
    maximumSeries: 12,
    maximumBreakdowns: 50,
    maximumScannedRows: 1000000,
    executionTimeoutMs: 5000,
  },
  items: [
    {
      metric: 'operation_duration_ms',
      unit: 'milliseconds',
      focusAreas: ['all'],
      supportedAggregations: ['average', 'p50', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'available',
      unavailableSignals: [],
    },
    {
      metric: 'inference_duration_ms',
      unit: 'milliseconds',
      focusAreas: ['model'],
      supportedAggregations: ['average', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'available',
      unavailableSignals: ['model_identity'],
    },
    {
      metric: 'queue_wait_ms',
      unit: 'milliseconds',
      focusAreas: ['queue'],
      supportedAggregations: ['average', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'no_data',
      unavailableSignals: ['measurement'],
    },
    {
      metric: 'document_retrieval_duration_ms',
      unit: 'milliseconds',
      focusAreas: ['retrieval'],
      supportedAggregations: ['average', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'available',
      unavailableSignals: [],
    },
    {
      metric: 'tool_execution_duration_ms',
      unit: 'milliseconds',
      focusAreas: ['tool'],
      supportedAggregations: ['average', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'available',
      unavailableSignals: [],
    },
    {
      metric: 'memory_operation_duration_ms',
      unit: 'milliseconds',
      focusAreas: ['memory'],
      supportedAggregations: ['average', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'available',
      unavailableSignals: [],
    },
    {
      metric: 'reminder_scheduler_scan_duration_ms',
      unit: 'milliseconds',
      focusAreas: ['automation'],
      supportedAggregations: ['average', 'p95'],
      supportedGroupings: ['none', 'component'],
      availability: 'available',
      unavailableSignals: [],
    },
  ],
};

export const analyticsSnapshot = {
  snapshotAt: observedAt,
  percentileMethod: 'clickhouse_quantile_exact',
  capturePolicy: 'metadata_only',
  query: {
    metric: 'operation_duration_ms',
    unit: 'milliseconds',
    aggregation: 'p95',
    focus: 'all',
    from: '2026-10-14T00:00:00.000Z',
    to: observedAt,
    bucket: 'one_hour',
    bucketSeconds: 3600,
    groupBy: 'component',
    filters: {},
    seriesLimit: 12,
    pointLimit: 200,
  },
  series: [
    {
      seriesKey: 'operation-api',
      facets: { component: 'aura.core.api' },
      availability: 'available',
      partial: false,
      summary: {
        sampleCount: 4,
        minimum: 10,
        maximum: 60,
        average: 30,
        p50: 25,
        p90: 52,
        p95: 58,
        p99: 60,
        ratePerInterval: null,
        rateIntervalSeconds: null,
      },
      points: [
        {
          startAt: observedAt,
          endAt: observedAt,
          value: 58,
          sampleCount: 4,
          availability: 'available',
          partial: false,
        },
      ],
    },
  ],
  breakdowns: [{ groupBy: 'outcome', value: 'succeeded', count: 4, partial: false }],
  freshness: { latestObservedAt: observedAt, lagMs: 120, state: 'fresh' },
  partial: false,
  partialReasons: [],
  unavailableSignals: [],
  scan: { scannedRows: 4, scanLimit: 1000000, executionMs: 12, executionLimitMs: 5000 },
};

export function runDetail() {
  return {
    ...run,
    observations: [
      {
        observationId: 'a3fdc06f-88ad-4a05-970d-f8b7c8cfb1cc',
        observedAt,
        componentId: 'aura.core.api',
        componentVersion: '1.2.0',
        operation: 'request',
        measurement: { name: 'duration', value: 21, unit: 'milliseconds' },
        outcome: 'succeeded',
        deploymentId: 'dev-local',
        serviceRole: 'api',
        capturePolicy: 'metadata_only',
      },
      {
        observationId: 'bb03bb2c-c2d9-4ba9-9e46-79e6fa5c3868',
        observedAt,
        componentId: 'aura.core.worker',
        componentVersion: '1.2.0',
        operation: 'job',
        measurement: { name: 'duration', value: 44, unit: 'milliseconds' },
        outcome: 'succeeded',
        deploymentId: 'dev-local',
        serviceRole: 'worker',
        capturePolicy: 'metadata_only',
      },
      {
        observationId: 'c4a5d06f-99be-4b16-a05e-e9c8d7d2a4dd',
        observedAt,
        componentId: 'aura.core.api',
        componentVersion: '1.2.0',
        operation: 'request',
        measurement: { name: 'tool.calls', value: 3, unit: 'count' },
        outcome: 'succeeded',
        deploymentId: 'dev-local',
        serviceRole: 'api',
        capturePolicy: 'metadata_only',
      },
    ],
    partial: false,
    nextCursor: null as string | null,
  };
}

export function traceDetail(spanCount = 3) {
  const baseSpans = [
    {
      spanId: 'aaaaaaaaaaaaaaaa',
      parentSpanId: null,
      componentId: 'aura.core.api',
      operation: 'request',
      startedAt: '2026-10-15T08:59:55.000Z',
      durationMs: 5000,
      outcome: 'succeeded',
      depth: 0,
      partial: false,
    },
    {
      spanId: 'bbbbbbbbbbbbbbbb',
      parentSpanId: 'aaaaaaaaaaaaaaaa',
      componentId: 'aura.core.worker',
      operation: 'job',
      startedAt: '2026-10-15T08:59:56.000Z',
      durationMs: 3200,
      outcome: 'succeeded',
      depth: 1,
      partial: false,
    },
    {
      spanId: 'cccccccccccccccc',
      parentSpanId: 'missing-parent-1',
      componentId: 'aura.core.scheduler',
      operation: 'schedule',
      startedAt: '2026-10-15T08:59:57.000Z',
      durationMs: 100,
      outcome: 'unknown',
      depth: 0,
      partial: true,
    },
  ];
  const spans = spanCount <= baseSpans.length
    ? baseSpans.slice(0, spanCount)
    : Array.from({ length: spanCount }, (_, index) => ({
        spanId: (index + 1).toString(16).padStart(16, '0'),
        parentSpanId: index === 0 ? null : '0000000000000001',
        componentId: ['aura.core.api', 'aura.core.worker', 'aura.core.scheduler'][index % 3],
        operation: index === spanCount - 1 ? 'final-large-span' : ['request', 'job', 'schedule'][index % 3],
        startedAt: new Date(Date.parse('2026-10-15T08:59:55.000Z') + index * 10).toISOString(),
        durationMs: Math.max(1, 5000 - index),
        outcome: index % 17 === 0 ? 'failed' : 'succeeded',
        depth: index === 0 ? 0 : 1,
        partial: index % 29 === 0,
      }));
  return {
    traceId,
    runId,
    partial: true,
    nextCursor: null as string | null,
    spans,
  };
}

export const inspectionEvidenceIds = {
  request: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a10',
  context: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a11',
  prompt: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a12',
  generation: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a13',
  thinking: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a14',
  tool: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a15',
  toolResult: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a16',
  routing: '4a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a17',
} as const;

export type InspectionFixtureMode = 'metadata' | 'full' | 'partial' | 'deleted' | 'large';

export function runInspection(
  mode: InspectionFixtureMode = 'metadata',
  version = 1,
  inspectedRunId = runId,
  evidenceMedia: 'text' | 'image' = 'text',
) {
  const captured = mode === 'full' || mode === 'large';
  const deleted = mode === 'deleted';
  const manifest = (key: keyof typeof inspectionEvidenceIds, kind: string, state = captured ? 'captured' : deleted ? 'deleted' : 'excluded') => ({
    evidenceId: inspectionEvidenceIds[key],
    eventId: `5a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a${10 + Object.keys(inspectionEvidenceIds).indexOf(key)}`,
    sequence: Object.keys(inspectionEvidenceIds).indexOf(key) + 1,
    kind,
    captureState: state,
    mediaClassification: evidenceMedia === 'image' && key === 'request' ? 'image' : kind === 'model_routing' ? 'structured' : 'text',
    mediaType: evidenceMedia === 'image' && key === 'request' ? 'image/png' : kind === 'model_routing' ? 'application/json' : 'text/plain',
    digest: state === 'captured' ? `sha256-${key}-${version}` : null,
    // Keep the fixture manifest truthful so hardened media validation accepts
    // the exact JSON body returned by the evidence route.
    byteCount: state === 'captured' ? (evidenceMedia === 'image' && key === 'request' ? 19 : 168) : 0,
    capturedAt: observedAt,
    reason: state === 'excluded' ? 'capture_disabled' : state === 'deleted' ? 'manually_deleted' : null,
  });
  const step = (
    sequence: number,
    category: string,
    label: string,
    durationMs: number,
    evidence: unknown[] = [],
    state = 'succeeded',
    measurementCount = 1,
  ) => ({
    stepId: `7a4f1d14-2adf-4e6d-9cc8-${String(sequence).padStart(12, '0')}`,
    parentStepId: null,
    spanId: null,
    parentSpanId: null,
    sequence,
    category,
    label,
    state,
    startedAt: observedAt,
    finishedAt: observedAt,
    durationMs,
    depth: 0,
    measurements: Array.from({ length: measurementCount }, (_, index) => ({
      name: `${category}.${index === 0 ? 'duration' : `measurement_${index + 1}`}`,
      value: index === 0 ? durationMs : index,
      unit: index === 0 ? 'milliseconds' : 'count',
    })),
    evidence,
    partial: state === 'unavailable',
    partialReasons: state === 'unavailable' ? ['provider_hidden_reasoning_excluded'] : [],
  });
  const steps = mode === 'large'
    ? Array.from({ length: 220 }, (_, index) => {
        const categories = ['admission', 'context', 'prompt', 'routing', 'generation', 'thinking', 'tool', 'persistence', 'delivery'];
        const category = categories[index % categories.length];
        const label = index === 219 ? 'final-large-step' : `${category} record ${index + 1}`;
        return step(index + 1, category, label, 1, [], 'succeeded', index === 0 ? 24 : 1);
      })
    : [
        step(1, 'admission', 'Request admission', 1200, [manifest('request', 'admitted_request')]),
        step(2, 'context', 'Context & retrieval', 800, [manifest('context', 'document_chunk')]),
        step(3, 'prompt', 'Prompt construction', 140, [manifest('prompt', 'compiled_prompt')]),
        step(4, 'routing', 'Model routing', 35, [manifest('routing', 'model_routing')]),
        step(5, 'generation', 'Generation', 2300, [manifest('generation', 'generation_output')]),
        step(6, 'thinking', 'Displayed thinking', 160, [manifest('thinking', 'displayed_thinking')], 'succeeded'),
        step(7, 'tool', 'Tools & policy', 420, [manifest('tool', 'tool_arguments'), manifest('toolResult', 'tool_result')]),
        step(8, 'persistence', 'Persistence', 90),
        step(9, 'delivery', 'Streaming & delivery', 55),
      ];
  if (mode === 'partial') {
    steps[1] = { ...steps[1], partial: true, partialReasons: ['queue_pressure'], evidence: [manifest('context', 'document_chunk', 'partial')] };
  }
  return {
    schemaVersion: 1,
    runId: inspectedRunId,
    traceId: inspectedRunId === comparisonRunId ? comparisonRun.traceId : traceId,
    status: 'succeeded',
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: version === 2 ? 6200 : 5000,
    steps,
    completeness: {
      state: deleted ? 'deleted' : mode === 'partial' || mode === 'metadata' ? 'partial' : 'complete',
      expectedEvidenceCount: captured ? 8 : 9,
      capturedEvidenceCount: captured ? 8 : 0,
      excludedEvidenceCount: mode === 'metadata' ? 8 : 0,
      partialEvidenceCount: mode === 'partial' ? 1 : 0,
      droppedEvidenceCount: 0,
      deletedEvidenceCount: deleted ? 8 : 0,
      reasons: deleted ? ['manually_deleted'] : mode === 'metadata' ? ['capture_disabled'] : mode === 'partial' ? ['queue_pressure'] : [],
    },
    snapshotAt: new Date(Date.parse(observedAt) + version * 1000).toISOString(),
    partial: mode === 'partial' || mode === 'metadata',
    partialReasons: mode === 'metadata' ? ['capture_disabled'] : mode === 'partial' ? ['queue_pressure'] : [],
    nextCursor: mode === 'large' ? 'large-next-page' : null,
  };
}

export function comparisonDetail() {
  const marker = (
    value: string | null,
    availability: 'available' | 'missing' | 'unavailable' = value ? 'available' : 'missing',
  ) => ({ availability, value });
  const span = (side: 'left' | 'right') => ({
    spanId: side === 'left' ? 'aaaaaaaaaaaaaaaa' : 'bbbbbbbbbbbbbbbb',
    parentSpanId: null,
    componentId: 'aura.core.api',
    componentVersion: side === 'left' ? '1.2.0' : '1.3.0',
    operation: 'request',
    startedAt: observedAt,
    durationMs: side === 'left' ? 100 : 120,
    outcome: side === 'left' ? 'succeeded' : 'failed',
    partial: false,
  });
  const side = (role: 'left' | 'right', id: string) => ({
    role,
    runId: id,
    evidence: 'available',
    status: role === 'left' ? 'succeeded' : 'failed',
    outcome: role === 'left' ? 'succeeded' : 'failed',
    startedAt: observedAt,
    finishedAt: observedAt,
    durationMs: role === 'left' ? 5000 : 6200,
    traceId: role === 'left' ? traceId : '1123456789abcdef0123456789abcdef',
    modelId: marker(role === 'left' ? 'fixture-chat' : 'fixture-chat-v2'),
    modelVersion: marker('v1'),
    deploymentId: marker(role === 'left' ? 'dev-local' : 'dev-canary'),
    gitCommit: marker(role === 'left' ? 'abcdef1' : 'abcdef2'),
    imageVersion: marker(role === 'left' ? 'image-a' : 'image-b'),
    configurationVersion: marker('config-a'),
    agentRevision: marker('agent-a'),
    promptBundleRevision: marker('bundle-a'),
    policyRevision: marker('policy-a'),
    componentVersions: [
      { componentId: 'aura.core.api', version: marker(role === 'left' ? '1.2.0' : '1.3.0') },
    ],
    partial: false,
  });
  return {
    snapshotAt: observedAt,
    left: side('left', runId),
    right: side('right', comparisonRunId),
    markerCorrelations: [
      {
        marker: 'deployment_id',
        state: 'changed',
        left: marker('dev-local'),
        right: marker('dev-canary'),
      },
      {
        marker: 'policy_revision',
        state: 'equal',
        left: marker('policy-a'),
        right: marker('policy-a'),
      },
    ],
    components: [
      {
        componentId: 'aura.core.api',
        operation: 'request',
        alignment: 'matched',
        left: {
          componentVersion: marker('1.2.0'),
          durationMs: 100,
          outcome: 'succeeded',
          spanCount: 1,
          partial: false,
        },
        right: {
          componentVersion: marker('1.3.0'),
          durationMs: 120,
          outcome: 'failed',
          spanCount: 1,
          partial: false,
        },
        measurements: [
          {
            name: 'duration_ms',
            unit: 'milliseconds',
            state: 'changed',
            left: { availability: 'available', value: 100 },
            right: { availability: 'available', value: 120 },
            absoluteDelta: 20,
          },
        ],
      },
    ],
    trace: {
      leftTraceId: traceId,
      rightTraceId: '1123456789abcdef0123456789abcdef',
      leftEvidence: 'available',
      rightEvidence: 'available',
      leftIntegrity: ['complete'],
      rightIntegrity: ['complete'],
      alignedSpans: [
        {
          alignmentKey: 'aura.core.api:request:root',
          alignment: 'matched',
          left: span('left'),
          right: span('right'),
          leftIntegrity: ['complete'],
          rightIntegrity: ['complete'],
        },
      ],
      partial: false,
    },
    freshness: { latestObservedAt: observedAt as string | null, lagMs: 50 as number | null, state: 'fresh' },
    partial: false,
    partialReasons: [] as string[],
    unavailableMarkerCount: 0,
    scan: { scannedRows: 2, scanLimit: 1000000, executionMs: 4, executionLimitMs: 5000 },
    limits: {
      runCount: 2,
      maximumObservationsPerRun: 10000,
      maximumSpansPerRun: 5000,
      maximumMeasurements: 2000,
      maximumScannedRows: 1000000,
      executionTimeoutMs: 5000,
    },
    capturePolicy: 'metadata_only',
  };
}

export type FixtureOptions = {
  anonymous?: boolean;
  identityUnavailable?: boolean;
  identityFailures?: number;
  logoutStatuses?: number[];
  csrfTokens?: string[];
  expireNextRuns?: boolean;
  stale?: boolean;
  unavailable?: boolean;
  analyticsFailure?:
    | 'malformed'
    | 'private-marker'
    | 'rejected'
    | 'partial'
    | 'sparse'
    | 'stale'
    | 'multi-series'
    | 'many-points';
  sseDisconnected?: boolean;
  retentionFailure?: boolean;
  partial?: boolean;
  healthUnavailable?: boolean;
  emptyHealthHistory?: boolean;
  healthChanged?: boolean;
  healthState?: FixtureHealthState;
  deferAfterLogout?: boolean;
  deferCatalogue?: boolean;
  sseFlapping?: boolean;
  componentStale?: boolean;
  componentTopology?: 'declared' | 'multi-version' | 'partial' | 'unavailable' | 'empty';
  detailFailure?: 'definition' | 'dependencies' | 'malformed' | 'malformed-topology';
  comparisonFailure?:
    | 'malformed'
    | 'rejected'
    | 'unavailable'
    | 'partial'
    | 'freshness-unavailable'
    | 'unavailable-marker';
  comparisonRecovers?: boolean;
  runsEmpty?: boolean;
  multipleRuns?: boolean;
  reconcileRuns?: boolean;
  runAppearsAfterAttempts?: number;
  replaceRunAfterAttempts?: number;
  runCount?: number;
  runsRefreshFailure?: boolean;
  traceRefreshFailure?: boolean;
  traceInitialFailure?: boolean;
  traceUnavailable?: boolean;
  traceMaterializesAfterAttempts?: number;
  runsNextCursor?: string | null;
  largeTrace?: boolean;
  largeComponents?: boolean;
  runInspection?: InspectionFixtureMode;
  evidenceMedia?: 'text' | 'image';
  deferEvidence?: boolean;
  evidenceDeletionStatus?: 'accepted' | 'in_progress' | 'completed';
  /** Health, Problems and Quality summary endpoints (see observatory-insights-fixture.ts). */
  insights?: InsightsFixtureOptions;
};

export type FixtureHandle = {
  apiRequests: Array<{ method: string; path: string; resourceType: string }>;
  retentionRequests: Array<{
    action: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }>;
  logoutRequests: Array<{ headers: Record<string, string> }>;
  deferredKinds: Set<string>;
  analyticsQueryUrls: string[];
  comparisonRequests: Array<{ leftRunId?: string; rightRunId?: string }>;
  runsRequests: Array<void>;
  runDetailRequests: Array<void>;
  runDetailRequestTimes: Array<number>;
  traceRequests: Array<void>;
  inspectionRequests: Array<void>;
  evidenceRequests: Array<string>;
  evidenceDeletionRequests: Array<void>;
  releaseEvidence: () => void;
  markEvidenceDeleted: () => void;
  releaseDeferred: () => void;
  failCatalogueRefresh: () => void;
  restoreIdentity: () => void;
  expireSession: () => void;
  insights: InsightsRequestLog;
  deliveredKinds: Set<string>;
};

export async function installFixture(page: Page, options: FixtureOptions = {}): Promise<FixtureHandle> {
  const apiRequests: Array<{ method: string; path: string; resourceType: string }> = [];
  const retentionRequests: Array<{
    action: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }> = [];
  const logoutRequests: Array<{ headers: Record<string, string> }> = [];
  const deferredKinds = new Set<string>();
  /** Deferred kinds whose response has been handed to the page after releaseDeferred(). */
  const deliveredKinds = new Set<string>();
  const analyticsQueryUrls: string[] = [];
  const comparisonRequests: Array<{ leftRunId?: string; rightRunId?: string }> = [];
  const runsRequests: Array<void> = [];
  const runDetailRequestLog: Array<void> = [];
  const runDetailRequestTimes: Array<number> = [];
  const traceRequests: Array<void> = [];
  const inspectionRequests: Array<void> = [];
  const evidenceRequests: Array<string> = [];
  const evidenceDeletionRequests: Array<void> = [];
  const deferredEvidenceResolvers: Array<() => void> = [];
  const deferredResolvers: Array<() => void> = [];
  let actionPolls = 0;
  let namedObservationReconciled = false;
  let loggedOut = options.anonymous ?? false;
  let identityUnavailable = options.identityUnavailable ?? false;
  let identityAttempts = 0;
  let logoutAttempts = 0;
  let sessionTokenIndex = 0;
  let expireSessionRequested = false;
  let healthChanged = false;
  let detailFailureAttempts = 0;
  let componentRefreshFailure = false;
  let runListRequests = 0;
  let runDetailRequests = 0;
  let inspectionMode: InspectionFixtureMode = options.runInspection ?? 'metadata';
  const insightsLog = createInsightsRequestLog();

  /**
   * Problems scenario (options.insights.problems): one failed run and one good run of the same
   * model and part of Aura, so "Compare with a good run" has a match, plus one run id that no
   * longer exists. Detail, steps and traces reuse the builders above with the ids swapped.
   */
  const problemRuns = new Map([failedRun, goodRun, slowRun].map((item) => [item.runId, item]));
  const handleProblemRunRequest = async (
    route: Route,
    path: string,
    url: URL,
    request: ReturnType<Route['request']>,
  ): Promise<boolean> => {
    const method = request.method();
    if (path.endsWith('/runs') && method === 'GET') {
      insightsLog.runListQueries.push(url.searchParams);
      await route.fulfill({ json: problemRunPage(url.searchParams) });
      return true;
    }
    const runMatch = /\/runs\/([^/]+)(\/inspection)?$/.exec(path);
    if (runMatch && method === 'GET') {
      const id = decodeURIComponent(runMatch[1] ?? '');
      const summary = problemRuns.get(id);
      if (!summary) {
        if (id === missingRunId) {
          await route.fulfill({ status: 404, json: { code: 'not_found', message: 'run not found', retryable: false } });
          return true;
        }
        return false;
      }
      if (runMatch[2]) {
        const inspection = runInspection('metadata', 1, id);
        await route.fulfill({
          json: {
            ...inspection,
            traceId: summary.traceId,
            status: summary.status,
            startedAt: summary.startedAt,
            finishedAt: summary.finishedAt,
            durationMs: summary.durationMs,
            steps: inspection.steps.map((step) =>
              summary.status === 'failed' && step.category === 'generation'
                ? { ...step, state: 'failed', durationMs: 29_500 }
                : step,
            ),
          },
        });
        return true;
      }
      await route.fulfill({ json: { ...runDetail(), ...summary } });
      return true;
    }
    const traceMatch = /\/traces\/([^/]+)$/.exec(path);
    const traceRun = [...problemRuns.values()].find((item) => item.traceId && traceMatch?.[1] === item.traceId);
    if (traceMatch && traceRun) {
      await route.fulfill({
        json: {
          ...traceDetail(2),
          traceId: traceRun.traceId,
          runId: traceRun.runId,
          partial: false,
        },
      });
      return true;
    }
    if (path.endsWith('/run-comparisons/query') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { leftRunId?: string; rightRunId?: string };
      comparisonRequests.push(body);
      const detail = comparisonDetail();
      const left = problemRuns.get(body.leftRunId ?? '') ?? goodRun;
      const right = problemRuns.get(body.rightRunId ?? '') ?? failedRun;
      const side = (base: typeof detail.left, summary: typeof left) => ({
        ...base,
        runId: summary.runId,
        status: summary.status,
        outcome: summary.status === 'failed' ? 'failed' : 'succeeded',
        durationMs: summary.durationMs,
        traceId: summary.traceId,
      });
      await route.fulfill({
        json: { ...detail, left: side(detail.left, left), right: side(detail.right, right) },
      });
      return true;
    }
    return false;
  };

  if (options.sseFlapping) {
    await page.addInitScript(() => {
      class FlappingEventSource {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSED = 2;
        readonly url: string;
        readonly withCredentials = true;
        readyState = FlappingEventSource.CONNECTING;
        onopen: (() => void) | null = null;
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: ((event: Event) => void) | null = null;
        private closed = false;
        constructor(url: string) {
          this.url = url;
          const flap = (): void => {
            if (this.closed) return;
            this.readyState = FlappingEventSource.OPEN;
            this.onopen?.();
            this.readyState = FlappingEventSource.CONNECTING;
            this.onerror?.(new Event('error'));
            setTimeout(flap, 100);
          };
          setTimeout(flap, 100);
        }
        addEventListener(): void { /* The fixture emits no data frames. */ }
        close(): void { this.closed = true; this.readyState = FlappingEventSource.CLOSED; }
      }
      Object.defineProperty(window, 'EventSource', { configurable: true, writable: true, value: FlappingEventSource });
    });
  }

  const defer = async (kind: string): Promise<void> => {
    if (!options.deferAfterLogout && !(kind === 'catalogue' && options.deferCatalogue)) return;
    deferredKinds.add(kind);
    await new Promise<void>((resolve) => deferredResolvers.push(resolve));
  };

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    apiRequests.push({ method: request.method(), path, resourceType: request.resourceType() });
    if (path.endsWith('/auth/logout') && request.method() === 'POST') {
      logoutRequests.push({ headers: request.headers() });
      const status = options.logoutStatuses?.[logoutAttempts++] ?? 204;
      if (status === 204 || status === 401) loggedOut = true;
      await route.fulfill(
        status === 204
          ? { status }
          : { status, json: { code: status === 401 ? 'session_required' : 'logout_unavailable' } },
      );
      return;
    }
    if (path.endsWith('/auth/me')) {
      if (identityUnavailable || identityAttempts++ < (options.identityFailures ?? 0)) {
        await route.fulfill({ status: 503, json: { code: 'identity_unavailable' } });
        return;
      }
      if (loggedOut) {
        await route.fulfill({ status: 401, json: { code: 'session_required' } });
        return;
      }
      const csrfToken =
        options.csrfTokens?.[
          Math.min(sessionTokenIndex++, (options.csrfTokens?.length ?? 1) - 1)
        ] ?? fixtureCsrfToken;
      await route.fulfill({ json: { csrfToken } });
      return;
    }
    if (await handleInsightsRequest(route, path, url, request.method(), options.insights ?? {}, insightsLog)) {
      return;
    }
    if (options.insights?.problems && (await handleProblemRunRequest(route, path, url, request))) {
      return;
    }
    if (path.endsWith('/overview')) {
      const currentHealthState = healthChanged
        ? 'delayed'
        : (options.healthState ?? (options.sseDisconnected ? 'degraded' : 'healthy'));
      const currentOverview = overview(
        options.sseDisconnected ? 'degraded' : 'healthy',
        options.stale,
        currentHealthState,
        options.runCount ?? 1,
      );
      await route.fulfill({
        status: options.unavailable ? 503 : 200,
        json: options.unavailable
          ? {
              code: 'service_unavailable',
              message: 'temporarily unavailable',
              retryable: true,
              traceId,
            }
          : {
              ...currentOverview,
              observationCount: namedObservationReconciled ? 13 : currentOverview.observationCount,
            },
      });
      return;
    }
    if (path.endsWith('/health/history')) {
      const currentHistory = options.emptyHealthHistory
        ? { ...healthHistory, items: [] }
        : healthChanged
          ? {
              ...healthHistory,
              items: [
                {
                  ...healthHistory.items[0],
                  state: 'delayed',
                  intakeLagMs: 7200,
                  snapshotId: '9a8b7c6d-5e4f-4321-9abc-def012345678',
                },
                ...healthHistory.items.slice(1),
              ],
            }
          : healthHistory;
      await route.fulfill(
        options.healthUnavailable
          ? {
              status: 503,
              json: {
                code: 'service_unavailable',
                message: 'health history unavailable',
                retryable: true,
                traceId,
              },
            }
          : { json: currentHistory },
      );
      return;
    }
    if (path.endsWith('/runs') && request.method() === 'GET') {
      runsRequests.push(undefined);
      const currentRunListRequest = runListRequests++;
      const laggingRunCatalogue = options.reconcileRuns && currentRunListRequest === 0;
      const delayedRunCatalogue = options.runAppearsAfterAttempts !== undefined && currentRunListRequest < options.runAppearsAfterAttempts;
      const staleRunIdentity = options.replaceRunAfterAttempts !== undefined && currentRunListRequest < options.replaceRunAfterAttempts;
      if (options.expireNextRuns && expireSessionRequested) {
        expireSessionRequested = false;
        loggedOut = true;
        await route.fulfill({ status: 401, json: { code: 'session_required' } });
        return;
      }
      if (options.partial) {
        await route.abort('failed');
        return;
      }
      if (options.runsRefreshFailure && currentRunListRequest > 0) {
        await route.abort('failed');
        return;
      }
      await route.fulfill({
        json: {
          items: options.runsEmpty || laggingRunCatalogue || delayedRunCatalogue
            ? []
            : options.multipleRuns || options.comparisonFailure
              ? [run, comparisonRun]
              : [staleRunIdentity ? staleCatalogueRun : run],
          nextCursor: options.runsNextCursor ?? null,
          snapshotAt: observedAt,
          latestObservationId: 'b8fb4c57-95a8-46b4-9d8f-5c11fb8c7c22',
        },
      });
      return;
    }
    if (path.endsWith('/run-comparisons/query') && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as {
        leftRunId?: string;
        rightRunId?: string;
      };
      comparisonRequests.push(body);
      if (options.comparisonFailure === 'malformed') {
        await route.fulfill({
          json: { snapshotAt: observedAt, capturePolicy: 'metadata_only', components: [] },
        });
        return;
      }
      if (options.comparisonFailure === 'rejected') {
        await route.fulfill({
          status: 422,
          json: {
            code: 'comparison_rejected',
            message: 'selected run is not retained',
            retryable: false,
            traceId,
          },
        });
        return;
      }
      if (
        options.comparisonFailure === 'unavailable' &&
        !(options.comparisonRecovers && comparisonRequests.length > 1)
      ) {
        await route.fulfill({
          status: 503,
          json: {
            code: 'comparison_unavailable',
            message: 'comparison unavailable',
            retryable: true,
            traceId,
          },
        });
        return;
      }
      const result = comparisonDetail();
      if (options.comparisonFailure === 'partial') {
        result.partial = true;
        result.partialReasons = ['incomplete_run'];
        result.trace.partial = true;
      }
      if (options.comparisonFailure === 'freshness-unavailable') {
        result.freshness = { latestObservedAt: null, lagMs: null, state: 'unavailable' };
        result.unavailableMarkerCount = 1;
        result.markerCorrelations = [
          {
            marker: 'policy_revision',
            state: 'unavailable',
            left: { availability: 'unavailable', value: null },
            right: { availability: 'available', value: 'policy-a' },
          },
        ];
      }
      if (options.comparisonFailure === 'unavailable-marker') {
        result.unavailableMarkerCount = 1;
        result.markerCorrelations = [
          {
            marker: 'policy_revision',
            state: 'unavailable',
            left: { availability: 'unavailable', value: null },
            right: { availability: 'available', value: 'policy-a' },
          },
        ];
      }
      await route.fulfill({ json: result });
      return;
    }
    const inspectedRunId = path.endsWith(`/runs/${runId}/inspection`)
      ? runId
      : path.endsWith(`/runs/${comparisonRunId}/inspection`)
        ? comparisonRunId
        : null;
    if (inspectedRunId && request.method() === 'GET') {
      inspectionRequests.push(undefined);
      await route.fulfill({
        json: runInspection(inspectionMode, inspectionRequests.length, inspectedRunId, options.evidenceMedia),
      });
      return;
    }
    if (path.includes(`/runs/${runId}/evidence/`) && request.method() === 'GET') {
      const evidenceId = path.slice(path.lastIndexOf('/') + 1);
      evidenceRequests.push(evidenceId);
      if (options.deferEvidence) await new Promise<void>((resolve) => deferredEvidenceResolvers.push(resolve));
      const imageEvidence = options.evidenceMedia === 'image' && evidenceId === inspectionEvidenceIds.request;
      await route.fulfill({
        status: 200,
        headers: { 'content-type': imageEvidence ? 'image/png' : 'text/plain', 'cache-control': 'no-store' },
        body: imageEvidence
          ? 'fixture-image-bytes'
          : JSON.stringify({
              safeFixtureText: 'Captured fixture evidence',
              hostileMarkup: '<script>window.__evidence_executed = true</script>',
              evidenceId,
            }),
      });
      return;
    }
    if (path.endsWith(`/runs/${runId}/evidence`) && request.method() === 'DELETE') {
      evidenceDeletionRequests.push(undefined);
      const deletionStatus = options.evidenceDeletionStatus ?? 'completed';
      if (deletionStatus === 'completed')
      inspectionMode = 'deleted';
      await route.fulfill({
        json: {
          schemaVersion: 1,
          deletionId: '6a4f1d14-2adf-4e6d-9cc8-67a9ad4e9a10',
          runId,
          status: deletionStatus,
          requestedAt: observedAt,
          completedAt: deletionStatus === 'completed' ? observedAt : null,
          deletedEvidenceCount: evidenceRequests.length,
          auditMode: 'content_free',
          failureCode: null,
        },
      });
      return;
    }
    if (path.endsWith(`/runs/${runId}`)) {
      await defer('run');
      runDetailRequestLog.push(undefined);
      runDetailRequestTimes.push(Date.now());
      const currentRunDetailRequest = runDetailRequests++;
      const delayedTrace = options.traceMaterializesAfterAttempts !== undefined && currentRunDetailRequest < options.traceMaterializesAfterAttempts;
      await route.fulfill({ json: delayedTrace ? { ...runDetail(), traceId: null } : runDetail() });
      deliveredKinds.add('run');
      return;
    }
    if (path.endsWith(`/runs/${comparisonRunId}`)) {
      await defer('run');
      await route.fulfill({
        json: {
          ...runDetail(),
          ...comparisonRun,
          observations: runDetail().observations.map((observation) => ({
            ...observation,
            deploymentId: comparisonRun.deploymentId,
          })),
        },
      });
      deliveredKinds.add('run');
      return;
    }
    if (path.endsWith(`/traces/${traceId}`)) {
      traceRequests.push(undefined);
      const currentTraceRequest = traceRequests.length - 1;
      if (options.traceUnavailable || (options.traceInitialFailure && currentTraceRequest === 0) || (options.traceRefreshFailure && currentTraceRequest > 0)) {
        await route.abort('failed');
        return;
      }
      await route.fulfill({ json: traceDetail(options.largeTrace ? 220 : 3) });
      return;
    }
    if (path.endsWith(`/traces/${comparisonRun.traceId}`)) {
      await route.fulfill({
        json: {
          ...traceDetail(),
          traceId: comparisonRun.traceId,
          runId: comparisonRunId,
        },
      });
      return;
    }
    if (path.endsWith('/components') && request.method() === 'GET') {
      if (options.componentStale && componentRefreshFailure) {
        await route.abort('failed');
        return;
      }
      if (options.partial) {
        await route.abort('failed');
        return;
      }
      if (options.deferCatalogue) await defer('catalogue');
      if (options.componentTopology === 'unavailable') {
        await route.fulfill({
          status: 503,
          json: {
            code: 'service_unavailable',
            message: 'component catalogue unavailable',
            retryable: true,
            traceId,
          },
        });
        return;
      }
      if (options.componentTopology === 'empty') {
        await route.fulfill({ json: { snapshotAt: observedAt, items: [] } });
        return;
      }
      if (options.largeComponents) {
        await route.fulfill({
          json: {
            snapshotAt: observedAt,
            items: Array.from({ length: 60 }, (_, index) => {
              const componentId = index === 0
                ? 'aura.observatory.query_api'
                : `aura.observatory.component_${String(index).padStart(3, '0')}`;
              // Keep the two problems beyond the first 20 source records so
              // the acceptance check proves problem-first promotion rather
              // than relying on fixture ordering.
              const degraded = index === 0 || index === 37;
              const noData = index === 42;
              return {
                componentId,
                versions: ['1.0.0'],
                firstSeenAt: observedAt,
                lastSeenAt: observedAt,
                definitionState: noData ? 'observed_only' : 'declared',
                definitionVersions: noData ? [] : ['1.0.0'],
                health: {
                  ...componentHealth,
                  sampleCount: 4 + index,
                  errorRate: noData ? null : degraded ? 0.25 : 0.01,
                  latencyP95Ms: noData ? null : degraded ? 240 : 44 + index,
                  outcomes: noData
                    ? { succeeded: 0, failed: 0, cancelled: 0, unknown: 4 + index }
                    : { succeeded: 4 + index, failed: degraded ? 2 : 0, cancelled: 0, unknown: 0 },
                },
              };
            }),
          },
        });
        return;
      }
      if (
        options.componentTopology === 'declared' ||
        options.componentTopology === 'multi-version' ||
        options.componentTopology === 'partial'
      ) {
        await route.fulfill({
          json: {
            snapshotAt: observedAt,
            items: [
              {
                componentId: 'aura.observatory.query_api',
                versions: ['1.0.0'],
                firstSeenAt: observedAt,
                lastSeenAt: observedAt,
                definitionState: 'declared',
                definitionVersions: ['1.0.0'],
                health: componentHealth,
              },
              {
                componentId: 'aura.core.scheduler',
                versions: ['9.9.9'],
                firstSeenAt: observedAt,
                lastSeenAt: observedAt,
                definitionVersions: [],
                health: {
                  ...componentHealth,
                  errorRate: null,
                  outcomes: { succeeded: 0, failed: 0, cancelled: 0, unknown: 4 },
                },
              },
              {
                componentId: `aura.observatory.observed_${'x'.repeat(70)}`,
                versions: ['9.9.9'],
                firstSeenAt: observedAt,
                lastSeenAt: observedAt,
                definitionVersions: [],
                health: {
                  ...componentHealth,
                  errorRate: null,
                  outcomes: { succeeded: 0, failed: 0, cancelled: 0, unknown: 4 },
                },
              },
            ],
          },
        });
        return;
      }
      await route.fulfill({
        json: {
          snapshotAt: observedAt,
          items: [
            {
              componentId: 'aura.core.api',
              versions: ['1.2.0'],
              firstSeenAt: observedAt,
              lastSeenAt: observedAt,
              health: componentHealth,
            },
            {
              componentId: 'aura.core.worker',
              versions: ['1.2.0'],
              firstSeenAt: observedAt,
              lastSeenAt: observedAt,
              health: { ...componentHealth, errorRate: 0 },
            },
          ],
        },
      });
      return;
    }
    if (path.endsWith('/analytics/metrics')) {
      if (options.analyticsFailure === 'rejected') {
        await route.fulfill({
          status: 422,
          json: {
            code: 'unsupported_metric',
            message: 'unsupported analytics combination',
            retryable: false,
            traceId,
          },
        });
        return;
      }
      await route.fulfill(
        options.unavailable
          ? {
              status: 503,
              json: {
                code: 'service_unavailable',
                message: 'analytics unavailable',
                retryable: true,
                traceId,
              },
            }
          : { json: analyticsCatalogue },
      );
      return;
    }
    if (path.endsWith('/analytics/query')) {
      analyticsQueryUrls.push(request.url());
      if (options.analyticsFailure === 'malformed') {
        await route.fulfill({
          json: {
            snapshotAt: observedAt,
            capturePolicy: 'metadata_only',
            series: [{ seriesKey: 'malformed', points: 'not-an-array' }],
          },
        });
        return;
      }
      if (options.analyticsFailure === 'private-marker') {
        await route.fulfill({
          json: {
            ...analyticsSnapshot,
            series: [
              { ...analyticsSnapshot.series[0], facets: { provider: 'PRIVATE CONTENT VALUE' } },
            ],
          },
        });
        return;
      }
      if (options.analyticsFailure === 'rejected') {
        await route.fulfill({
          status: 422,
          json: {
            code: 'unsupported_metric',
            message: 'unsupported analytics combination',
            retryable: false,
            traceId,
          },
        });
        return;
      }
      if (options.unavailable) {
        await route.fulfill({
          status: 503,
          json: {
            code: 'service_unavailable',
            message: 'analytics unavailable',
            retryable: true,
            traceId,
          },
        });
        return;
      }
      if (options.analyticsFailure === 'sparse') {
        await route.fulfill({
          json: {
            ...analyticsSnapshot,
            series: [],
            breakdowns: [],
            partial: false,
            freshness: {
              ...analyticsSnapshot.freshness,
              state: 'unavailable',
              latestObservedAt: null,
              lagMs: null,
            },
            unavailableSignals: ['measurement'],
          },
        });
        return;
      }
      if (options.analyticsFailure === 'stale') {
        await route.fulfill({
          json: {
            ...analyticsSnapshot,
            freshness: { ...analyticsSnapshot.freshness, state: 'stale', lagMs: 604800000 },
          },
        });
        return;
      }
      if (options.analyticsFailure === 'partial') {
        await route.fulfill({
          json: {
            ...analyticsSnapshot,
            partial: true,
            partialReasons: ['scan_limit'],
            series: analyticsSnapshot.series.map((series) => ({
              ...series,
              partial: true,
              points: series.points.map((point) => ({ ...point, partial: true })),
            })),
            breakdowns: analyticsSnapshot.breakdowns.map((item) => ({ ...item, partial: true })),
          },
        });
        return;
      }
      if (options.analyticsFailure === 'multi-series') {
        await route.fulfill({
          json: {
            ...analyticsSnapshot,
            series: [
              analyticsSnapshot.series[0],
              {
                ...analyticsSnapshot.series[0],
                seriesKey: `operation-${'x'.repeat(72)}`,
                facets: { component: `aura.observatory.long_${'y'.repeat(64)}` },
                points: [
                  { ...analyticsSnapshot.series[0].points[0], value: 37, sampleCount: 2 },
                  {
                    ...analyticsSnapshot.series[0].points[0],
                    startAt: new Date(Date.parse(observedAt) - 3600000).toISOString(),
                    endAt: new Date(Date.parse(observedAt) - 3600000).toISOString(),
                    value: 41,
                    sampleCount: 3,
                  },
                ],
              },
            ],
          },
        });
        return;
      }
      if (options.analyticsFailure === 'many-points') {
        const points = Array.from({ length: 200 }, (_, index) => ({
          startAt: new Date(Date.parse(observedAt) - (199 - index) * 3600000).toISOString(),
          endAt: new Date(Date.parse(observedAt) - (199 - index) * 3600000).toISOString(),
          value: index + 1,
          sampleCount: 1,
          availability: 'available',
          partial: false,
        }));
        await route.fulfill({
          json: {
            ...analyticsSnapshot,
            series: [
              {
                ...analyticsSnapshot.series[0],
                points,
                summary: {
                  ...analyticsSnapshot.series[0].summary,
                  sampleCount: 200,
                  minimum: 1,
                  maximum: 200,
                  average: 100.5,
                  p50: 100,
                  p90: 180,
                  p95: 190,
                  p99: 198,
                },
              },
            ],
          },
        });
        return;
      }
      await route.fulfill({ json: analyticsSnapshot });
      return;
    }
    if (path.endsWith('/components/aura.observatory.query_api/definitions/1.0.0')) {
      if (options.detailFailure === 'definition' && detailFailureAttempts++ === 0) {
        await route.fulfill({
          status: 503,
          json: {
            code: 'service_unavailable',
            message: 'definition unavailable',
            retryable: true,
            traceId,
          },
        });
        return;
      }
      if (options.detailFailure === 'malformed' && detailFailureAttempts++ === 0) {
        await route.fulfill({
          json: {
            componentId: 'aura.observatory.query_api',
            componentVersion: '1.0.0',
            owner: null,
          },
        });
        return;
      }
      await route.fulfill({
        json: {
          componentId: 'aura.observatory.query_api',
          componentVersion: '1.0.0',
          owner: 'observatory',
          category: 'api',
          inputSchemaId: 'metadata-request-v1',
          outputSchemaId: 'metadata-response-v1',
          measurements: ['duration_ms'],
          evaluators: ['observatory_self_monitoring'],
          dependencies: [
            {
              dependencyId: 'aura.observatory.telemetry_storage',
              kind: 'component',
              requiredVersion: '1.0.0',
            },
            { dependencyId: 'missing.provider', kind: 'provider', requiredVersion: null },
          ],
        },
      });
      return;
    }
    if (path.endsWith('/components/aura.observatory.query_api/definitions/1.0.0/dependencies')) {
      if (options.detailFailure === 'dependencies' && detailFailureAttempts++ === 0) {
        await route.fulfill({
          status: 503,
          json: {
            code: 'service_unavailable',
            message: 'dependencies unavailable',
            retryable: true,
            traceId,
          },
        });
        return;
      }
      if (options.detailFailure === 'malformed-topology' && detailFailureAttempts++ === 0) {
        await route.fulfill({
          json: {
            rootComponentId: 'aura.observatory.query_api',
            rootComponentVersion: '1.0.0',
            partial: false,
            snapshotAt: observedAt,
            directDependencyIds: ['aura.observatory.telemetry_storage', 17],
            reverseDependencyIds: [],
            nodes: [
              {
                dependencyId: 'aura.observatory.telemetry_storage',
                kind: 'component',
                componentVersion: '1.0.0',
                definitionState: 'declared',
                deployedVersions: ['1.0.0'],
                availability: 'observed',
                health: {
                  sampleCount: 'four',
                  latencyP50Ms: 10,
                  latencyP95Ms: 20,
                  errorRate: 0.25,
                  outcomes: { succeeded: 3, failed: 1, cancelled: 0, unknown: 0 },
                },
                partialHealth: false,
              },
            ],
            edges: [
              {
                sourceId: 'aura.observatory.query_api',
                sourceVersion: '1.0.0',
                targetId: 'aura.observatory.telemetry_storage',
                targetVersion: '1.0.0',
                targetKind: 'component',
                resolution: 'resolved',
              },
            ],
          },
        });
        return;
      }
      if (options.componentTopology === 'partial') {
        await route.fulfill({
          json: {
            rootComponentId: 'aura.observatory.query_api',
            rootComponentVersion: '1.0.0',
            partial: true,
            snapshotAt: observedAt,
            directDependencyIds: ['aura.observatory.telemetry_storage', 'missing.provider'],
            reverseDependencyIds: [],
            nodes: [
              {
                dependencyId: 'aura.observatory.telemetry_storage',
                kind: 'component',
                componentVersion: '1.0.0',
                definitionState: 'declared',
                deployedVersions: [],
                availability: 'unobserved',
                health: null,
                partialHealth: true,
              },
              {
                dependencyId: 'missing.provider',
                kind: 'provider',
                componentVersion: null,
                definitionState: 'missing',
                deployedVersions: [],
                availability: 'unavailable',
                health: null,
                partialHealth: true,
              },
            ],
            edges: [
              {
                sourceId: 'aura.observatory.query_api',
                sourceVersion: '1.0.0',
                targetId: 'aura.observatory.telemetry_storage',
                targetVersion: '1.0.0',
                targetKind: 'component',
                resolution: 'resolved',
              },
              {
                sourceId: 'aura.observatory.query_api',
                sourceVersion: '1.0.0',
                targetId: 'missing.provider',
                targetVersion: null,
                targetKind: 'provider',
                resolution: 'missing_definition',
              },
            ],
          },
        });
        return;
      }
      if (options.componentTopology === 'multi-version') {
        await route.fulfill({
          json: {
            rootComponentId: 'aura.observatory.query_api',
            rootComponentVersion: '1.0.0',
            partial: false,
            snapshotAt: observedAt,
            directDependencyIds: ['aura.observatory.telemetry_storage'],
            reverseDependencyIds: [],
            nodes: [
              {
                dependencyId: 'aura.observatory.telemetry_storage',
                kind: 'component',
                componentVersion: '1.0.0',
                definitionState: 'declared',
                deployedVersions: ['1.0.0'],
                availability: 'observed',
                health: componentHealth,
                partialHealth: false,
              },
              {
                dependencyId: 'aura.observatory.telemetry_storage',
                kind: 'component',
                componentVersion: '2.0.0',
                definitionState: 'declared',
                deployedVersions: ['2.0.0'],
                availability: 'unavailable',
                health: {
                  ...componentHealth,
                  sampleCount: 9,
                  latencyP50Ms: 40,
                  latencyP95Ms: 88,
                  errorRate: 0,
                  outcomes: { succeeded: 9, failed: 0, cancelled: 0, unknown: 0 },
                },
                partialHealth: false,
              },
            ],
            edges: [
              {
                sourceId: 'aura.observatory.query_api',
                sourceVersion: '1.0.0',
                targetId: 'aura.observatory.telemetry_storage',
                targetVersion: '1.0.0',
                targetKind: 'component',
                resolution: 'resolved',
              },
              {
                sourceId: 'aura.observatory.query_api',
                sourceVersion: '1.0.0',
                targetId: 'aura.observatory.telemetry_storage',
                targetVersion: '2.0.0',
                targetKind: 'component',
                resolution: 'resolved',
              },
            ],
          },
        });
        return;
      }
      await route.fulfill({
        json: {
          rootComponentId: 'aura.observatory.query_api',
          rootComponentVersion: '1.0.0',
          partial: false,
          snapshotAt: observedAt,
          directDependencyIds: ['aura.observatory.telemetry_storage', 'missing.provider'],
          reverseDependencyIds: [],
          nodes: [
            {
              dependencyId: 'aura.observatory.telemetry_storage',
              kind: 'component',
              componentVersion: '1.0.0',
              definitionState: 'declared',
              deployedVersions: ['1.0.0'],
              availability: 'observed',
              health: componentHealth,
              partialHealth: false,
            },
            {
              dependencyId: 'missing.provider',
              kind: 'provider',
              componentVersion: null,
              definitionState: 'missing',
              deployedVersions: [],
              availability: 'unavailable',
              health: null,
              partialHealth: true,
            },
          ],
          edges: [
            {
              sourceId: 'aura.observatory.query_api',
              sourceVersion: '1.0.0',
              targetId: 'aura.observatory.telemetry_storage',
              targetVersion: '1.0.0',
              targetKind: 'component',
              resolution: 'resolved',
            },
            {
              sourceId: 'aura.observatory.query_api',
              sourceVersion: '1.0.0',
              targetId: 'missing.provider',
              targetVersion: null,
              targetKind: 'provider',
              resolution: 'missing_definition',
            },
          ],
        },
      });
      return;
    }
    if (options.largeComponents && path.endsWith('/health') && path.includes('/components/')) {
      const componentId = decodeURIComponent(path.split('/components/')[1]?.split('/health')[0] ?? 'aura.observatory.component_000');
      const degraded = componentId.includes('query_api') || componentId.endsWith('037');
      const noData = componentId.endsWith('042');
      await route.fulfill({
        json: {
          componentId,
          summary: {
            ...componentHealth,
            errorRate: noData ? null : degraded ? 0.25 : 0.01,
            latencyP95Ms: noData ? null : degraded ? 240 : 44,
          },
          points: [{ startAt: oldObservedAt, endAt: observedAt, summary: componentHealth }],
        },
      });
      return;
    }
    if (path.endsWith('/components/aura.observatory.query_api/health')) {
      await route.fulfill({
        json: {
          componentId: 'aura.observatory.query_api',
          summary: componentHealth,
          points: [{ startAt: oldObservedAt, endAt: observedAt, summary: componentHealth }],
        },
      });
      return;
    }
    if (path.endsWith('/components/aura.core.api/health')) {
      await defer('component');
      await route.fulfill({
        json: {
          componentId: 'aura.core.api',
          summary: componentHealth,
          points: [{ startAt: oldObservedAt, endAt: observedAt, summary: componentHealth }],
        },
      });
      return;
    }
    if (path.endsWith('/deployments')) {
      if (options.partial) {
        await route.abort('failed');
        return;
      }
      await route.fulfill({
        json: {
          snapshotAt: observedAt,
          items: [
            {
              deploymentId: 'dev-local',
              gitCommit: 'abcdef1',
              environment: 'test',
              hostId: 'fixture-host',
              serviceRoles: ['api', 'worker'],
              firstSeenAt: observedAt,
              lastSeenAt: observedAt,
            },
          ],
        },
      });
      return;
    }
    if (path.endsWith('/events')) {
      if (options.sseFlapping) {
        // A successful EventSource handshake followed by an immediate stream
        // close exercises the browser's open/error reconnect loop without
        // delivering an observation that could mask catalogue recovery.
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
          body: 'retry: 250\n: transport-open\n\n',
        });
        return;
      }
      if (options.sseDisconnected) {
        await route.abort('failed');
        return;
      }
      namedObservationReconciled = true;
      const event = {
        schemaVersion: 1,
        eventId: '1c3b8f28-cf6f-48a1-9c84-5603a8e84c55',
        eventType: 'observation.changed',
        occurredAt: observedAt,
        resourceType: 'run',
        resourceId: runId,
        capturePolicy: 'metadata_only',
      };
      const healthEvent = {
        schemaVersion: 1,
        eventId: '2d4e6f80-1234-4567-89ab-cdef01234567',
        eventType: 'health.changed',
        occurredAt: observedAt,
        resourceType: 'system',
        resourceId: null,
        capturePolicy: 'metadata_only',
      };
      if (options.healthChanged) healthChanged = true;
      const healthFrame = options.healthChanged
        ? `id: ${healthEvent.eventId}\nevent: health.changed\ndata: ${JSON.stringify(healthEvent)}\n\n`
        : '';
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
        body: `id: ${event.eventId}\nevent: observation.changed\ndata: ${JSON.stringify(event)}\n\n${healthFrame}`,
      });
      return;
    }
    if (path.endsWith('/retention/actions') && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { action?: string };
      retentionRequests.push({ action: body.action ?? '', body, headers: request.headers() });
      await route.fulfill({
        status: 202,
        json: {
          actionId,
          action: body.action,
          cutoff: body.action === 'delete_before' ? '2026-10-01T00:00:00.000Z' : null,
          status: 'queued',
          createdAt: observedAt,
          startedAt: null,
          finishedAt: null,
          deletedObservationCount: 0,
          deletedReceiptCount: 0,
          deletedRunCount: 0,
          failureCode: null,
        },
      });
      return;
    }
    if (path.endsWith(`/retention/actions/${actionId}`)) {
      await defer('retention');
      actionPolls += 1;
      await route.fulfill({
        json: {
          actionId,
          action: 'delete_before',
          cutoff: '2026-10-01T00:00:00.000Z',
          status: options.retentionFailure ? 'failed' : actionPolls > 1 ? 'succeeded' : 'running',
          createdAt: observedAt,
          startedAt: observedAt,
          finishedAt: actionPolls > 1 ? observedAt : null,
          deletedObservationCount: actionPolls > 1 ? 2 : 0,
          deletedReceiptCount: 0,
          deletedRunCount: actionPolls > 1 ? 1 : 0,
          failureCode: options.retentionFailure ? 'storage_failure' : null,
        },
      });
      deliveredKinds.add('retention');
      return;
    }
    // Nothing else is served in mocked mode: an unknown read is an empty collection (so new
    // pages show their honest empty state), and an unknown command is not found.
    if (request.method() === 'GET') {
      await route.fulfill({ json: { items: [], nextCursor: null, snapshotAt: observedAt, partial: false } });
      return;
    }
    await route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  return {
    insights: insightsLog,
    deliveredKinds,
    apiRequests,
    retentionRequests,
    logoutRequests,
    deferredKinds,
    analyticsQueryUrls,
    comparisonRequests,
    runsRequests,
    runDetailRequests: runDetailRequestLog,
    runDetailRequestTimes,
    traceRequests,
    inspectionRequests,
    evidenceRequests,
    evidenceDeletionRequests,
    releaseEvidence: () => {
      while (deferredEvidenceResolvers.length) deferredEvidenceResolvers.shift()?.();
    },
    markEvidenceDeleted: () => {
      inspectionMode = 'deleted';
    },
    releaseDeferred: () => {
      while (deferredResolvers.length) deferredResolvers.shift()?.();
    },
    failCatalogueRefresh: () => {
      componentRefreshFailure = true;
    },
    restoreIdentity: () => {
      identityUnavailable = false;
      loggedOut = false;
    },
    expireSession: () => {
      expireSessionRequested = true;
    },
  };
}

/**
 * Installs the mocked API and opens the signed-in app at `path` (Health by default, which is
 * also where '/' lands). Waits for the header brand, the section tabs and the page's h1.
 */
export async function openFixture(
  page: Page,
  options: FixtureOptions = {},
  path = '/health',
): Promise<FixtureHandle> {
  const fixture = await installFixture(page, options);
  await page.goto(path);
  await expect(page.getByRole('banner').getByText('Aura Observatory', { exact: true })).toBeVisible();
  await expect(sectionTabs(page)).toBeVisible();
  await expect(pageHeading(page)).toBeVisible();
  return fixture;
}

export { openDestination };

export async function expectNoA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).include('app-root').analyze();
  expect(results.violations).toEqual([]);
}

export async function installRunInvalidationBridge(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let source: { emit: (runId: string) => void; emitGeneric: () => void } | null = null;
    class RunInvalidationEventSource {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSED = 2;
      readyState = RunInvalidationEventSource.CONNECTING;
      onopen: (() => void) | null = null;
      onmessage: ((event: Event) => void) | null = null;
      onerror: (() => void) | null = null;
      private readonly listeners = new Map<string, Array<(event: Event) => void>>();
      private closed = false;
      constructor(url: string) {
        if (!url.includes('/evaluation/') && !url.includes('/operations/')) {
          source = {
            emit: (runId: string): void => this.emit(runId),
            emitGeneric: (): void => this.emitGeneric(),
          };
        }
        setTimeout(() => {
          if (this.closed) return;
          this.readyState = RunInvalidationEventSource.OPEN;
          this.onopen?.();
        }, 0);
      }
      addEventListener(eventName: string, listener: (event: Event) => void): void {
        const listeners = this.listeners.get(eventName) ?? [];
        listeners.push(listener);
        this.listeners.set(eventName, listeners);
      }
      emit(runId: string): void {
        if (this.closed) return;
        const event = new MessageEvent('observation.changed', {
          data: JSON.stringify({
            eventType: 'observation.changed',
            resourceType: 'run',
            resourceId: runId,
          }),
        });
        this.listeners.get('observation.changed')?.forEach((listener) => listener(event));
        this.onmessage?.(event);
      }
      emitGeneric(): void {
        if (this.closed) return;
        const event = new MessageEvent('observation.changed', {
          data: JSON.stringify({
            eventType: 'observation.changed',
            resourceType: 'observation',
            resourceId: 'observation-fixture-1',
          }),
        });
        this.listeners.get('observation.changed')?.forEach((listener) => listener(event));
        this.onmessage?.(event);
      }
      close(): void {
        this.closed = true;
        this.readyState = RunInvalidationEventSource.CLOSED;
      }
    }
    Object.defineProperty(window, 'EventSource', {
      configurable: true,
      writable: true,
      value: RunInvalidationEventSource,
    });
    Object.defineProperty(window, 'emitRunInvalidation', {
      configurable: true,
      value: (runId: string) => source?.emit(runId),
    });
    Object.defineProperty(window, 'emitRunInvalidations', {
      configurable: true,
      value: (runId: string, count: number) => {
        for (let index = 0; index < count; index += 1) source?.emit(runId);
      },
    });
    Object.defineProperty(window, 'emitGenericObservationInvalidation', {
      configurable: true,
      value: () => {
        if (!source) return;
        source.emitGeneric();
      },
    });
  });
}
