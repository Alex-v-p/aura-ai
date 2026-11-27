import type {
  CreateEvaluationBaselineCandidateRequest,
  CreateEvaluationExperimentRequest,
  CreateEvaluationRegressionRequest,
  EvaluationBaseline,
  EvaluationEvaluatorReference,
  EvaluationExperiment,
  EvaluationExperimentVariant,
  EvaluationRegression,
  EvaluationRegressionThreshold,
  EvaluationResult,
  EvaluationSuite,
} from '@aura/observatory-api-client';
import type { ExperimentWorkspaceData } from './experiment-workspace.store';

/**
 * Selection rules and request builders for the experiment forms (moved unchanged from the old
 * experiment workspace). Only persisted suites, results, evaluators and baselines can be picked;
 * nothing about a binding is made up in the browser.
 */

let fallbackId = 1;
export function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `00000000-0000-4000-8000-${String(fallbackId++).padStart(12, '0')}`;
}

const nowIso = (): string => new Date().toISOString();

/** "id@version" key used by the pickers. */
export const versionKey = (id: string, version: string): string => `${id}@${version}`;
export function splitVersionKey(key: string): readonly [string, string] {
  const at = key.lastIndexOf('@');
  return at < 0 ? [key, ''] : [key.slice(0, at), key.slice(at + 1)];
}

export function findSuite(data: ExperimentWorkspaceData, id: string, version: string): EvaluationSuite | null {
  return data.suites?.items.find((item) => item.suiteId === id && item.suiteVersion === version) ?? null;
}

export function findExperiment(data: ExperimentWorkspaceData, id: string, version: string): EvaluationExperiment | null {
  return data.experiments?.items.find((item) => item.experimentId === id && item.experimentVersion === version) ?? null;
}

export function findBaseline(data: ExperimentWorkspaceData, id: string, version: string): EvaluationBaseline | null {
  return data.baselines?.items.find((item) => item.baselineId === id && item.baselineVersion === version) ?? null;
}

export function suiteForExperiment(data: ExperimentWorkspaceData, experiment: EvaluationExperiment): EvaluationSuite | null {
  return findSuite(data, experiment.suite.resourceId, experiment.suite.resourceVersion);
}

export function experimentForBaseline(data: ExperimentWorkspaceData, baseline: EvaluationBaseline): EvaluationExperiment | null {
  return findExperiment(data, baseline.experiment.resourceId, baseline.experiment.resourceVersion);
}

export function promotedBaselines(data: ExperimentWorkspaceData): readonly EvaluationBaseline[] {
  return (data.baselines?.items ?? []).filter((item) => item.state === 'promoted');
}

/** A result can back a version only when it ran this suite, finished, and holds metadata only. */
export function resultMatchesSuite(result: EvaluationResult, suite: EvaluationSuite): boolean {
  return result.provenance.suite.resourceId === suite.suiteId
    && result.provenance.suite.resourceVersion === suite.suiteVersion
    && result.status === 'completed'
    && result.captureClassification === 'metadata_only';
}

/** A result belongs to a declared version when every binding (model, parts, prompt, policy, deployment, settings) matches. */
export function resultMatchesVariant(result: EvaluationResult, variant: EvaluationExperimentVariant): boolean {
  const provenance = result.provenance;
  return provenance.deploymentRevision === variant.deploymentRevision
    && provenance.model.modelId === variant.model.modelId
    && provenance.model.modelVersion === variant.model.modelVersion
    && provenance.model.modelDigest === variant.model.modelDigest
    && JSON.stringify(provenance.components) === JSON.stringify(variant.components)
    && provenance.reproducibility.promptRevision === variant.promptRevision
    && provenance.reproducibility.policyRevision === variant.policyRevision
    && provenance.components.some((component) => component.configurationRevision === variant.configurationRevision);
}

export function resultsForSuite(data: ExperimentWorkspaceData, suite: EvaluationSuite | null): readonly EvaluationResult[] {
  if (!suite) return [];
  return data.results?.items.filter((item) => resultMatchesSuite(item, suite)) ?? [];
}

export function resultsForExperiment(data: ExperimentWorkspaceData, experiment: EvaluationExperiment, variantId = ''): readonly EvaluationResult[] {
  const suite = suiteForExperiment(data, experiment);
  const variant = experiment.variants.find((item) => item.variantId === variantId);
  if (!suite) return [];
  return data.results?.items.filter((item) => resultMatchesSuite(item, suite) && (!variant || resultMatchesVariant(item, variant))) ?? [];
}

export function evaluatorsForExperiment(data: ExperimentWorkspaceData, experiment: EvaluationExperiment): readonly EvaluationEvaluatorReference[] {
  return suiteForExperiment(data, experiment)?.evaluators ?? [];
}

/** The measure a judge scores, read from its persisted definition ('' when unknown). */
export function metricForEvaluator(data: ExperimentWorkspaceData, evaluator: EvaluationEvaluatorReference | null | undefined): string {
  if (!evaluator) return '';
  return data.evaluators?.items.find((item) => item.evaluatorId === evaluator.evaluatorId && item.evaluatorVersion === evaluator.evaluatorVersion)?.metric ?? '';
}

export function variantFromResult(variantId: string, result: EvaluationResult): EvaluationExperimentVariant {
  const provenance = result.provenance;
  const component = provenance.components[0];
  return {
    variantId,
    components: provenance.components,
    model: provenance.model,
    configurationRevision: component.configurationRevision,
    promptRevision: provenance.reproducibility.promptRevision,
    policyRevision: provenance.reproducibility.policyRevision,
    deploymentRevision: provenance.deploymentRevision,
  };
}

/** "gpt-5 · prompt rev 17 · policy rev 9 · deployment 41": what a version copies from its check run. */
export function resultBindingSummary(result: EvaluationResult): string {
  const provenance = result.provenance;
  return `${provenance.model.modelId} · prompt rev ${provenance.reproducibility.promptRevision} · policy rev ${provenance.reproducibility.policyRevision} · deployment ${provenance.deploymentRevision}`;
}

/** Exact binding line for the Advanced disclosure (all ids and revisions). */
export function resultExactBindings(result: EvaluationResult): string {
  const provenance = result.provenance;
  const components = provenance.components.map((component) => `${component.componentId} ${component.componentVersion} config ${component.configurationRevision}`).join(', ');
  return `Result ${result.resultId} · components ${components || 'none'} · model ${provenance.model.modelId} ${provenance.model.modelVersion} · deployment ${provenance.deploymentRevision} · prompt ${provenance.reproducibility.promptRevision} · policy ${provenance.reproducibility.policyRevision}`;
}

export interface VariantDraft {
  readonly variantId: string;
  readonly sourceResultId: string;
}

export interface ExperimentDraft {
  readonly experimentId: string;
  readonly experimentVersion: string;
  readonly suite: EvaluationSuite | null;
  readonly cohortId: string;
  readonly caseIds: readonly string[];
  readonly variants: readonly VariantDraft[];
}

/** Same checks as the old "Create experiment" button. */
export function canCreateExperiment(data: ExperimentWorkspaceData, draft: ExperimentDraft): boolean {
  const suite = draft.suite;
  if (!draft.experimentId || suite?.state !== 'active' || !suite.limits || !draft.cohortId || !draft.caseIds.length) return false;
  if (!draft.variants.every((item) => item.variantId && item.sourceResultId)) return false;
  if (new Set(draft.variants.map((item) => item.variantId)).size !== draft.variants.length) return false;
  const results = resultsForSuite(data, suite);
  return draft.variants.every((item) => Boolean(results.find((entry) => entry.resultId === item.sourceResultId)?.provenance.components.length));
}

export function buildExperimentRequest(data: ExperimentWorkspaceData, draft: ExperimentDraft): CreateEvaluationExperimentRequest | null {
  const suite = draft.suite;
  if (!suite || !suite.limits || !canCreateExperiment(data, draft)) return null;
  const sourceResults = draft.variants.map((item) => data.results?.items.find((result) => result.resultId === item.sourceResultId));
  if (sourceResults.some((result) => !result)) return null;
  const variants = draft.variants.map((item, index) => variantFromResult(item.variantId, sourceResults[index] as EvaluationResult));
  return {
    experimentId: draft.experimentId,
    experimentVersion: draft.experimentVersion,
    suite: { id: suite.suiteId, version: suite.suiteVersion },
    variants,
    cohorts: [{ cohortId: draft.cohortId, caseIds: [...draft.caseIds] }],
    captureAuthorization: { captureClassification: 'metadata_only', authorizationPurpose: 'synthetic_benchmark', authorizationContext: 'controlled_evaluation', retentionMode: 'manual_only' },
    limits: suite.limits,
    retentionMode: suite.retentionMode,
    provenance: suite.provenance,
    createdAt: nowIso(),
  };
}

export interface CandidateDraft {
  readonly experiment: EvaluationExperiment | null;
  readonly variantId: string;
  readonly cohortIds: readonly string[];
  readonly resultIds: readonly string[];
  readonly evaluatorKey: string;
  readonly metric: string;
  readonly thresholdValue: string;
}

export function candidateEvaluator(data: ExperimentWorkspaceData, draft: Pick<CandidateDraft, 'experiment' | 'evaluatorKey'>): EvaluationEvaluatorReference | null {
  if (!draft.experiment) return null;
  return evaluatorsForExperiment(data, draft.experiment).find((item) => versionKey(item.evaluatorId, item.evaluatorVersion) === draft.evaluatorKey) ?? null;
}

export function canCreateCandidate(data: ExperimentWorkspaceData, draft: CandidateDraft): boolean {
  const experiment = draft.experiment;
  if (!experiment || !draft.variantId || !draft.cohortIds.length || !draft.resultIds.length || !draft.evaluatorKey || !draft.metric || draft.thresholdValue === '') return false;
  if (!Number.isFinite(Number(draft.thresholdValue))) return false;
  const allowed = resultsForExperiment(data, experiment, draft.variantId);
  return draft.resultIds.every((id) => allowed.some((result) => result.resultId === id));
}

export function candidateThreshold(evaluator: EvaluationEvaluatorReference, metric: string, thresholdValue: string): EvaluationRegressionThreshold {
  return {
    metric,
    metricClass: 'quality',
    evaluator,
    unit: 'score',
    aggregation: 'mean',
    direction: 'higher_is_better',
    comparisonMode: 'relative',
    thresholdValue: Number(thresholdValue),
    minimumSampleSize: 1,
    missingEvidencePolicy: 'inconclusive',
  };
}

export function buildCandidateRequest(data: ExperimentWorkspaceData, draft: CandidateDraft): CreateEvaluationBaselineCandidateRequest | null {
  const experiment = draft.experiment;
  if (!experiment || !canCreateCandidate(data, draft)) return null;
  const suite = suiteForExperiment(data, experiment);
  const evaluator = candidateEvaluator(data, draft);
  const results = data.results?.items.filter((item) => draft.resultIds.includes(item.resultId)) ?? [];
  if (!suite || !evaluator || !results.length) return null;
  const sourceResultFrom = results.reduce((value, item) => item.createdAt < value ? item.createdAt : value, results[0].createdAt);
  const sourceResultTo = results.reduce((value, item) => item.completedAt && item.completedAt > value ? item.completedAt : value, results[0].completedAt ?? results[0].createdAt);
  return {
    baselineId: newUuid(),
    baselineVersion: '1.0.0',
    experiment: { id: experiment.experimentId, version: experiment.experimentVersion },
    suite: { id: suite.suiteId, version: suite.suiteVersion },
    variantId: draft.variantId,
    cohortIds: [...draft.cohortIds],
    sourceResultIds: [...draft.resultIds],
    sourceResultFrom,
    sourceResultTo,
    thresholds: [candidateThreshold(evaluator, draft.metric, draft.thresholdValue)],
    captureClassification: experiment.captureClassification,
    reproducibility: results[0].provenance.reproducibility,
    retentionMode: experiment.retentionMode,
    provenance: experiment.provenance,
    createdAt: nowIso(),
  };
}

export interface ComparisonDraft {
  readonly baseline: EvaluationBaseline | null;
  readonly variantId: string;
  readonly cohortIds: readonly string[];
  readonly resultIds: readonly string[];
}

/** Versions that can be tested against a baseline: every declared version except the baseline's own. */
export function comparableVariants(experiment: EvaluationExperiment, baseline: EvaluationBaseline | null): readonly EvaluationExperimentVariant[] {
  return experiment.variants.filter((item) => item.variantId !== baseline?.variantId);
}

export function canCompare(data: ExperimentWorkspaceData, draft: ComparisonDraft): boolean {
  const baseline = draft.baseline;
  return Boolean(baseline && baseline.state === 'promoted' && experimentForBaseline(data, baseline) && draft.variantId && draft.cohortIds.length && draft.resultIds.length && draft.variantId !== baseline.variantId);
}

export function buildComparisonRequest(data: ExperimentWorkspaceData, draft: ComparisonDraft): CreateEvaluationRegressionRequest | null {
  const baseline = draft.baseline;
  const experiment = baseline ? experimentForBaseline(data, baseline) : null;
  if (!baseline || !experiment || !canCompare(data, draft)) return null;
  return {
    regressionId: newUuid(),
    regressionVersion: '1.0.0',
    experiment: { id: experiment.experimentId, version: experiment.experimentVersion },
    baseline: { id: baseline.baselineId, version: baseline.baselineVersion },
    variantId: draft.variantId,
    cohortIds: [...draft.cohortIds],
    baselineResultIds: baseline.sourceResultIds,
    candidateResultIds: [...draft.resultIds],
    thresholds: baseline.thresholds,
    createdAt: nowIso(),
  };
}

export interface BindingDetail {
  readonly label: string;
  readonly value: string;
}

/** "Exact versions used" for a comparison (every binding the old workspace listed). */
export function regressionBindingDetails(data: ExperimentWorkspaceData, regression: EvaluationRegression): readonly BindingDetail[] {
  const baseline = findBaseline(data, regression.baseline.resourceId, regression.baseline.resourceVersion);
  const experiment = findExperiment(data, regression.experiment.resourceId, regression.experiment.resourceVersion);
  const evaluators = [...new Map(regression.comparisons.map((item) => [versionKey(item.evaluator.evaluatorId, item.evaluator.evaluatorVersion), `${item.evaluator.evaluatorId} ${item.evaluator.evaluatorVersion}`])).values()].join(', ') || 'Unavailable';
  const metrics = [...new Set(regression.comparisons.map((item) => item.metric))].join(', ') || 'Unavailable';
  return [
    { label: 'Regression', value: `${regression.regressionId} · ${regression.regressionVersion}` },
    { label: 'Baseline', value: `${regression.baseline.resourceId} · ${regression.baseline.resourceVersion}` },
    { label: 'Experiment', value: `${regression.experiment.resourceId} · ${regression.experiment.resourceVersion}` },
    { label: 'Version', value: `${regression.variant.variantId} · parts ${regression.variant.components.map((item) => `${item.componentId} ${item.componentVersion}`).join(', ') || 'Unavailable'}` },
    { label: 'Model', value: `${regression.variant.model.modelId} · ${regression.variant.model.modelVersion}` },
    { label: 'Deployment', value: regression.variant.deploymentRevision },
    { label: 'Settings', value: regression.variant.configurationRevision },
    { label: 'Prompt / policy', value: `${regression.variant.promptRevision} / ${regression.variant.policyRevision}` },
    { label: 'Judge versions', value: evaluators },
    { label: 'Measure keys', value: metrics },
    { label: 'Question groups', value: regression.cohortIds.join(', ') || 'Unavailable' },
    { label: 'Baseline results', value: regression.baselineResultIds.join(', ') || 'Unavailable' },
    { label: "This version's results", value: regression.candidateResultIds.join(', ') || 'Unavailable' },
    { label: 'Baseline state', value: baseline?.state ?? 'Unavailable' },
    { label: 'Experiment state', value: experiment?.state ?? 'Unavailable' },
  ];
}
