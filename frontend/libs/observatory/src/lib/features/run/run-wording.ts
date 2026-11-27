import type {
  RunDetail,
  RunEvidenceCaptureState,
  RunEvidenceKind,
  RunEvidenceManifest,
  RunEvidencePartialReason,
  RunFailure,
  RunInspection,
  RunStatus,
} from '@aura/observatory-api-client';
import type { AuraIconName } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import type { PhaseKey } from './run-inspector.utils';

/**
 * Plain wording for the run page (OBS-P-12..23). Raw codes stay available under Details ›
 * Advanced; everything here is what a non-technical owner reads first.
 */

export type RunTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export type RunPhaseDefinition = {
  readonly key: PhaseKey;
  readonly icon: AuraIconName;
  /** Category name, used for "Recorded phases" (Details › Advanced). */
  readonly label: string;
  /** Past-tense step name, used for the stage list on Steps. */
  readonly stageLabel: string;
  readonly description: string;
};

export const RUN_PHASES: ReadonlyArray<RunPhaseDefinition> = [
  { key: 'request', icon: 'inbox', label: 'Got the request', stageLabel: 'Got the request', description: 'Run start and end.' },
  { key: 'context', icon: 'search', label: 'Context and search', stageLabel: 'Found context', description: 'Memory, files, search and ranking.' },
  { key: 'prompt', icon: 'file-text', label: 'Building the prompt', stageLabel: 'Built the prompt', description: 'Prompt, personality and context.' },
  { key: 'routing', icon: 'sliders', label: 'Picking a model', stageLabel: 'Picked a model', description: 'Which model and server were chosen.' },
  { key: 'generation', icon: 'sparkles', label: 'Writing the answer', stageLabel: 'Writing the answer', description: 'Writing the answer.' },
  { key: 'thinking', icon: 'brain', label: 'Thinking shown', stageLabel: 'Showed its thinking', description: 'Thinking that was shown in the chat.' },
  { key: 'tools', icon: 'settings', label: 'Tools and permissions', stageLabel: 'Used tools', description: 'Tool rules, approvals and tool calls.' },
  { key: 'persistence', icon: 'archive', label: 'Saving', stageLabel: 'Saved the chat', description: 'Database, memory and outbox.' },
  { key: 'delivery', icon: 'send', label: 'Sending to the chat', stageLabel: 'Sent to the chat', description: 'Streaming and delivery.' },
  { key: 'other', icon: 'ellipsis', label: 'Other', stageLabel: 'Other work', description: 'Records that belong to no phase.' },
];

export function phaseDefinition(key: PhaseKey): RunPhaseDefinition {
  return RUN_PHASES.find((phase) => phase.key === key) ?? RUN_PHASES[RUN_PHASES.length - 1];
}

const STATUS_WORDS: Record<RunStatus, string> = {
  succeeded: 'Succeeded',
  failed: 'Failed',
  running: 'Running',
  queued: 'Waiting to start',
  cancelled: 'Cancelled',
  unknown: 'Unknown',
};

export function runStatusWord(status: RunStatus | string): string {
  return STATUS_WORDS[status as RunStatus] ?? 'Unknown';
}

export function runStatusTone(status: RunStatus | string): RunTone {
  if (status === 'succeeded') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'running' || status === 'queued') return 'info';
  if (status === 'cancelled') return 'neutral';
  return 'warning';
}

/** Step and record states as words (colour is never the only signal). */
export function stepStateWord(state: string, partial = false): string {
  if (partial && (state === 'succeeded' || state === 'partial')) return 'partly recorded';
  switch (state) {
    case 'succeeded': return 'done';
    case 'failed': return 'failed';
    case 'error': return 'failed';
    case 'rejected': return 'rejected';
    case 'running': return 'running';
    case 'pending': return 'waiting';
    case 'partial': return 'partly recorded';
    case 'cancelled': return 'cancelled';
    case 'unavailable':
    case 'unknown': return 'not recorded';
    default: return state.replaceAll('_', ' ');
  }
}

export function stepStateTone(state: string, partial = false): RunTone {
  if (state === 'failed' || state === 'rejected' || state === 'error') return 'danger';
  if (state === 'running' || state === 'pending') return 'info';
  if (partial || state === 'partial') return 'warning';
  if (state === 'succeeded') return 'success';
  return 'neutral';
}

const REASON_WORDS: Record<RunEvidencePartialReason, string> = {
  capture_disabled: 'capture was turned off',
  credential_material_rejected: 'it held a password or key, so it was not kept',
  secret_bearing_field_rejected: 'it held a secret, so it was not kept',
  bearer_material_rejected: 'it held a sign-in token, so it was not kept',
  provider_hidden_reasoning_excluded: 'the model keeps its own reasoning hidden',
  unsupported_media_type: 'this type of file can not be kept',
  payload_limit_exceeded: 'it was too large to keep',
  queue_pressure: 'the Observatory was too busy to keep it',
  export_unavailable: 'Aura could not send it',
  transport_failure: 'it got lost on the way',
  ingest_rejected: 'the Observatory refused it',
  storage_failure: 'storing it failed',
  manually_deleted: 'you deleted it',
  unknown_capture_gap: 'part of it is missing for an unknown reason',
  missing_parent: 'the step it belongs to is missing',
  late_delivery: 'it arrived late',
  page_truncated: 'only the first page was loaded',
};

export function reasonWord(reason: string): string {
  return REASON_WORDS[reason as RunEvidencePartialReason] ?? reason.replaceAll('_', ' ');
}

/** Plain, de-duplicated list of reasons. */
export function reasonWords(reasons: ReadonlyArray<string>): string {
  return reasons.length ? [...new Set(reasons)].map(reasonWord).join(', ') : 'only part of it was recorded';
}

const EVIDENCE_KIND_LABELS: Record<RunEvidenceKind, string> = {
  admitted_request: 'The request',
  admitted_trigger: 'What started the run',
  compiled_prompt: 'Prompt text',
  conversation_context: 'Chat so far',
  memory_chunk: 'Saved facts used',
  document_chunk: 'File passages used',
  model_visible_attachment: 'Attached file',
  model_routing: 'Model choice',
  displayed_thinking: 'Thinking shown',
  generation_output: 'The answer',
  tool_arguments: 'Tool input',
  tool_result: 'Tool output',
  policy_decision: 'Tool rule decision',
  approval_decision: 'Approval decision',
  execution_outcome: 'Result',
  response_synthesis: 'Answer assembly',
  persistence_record: 'Saved record',
  delivery_record: 'Delivery record',
  worker_input: 'Background job input',
  worker_output: 'Background job output',
  automation_input: 'Automation input',
  automation_output: 'Automation output',
  schedule_input: 'Schedule input',
  schedule_output: 'Schedule output',
  evaluation_input: 'Check input',
  evaluation_output: 'Check output',
};

export function evidenceKindLabel(kind: string): string {
  return EVIDENCE_KIND_LABELS[kind as RunEvidenceKind] ?? kind.replaceAll('_', ' ');
}

const CAPTURE_STATE_WORDS: Record<RunEvidenceCaptureState, string> = {
  captured: 'Kept',
  excluded: 'Not kept (capture rules)',
  partial: 'Partly kept',
  dropped: 'Not stored',
  deleted: 'Deleted by you',
};

export function captureStateWord(state: string): string {
  return CAPTURE_STATE_WORDS[state as RunEvidenceCaptureState] ?? 'Not captured';
}

export function captureStateTone(state: string): RunTone {
  if (state === 'captured') return 'success';
  if (state === 'partial' || state === 'excluded' || state === 'dropped') return 'warning';
  return 'neutral';
}

/** Readable size: 482113 -> "471 KB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${Math.round(bytes)} bytes`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  const digits = value < 10 && unit > 0 ? 1 : value < 10 ? 1 : 0;
  return `${value.toFixed(digits).replace(/\.0$/, '')} ${units[unit]}`;
}

/** Offset from the run start: "+0.35 s", "−0.01 s", or "time unknown". */
export function offsetLabel(startedAt: string, runStartedAt: string): string {
  const offsetMs = Date.parse(startedAt) - Date.parse(runStartedAt);
  if (!Number.isFinite(offsetMs)) return 'time unknown';
  const sign = offsetMs < 0 ? '−' : '+';
  return `${sign}${formatDurationMs(Math.abs(offsetMs))}`;
}

/** Page headline, e.g. "This run failed: the model took too long to reply". */
export function runHeadline(run: Pick<RunDetail, 'status' | 'durationMs'>, failure: RunFailure | null): string {
  switch (run.status) {
    case 'failed': {
      const summary = failure?.errorSummary?.trim().replace(/[.]+$/, '');
      return summary ? `Run failed: ${lowerFirst(summary)}` : 'This run failed';
    }
    case 'succeeded':
      return run.durationMs === null ? 'Run finished' : `Run finished in ${formatDurationMs(run.durationMs)}`;
    case 'running':
      return 'This run is still going';
    case 'queued':
      return 'This run is waiting to start';
    case 'cancelled':
      return 'This run was cancelled';
    default:
      return "We don't know how this run ended";
  }
}

export type RunStoryInput = {
  readonly run: Pick<RunDetail, 'status' | 'durationMs' | 'startedAt' | 'partial'>;
  readonly failure: RunFailure | null;
  /** Plain name of the stage where it went wrong (e.g. "Writing the answer"), if known. */
  readonly failedStage: string | null;
  readonly inspection: Pick<RunInspection, 'partial'> | null;
};

/** The plain story for What happened. Uses only data the API has (error kind, not message). */
export function runStory(input: RunStoryInput): ReadonlyArray<string> {
  const { run, failure, failedStage, inspection } = input;
  const took = run.durationMs === null ? null : formatDurationMs(run.durationMs);
  const lines: string[] = [];
  switch (run.status) {
    case 'failed': {
      const summary = failure?.errorSummary?.trim();
      lines.push(summary ? ensureSentence(summary) : 'Something went wrong and the run stopped.');
      const at = failure ? offsetLabel(failure.at, run.startedAt).replace(/^\+/, '') : null;
      if (failedStage && at && at !== 'time unknown') lines.push(`It went wrong while ${lowerFirst(failedStage)}, after ${at}${took ? ` of ${took}` : ''}.`);
      else if (failedStage) lines.push(`It went wrong while ${lowerFirst(failedStage)}.`);
      lines.push('The exact error message is not recorded yet, only the kind of error.');
      break;
    }
    case 'succeeded':
      lines.push(took ? `Nothing went wrong. It took ${took}.` : 'Nothing went wrong.');
      break;
    case 'running':
      lines.push('Still running. Steps are added as they finish. This page updates by itself.');
      break;
    case 'queued':
      lines.push('Waiting to start. This page updates by itself.');
      break;
    case 'cancelled':
      lines.push(took ? `The run was stopped after ${took}, before it finished.` : 'The run was stopped before it finished.');
      break;
    default:
      lines.push("The Observatory didn't record how this run ended.");
  }
  if ((run.partial || inspection?.partial) && run.status !== 'running' && run.status !== 'queued') {
    lines.push("Finished, but some steps weren't fully recorded.");
  }
  return lines;
}

/** "5 (3 kept, 2 not kept)" for Details › Advanced and the delete dialog. */
export function manifestCountLabel(manifests: ReadonlyArray<Pick<RunEvidenceManifest, 'captureState'>>): string {
  const kept = manifests.filter((item) => item.captureState === 'captured').length;
  const notKept = manifests.length - kept;
  if (!manifests.length) return 'None';
  return `${manifests.length} (${kept} kept, ${notKept} not kept)`;
}

function lowerFirst(value: string): string {
  return value ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

function ensureSentence(value: string): string {
  return /[.!?]$/.test(value) ? value : `${value}.`;
}
