/**
 * Runner details for "Run checks now" (OBS-Q-06): the 8 fields of the old "Authoritative runner
 * metadata" form, their validation (same rules as the old canBindJobMetadata) and the bindings the
 * store needs. Pure functions, unit tested.
 */
import type { EvaluationEvaluator, EvaluationExecutionLimits, EvaluationJob, EvaluationSuite } from '@aura/observatory-api-client';
import type { JobAdmissionBindings } from '../evaluation/evaluation-workspace.store';
import { metricLabel } from './quality-wording';

export interface RunnerFields {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly modelDigest: string;
  readonly deploymentRevision: string;
  readonly seed: string;
  readonly fixtureRevision: string;
  readonly promptRevision: string;
  readonly policyRevision: string;
}

export type RunnerField = keyof RunnerFields;

export const RUNNER_FIELDS: ReadonlyArray<{ readonly key: RunnerField; readonly label: string; readonly help?: string }> = [
  { key: 'modelId', label: 'Model' },
  { key: 'modelVersion', label: 'Model version', help: 'Three numbers, like 1.4.0.' },
  { key: 'modelDigest', label: 'Model digest', help: 'The 64-character fingerprint of the model.' },
  { key: 'deploymentRevision', label: 'Deployment revision' },
  { key: 'seed', label: 'Seed', help: 'A whole number. The same seed repeats the same run.' },
  { key: 'fixtureRevision', label: 'Fixture revision' },
  { key: 'promptRevision', label: 'Prompt revision' },
  { key: 'policyRevision', label: 'Policy revision' },
];

export const EMPTY_RUNNER: RunnerFields = {
  modelId: '', modelVersion: '', modelDigest: '', deploymentRevision: '', seed: '0', fixtureRevision: '', promptRevision: '', policyRevision: '',
};

/** Plain error per field; empty fields read "Fill this in." */
export function runnerErrors(fields: RunnerFields): Partial<Record<RunnerField, string>> {
  const errors: Partial<Record<RunnerField, string>> = {};
  for (const { key } of RUNNER_FIELDS) if (!fields[key].trim()) errors[key] = 'Fill this in.';
  if (fields.modelVersion.trim() && !/^\d+\.\d+\.\d+$/.test(fields.modelVersion.trim())) errors.modelVersion = 'Use three numbers, like 1.4.0.';
  if (fields.modelDigest.trim() && !/^[0-9a-fA-F]{64}$/.test(fields.modelDigest.trim())) errors.modelDigest = 'Use the 64-character fingerprint (0–9 and a–f).';
  if (fields.seed.trim() && !/^-?\d+$/.test(fields.seed.trim())) errors.seed = 'Use a whole number.';
  return errors;
}

export function runnerValid(fields: RunnerFields): boolean {
  return Object.keys(runnerErrors(fields)).length === 0;
}

/** Bindings for store.setJobAdmissionBindings, or null while a field is invalid or limits are missing. */
export function runnerBindings(fields: RunnerFields, limits: EvaluationExecutionLimits | undefined): JobAdmissionBindings | null {
  if (!limits || !runnerValid(fields)) return null;
  return {
    model: { modelId: fields.modelId.trim(), modelVersion: fields.modelVersion.trim(), modelDigest: fields.modelDigest.trim() },
    deploymentRevision: fields.deploymentRevision.trim(),
    reproducibility: {
      seed: Number(fields.seed.trim()),
      clockMode: 'fixed',
      timeZone: 'UTC',
      locale: 'en-US',
      fixtureRevision: fields.fixtureRevision.trim(),
      promptRevision: fields.promptRevision.trim(),
      policyRevision: fields.policyRevision.trim(),
    },
    limits,
  };
}

/** Runner details of a finished job (the old "Prepare new evaluation"). */
export function runnerFromJob(job: EvaluationJob): RunnerFields {
  const { model, deploymentRevision, reproducibility } = job.provenance;
  return {
    modelId: model.modelId,
    modelVersion: model.modelVersion,
    modelDigest: model.modelDigest,
    deploymentRevision,
    seed: String(reproducibility.seed),
    fixtureRevision: reproducibility.fixtureRevision,
    promptRevision: reproducibility.promptRevision,
    policyRevision: reproducibility.policyRevision,
  };
}

/** Runner details already bound in the store (e.g. by "Run again" on a setup page). */
export function runnerFromBindings(bindings: JobAdmissionBindings): RunnerFields {
  const { model, deploymentRevision, reproducibility } = bindings;
  return {
    modelId: model.modelId,
    modelVersion: model.modelVersion,
    modelDigest: model.modelDigest,
    deploymentRevision,
    seed: String(reproducibility.seed),
    fixtureRevision: reproducibility.fixtureRevision,
    promptRevision: reproducibility.promptRevision,
    policyRevision: reproducibility.policyRevision,
  };
}

/** Newest job of a suite (by update time), to prefill the runner details. */
export function newestJobForSuite(suiteId: string, jobs: ReadonlyArray<EvaluationJob> | undefined): EvaluationJob | null {
  let best: EvaluationJob | null = null;
  for (const job of jobs ?? []) {
    if (job.suite.resourceId !== suiteId) continue;
    if (!best || Date.parse(job.updatedAt) > Date.parse(best.updatedAt)) best = job;
  }
  return best;
}

export const suiteKey = (suite: Pick<EvaluationSuite, 'suiteId' | 'suiteVersion'>): string => `${suite.suiteId}@${suite.suiteVersion}`;
export const judgeKey = (judge: Pick<EvaluationEvaluator, 'evaluatorId' | 'evaluatorVersion'>): string => `${judge.evaluatorId}@${judge.evaluatorVersion}`;

export function judgeKindLabel(kind: EvaluationEvaluator['kind']): string {
  if (kind === 'deterministic') return 'Rule-based';
  if (kind === 'local_judge') return 'AI judge';
  if (kind === 'human_review') return 'Your review';
  return 'Judge';
}

export function judgeLabel(judge: EvaluationEvaluator): string {
  return `${judgeKindLabel(judge.kind)} · ${metricLabel(judge.metric)} · ${judge.evaluatorVersion}`;
}

export function isSuiteMember(suite: EvaluationSuite | null | undefined, judge: EvaluationEvaluator): boolean {
  return Boolean(suite?.evaluators.some((item) => item.evaluatorId === judge.evaluatorId && item.evaluatorVersion === judge.evaluatorVersion));
}

/** The suite's own judges first, then the rest, keeping list order inside each group. */
export function orderJudges(suite: EvaluationSuite | null | undefined, judges: ReadonlyArray<EvaluationEvaluator>): ReadonlyArray<EvaluationEvaluator> {
  return [...judges.filter((judge) => isSuiteMember(suite, judge)), ...judges.filter((judge) => !isSuiteMember(suite, judge))];
}
