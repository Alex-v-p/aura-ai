import type { RunComparison, RunSummary } from '@aura/observatory-api-client';

/** Test fixtures for Compare two runs (fictional runs; not used by production code). */

const marker = (value: string | null, availability: 'available' | 'missing' | 'unavailable' = value ? 'available' : 'missing') => ({ availability, value });

export const RUN_A = '00000000-0000-4000-8000-000000000001';
export const RUN_B = '00000000-0000-4000-8000-000000000002';

const span = (id: string, parent: string | null, operation: string, componentId: string, durationMs: number, outcome: 'succeeded' | 'failed' = 'succeeded', partial = false) => ({
  spanId: id,
  parentSpanId: parent,
  componentId,
  componentVersion: '1.0.0',
  operation,
  startedAt: '2026-11-26T09:00:00.000Z',
  durationMs,
  outcome,
  partial,
});

const side = (role: 'left' | 'right', runId: string, outcome: 'succeeded' | 'failed', durationMs: number, startedAt: string) => ({
  role,
  runId,
  evidence: 'available' as const,
  status: outcome,
  outcome,
  startedAt,
  finishedAt: startedAt,
  durationMs,
  traceId: role === 'left' ? '0123456789abcdef0123456789abcdef' : '1123456789abcdef0123456789abcdef',
  modelId: marker('qwen3:8b'),
  modelVersion: marker('v1'),
  deploymentId: marker('nov-24-update'),
  gitCommit: marker('commit-a'),
  imageVersion: marker('image-a'),
  configurationVersion: marker('config-a'),
  agentRevision: marker('home-helper-7'),
  promptBundleRevision: marker('chat-answer-v12'),
  policyRevision: role === 'left' ? marker(null) : marker('read-only-2'),
  componentVersions: [{ componentId: 'aura.core.api', version: marker('1.0.0') }],
  partial: false,
});

export function comparisonFixture(): RunComparison {
  return {
    snapshotAt: '2026-11-26T09:51:12.000Z',
    left: side('left', RUN_A, 'succeeded', 8_800, '2026-11-26T09:58:00.000Z'),
    right: side('right', RUN_B, 'failed', 30_600, '2026-11-26T10:42:00.000Z'),
    markerCorrelations: [
      { marker: 'model_id', state: 'equal', left: marker('qwen3:8b'), right: marker('qwen3:8b') },
      { marker: 'deployment_id', state: 'equal', left: marker('nov-24-update'), right: marker('nov-24-update') },
      { marker: 'policy_revision', state: 'missing', left: marker(null), right: marker('read-only-2') },
    ],
    components: [
      {
        componentId: 'aura.model_gateway',
        operation: 'generation',
        alignment: 'matched',
        left: { componentVersion: marker('1.0.0'), durationMs: 7_600, outcome: 'succeeded', spanCount: 1, partial: false },
        right: { componentVersion: marker('1.0.0'), durationMs: 29_500, outcome: 'failed', spanCount: 1, partial: false },
        measurements: [
          { name: 'duration_ms', unit: 'milliseconds', state: 'changed', left: { availability: 'available', value: 7_600 }, right: { availability: 'available', value: 29_500 }, absoluteDelta: 21_900 },
          { name: 'output_words', unit: 'count', state: 'changed', left: { availability: 'available', value: 412 }, right: { availability: 'available', value: 0 }, absoluteDelta: 412 },
        ],
      },
      {
        componentId: 'aura.notifications',
        operation: 'send',
        alignment: 'left_only',
        left: { componentVersion: marker('1.0.0'), durationMs: 200, outcome: 'succeeded', spanCount: 1, partial: false },
        right: null,
        measurements: [],
      },
    ],
    trace: {
      leftTraceId: '0123456789abcdef0123456789abcdef',
      rightTraceId: '1123456789abcdef0123456789abcdef',
      leftEvidence: 'available',
      rightEvidence: 'available',
      leftIntegrity: ['complete'],
      rightIntegrity: ['missing_parent'],
      alignedSpans: [
        { alignmentKey: 'root:0', alignment: 'matched', left: span('aaaaaaaaaaaaaaa1', null, 'run.execute', 'aura.core.api', 8_800), right: span('bbbbbbbbbbbbbbb1', null, 'run.execute', 'aura.core.api', 30_600, 'failed'), leftIntegrity: ['complete'], rightIntegrity: ['complete'] },
        { alignmentKey: 'memory:0', alignment: 'matched', left: span('aaaaaaaaaaaaaaa2', 'aaaaaaaaaaaaaaa1', 'memory.search', 'aura.memory', 200), right: span('bbbbbbbbbbbbbbb2', 'bbbbbbbbbbbbbbb1', 'memory.search', 'aura.memory', 300), leftIntegrity: ['complete'], rightIntegrity: ['complete'] },
        { alignmentKey: 'generation:0', alignment: 'matched', left: span('aaaaaaaaaaaaaaa3', 'aaaaaaaaaaaaaaa1', 'generation', 'aura.model_gateway', 7_600), right: span('bbbbbbbbbbbbbbb3', 'bbbbbbbbbbbbbbb1', 'generation', 'aura.model_gateway', 29_500, 'failed'), leftIntegrity: ['complete'], rightIntegrity: ['complete'] },
        { alignmentKey: 'notify:0', alignment: 'left_only', left: span('aaaaaaaaaaaaaaa4', 'aaaaaaaaaaaaaaa1', 'notification.send', 'aura.notifications', 200), right: null, leftIntegrity: ['complete'], rightIntegrity: [] },
      ],
      partial: false,
    },
    freshness: { latestObservedAt: '2026-11-26T09:51:00.000Z', lagMs: 10, state: 'fresh' },
    partial: false,
    partialReasons: [],
    unavailableMarkerCount: 0,
    scan: { scannedRows: 1_284, scanLimit: 1000000, executionMs: 4, executionLimitMs: 5000 },
    limits: { runCount: 2, maximumObservationsPerRun: 10000, maximumSpansPerRun: 5000, maximumMeasurements: 2000, maximumScannedRows: 1000000, executionTimeoutMs: 5000 },
    capturePolicy: 'metadata_only',
  } as unknown as RunComparison;
}

export function runFixture(runId: string, status: RunSummary['status'], durationMs: number | null, componentIds: string[] = ['aura.chat.replies']): RunSummary {
  return { runId, status, startedAt: '2026-11-26T09:58:00.000Z', finishedAt: null, durationMs, model: 'qwen3:8b', deploymentId: 'nov-24-update', componentIds, traceId: null };
}
