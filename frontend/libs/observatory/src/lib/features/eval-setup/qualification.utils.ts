import type {
  EvaluationArtifact,
  EvaluationCalibration,
  EvaluationDataset,
  EvaluationEvaluator,
  EvaluationQualification,
  QualifyEvaluationJudgeRequest,
} from '@aura/observatory-api-client';
import { formatClockTime } from '../../ui/obs-format';
import { isSemver, isSha256, isUuid, judgeLabel, qualificationDispositionLabel } from './eval-setup-wording';

export const QUALIFY_APPROVAL_MISSING = 'Add your owner approval ID to qualify or revoke a judge.';
const APPROVAL_INVALID = "The owner approval ID doesn't look right. It has 36 characters, like 12345678-1234-4abc-8def-1234567890ab.";

export interface QualificationDraft {
  readonly calibrationId: string;
  readonly modelName: string;
  readonly promptArtifactId: string;
  readonly rubricArtifactId: string;
  readonly approvalId: string;
  readonly calibrationResultId: string;
  readonly judgeDefinitionId: string;
  readonly judgeDefinitionVersion: string;
  readonly modelVersion: string;
  readonly modelDigest: string;
}

export const emptyQualificationDraft = (): QualificationDraft => ({
  calibrationId: '', modelName: '', promptArtifactId: '', rubricArtifactId: '', approvalId: '', calibrationResultId: '',
  judgeDefinitionId: '', judgeDefinitionVersion: '1.0.0', modelVersion: '', modelDigest: '',
});

export interface QualificationContext {
  readonly calibrations: ReadonlyArray<EvaluationCalibration>;
  readonly artifacts: ReadonlyArray<EvaluationArtifact>;
  readonly datasets: ReadonlyArray<EvaluationDataset>;
}

export const eligibleCalibrations = (calibrations: ReadonlyArray<EvaluationCalibration>): ReadonlyArray<EvaluationCalibration> =>
  calibrations.filter((item) => item.eligibility === 'eligible');

/** Picking a calibration fills the judge definition it was measured for. */
export function withCalibration(draft: QualificationDraft, calibration: EvaluationCalibration | undefined): QualificationDraft {
  if (!calibration) return { ...draft, calibrationId: '' };
  return {
    ...draft,
    calibrationId: calibration.calibrationId,
    judgeDefinitionId: calibration.judgeDefinition.resourceId,
    judgeDefinitionVersion: calibration.judgeDefinition.resourceVersion,
  };
}

function datasetOf(calibration: EvaluationCalibration, datasets: ReadonlyArray<EvaluationDataset>): EvaluationDataset | undefined {
  return datasets.find((item) => item.datasetId === calibration.dataset.resourceId && item.datasetVersion === calibration.dataset.resourceVersion);
}

/** Why "Qualify judge" can't be used yet, in plain words; null when it can. */
export function qualifyDisabledReason(draft: QualificationDraft, context: QualificationContext): string | null {
  const eligible = eligibleCalibrations(context.calibrations);
  if (!eligible.length) return 'No calibration can be trusted yet. Record more human reviews first.';
  const calibration = eligible.find((item) => item.calibrationId === draft.calibrationId);
  if (!calibration) return 'Pick a calibration.';
  if (!datasetOf(calibration, context.datasets)) return 'The question set of this calibration is no longer listed.';
  if (!draft.modelName.trim()) return 'Add the model the judge runs on.';
  if (!context.artifacts.some((item) => item.artifactId === draft.promptArtifactId && item.purpose === 'judge_prompt')) return 'Pick the judge instructions.';
  if (!context.artifacts.some((item) => item.artifactId === draft.rubricArtifactId && item.purpose === 'judge_rubric')) return 'Pick the scoring guide.';
  const approval = approvalReason(draft.approvalId);
  if (approval) return approval;
  if (!isUuid(draft.calibrationResultId)) return 'Add the calibration result ID under Advanced.';
  if (!isUuid(draft.judgeDefinitionId)) return 'Add the judge definition ID under Advanced.';
  if (!isSemver(draft.judgeDefinitionVersion)) return 'The judge definition version needs three numbers, like 1.0.0.';
  if (!draft.modelVersion.trim()) return 'Add the model version under Advanced.';
  if (!isSha256(draft.modelDigest)) return 'Add the 64-character model digest under Advanced.';
  return null;
}

/** Revoking needs only the owner approval ID. */
export function approvalReason(approvalId: string): string | null {
  if (!approvalId.trim()) return QUALIFY_APPROVAL_MISSING;
  return isUuid(approvalId) ? null : APPROVAL_INVALID;
}

/** The exact QualifyEvaluationJudgeRequest the old workspace sent; null while not ready. */
export function buildQualifyRequest(draft: QualificationDraft, context: QualificationContext, qualificationId: string, now: string = new Date().toISOString()): QualifyEvaluationJudgeRequest | null {
  if (qualifyDisabledReason(draft, context)) return null;
  const calibration = eligibleCalibrations(context.calibrations).find((item) => item.calibrationId === draft.calibrationId);
  const prompt = context.artifacts.find((item) => item.artifactId === draft.promptArtifactId && item.purpose === 'judge_prompt');
  const rubric = context.artifacts.find((item) => item.artifactId === draft.rubricArtifactId && item.purpose === 'judge_rubric');
  const dataset = calibration ? datasetOf(calibration, context.datasets) : undefined;
  if (!calibration || !prompt || !rubric || !dataset) return null;
  return {
    qualificationId,
    qualificationVersion: '1.0.0',
    action: 'qualify',
    actionMode: 'manual_owner_action',
    dataset: { id: dataset.datasetId, version: dataset.datasetVersion },
    suite: { id: calibration.suite.resourceId, version: calibration.suite.resourceVersion },
    evaluator: { evaluatorId: calibration.evaluator.evaluatorId, evaluatorVersion: calibration.evaluator.evaluatorVersion, kind: calibration.evaluator.kind },
    judgeDefinition: { judgeDefinitionId: draft.judgeDefinitionId.trim(), judgeDefinitionVersion: draft.judgeDefinitionVersion.trim() },
    model: { provider: 'local_ollama', modelName: draft.modelName.trim(), modelVersion: draft.modelVersion.trim(), modelDigest: draft.modelDigest.trim() },
    prompt: { artifactId: prompt.artifactId, artifactVersion: prompt.artifactVersion, purpose: 'judge_prompt', digest: prompt.digest },
    rubric: { artifactId: rubric.artifactId, artifactVersion: rubric.artifactVersion, purpose: 'judge_rubric', digest: rubric.digest },
    calibration: { calibrationId: calibration.calibrationId, calibrationVersion: calibration.calibrationVersion },
    calibrationResultId: draft.calibrationResultId.trim(),
    calibrationEligibility: 'eligible',
    authorizationRecordId: draft.approvalId.trim(),
    scoreDisposition: 'calibrated_enabled',
    qualifiedAt: now,
    retentionMode: 'manual_only',
    provenance: dataset.provenance,
    createdAt: now,
  };
}

/** The judge name for a qualification ("Answer quality judge"), from the loaded judges. */
export function qualifiedJudgeLabel(qualification: Pick<EvaluationQualification, 'evaluator'>, evaluators: ReadonlyArray<EvaluationEvaluator>): string {
  const evaluator = evaluators.find((item) => item.evaluatorId === qualification.evaluator.evaluatorId && item.evaluatorVersion === qualification.evaluator.evaluatorVersion)
    ?? evaluators.find((item) => item.evaluatorId === qualification.evaluator.evaluatorId);
  return evaluator ? judgeLabel(evaluator) : 'AI judge';
}

/** "Its scores count on Quality · qualified 23 Nov, 09:20 · answer-quality-calibration". */
export function qualificationMeta(qualification: EvaluationQualification): string {
  const when = formatClockTime(qualification.createdAt);
  if (qualification.state !== 'qualified') return `${qualificationDispositionLabel('advisory_only')} · revoked · first qualified ${when}`;
  return `${qualificationDispositionLabel(qualification.scoreDisposition)} · qualified ${when} · ${qualification.calibration.resourceId}`;
}
