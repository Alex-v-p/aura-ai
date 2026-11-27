import type {
  AlignedSpan,
  ComparisonAlignment,
  ComparisonState,
  ComponentComparisonSide,
  ComponentMeasurementComparison,
  RunComparison,
  RunSummary,
} from '@aura/observatory-api-client';
import { formatDurationMs, type ObservatoryComparisonState } from '../../observatory-models';
import { formatClockTime, formatCount, formatPercent } from '../../ui/obs-format';
import { partName } from '../parts/part-names';
import { phaseFor } from '../run/run-inspector.utils';
import { phaseDefinition, runStatusWord } from '../run/run-wording';

/**
 * Plain wording and view models for Compare two runs (OBS-P-24, OBS-P-25).
 * A (left) is the run to compare against; B (right) is compared with it; differences are B − A.
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
type Marker = { readonly availability: string; readonly value: string | null };

// ---------- Picking runs ----------

export type RunOption = {
  readonly runId: string;
  readonly title: string;
  readonly meta: string;
  readonly status: string;
  readonly search: string;
};

export function runOption(run: RunSummary, now: number = Date.now()): RunOption {
  const title = run.componentIds.length ? partName(run.componentIds[0]) : 'Run';
  const status = runStatusWord(run.status);
  const took = run.durationMs === null ? 'time not recorded' : formatDurationMs(run.durationMs);
  const meta = [status, took, formatClockTime(run.startedAt, now), run.model].filter(Boolean).join(' · ');
  const search = [title, meta, run.runId, ...run.componentIds.map(partName)].join(' ').toLowerCase();
  return { runId: run.runId, title, meta, status: run.status, search };
}

/** A run that was picked (for example from a link) but is not in the loaded list. */
export function unknownRunOption(runId: string): RunOption {
  return { runId, title: `Run ${shortId(runId)}`, meta: 'Not in the recent list', status: 'unknown', search: runId.toLowerCase() };
}

export function filterRunOptions(options: ReadonlyArray<RunOption>, query: string, limit = 50): ReadonlyArray<RunOption> {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length ? options.filter((option) => terms.every((term) => option.search.includes(term))) : options;
  return matches.slice(0, limit);
}

export type PickError = 'missing' | 'same' | null;

export function pickError(left: string, right: string): PickError {
  if (!left || !right) return 'missing';
  if (left === right) return 'same';
  return null;
}

export const PICK_ERROR_TEXT: Readonly<Record<'missing' | 'same', string>> = {
  missing: 'Pick a run for A and for B first.',
  same: "Pick two different runs. A run can't be compared with itself.",
};

export function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}…` : value;
}

// ---------- Notices for the comparison state ----------

export type CompareNotice = {
  readonly tone: 'info' | 'warning' | 'danger';
  readonly title: string;
  readonly message: string;
  readonly retry: boolean;
};

/**
 * Banner for the current comparison state, stacked in board order (disconnected, stale, partial)
 * before errors. `loading` and `idle` have no banner (the page shows a skeleton / guidance).
 */
export function compareNotices(state: ObservatoryComparisonState, hasResult: boolean, resultPartial: boolean): ReadonlyArray<CompareNotice> {
  const notices: CompareNotice[] = [];
  switch (state) {
    case 'refreshing':
      notices.push({ tone: 'info', title: 'Refreshing the comparison.', message: 'The previous result stays visible.', retry: false });
      break;
    case 'disconnected':
      notices.push({ tone: 'warning', title: 'Live updates are off.', message: 'The last comparison stays until they reconnect.', retry: false });
      break;
    case 'stale':
      notices.push({ tone: 'warning', title: 'Showing the last comparison.', message: "A refresh didn't finish.", retry: true });
      break;
    case 'rejected':
      notices.push({ tone: 'danger', title: 'The comparison was refused.', message: 'One of the runs may no longer be kept. Pick two different runs that are still kept.', retry: true });
      break;
    case 'malformed':
      notices.push({ tone: 'danger', title: "The Observatory sent something we couldn't read.", message: 'Nothing from it was shown.', retry: true });
      break;
    case 'service_down':
    case 'error':
      notices.push({ tone: 'danger', title: 'Comparison is unavailable right now.', message: "The Observatory didn't answer.", retry: true });
      break;
    case 'unavailable':
      if (!hasResult) notices.push({ tone: 'warning', title: "Comparison isn't possible for these runs.", message: "They don't have enough recorded steps and timings to compare.", retry: false });
      break;
    default:
      break;
  }
  if ((state === 'partial' || resultPartial) && hasResult) {
    notices.push({ tone: 'warning', title: 'Partly compared.', message: 'Some steps were recorded only partly; missing values say "Not recorded", never "Same".', retry: false });
  }
  return notices;
}

// ---------- Result wording ----------

export function stateWord(state: ComparisonState | string): string {
  switch (state) {
    case 'equal': return 'Same';
    case 'changed': return 'Different';
    case 'missing': return 'Not recorded';
    default: return "Can't tell";
  }
}

export function stateTone(state: ComparisonState | string): Tone {
  if (state === 'equal') return 'success';
  if (state === 'changed') return 'warning';
  return 'neutral';
}

export function alignmentWord(alignment: ComparisonAlignment | string): string {
  switch (alignment) {
    case 'matched': return 'Matched';
    case 'left_only': return 'Only in A';
    case 'right_only': return 'Only in B';
    default: return "Can't be matched";
  }
}

export function markerValue(marker: Marker | null | undefined): string {
  if (!marker) return 'Not recorded';
  if (marker.availability === 'available') return marker.value ?? 'Not recorded';
  return marker.availability === 'missing' ? 'Not kept' : 'Not available';
}

export function markerState(left: Marker, right: Marker): ComparisonState {
  if (left.availability !== 'available' || right.availability !== 'available') {
    return left.availability === 'missing' || right.availability === 'missing' ? 'missing' : 'unavailable';
  }
  return left.value === right.value ? 'equal' : 'changed';
}

const MARKER_LABELS: Readonly<Record<string, string>> = {
  deployment_id: 'Deployment',
  git_commit: 'Code version',
  image_version: 'Server image',
  configuration_version: 'Settings version',
  model_id: 'Model',
  model_version: 'Model version',
  agent_revision: 'Assistant version',
  prompt_bundle_revision: 'Prompt version',
  policy_revision: 'Tool rules',
};

export function markerLabel(marker: string): string {
  return MARKER_LABELS[marker] ?? marker.replaceAll('_', ' ');
}

const INTEGRITY_WORDS: Readonly<Record<string, string>> = {
  complete: 'complete',
  retained_partial: 'partly kept',
  truncated: 'cut off',
  missing_parent: 'a step without its parent',
  cyclic: 'steps that loop back',
  duplicate: 'a step recorded twice',
};

export function integrityWords(values: ReadonlyArray<string>): string {
  if (!values.length) return 'nothing recorded';
  return [...new Set(values)].map((value) => INTEGRITY_WORDS[value] ?? 'a recording problem').join(', ');
}

const PARTIAL_REASON_WORDS: Readonly<Record<string, string>> = {
  observation_limit: 'too many records',
  span_limit: 'too many steps',
  measurement_limit: 'too many measurements',
  scan_limit: 'too much data to read',
  execution_limit: 'it took too long',
  late_data: 'some data arrived late',
  retention_boundary: 'older data is no longer kept',
  incomplete_run: 'a run has not finished',
  missing_parent: 'a step is missing its parent',
  cyclic: 'steps loop back',
  duplicate_span: 'a step was recorded twice',
};

export function partialReasonWords(reasons: ReadonlyArray<string>): string {
  return [...new Set(reasons)].map((reason) => PARTIAL_REASON_WORDS[reason] ?? 'part of the data is missing').join(', ');
}

/** "+21.8 s", "−0.1 s", "same", or null when either side is missing. */
export function signedDuration(left: number | null | undefined, right: number | null | undefined): string | null {
  if (left === null || left === undefined || right === null || right === undefined) return null;
  const diff = right - left;
  if (diff === 0) return 'same';
  return `${diff > 0 ? '+' : '−'}${formatDurationMs(Math.abs(diff))}`;
}

export type SummaryRow = { readonly label: string; readonly a: string; readonly b: string; readonly difference: string; readonly tone: Tone };

export function summaryRows(result: RunComparison): ReadonlyArray<SummaryRow> {
  const { left, right } = result;
  const rows: SummaryRow[] = [];
  rows.push({ label: 'Status', a: runStatusWord(left.status), b: runStatusWord(right.status), difference: left.status === right.status ? 'Same' : 'Different', tone: left.status === right.status ? 'success' : 'warning' });
  rows.push({ label: 'Result', a: runStatusWord(left.outcome), b: runStatusWord(right.outcome), difference: left.outcome === right.outcome ? 'Same' : 'Different', tone: left.outcome === right.outcome ? 'success' : 'warning' });
  const took = signedDuration(left.durationMs, right.durationMs);
  rows.push({
    label: 'Took',
    a: formatDurationMs(left.durationMs),
    b: formatDurationMs(right.durationMs),
    difference: took === null ? "Can't tell" : took === 'same' ? 'Same' : `${took} ${took.startsWith('+') ? 'slower' : 'faster'}`,
    tone: took === null ? 'neutral' : took === 'same' ? 'success' : 'warning',
  });
  rows.push({ label: 'Started', a: formatClockTime(left.startedAt), b: formatClockTime(right.startedAt), difference: startedDifference(left.startedAt, right.startedAt), tone: 'neutral' });
  for (const [label, a, b] of [['Model', left.modelId, right.modelId], ['Deployment', left.deploymentId, right.deploymentId], ['Code version', left.gitCommit, right.gitCommit]] as const) {
    const state = markerState(a, b);
    rows.push({ label, a: markerValue(a), b: markerValue(b), difference: stateWord(state), tone: stateTone(state) });
  }
  return rows;
}

function startedDifference(left: string | null, right: string | null): string {
  if (!left || !right) return "Can't tell";
  const diff = Date.parse(right) - Date.parse(left);
  if (!Number.isFinite(diff)) return "Can't tell";
  if (diff === 0) return 'Same time';
  const minutes = Math.round(Math.abs(diff) / 60_000);
  const amount = minutes < 1 ? 'less than a minute' : minutes < 120 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;
  return `${amount} ${diff > 0 ? 'later' : 'earlier'}`;
}

export type VersionRow = { readonly key: string; readonly label: string; readonly a: string; readonly b: string; readonly difference: string; readonly tone: Tone };

export function versionRows(result: RunComparison): ReadonlyArray<VersionRow> {
  return result.markerCorrelations.map((row) => ({
    key: row.marker,
    label: markerLabel(row.marker),
    a: markerValue(row.left),
    b: markerValue(row.right),
    difference: stateWord(row.state),
    tone: stateTone(row.state),
  }));
}

// ---------- Steps side by side ----------

export type StepRow = {
  readonly key: string;
  readonly name: string;
  readonly rawName: string;
  readonly aMs: number | null;
  readonly bMs: number | null;
  readonly a: string;
  readonly b: string;
  readonly difference: string;
  readonly note: string | null;
  readonly tone: Tone;
};

export function stepName(span: { readonly componentId: string; readonly operation: string; readonly parentSpanId: string | null } | null): string {
  if (!span) return 'Unknown step';
  if (span.parentSpanId === null) return 'Whole answer';
  return phaseDefinition(phaseFor(`${span.componentId}.${span.operation}`)).stageLabel;
}

export function stepRows(spans: ReadonlyArray<AlignedSpan>): ReadonlyArray<StepRow> {
  return spans.map((span, index) => {
    const reference = span.left ?? span.right;
    const rawName = reference ? `${reference.componentId} / ${reference.operation}` : span.alignmentKey;
    const aMs = span.left?.durationMs ?? null;
    const bMs = span.right?.durationMs ?? null;
    const notes: string[] = [];
    if (span.alignment === 'left_only') notes.push('Only in A');
    if (span.alignment === 'right_only') notes.push('Only in B');
    if (span.alignment === 'incompatible') notes.push("Can't be matched");
    if (span.left?.outcome === 'failed') notes.push('failed in A');
    if (span.right?.outcome === 'failed') notes.push('failed in B');
    if (span.left?.partial) notes.push('Partly recorded in A');
    if (span.right?.partial) notes.push('Partly recorded in B');
    const diff = signedDuration(aMs, bMs);
    const failed = span.left?.outcome === 'failed' || span.right?.outcome === 'failed';
    return {
      key: `${span.alignmentKey}:${index}`,
      name: stepName(reference),
      rawName,
      aMs,
      bMs,
      a: span.left ? formatDurationMs(aMs) : '–',
      b: span.right ? formatDurationMs(bMs) : '–',
      difference: diff === null ? '–' : diff === 'same' ? 'Same' : diff,
      note: notes.length ? notes.join(' · ') : null,
      tone: failed ? 'danger' : notes.length ? 'warning' : 'neutral',
    };
  });
}

/** Bar width (percent of the longest visible step), at least 1% so a value is never invisible. */
export function barPercent(value: number | null, max: number): number {
  if (value === null || !Number.isFinite(value) || max <= 0) return 0;
  return Math.max(1, Math.round((value / max) * 100));
}

// ---------- Parts of Aura ----------

export type PartRow = {
  readonly key: string;
  readonly name: string;
  readonly componentId: string;
  readonly step: string;
  readonly matched: string;
  readonly a: string;
  readonly b: string;
  readonly difference: string;
};

export function measurementName(name: string): string {
  const text = name.replace(/_(ms|milliseconds|count|total)$/, '').replaceAll('_', ' ').replaceAll('.', ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function measurementValue(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return 'Not recorded';
  switch (unit) {
    case 'milliseconds': return formatDurationMs(value);
    case 'ratio': return formatPercent(value);
    case 'bytes': return `${formatCount(value)} bytes`;
    case 'count': return formatCount(value);
    default: return String(Math.round(value * 100) / 100);
  }
}

export function measurementDifference(measurement: ComponentMeasurementComparison): string {
  const name = measurementName(measurement.name);
  const left = measurement.left.availability === 'available' ? measurement.left.value : null;
  const right = measurement.right.availability === 'available' ? measurement.right.value : null;
  if (left === null || right === null) return `${name}: can't tell`;
  const diff = right - left;
  if (diff === 0) return `${name}: same`;
  return `${name} ${diff > 0 ? '+' : '−'}${measurementValue(Math.abs(diff), measurement.unit)}`;
}

function sideSummary(side: ComponentComparisonSide | null, measurements: ReadonlyArray<ComponentMeasurementComparison>, pick: 'left' | 'right'): string {
  if (!side) return 'Not in this run';
  const parts = [formatDurationMs(side.durationMs), runStatusWord(side.outcome).toLowerCase()];
  for (const measurement of measurements) {
    const value = measurement[pick];
    if (measurement.unit === 'milliseconds') continue;
    parts.push(`${measurementValue(value.availability === 'available' ? value.value : null, measurement.unit)} ${measurementName(measurement.name).toLowerCase()}`);
  }
  if (side.partial) parts.push('partly recorded');
  if (side.componentVersion.availability === 'available' && side.componentVersion.value) parts.push(`version ${side.componentVersion.value}`);
  return parts.join(' · ');
}

export function partRows(result: RunComparison): ReadonlyArray<PartRow> {
  return result.components.map((component) => ({
    key: `${component.componentId}:${component.operation}`,
    name: partName(component.componentId),
    componentId: component.componentId,
    step: component.operation.replaceAll('_', ' ').replaceAll('.', ' '),
    matched: alignmentWord(component.alignment),
    a: sideSummary(component.left, component.measurements, 'left'),
    b: sideSummary(component.right, component.measurements, 'right'),
    difference: component.measurements.length ? component.measurements.map(measurementDifference).join(' · ') : '–',
  }));
}

// ---------- Headline ----------

/** "B was 21.8 s slower and failed. Almost all of the difference is in writing the answer." */
export function compareHeadline(result: RunComparison): ReadonlyArray<string> {
  const { left, right } = result;
  const lines: string[] = [];
  const diff = left.durationMs !== null && right.durationMs !== null ? right.durationMs - left.durationMs : null;
  const speed = diff === null ? null : diff === 0 ? 'took the same time' : `was ${formatDurationMs(Math.abs(diff))} ${diff > 0 ? 'slower' : 'faster'}`;
  const outcome = left.outcome === right.outcome ? null : right.outcome === 'failed' ? 'failed' : left.outcome === 'failed' && right.outcome === 'succeeded' ? 'succeeded where A failed' : `ended as ${runStatusWord(right.outcome).toLowerCase()}`;
  if (speed && outcome) lines.push(`B ${speed} and ${outcome}.`);
  else if (speed) lines.push(`B ${speed}${left.outcome === right.outcome ? `, and both ${outcomeVerb(right.outcome)}` : ''}.`);
  else if (outcome) lines.push(`B ${outcome}. The time of one run was not recorded.`);
  else lines.push('The time of one run was not recorded, so speed can not be compared.');

  if (diff !== null && diff !== 0) {
    const biggest = result.trace.alignedSpans
      .filter((span) => span.alignment === 'matched' && span.left && span.right && span.left.parentSpanId !== null)
      .map((span) => ({ span, delta: (span.right?.durationMs ?? 0) - (span.left?.durationMs ?? 0) }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
    if (biggest && Math.sign(biggest.delta) === Math.sign(diff) && Math.abs(biggest.delta) >= Math.abs(diff) * 0.5) {
      const share = Math.abs(biggest.delta) >= Math.abs(diff) * 0.9 ? 'Almost all' : 'Most';
      lines.push(`${share} of the difference is in ${lowerFirst(stepName(biggest.span.left))}.`);
    }
  }

  const changed = result.markerCorrelations.filter((row) => row.state === 'changed').map((row) => markerLabel(row.marker).toLowerCase());
  const unknown = result.markerCorrelations.filter((row) => row.state === 'missing' || row.state === 'unavailable').length;
  if (result.markerCorrelations.length && !changed.length && !unknown) lines.push('Same model, same deployment, same versions.');
  else if (changed.length) lines.push(`Different ${joinWords(changed)}.`);
  return lines;
}

function outcomeVerb(outcome: string): string {
  switch (outcome) {
    case 'succeeded': return 'succeeded';
    case 'failed': return 'failed';
    case 'cancelled': return 'were cancelled';
    default: return 'ended the same way';
  }
}

function joinWords(values: ReadonlyArray<string>): string {
  if (values.length <= 1) return values.join('');
  return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
}

function lowerFirst(value: string): string {
  return value ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}
