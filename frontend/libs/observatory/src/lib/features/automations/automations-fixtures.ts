import type { WorkflowMonitoringSnapshot } from '@aura/observatory-api-client';

/** Test fixtures for Automations (fictional data; not used by production code). */

const summary = (p50: number | null, p95: number | null, maximum: number | null, sampleCount: number) => ({ sampleCount, minimum: p50, maximum, average: p50, p50, p90: p95, p95, p99: maximum, ratePerInterval: null, rateIntervalSeconds: null });

export const RUN_ID = '6f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a01';

export function snapshotFixture(overrides: Partial<WorkflowMonitoringSnapshot> = {}): WorkflowMonitoringSnapshot {
  return {
    snapshotAt: '2026-11-26T10:01:58.000Z',
    window: { from: '2026-11-19T10:00:00.000Z', to: '2026-11-26T10:00:00.000Z', bucket: 'six_hours', bucketSeconds: 21_600 },
    lifecycleCounts: [
      { metric: 'workflow_transition_outcome', operation: 'workflow.transition', outcome: 'succeeded', count: 1_190, partial: false },
      { metric: 'workflow_transition_outcome', operation: 'workflow.transition', outcome: 'failed', count: 9, partial: false },
      { metric: 'workflow_repository_outcome', operation: 'workflow.repository', outcome: 'succeeded', count: 1_268, partial: false },
      { metric: 'workflow_repository_outcome', operation: 'workflow.repository', outcome: 'failed', count: 8, partial: true },
    ],
    latencySummaries: [
      { metric: 'workflow_agent_run_step_duration_ms', unit: 'milliseconds', summary: summary(4_200, 11_800, 31_000, 412), availability: 'available', partial: false },
      { metric: 'workflow_transition_duration_ms', unit: 'milliseconds', summary: summary(38, 140, 900, 1_199), availability: 'available', partial: false },
      { metric: 'workflow_wait_lag_ms', unit: 'milliseconds', summary: summary(600, 2_400, 9_100, 88), availability: 'available', partial: false },
      { metric: 'workflow_settlement_duration_ms', unit: 'milliseconds', summary: summary(null, null, null, 0), availability: 'no_data', partial: false },
    ],
    series: [
      {
        metric: 'workflow_agent_run_step_duration_ms',
        unit: 'milliseconds',
        summary: summary(4_200, 11_800, 31_000, 412),
        points: [
          { startAt: '2026-11-25T10:00:00.000Z', endAt: '2026-11-25T16:00:00.000Z', value: 4_000, sampleCount: 20, availability: 'available', partial: false },
          { startAt: '2026-11-25T16:00:00.000Z', endAt: '2026-11-25T22:00:00.000Z', value: null, sampleCount: 0, availability: 'no_data', partial: false },
        ],
        availability: 'available',
        partial: false,
      },
    ],
    failureBreakdowns: [
      { component: 'aura.automation.workflow_state', operation: 'persist', outcome: 'failed', errorClass: 'database', count: 5, partial: false },
      { component: 'aura.automation.workflow_step.agent_run', operation: 'execute', outcome: 'failed', errorClass: 'timeout', count: 7, partial: false },
    ],
    recentCorrelations: [
      { metric: 'workflow_agent_run_step_duration_ms', runId: RUN_ID, traceId: '0123456789abcdef0123456789abcdef', observedAt: '2026-11-26T09:12:00.000Z', component: 'aura.automation.workflow_step.agent_run', operation: 'execute', outcome: 'failed', errorClass: 'timeout' },
    ],
    freshness: { latestObservedAt: '2026-11-26T10:01:40.000Z', lagMs: 18_000, state: 'fresh' },
    partial: false,
    partialReasons: [],
    unavailableSignals: [],
    limits: { defaultWindowHours: 24, maximumWindowDays: 31, maximumScannedRows: 1000000, scannedRows: 18_400, maximumSeries: 12, returnedSeries: 1, maximumPointsPerSeries: 200, returnedPoints: 2, maximumFailureBreakdowns: 50, returnedFailureBreakdowns: 2, maximumRecentCorrelations: 25, returnedRecentCorrelations: 1, executionLimitMs: 5000, executionMs: 4, truncatedByExecutionLimit: false, truncatedByStorageLimit: false },
    capturePolicy: 'metadata_only',
    ...overrides,
  } as WorkflowMonitoringSnapshot;
}

export function emptySnapshotFixture(): WorkflowMonitoringSnapshot {
  return snapshotFixture({ lifecycleCounts: [], latencySummaries: [], series: [], failureBreakdowns: [], recentCorrelations: [] });
}
