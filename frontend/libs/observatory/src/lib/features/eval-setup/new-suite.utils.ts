import type { CreateEvaluationSuiteRequest, EvaluationDataset, EvaluationEvaluator, EvaluationSuite } from '@aura/observatory-api-client';
import { isSemver, isSha256 } from './eval-setup-wording';

/** Form values of the new suite form (W2ObsQExpSuiteNew), as typed. */
export interface SuiteDraft {
  readonly datasetKey: string;
  readonly evaluatorKey: string;
  readonly version: string;
  readonly passMark: string;
  readonly caseBudget: string;
  readonly maxCases: string;
  readonly timeoutMinutes: string;
  readonly maxConcurrency: string;
  readonly maxAttempts: string;
  readonly maxInputKb: string;
  readonly maxOutputKb: string;
  readonly maxTokens: string;
  readonly componentId: string;
  readonly componentVersion: string;
  readonly codeRevision: string;
  readonly imageDigest: string;
  readonly configurationRevision: string;
  readonly createdByComponent: string;
  readonly createdByVersion: string;
  readonly sourceDigest: string;
}

export type SuiteField = keyof SuiteDraft;
export type SuiteGroup = 'what' | 'passMark' | 'limits' | 'component' | 'provenance';

export const SUITE_GROUPS: ReadonlyArray<{ readonly id: SuiteGroup; readonly label: string; readonly fields: ReadonlyArray<SuiteField> }> = [
  { id: 'what', label: 'What to check', fields: ['datasetKey', 'evaluatorKey', 'version'] },
  { id: 'passMark', label: 'Pass mark', fields: ['passMark'] },
  { id: 'limits', label: 'Limits', fields: ['caseBudget', 'maxCases', 'timeoutMinutes', 'maxConcurrency', 'maxAttempts', 'maxInputKb', 'maxOutputKb', 'maxTokens'] },
  { id: 'component', label: 'Part of Aura', fields: ['componentId', 'componentVersion', 'codeRevision', 'imageDigest', 'configurationRevision'] },
  { id: 'provenance', label: 'Where it came from', fields: ['createdByComponent', 'createdByVersion', 'sourceDigest'] },
];

export const definitionKey = (id: string, version: string): string => `${id}|${version}`;

/**
 * Defaults. Limits follow the board ("defaults are fine for most suites"); the part of Aura is
 * copied from the newest suite that has one (there is no "running version" endpoint yet).
 */
export function defaultSuiteDraft(
  datasets: ReadonlyArray<EvaluationDataset>,
  evaluators: ReadonlyArray<EvaluationEvaluator>,
  suites: ReadonlyArray<EvaluationSuite>,
  preferredEvaluator: EvaluationEvaluator | null,
): SuiteDraft {
  const dataset = datasets.find((item) => item.state === 'active');
  const ruleBased = evaluators.filter((item) => item.kind === 'deterministic');
  const evaluator = preferredEvaluator?.kind === 'deterministic' ? preferredEvaluator : ruleBased[0];
  const component = [...suites].reverse().find((suite) => suite.components?.length)?.components?.[0];
  return {
    datasetKey: dataset ? definitionKey(dataset.datasetId, dataset.datasetVersion) : '',
    evaluatorKey: evaluator ? definitionKey(evaluator.evaluatorId, evaluator.evaluatorVersion) : '',
    version: '1.0.0',
    passMark: '0.85',
    caseBudget: String(dataset?.caseCount && dataset.caseCount > 0 ? Math.min(dataset.caseCount, 10_000) : 100),
    maxCases: String(dataset?.caseCount && dataset.caseCount > 0 ? Math.min(dataset.caseCount, 10_000) : 100),
    timeoutMinutes: '10',
    maxConcurrency: '4',
    maxAttempts: '2',
    maxInputKb: '64',
    maxOutputKb: '64',
    maxTokens: '4096',
    componentId: component?.componentId ?? '',
    componentVersion: component?.componentVersion ?? '',
    codeRevision: component?.codeRevision ?? '',
    imageDigest: component?.imageDigest ?? '',
    configurationRevision: component?.configurationRevision ?? '',
    createdByComponent: 'aura.observatory.evaluation_api',
    createdByVersion: '1.0.0',
    sourceDigest: '',
  };
}

const integerIn = (value: string, min: number, max: number): boolean => /^\d+$/.test(value.trim()) && Number(value) >= min && Number(value) <= max;
const numberIn = (value: string, min: number, max: number): boolean => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max;

/** Plain per-field errors (empty object when the draft can be saved). Same ranges as the old form. */
export function validateSuiteDraft(
  draft: SuiteDraft,
  datasets: ReadonlyArray<EvaluationDataset>,
  evaluators: ReadonlyArray<EvaluationEvaluator>,
): Partial<Record<SuiteField, string>> {
  const errors: Partial<Record<SuiteField, string>> = {};
  const dataset = findDataset(draft.datasetKey, datasets);
  const evaluator = findEvaluator(draft.evaluatorKey, evaluators);
  if (!dataset) errors.datasetKey = 'Pick a test question set.';
  else if (dataset.state !== 'active') errors.datasetKey = 'Only ready sets can be used.';
  if (!evaluator) errors.evaluatorKey = 'Pick a judge.';
  else if (evaluator.kind !== 'deterministic') errors.evaluatorKey = 'New suites start with a rule-based judge.';
  if (!isSemver(draft.version)) errors.version = 'Use three numbers, like 1.0.0.';
  if (!numberIn(draft.passMark, 0, 1)) errors.passMark = 'Enter a number between 0 and 1, like 0.85.';
  if (!integerIn(draft.caseBudget, 1, 10_000)) errors.caseBudget = 'Enter a whole number from 1 to 10,000.';
  if (!integerIn(draft.maxCases, 1, 10_000)) errors.maxCases = 'Enter a whole number from 1 to 10,000.';
  if (!integerIn(draft.timeoutMinutes, 1, 60)) errors.timeoutMinutes = 'Enter whole minutes from 1 to 60.';
  if (!integerIn(draft.maxConcurrency, 1, 128)) errors.maxConcurrency = 'Enter a whole number from 1 to 128.';
  if (!integerIn(draft.maxAttempts, 1, 10)) errors.maxAttempts = 'Enter a whole number from 1 to 10.';
  if (!integerIn(draft.maxInputKb, 0, 97_656)) errors.maxInputKb = 'Enter a whole number of KB, up to 97,656.';
  if (!integerIn(draft.maxOutputKb, 0, 97_656)) errors.maxOutputKb = 'Enter a whole number of KB, up to 97,656.';
  if (!integerIn(draft.maxTokens, 0, 1_000_000)) errors.maxTokens = 'Enter a whole number up to 1,000,000.';
  if (!draft.componentId.trim()) errors.componentId = 'Add the part of Aura this suite checks.';
  if (!isSemver(draft.componentVersion)) errors.componentVersion = 'Use three numbers, like 3.2.0.';
  if (!draft.codeRevision.trim()) errors.codeRevision = 'Add the code revision.';
  if (!isSha256(draft.imageDigest)) errors.imageDigest = 'Add the 64-character image digest.';
  if (!draft.configurationRevision.trim()) errors.configurationRevision = 'Add the configuration revision.';
  if (!draft.createdByComponent.trim()) errors.createdByComponent = 'Add the component that created this suite.';
  if (!isSemver(draft.createdByVersion)) errors.createdByVersion = 'Use three numbers, like 1.0.0.';
  if (!isSha256(draft.sourceDigest)) errors.sourceDigest = 'Add the 64-character source digest.';
  return errors;
}

/** Groups with at least one error, in form order. */
export function invalidGroups(errors: Partial<Record<SuiteField, string>>): ReadonlyArray<(typeof SUITE_GROUPS)[number]> {
  return SUITE_GROUPS.filter((group) => group.fields.some((field) => errors[field]));
}

/** "3 things to fix before you can create this suite" + "Pass mark, Part of Aura and Where it came from need attention." */
export function missingSummary(errors: Partial<Record<SuiteField, string>>): { readonly title: string; readonly message: string } | null {
  const count = Object.keys(errors).length;
  if (!count) return null;
  const labels = invalidGroups(errors).map((group) => group.label);
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0];
  return {
    title: `${count} ${count === 1 ? 'thing' : 'things'} to fix before you can create this suite`,
    message: `${list} ${labels.length === 1 ? 'needs' : 'need'} attention. The first one is selected.`,
  };
}

export function findDataset(key: string, datasets: ReadonlyArray<EvaluationDataset>): EvaluationDataset | undefined {
  return datasets.find((item) => definitionKey(item.datasetId, item.datasetVersion) === key);
}

export function findEvaluator(key: string, evaluators: ReadonlyArray<EvaluationEvaluator>): EvaluationEvaluator | undefined {
  return evaluators.find((item) => definitionKey(item.evaluatorId, item.evaluatorVersion) === key);
}

/** The exact CreateEvaluationSuiteRequest the old workspace sent; null while the draft is invalid. */
export function buildSuiteRequest(
  draft: SuiteDraft,
  datasets: ReadonlyArray<EvaluationDataset>,
  evaluators: ReadonlyArray<EvaluationEvaluator>,
  suiteId: string,
  createdAt: string = new Date().toISOString(),
): CreateEvaluationSuiteRequest | null {
  if (Object.keys(validateSuiteDraft(draft, datasets, evaluators)).length) return null;
  const dataset = findDataset(draft.datasetKey, datasets);
  const evaluator = findEvaluator(draft.evaluatorKey, evaluators);
  if (!dataset || !evaluator) return null;
  const kb = (value: string): number => Number(value) * 1024;
  return {
    suiteId,
    suiteVersion: draft.version.trim(),
    dataset: { id: dataset.datasetId, version: dataset.datasetVersion },
    evaluators: [{ evaluatorId: evaluator.evaluatorId, evaluatorVersion: evaluator.evaluatorVersion, kind: 'deterministic' }],
    components: [{
      componentId: draft.componentId.trim(),
      componentVersion: draft.componentVersion.trim(),
      codeRevision: draft.codeRevision.trim(),
      imageDigest: draft.imageDigest.trim(),
      configurationRevision: draft.configurationRevision.trim(),
    }],
    limits: {
      timeoutMs: Number(draft.timeoutMinutes) * 60_000,
      maxConcurrency: Number(draft.maxConcurrency),
      maxAttempts: Number(draft.maxAttempts),
      maxCases: Number(draft.maxCases),
      maxInputBytes: Math.min(kb(draft.maxInputKb), 100_000_000),
      maxOutputBytes: Math.min(kb(draft.maxOutputKb), 100_000_000),
      maxTokens: Number(draft.maxTokens),
    },
    manualThresholds: { [evaluator.metric]: Number(draft.passMark) },
    retentionMode: 'manual_only',
    provenance: {
      createdByComponent: draft.createdByComponent.trim(),
      createdByVersion: draft.createdByVersion.trim(),
      sourceDigest: draft.sourceDigest.trim(),
    },
    createdAt,
  };
}
