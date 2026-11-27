import type { RunDetail, RunInspection, TraceDetail } from '@aura/observatory-api-client';

/** Shape guards for the selected-run projections before they reach a template. */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export const isRunDetailProjection = (value: unknown): value is RunDetail =>
  isRecord(value) && typeof value['runId'] === 'string' && typeof value['status'] === 'string' && typeof value['startedAt'] === 'string' && Array.isArray(value['observations']);

export const isRunInspectionProjection = (value: unknown): value is RunInspection =>
  isRecord(value) && Array.isArray(value['steps']) && Array.isArray(value['partialReasons']) && isRecord(value['completeness']) && Array.isArray(value['completeness']['reasons']);

export const isTraceProjection = (value: unknown): value is TraceDetail =>
  isRecord(value) && typeof value['traceId'] === 'string' && Array.isArray(value['spans']);
