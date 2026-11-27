import type {
  CreateEvaluationReviewRequest,
  EvaluationCalibration,
  EvaluationDataset,
  EvaluationResult,
  EvaluationReview,
  EvaluationReviewLabel,
  EvaluationReviewOutcome,
  EvaluationScore,
  EvaluationSuite,
} from '@aura/observatory-api-client';
import { formatClockTime } from '../../ui/obs-format';
import { disagreementLabel, isUuid, measureLabel, outcomeLabel, shortId, suiteLabel } from './eval-setup-wording';

export const APPROVAL_MISSING = 'Add your owner approval ID to record a review.';

export interface ReviewDraft {
  readonly resultId: string;
  readonly scoreId: string;
  readonly calibrationId: string;
  readonly reviewScore: string;
  readonly outcome: EvaluationReviewOutcome;
  readonly label: EvaluationReviewLabel;
  readonly approvalId: string;
}

export const emptyReviewDraft = (): ReviewDraft => ({
  resultId: '', scoreId: '', calibrationId: '', reviewScore: '0.5', outcome: 'pass', label: 'accepted', approvalId: '',
});

export interface ReviewContext {
  readonly results: ReadonlyArray<EvaluationResult>;
  /** Scores of the selected result (store.selectedResult()); null while not loaded. */
  readonly scores: ReadonlyArray<EvaluationScore> | null;
  readonly selectedResultId: string | null;
  readonly calibrations: ReadonlyArray<EvaluationCalibration>;
  readonly datasets: ReadonlyArray<EvaluationDataset>;
  readonly fallbackDataset: EvaluationDataset | null;
}

/** The set whose provenance the review records: the run's set, else the selected set. */
export function reviewDataset(result: EvaluationResult | undefined, context: ReviewContext): EvaluationDataset | null {
  const ref = result?.provenance.dataset;
  const match = ref ? context.datasets.find((item) => item.datasetId === ref.resourceId && item.datasetVersion === ref.resourceVersion) : undefined;
  return match ?? context.fallbackDataset;
}

/** Why "Record review" can't be used yet, in plain words; null when it can. */
export function reviewDisabledReason(draft: ReviewDraft, context: ReviewContext): string | null {
  if (!context.results.length) return 'There are no check runs to review yet.';
  const result = context.results.find((item) => item.resultId === draft.resultId);
  if (!result) return 'Pick a check run.';
  if (context.selectedResultId !== result.resultId || context.scores === null) return 'Loading the scores of this check run…';
  if (!context.scores.length) return 'This check run has no scores to review.';
  if (!context.scores.some((item) => item.scoreId === draft.scoreId)) return 'Pick a score to review.';
  if (!context.calibrations.some((item) => item.calibrationId === draft.calibrationId)) return 'Pick a calibration set.';
  const score = Number(draft.reviewScore);
  if (draft.reviewScore.trim() === '' || !Number.isFinite(score) || score < 0 || score > 1) return 'Your score must be a number from 0 to 1.';
  if (!reviewDataset(result, context)) return 'The question set of this check run is no longer listed.';
  if (!draft.approvalId.trim()) return APPROVAL_MISSING;
  if (!isUuid(draft.approvalId)) return "The owner approval ID doesn't look right. It has 36 characters, like 12345678-1234-4abc-8def-1234567890ab.";
  return null;
}

/** The exact CreateEvaluationReviewRequest the old workspace sent; null while not ready. */
export function buildReviewRequest(draft: ReviewDraft, context: ReviewContext, reviewId: string, createdAt: string = new Date().toISOString()): CreateEvaluationReviewRequest | null {
  if (reviewDisabledReason(draft, context)) return null;
  const result = context.results.find((item) => item.resultId === draft.resultId);
  const score = context.scores?.find((item) => item.scoreId === draft.scoreId);
  const calibration = context.calibrations.find((item) => item.calibrationId === draft.calibrationId);
  const dataset = reviewDataset(result, context);
  if (!result || !score || !calibration || !dataset) return null;
  return {
    reviewId,
    reviewVersion: '1.0.0',
    calibration: { calibrationId: calibration.calibrationId, calibrationVersion: calibration.calibrationVersion },
    caseId: score.caseId,
    resultId: result.resultId,
    scoreId: score.scoreId,
    reviewScore: Number(draft.reviewScore),
    reviewOutcome: draft.outcome,
    reviewLabel: draft.label,
    disagreement: 'none',
    authorizationRecordId: draft.approvalId.trim(),
    retentionMode: 'manual_only',
    provenance: dataset.provenance,
    createdAt,
  };
}

export function resultOptionLabel(result: EvaluationResult, suites: ReadonlyArray<EvaluationSuite>, datasets: ReadonlyArray<EvaluationDataset>): string {
  const ref = result.provenance.suite;
  const suite = suites.find((item) => item.suiteId === ref.resourceId && item.suiteVersion === ref.resourceVersion);
  return `${suite ? suiteLabel(suite, datasets) : 'Check run'} · ${formatClockTime(result.completedAt ?? result.createdAt)}`;
}

export function scoreOptionLabel(score: EvaluationScore): string {
  const value = score.value === null ? 'no value' : String(score.value);
  return `${measureLabel(score.metric)} ${value} · ${outcomeLabel(score.outcome)}`;
}

/** "Right tool used · Tool questions checks" (or "Review of question 3f9a12c4…" when the ids can't be resolved). */
export function reviewTitle(
  review: EvaluationReview,
  scores: ReadonlyArray<EvaluationScore>,
  results: ReadonlyArray<EvaluationResult>,
  suites: ReadonlyArray<EvaluationSuite>,
  datasets: ReadonlyArray<EvaluationDataset>,
): string {
  const score = scores.find((item) => item.scoreId === review.scoreId);
  const result = results.find((item) => item.resultId === review.resultId);
  const suite = result ? suites.find((item) => item.suiteId === result.provenance.suite.resourceId && item.suiteVersion === result.provenance.suite.resourceVersion) : undefined;
  const parts = [score ? measureLabel(score.metric) : '', suite ? suiteLabel(suite, datasets) : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : `Review of question ${shortId(review.caseId)}`;
}

export function reviewMeta(review: EvaluationReview): string {
  return `You said ${outcomeLabel(review.reviewOutcome)} · ${disagreementLabel(review.disagreement)} · ${formatClockTime(review.createdAt)}`;
}
