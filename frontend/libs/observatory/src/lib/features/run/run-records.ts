import type { RunDetail, RunEvidenceManifest, RunInspection, TraceDetail } from '@aura/observatory-api-client';
import type { AuraIconName } from '@aura/shared/ui';
import { durationAriaLabel, formatDurationMs } from '../../observatory-models';
import {
  aggregateInspectionSteps,
  continuationSummary,
  foregroundPhaseItemsFor,
  isAtOrBeforeBoundary,
  phaseFor,
  stageOutcomeCounts,
  terminalObservationBoundary,
  type ContinuationSummary,
  type PhaseItem,
  type PhaseKey,
} from './run-inspector.utils';
import { RUN_PHASES } from './run-wording';

/**
 * Pure mappers from the run projections (RunDetail, TraceDetail, RunInspection) to the view
 * models the run page tabs show. Carried over from the old trace component (Run inspector) so
 * every capability keeps the same semantics; components stay thin.
 */

export type Observation = RunDetail['observations'][number];
export type Span = TraceDetail['spans'][number];
export type InspectionStep = RunInspection['steps'][number];
export type RunProjection = { readonly detail: RunDetail | null; readonly trace: TraceDetail | null; readonly inspection: RunInspection | null };

/** Bounds from the generated contract pages; the UI reveals them in batches of 20. */
export const MAX_INSPECTION_STEPS = 1000;
export const MAX_TRACE_SPANS = 10_000;
export const MAX_MEASUREMENTS = 128;
export const MAX_EVIDENCE_TEXT = 120_000;
export const MAX_CONTINUATION_PREVIEW = 20;
export const DETAIL_BATCH_SIZE = 20;

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export type StageState = 'succeeded' | 'failed' | 'running' | 'partial' | 'cancelled' | 'unavailable';

export type StageSummary = {
  readonly key: PhaseKey;
  readonly label: string;
  readonly icon: AuraIconName;
  readonly count: number;
  readonly durationMs: number | null;
  readonly state: StageState;
  readonly errorCount: number;
  readonly failedCount: number;
  readonly runningCount: number;
  readonly partialCount: number;
  readonly cancelledCount: number;
  readonly unavailableCount: number;
  readonly partial: boolean;
  readonly parallel: boolean;
  readonly branched: boolean;
  readonly partialReasons: ReadonlyArray<string>;
  readonly firstStartedAt: string | null;
};

export function observationItem(item: Observation): PhaseItem {
  return {
    id: `measurement-${item.observationId}`,
    label: item.measurement.name,
    operation: item.operation,
    componentId: item.componentId,
    component: `${item.componentId} · ${item.serviceRole}`,
    outcome: item.outcome,
    startedAt: item.observedAt,
    durationMs: item.measurement.unit === 'milliseconds' ? item.measurement.value : null,
    measurementValue: item.measurement.value,
    measurementUnit: item.measurement.unit,
    partial: false,
    kind: 'measurement',
  };
}

export function spanItem(item: Span): PhaseItem {
  return {
    id: `span-${item.spanId}`,
    label: item.operation,
    operation: item.operation,
    componentId: item.componentId,
    component: item.componentId,
    outcome: item.outcome,
    startedAt: item.startedAt,
    durationMs: item.durationMs,
    measurementValue: null,
    measurementUnit: null,
    partial: item.partial,
    kind: 'span',
  };
}

/** End of the foreground request timeline (terminal lifecycle, duration record or finishedAt). */
export function terminalBoundary(detail: RunDetail): string | null {
  const lifecycle = detail.observations.map((item) => ({ label: item.measurement.name, startedAt: item.observedAt, outcome: item.outcome }));
  return terminalObservationBoundary(lifecycle, TERMINAL_STATUSES.has(detail.status) ? detail.finishedAt : null);
}

/** All foreground records of one phase (spans + measurements, de-duplicated, fenced at the boundary). */
export function phaseRecords(run: RunProjection, key: PhaseKey): ReadonlyArray<PhaseItem> {
  const observations = (run.detail?.observations ?? []).map(observationItem);
  const spans = (run.trace?.spans ?? []).map(spanItem);
  const boundary = run.detail ? terminalBoundary(run.detail) : null;
  return foregroundPhaseItemsFor(key, spans, observations, boundary);
}

function hasOverlappingIntervals(steps: ReadonlyArray<InspectionStep>): boolean {
  const intervals = steps.map((step) => {
    const start = Date.parse(step.startedAt);
    const end = step.finishedAt ? Date.parse(step.finishedAt) : step.durationMs !== null ? start + step.durationMs : Number.NaN;
    return { parent: step.parentStepId ?? step.parentSpanId, start, end };
  }).filter((interval) => Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end > interval.start);
  return intervals.some((left, index) => intervals.slice(index + 1).some((right) => left.parent === right.parent && left.start < right.end && right.start < left.end));
}

/**
 * Aggregate stages in time order. Inspection steps are the authoritative source when the run has
 * any; only a run without steps falls back to the reconciled foreground span/measurement
 * projection. (The old inspector fell back per phase, which put the whole-run span in "Other"
 * ahead of the real steps; those records stay visible under Details › Recorded phases.)
 */
export function stageRows(run: RunProjection): ReadonlyArray<StageSummary> {
  const steps = run.inspection ? aggregateInspectionSteps(run.inspection.steps, Number.MAX_SAFE_INTEGER) : [];
  return RUN_PHASES.map((phase): StageSummary | null => {
    const phaseSteps = steps.filter((step) => phaseFor(`${step.category} ${step.label}`) === phase.key);
    const useSteps = steps.length > 0;
    const items = useSteps ? [] : phaseRecords(run, phase.key);
    const count = useSteps ? phaseSteps.length : items.length;
    if (!count) return null;
    const durations = (useSteps ? phaseSteps.map((step) => step.durationMs) : items.map((item) => item.durationMs))
      .filter((value): value is number => value !== null && Number.isFinite(value));
    const states = useSteps ? phaseSteps.map((step) => step.state) : items.map((item) => item.outcome);
    const facets = stageOutcomeCounts(states, useSteps ? phaseSteps.map((step) => step.partial) : items.map((item) => item.partial));
    const state: StageState = facets.failed ? 'failed' : facets.running ? 'running' : facets.unavailable ? 'unavailable' : facets.cancelled ? 'cancelled' : facets.partial ? 'partial' : 'succeeded';
    const starts = (useSteps ? phaseSteps.map((step) => step.startedAt) : items.map((item) => item.startedAt)).filter((value) => Number.isFinite(Date.parse(value))).sort();
    const parentKeys = new Set(phaseSteps.map((step) => step.parentStepId ?? step.parentSpanId).filter((value): value is string => Boolean(value)));
    const partialReasons = useSteps ? [...new Set(phaseSteps.flatMap((step) => step.partialReasons))] : [];
    return {
      key: phase.key,
      label: phase.stageLabel,
      icon: phase.icon,
      count,
      durationMs: durations.length ? Math.max(...durations) : null,
      state,
      errorCount: facets.failed,
      failedCount: facets.failed,
      runningCount: facets.running,
      partialCount: facets.partial,
      cancelledCount: facets.cancelled,
      unavailableCount: facets.unavailable,
      partial: facets.partial > 0,
      parallel: hasOverlappingIntervals(phaseSteps),
      branched: parentKeys.size > 0 && phaseSteps.length > parentKeys.size,
      partialReasons,
      firstStartedAt: starts[0] ?? null,
    };
  }).filter((stage): stage is StageSummary => stage !== null)
    .sort((left, right) => (left.firstStartedAt ?? '').localeCompare(right.firstStartedAt ?? '') || left.key.localeCompare(right.key));
}

export type StagePreviewRow = { readonly id: string; readonly label: string; readonly outcome: string; readonly partial: boolean; readonly value: string };

/** Up to 20 records of one stage, from the same source the stage was counted from. */
export function stagePreview(run: RunProjection, key: PhaseKey): ReadonlyArray<StagePreviewRow> {
  const steps = run.inspection ? aggregateInspectionSteps(run.inspection.steps, Number.MAX_SAFE_INTEGER) : [];
  if (steps.length) {
    return steps
      .filter((step) => phaseFor(`${step.category} ${step.label}`) === key)
      .slice(0, DETAIL_BATCH_SIZE)
      .map((step) => ({ id: step.stepId, label: step.label, outcome: step.state, partial: step.partial, value: formatDurationMs(step.durationMs) }));
  }
  return phaseRecords(run, key)
    .slice(0, DETAIL_BATCH_SIZE)
    .map((item) => ({ id: item.id, label: item.label, outcome: item.outcome, partial: item.partial, value: recordValue(item) }));
}

export type OutcomeKind ='failed' | 'running' | 'partial' | 'cancelled' | 'unavailable';

export function outcomeCount(stages: ReadonlyArray<StageSummary>, kind: OutcomeKind): number {
  return stages.reduce((total, stage) => total + ({ failed: stage.failedCount, running: stage.runningCount, partial: stage.partialCount, cancelled: stage.cancelledCount, unavailable: stage.unavailableCount }[kind]), 0);
}

export function errorCount(stages: ReadonlyArray<StageSummary>): number {
  return stages.reduce((total, stage) => total + stage.errorCount, 0);
}

/** The stage with the longest operation, or null. */
export function longestStage(stages: ReadonlyArray<StageSummary>): StageSummary | null {
  return [...stages].filter((item) => item.durationMs !== null).sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0))[0] ?? null;
}

/** The first failed stage (the one to open by default on Steps), or null. */
export function failingStage(stages: ReadonlyArray<StageSummary>): StageSummary | null {
  return stages.find((stage) => stage.state === 'failed') ?? null;
}

export type CoverageState = 'captured' | 'excluded' | 'partial' | 'dropped' | 'deleted' | 'unavailable' | 'not-observed';
export type CoverageItem = { readonly key: string; readonly icon: AuraIconName; readonly label: string; readonly state: CoverageState; readonly count: number };

const COVERAGE_GROUPS: ReadonlyArray<{ readonly key: string; readonly icon: AuraIconName; readonly label: string; readonly kinds: ReadonlyArray<string> }> = [
  { key: 'request', icon: 'inbox', label: 'Request', kinds: ['admitted_request', 'admitted_trigger'] },
  { key: 'context', icon: 'folder', label: 'File passages and context', kinds: ['conversation_context', 'memory_chunk', 'document_chunk', 'model_visible_attachment'] },
  { key: 'prompt', icon: 'file-text', label: 'Prompt text', kinds: ['compiled_prompt'] },
  { key: 'generation', icon: 'sparkles', label: 'The answer', kinds: ['generation_output'] },
  { key: 'thinking', icon: 'brain', label: 'Thinking shown', kinds: ['displayed_thinking'] },
  { key: 'tools', icon: 'settings', label: 'Tool input and output', kinds: ['tool_arguments', 'tool_result'] },
];

/** "What Aura kept from this run": one row per evidence group. Mixed states read as partial. */
export function coverageItems(inspection: RunInspection | null): ReadonlyArray<CoverageItem> {
  return COVERAGE_GROUPS.map(({ kinds, ...item }) => {
    const manifests = inspection?.steps.flatMap((step) => step.evidence).filter((manifest) => kinds.includes(manifest.kind)) ?? [];
    if (!manifests.length) return { ...item, count: 0, state: inspection ? 'not-observed' : 'unavailable' };
    const states = new Set(manifests.map((manifest) => manifest.captureState));
    return { ...item, count: manifests.length, state: states.size === 1 ? manifests[0].captureState : 'partial' };
  });
}

const COVERAGE_WORDS: Record<CoverageState, string> = {
  captured: 'Kept',
  excluded: 'Not kept (capture rules)',
  partial: 'Partly kept',
  dropped: 'Not stored',
  deleted: 'Deleted by you',
  unavailable: 'Not available',
  'not-observed': 'Not in this run',
};

export function coverageStateWord(item: Pick<CoverageItem, 'state' | 'count'>): string {
  return item.state === 'captured' && item.count > 1 ? `Kept (${item.count})` : COVERAGE_WORDS[item.state];
}

/** "2 of 6 kept" */
export function coverageSummary(items: ReadonlyArray<CoverageItem>): string {
  const kept = items.filter((item) => item.state === 'captured').length;
  const unavailable = items.filter((item) => item.state === 'unavailable' || item.state === 'not-observed').length;
  return `${kept} of ${items.length} kept${unavailable ? ` · ${unavailable} not in this run` : ''}`;
}

/** Every manifest of the run, de-duplicated by evidence id. */
export function allManifests(inspection: RunInspection | null): ReadonlyArray<RunEvidenceManifest> {
  if (!inspection) return [];
  return [...new Map(inspection.steps.flatMap((step) => step.evidence).map((item) => [item.evidenceId, item])).values()];
}

export function currentManifest(inspection: RunInspection | null, evidenceId: string): RunEvidenceManifest | null {
  return inspection?.steps.flatMap((step) => step.evidence).find((manifest) => manifest.evidenceId === evidenceId) ?? null;
}

/** Changes when anything that could revoke disclosed evidence changes. */
export function inspectionFingerprint(inspection: RunInspection | null): string | null {
  if (!inspection) return null;
  return JSON.stringify({
    completeness: inspection.completeness,
    partial: inspection.partial,
    steps: inspection.steps.map((step) => ({
      stepId: step.stepId,
      state: step.state,
      sequence: step.sequence,
      evidence: step.evidence.map((manifest) => ({ evidenceId: manifest.evidenceId, captureState: manifest.captureState, mediaClassification: manifest.mediaClassification, mediaType: manifest.mediaType, digest: manifest.digest, byteCount: manifest.byteCount })),
    })),
  });
}

export function runContinuation(detail: RunDetail | null): ContinuationSummary {
  if (!detail) return { count: 0, startedAt: null, endedAt: null, outcomes: [], partial: false };
  return continuationSummary(
    detail.observations.map((item) => ({ label: item.measurement.name, startedAt: item.observedAt, outcome: item.outcome })),
    terminalBoundary(detail),
    detail.partial || detail.nextCursor !== null,
  );
}

export function continuationPreview(detail: RunDetail | null): ReadonlyArray<PhaseItem> {
  if (!detail) return [];
  const boundary = terminalBoundary(detail);
  return detail.observations
    .map(observationItem)
    .filter((item) => !isAtOrBeforeBoundary(item.startedAt, boundary))
    .sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt) || left.id.localeCompare(right.id))
    .slice(0, MAX_CONTINUATION_PREVIEW);
}

/** Value shown for a phase record: a duration, or a measurement with its unit. */
export function recordValue(item: PhaseItem): string {
  if (item.kind === 'measurement' && item.measurementValue !== null && item.measurementUnit === 'milliseconds') return formatDurationMs(item.measurementValue);
  if (item.kind === 'measurement' && item.measurementValue !== null) return `${item.measurementValue}${item.measurementUnit ? ` ${item.measurementUnit}` : ''}`;
  return formatDurationMs(item.durationMs);
}

export function recordValueAriaLabel(item: PhaseItem): string {
  if (item.kind === 'measurement' && item.measurementValue !== null) return `${item.measurementValue}${item.measurementUnit ? ` ${item.measurementUnit}` : ''}`;
  return durationAriaLabel(item.durationMs);
}

/** Spans of the same parent whose time intervals overlap ("ran in parallel"). */
export function isParallelSpan(span: Span, spans: ReadonlyArray<Span>): boolean {
  const start = Date.parse(span.startedAt);
  const end = start + span.durationMs;
  return Number.isFinite(start) && end > start && spans.some((candidate) => candidate.spanId !== span.spanId && candidate.parentSpanId === span.parentSpanId && Date.parse(candidate.startedAt) < end && start < Date.parse(candidate.startedAt) + candidate.durationMs);
}

/** The waterfall scale: first span start to last span end, in ms (at least 1). */
export function traceWindow(spans: ReadonlyArray<Span>): { readonly start: number; readonly durationMs: number } {
  const starts = spans.map((item) => Date.parse(item.startedAt)).filter(Number.isFinite);
  const ends = spans.map((item) => Date.parse(item.startedAt) + item.durationMs).filter(Number.isFinite);
  if (!starts.length || !ends.length) return { start: 0, durationMs: Math.max(...spans.map((span) => span.durationMs), 1) };
  const start = Math.min(...starts);
  return { start, durationMs: Math.max(Math.max(...ends) - start, 1) };
}

/** Bar width in % of the trace window (min 2%). */
export function spanBarWidth(span: Span, spans: ReadonlyArray<Span>): number {
  const window = traceWindow(spans);
  return Math.min(100, Math.max(2, Math.round((span.durationMs / window.durationMs) * 100)));
}

/** Bar start offset in % of the trace window, so width + offset stays within 100%. */
export function spanBarOffset(span: Span, spans: ReadonlyArray<Span>): number {
  const window = traceWindow(spans);
  const offset = (Date.parse(span.startedAt) - window.start) / window.durationMs;
  if (!Number.isFinite(offset) || !window.start) return 0;
  return Math.min(100 - spanBarWidth(span, spans), Math.max(0, Math.round(offset * 100)));
}

export function boundedBatchSize(total: number, shown: number): number {
  return Math.min(DETAIL_BATCH_SIZE, Math.max(total - shown, 0));
}
