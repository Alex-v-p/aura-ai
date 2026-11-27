import type {
  CreateEvaluationDatasetRequest,
  EvaluationArtifact,
  EvaluationCalibrationEligibility,
  EvaluationDataset,
  EvaluationDisagreement,
  EvaluationEvaluator,
  EvaluationEvaluatorKind,
  EvaluationJob,
  EvaluationJobStatus,
  EvaluationQualification,
  EvaluationReviewLabel,
  EvaluationReviewOutcome,
  EvaluationSuite,
} from '@aura/observatory-api-client';
import type { AuraPillTone } from '@aura/shared/ui';
import type { EvaluationWorkspaceState } from '../evaluation/evaluation-workspace.store';

/**
 * Plain wording for More > Experiments > evaluation setup (OBS-Q-07..15). The API carries ids,
 * versions and raw keys only (backend-assumptions "Observatory: Quality"); these helpers turn
 * them into the board wording and keep the raw values for the Technical details disclosures.
 */

export interface PillWording {
  readonly label: string;
  readonly tone: AuraPillTone;
}

export const EXPERIMENTS_HUB_ROUTE = '/more/experiments';
export const EXPERIMENTS_BACK_LABEL = 'Back to Experiments and baselines';

/** First 8 characters of an id, with an ellipsis ("3f9a12c4…"). The full id goes in a tooltip. */
export function shortId(id: string | null | undefined): string {
  if (!id) return '';
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/** Fingerprints show 4 + 4 characters ("a3f2…9c10"); the full value goes in a tooltip. */
export function shortDigest(digest: string | null | undefined): string {
  if (!digest) return '';
  return digest.length > 10 ? `${digest.slice(0, 4)}…${digest.slice(-4)}` : digest;
}

/** "3.1 KB", "48 KB", "1.2 MB", "512 bytes". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1).replace(/\.0$/, '') : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : Math.round(mb)} MB`;
}

// Measures and judges -------------------------------------------------------------------------

const MEASURE_LABELS: Readonly<Record<string, string>> = {
  tool_call_match: 'Right tool used',
  exact_match: 'Exact answer',
  answer_quality: 'Answer quality',
  human_label: 'Your review',
  latency_budget: 'Answered fast enough',
  'quality.pass_rate': 'Pass rate',
};

/** Plain name for a metric key ("tool_call_match" -> "Right tool used"); unknown keys are humanized. */
export function measureLabel(metric: string | null | undefined): string {
  if (!metric) return 'Unknown measure';
  const known = MEASURE_LABELS[metric];
  if (known) return known;
  const words = metric.replace(/[._-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Unknown measure';
}

const JUDGE_KIND_LABELS: Readonly<Record<EvaluationEvaluatorKind, string>> = {
  deterministic: 'Rule-based',
  local_judge: 'AI judge (runs on this computer)',
  human_review: 'You',
};

export function judgeKindLabel(kind: EvaluationEvaluatorKind | string | null | undefined): string {
  return (kind && JUDGE_KIND_LABELS[kind as EvaluationEvaluatorKind]) || 'Other judge';
}

/** Judges have no name in the API; name them after what they measure ("Exact answer judge"). */
export function judgeLabel(evaluator: Pick<EvaluationEvaluator, 'metric' | 'kind'> | null | undefined): string {
  if (!evaluator) return 'Unknown judge';
  if (evaluator.kind === 'human_review') return 'Human review';
  return `${measureLabel(evaluator.metric)} judge`;
}

// Test question sets and suites ---------------------------------------------------------------

const SOURCE_LABELS: Readonly<Record<EvaluationDataset['sourceKind'], string>> = {
  synthetic: 'Sample set',
  owner_supplied: 'Your question set',
  captured: 'Captured questions',
};

/** Sets have no name in the API; name them after where the questions came from. */
export function datasetLabel(dataset: Pick<EvaluationDataset, 'sourceKind'> | null | undefined): string {
  return dataset ? SOURCE_LABELS[dataset.sourceKind] ?? 'Question set' : 'Unknown question set';
}

export function datasetSourceNote(dataset: Pick<EvaluationDataset, 'sourceKind'>): string {
  if (dataset.sourceKind === 'synthetic') return 'Made up by Aura for trying things out';
  if (dataset.sourceKind === 'captured') return 'Taken from real conversations';
  return 'Added by you';
}

const DEFINITION_STATE: Readonly<Record<EvaluationDataset['state'], PillWording>> = {
  active: { label: 'Ready', tone: 'success' },
  superseded: { label: 'Replaced by a newer version', tone: 'neutral' },
  deleted: { label: 'Deleted', tone: 'neutral' },
};

export function definitionStatePill(state: EvaluationDataset['state'] | string): PillWording {
  return DEFINITION_STATE[state as EvaluationDataset['state']] ?? { label: 'Unknown', tone: 'neutral' };
}

/** Suites have no name in the API; name them after their question set ("Sample set checks"). */
export function suiteLabel(suite: Pick<EvaluationSuite, 'dataset'>, datasets: ReadonlyArray<EvaluationDataset> = []): string {
  const dataset = datasets.find((item) => item.datasetId === suite.dataset.resourceId && item.datasetVersion === suite.dataset.resourceVersion)
    ?? datasets.find((item) => item.datasetId === suite.dataset.resourceId);
  return dataset ? `${datasetLabel(dataset)} checks` : 'Check suite';
}

/** "85%" for a 0..1 pass mark. */
export function passMarkLabel(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No pass mark';
  return `${Math.round(value * 100)}%`;
}

/** "10 min per run · 4 at once · 2 tries". */
export function limitsSummary(limits: { readonly timeoutMs: number; readonly maxConcurrency: number; readonly maxAttempts: number } | null | undefined): string {
  if (!limits) return 'No limits recorded';
  const minutes = limits.timeoutMs / 60_000;
  const time = minutes >= 1 ? `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min per run` : `${Math.round(limits.timeoutMs / 1000)} s per run`;
  return `${time} · ${limits.maxConcurrency} at once · ${limits.maxAttempts === 1 ? '1 try' : `${limits.maxAttempts} tries`}`;
}

// Check jobs ----------------------------------------------------------------------------------

const JOB_STATUS: Readonly<Record<EvaluationJobStatus, PillWording>> = {
  queued: { label: 'Waiting', tone: 'neutral' },
  running: { label: 'Running', tone: 'info' },
  succeeded: { label: 'Done', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  deadline: { label: 'Ran out of time', tone: 'warning' },
};

export function jobStatusPill(status: EvaluationJobStatus | string): PillWording {
  return JOB_STATUS[status as EvaluationJobStatus] ?? { label: 'Unknown', tone: 'neutral' };
}

export function jobIsActive(job: Pick<EvaluationJob, 'status'>): boolean {
  return job.status === 'queued' || job.status === 'running';
}

export function jobIsFinishedBadly(job: Pick<EvaluationJob, 'status'>): boolean {
  return job.status === 'failed' || job.status === 'cancelled' || job.status === 'deadline';
}

const FAILURE_CAUSES: Readonly<Record<string, string>> = {
  runner_failed: 'The check runner stopped with an error.',
  provider_unavailable: "The model wasn't available.",
  local_judge_unavailable: "The AI judge on this computer wasn't available.",
  model_timeout: 'The model took too long to reply.',
  cancelled_by_owner: 'Stopped by the owner.',
  deadline: 'It ran out of time.',
  deadline_exceeded: 'It ran out of time.',
};

/** The sanitized, plain cause of a failed, cancelled or timed-out job. Never echoes raw codes. */
export function jobFailureCause(job: Pick<EvaluationJob, 'status' | 'failureCode'>): string {
  const known = job.failureCode ? FAILURE_CAUSES[job.failureCode] : undefined;
  if (known) return known;
  if (job.status === 'cancelled') return 'Stopped by the owner.';
  if (job.status === 'deadline') return 'It ran out of time.';
  return "We don't know why it stopped.";
}

/** "46 of 100 questions" (resultCount against the suite's case budget; there is no progress field). */
export function jobProgress(job: Pick<EvaluationJob, 'resultCount'>, caseBudget: number | null | undefined): { readonly done: number; readonly total: number | null; readonly label: string } {
  const done = Math.max(0, job.resultCount);
  if (!caseBudget || caseBudget <= 0) return { done, total: null, label: `${done} ${done === 1 ? 'question' : 'questions'} checked` };
  return { done: Math.min(done, caseBudget), total: caseBudget, label: `${Math.min(done, caseBudget)} of ${caseBudget} questions` };
}

export function attemptLabel(attempts: number): string {
  if (attempts <= 1) return '1st try';
  if (attempts === 2) return '2 tries';
  return `${attempts} tries`;
}

// Check files ---------------------------------------------------------------------------------

const ARTIFACT_PURPOSES: Readonly<Record<EvaluationArtifact['purpose'], string>> = {
  dataset_case: 'Test question',
  input: 'Input',
  expected_output: 'Expected answers',
  actual_output: "Aura's answers",
  evidence: 'Evidence',
  judge_prompt: 'Judge instructions',
  judge_rubric: 'Scoring guide',
  review_comment: 'Review comment',
};

export function artifactPurposeLabel(purpose: EvaluationArtifact['purpose'] | string): string {
  return ARTIFACT_PURPOSES[purpose as EvaluationArtifact['purpose']] ?? 'Other file';
}

const MEDIA_TYPES: Readonly<Record<EvaluationArtifact['mediaType'], string>> = {
  'application/json': 'JSON',
  'application/octet-stream': 'Binary',
  'text/plain': 'Text',
  'text/markdown': 'Markdown',
  'image/png': 'PNG image',
  'image/jpeg': 'JPEG image',
  'audio/wav': 'WAV audio',
};

export function mediaTypeLabel(mediaType: EvaluationArtifact['mediaType'] | string): string {
  return MEDIA_TYPES[mediaType as EvaluationArtifact['mediaType']] ?? 'Other';
}

const DELETION_STATUS: Readonly<Record<EvaluationArtifact['deletionStatus'], PillWording>> = {
  retained: { label: 'Kept', tone: 'neutral' },
  deletion_queued: { label: 'Waiting to delete', tone: 'info' },
  deleting: { label: 'Deleting…', tone: 'info' },
  deleted: { label: 'Deleted', tone: 'neutral' },
  deletion_failed: { label: "Couldn't delete", tone: 'danger' },
};

export function artifactStatusPill(status: EvaluationArtifact['deletionStatus'] | string): PillWording {
  return DELETION_STATUS[status as EvaluationArtifact['deletionStatus']] ?? { label: 'Unknown', tone: 'neutral' };
}

// Reviews, calibration and qualification ------------------------------------------------------

const OUTCOMES: Readonly<Record<EvaluationReviewOutcome, string>> = { pass: 'Pass', fail: 'Fail', inconclusive: 'Not sure' };
export function outcomeLabel(outcome: EvaluationReviewOutcome | string | null | undefined): string {
  return (outcome && OUTCOMES[outcome as EvaluationReviewOutcome]) || 'Not sure';
}

const REVIEW_LABELS: Readonly<Record<EvaluationReviewLabel, PillWording>> = {
  accepted: { label: 'Accepted', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  needs_review: { label: 'Needs another look', tone: 'warning' },
};
export function reviewLabelPill(label: EvaluationReviewLabel | string): PillWording {
  return REVIEW_LABELS[label as EvaluationReviewLabel] ?? { label: 'Unknown', tone: 'neutral' };
}

const DISAGREEMENT: Readonly<Record<EvaluationDisagreement, string>> = {
  none: 'judge agreed',
  within_tolerance: 'judge was close',
  score_disagreement: 'judge gave a different score',
  outcome_disagreement: 'judge gave a different verdict',
  insufficient_evidence: 'not enough evidence to compare',
};
export function disagreementLabel(value: EvaluationDisagreement | string): string {
  return DISAGREEMENT[value as EvaluationDisagreement] ?? 'unknown agreement';
}

export function calibrationEligibilityPill(eligibility: EvaluationCalibrationEligibility | string): PillWording {
  return eligibility === 'eligible' ? { label: 'Can be trusted', tone: 'success' } : { label: 'Not yet', tone: 'warning' };
}

export function qualificationStatePill(state: EvaluationQualification['state'] | string): PillWording {
  return state === 'qualified' ? { label: 'Trusted', tone: 'success' } : { label: 'Revoked', tone: 'neutral' };
}

export function qualificationDispositionLabel(disposition: EvaluationQualification['scoreDisposition'] | string): string {
  return disposition === 'calibrated_enabled' ? 'Its scores count on Quality' : 'Advice only, not counted';
}

/** Owner approval IDs and the exact IDs in the qualification form are UUIDs. */
export function isUuid(value: string): boolean {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/.test(value.trim());
}

export function isSemver(value: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(value.trim());
}

export function isSha256(value: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(value.trim());
}

// Shared page states --------------------------------------------------------------------------

export type ScopeView = 'loading' | 'error' | 'ready';

export interface ScopeStatus {
  readonly view: ScopeView;
  /** Shown data may be out of date (a later load failed, or live updates dropped). */
  readonly stale: boolean;
  /** The service said this list is incomplete. */
  readonly partial: boolean;
}

/**
 * Which state one list of the shared store is in. The store has one overall state for ten lists,
 * so a list that loaded stays visible when another list or a later action fails.
 */
export function scopeStatus(
  state: EvaluationWorkspaceState,
  page: { readonly partial: boolean } | null | undefined,
): ScopeStatus {
  if (page) {
    return {
      view: 'ready',
      stale: state === 'stale' || state === 'disconnected' || state === 'error' || state === 'provider-unavailable',
      partial: page.partial,
    };
  }
  if (state === 'loading') return { view: 'loading', stale: false, partial: false };
  return { view: 'error', stale: false, partial: false };
}

// Requests ------------------------------------------------------------------------------------

const newUuid = (fallback: string): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : fallback;

/** The sample set request the old workspace sent ("Create synthetic dataset"): metadata only, manual retention. */
export function sampleDatasetRequest(ids: { readonly datasetId?: string; readonly caseId?: string } = {}): CreateEvaluationDatasetRequest {
  const datasetId = ids.datasetId ?? newUuid('00000000-0000-4000-8000-000000000101');
  const caseId = ids.caseId ?? newUuid('00000000-0000-4000-8000-000000000102');
  return {
    datasetId,
    datasetVersion: '1.0.0',
    sourceKind: 'synthetic',
    scopeIds: ['environment'],
    captureClassification: 'metadata_only',
    cases: [{ caseId, caseVersion: '1.0.0', artifactIds: [], captureClassification: 'metadata_only' }],
    retentionMode: 'manual_only',
  };
}

export { newUuid };
