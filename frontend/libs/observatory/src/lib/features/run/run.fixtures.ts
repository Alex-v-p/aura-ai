import type { RunDetail, RunEvidenceManifest, RunInspection, RunLog, RunSummary, TraceDetail } from '@aura/observatory-api-client';

/** Fictional run used by the run page specs (a chat answer that timed out while writing). */
export const RUN_ID = '0b4f6a52-6a1d-4c1e-9a7e-1f2d3c4b5a60';
export const GOOD_RUN_ID = '7e1c2b3a-4d5e-4f60-8a9b-0c1d2e3f4a5b';
const START = '2026-11-26T10:42:07.000Z';

export function manifest(overrides: Partial<RunEvidenceManifest> = {}): RunEvidenceManifest {
  return {
    evidenceId: 'e0000000-0000-4000-8000-000000000001',
    eventId: 'e1000000-0000-4000-8000-000000000001',
    sequence: 1,
    kind: 'compiled_prompt',
    captureState: 'captured',
    mediaClassification: 'text',
    mediaType: 'text/plain',
    digest: 'sha256:aaaa',
    byteCount: 1228,
    capturedAt: '2026-11-26T10:42:08.000Z',
    reason: null,
    ...overrides,
  } as RunEvidenceManifest;
}

export function runDetail(overrides: Partial<RunDetail> = {}): RunDetail {
  return {
    runId: RUN_ID,
    status: 'failed',
    startedAt: START,
    finishedAt: '2026-11-26T10:42:37.600Z',
    durationMs: 30_600,
    model: 'qwen3:8b',
    deploymentId: 'home-2026-11-24',
    componentIds: ['aura.chat'],
    traceId: '7f3a9b2e4d1c8f60a5b3e9d27c41c21e',
    observations: [
      { observationId: 'o-1', observedAt: '2026-11-26T10:42:37.600Z', componentId: 'aura.execution', componentVersion: 'v1', operation: 'run.status', measurement: { name: 'run_status', value: 1, unit: null }, outcome: 'failed', deploymentId: 'home-2026-11-24', serviceRole: 'api', capturePolicy: 'metadata_only' },
      { observationId: 'o-2', observedAt: '2026-11-26T10:42:38.102Z', componentId: 'aura.memory', componentVersion: 'v1', operation: 'memory.extract', measurement: { name: 'memory_extract_ms', value: 1900, unit: 'milliseconds' }, outcome: 'succeeded', deploymentId: 'home-2026-11-24', serviceRole: 'worker', capturePolicy: 'metadata_only' },
    ],
    partial: false,
    nextCursor: null,
    ...overrides,
  } as RunDetail;
}

export function runInspection(overrides: Partial<RunInspection> = {}): RunInspection {
  const base = { parentSpanId: null, spanId: null, measurements: [], evidence: [], partial: false, partialReasons: [] };
  return {
    schemaVersion: 1,
    runId: RUN_ID,
    traceId: '7f3a9b2e4d1c8f60a5b3e9d27c41c21e',
    status: 'failed',
    startedAt: START,
    finishedAt: '2026-11-26T10:42:37.600Z',
    durationMs: 30_600,
    steps: [
      { ...base, stepId: 's-1', parentStepId: null, sequence: 1, category: 'admission', label: 'Got the request', state: 'succeeded', startedAt: START, finishedAt: '2026-11-26T10:42:07.020Z', durationMs: 20, depth: 0 },
      { ...base, stepId: 's-2', parentStepId: null, sequence: 2, category: 'retrieval', label: 'Searched your files', state: 'succeeded', startedAt: '2026-11-26T10:42:07.350Z', finishedAt: '2026-11-26T10:42:07.950Z', durationMs: 600, depth: 0, measurements: [{ name: 'matches', value: 4, unit: 'count' }], evidence: [manifest({ evidenceId: 'e0000000-0000-4000-8000-000000000002', kind: 'document_chunk', mediaType: 'text/plain', byteCount: 3174 }), manifest({ evidenceId: 'e0000000-0000-4000-8000-000000000003', kind: 'model_visible_attachment', mediaClassification: 'document', mediaType: 'application/pdf', byteCount: 482_113 })] },
      { ...base, stepId: 's-3', parentStepId: null, sequence: 3, category: 'prompt', label: 'Built the prompt', state: 'succeeded', startedAt: '2026-11-26T10:42:07.950Z', finishedAt: '2026-11-26T10:42:08.050Z', durationMs: 100, depth: 0, evidence: [manifest()] },
      { ...base, stepId: 's-4', parentStepId: null, sequence: 4, category: 'generation', label: 'Writing the answer', state: 'failed', startedAt: '2026-11-26T10:42:08.060Z', finishedAt: '2026-11-26T10:42:37.560Z', durationMs: 29_500, depth: 0, evidence: [manifest({ evidenceId: 'e0000000-0000-4000-8000-000000000004', kind: 'generation_output', captureState: 'dropped', byteCount: 0, digest: null, reason: 'transport_failure' })] },
      { ...base, stepId: 's-5', parentStepId: 's-4', sequence: 5, category: 'generation', label: 'Model call', state: 'failed', startedAt: '2026-11-26T10:42:08.060Z', finishedAt: '2026-11-26T10:42:37.560Z', durationMs: 29_500, depth: 1 },
      { ...base, stepId: 's-6', parentStepId: null, sequence: 6, category: 'persistence', label: 'Saved the chat', state: 'succeeded', startedAt: '2026-11-26T10:42:37.570Z', finishedAt: '2026-11-26T10:42:37.600Z', durationMs: 30, depth: 0, partial: true, partialReasons: ['late_delivery'] },
    ],
    completeness: { state: 'partial', expectedEvidenceCount: 4, capturedEvidenceCount: 3, excludedEvidenceCount: 0, partialEvidenceCount: 0, droppedEvidenceCount: 1, deletedEvidenceCount: 0, reasons: ['transport_failure'] },
    snapshotAt: '2026-11-26T10:44:00.000Z',
    partial: true,
    partialReasons: ['late_delivery'],
    nextCursor: null,
    ...overrides,
  } as RunInspection;
}

export function runTrace(overrides: Partial<TraceDetail> = {}): TraceDetail {
  return {
    traceId: '7f3a9b2e4d1c8f60a5b3e9d27c41c21e',
    runId: RUN_ID,
    partial: true,
    spans: [
      { spanId: 'sp-1', parentSpanId: null, componentId: 'aura.chat', operation: 'chat.run', startedAt: START, durationMs: 30_600, outcome: 'failed', depth: 0, partial: false },
      { spanId: 'sp-2', parentSpanId: 'sp-1', componentId: 'aura.model', operation: 'model.generate', startedAt: '2026-11-26T10:42:08.070Z', durationMs: 29_500, outcome: 'failed', depth: 1, partial: false },
      { spanId: 'sp-3', parentSpanId: 'sp-missing', componentId: 'aura.chat', operation: 'persist.message', startedAt: '2026-11-26T10:42:37.570Z', durationMs: 30, outcome: 'succeeded', depth: 1, partial: true },
    ],
    nextCursor: null,
    ...overrides,
  } as TraceDetail;
}

export function runLog(overrides: Partial<RunLog> = {}): RunLog {
  return {
    runId: RUN_ID,
    status: 'failed',
    traceId: '7f3a9b2e4d1c8f60a5b3e9d27c41c21e',
    failure: { errorClass: 'model_timeout', errorSummary: 'The model took too long to reply.', componentId: 'aura.model', operation: 'model.generate', at: '2026-11-26T10:42:36.500Z' },
    events: [
      { observationId: 'o-9', at: '2026-11-26T10:42:36.500Z', level: 'error', kind: 'span', componentId: 'aura.model', operation: 'model.generate', measurement: { name: 'duration_ms', value: 29_500, unit: 'milliseconds' }, outcome: 'failed', errorClass: 'model_timeout', errorSummary: 'The model took too long to reply.', dependency: 'ollama', spanId: 'sp-2', parentSpanId: 'sp-1' },
    ],
    eventCount: 1,
    limit: 200,
    partial: false,
    capturePolicy: 'metadata_only',
    ...overrides,
  } as RunLog;
}

export function runSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: GOOD_RUN_ID,
    status: 'succeeded',
    startedAt: '2026-11-26T09:58:00.000Z',
    finishedAt: '2026-11-26T09:58:08.800Z',
    durationMs: 8_800,
    model: 'qwen3:8b',
    deploymentId: 'home-2026-11-24',
    componentIds: ['aura.chat'],
    traceId: null,
    ...overrides,
  } as RunSummary;
}
