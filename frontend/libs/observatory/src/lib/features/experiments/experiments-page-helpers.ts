import type {
  EvaluationBaseline,
  EvaluationExperiment,
  EvaluationExperimentVariant,
  EvaluationHistoryEntry,
  EvaluationRegression,
} from '@aura/observatory-api-client';
import { formatClockTime, plural } from '../../ui/obs-format';
import {
  baselineName,
  evidenceLabel,
  experimentTitle,
  formatRunDate,
  historyChangeLabel,
  joinAnd,
  shortId,
  suiteLabel,
} from './experiment-labels';
import { experimentForBaseline, resultsForExperiment, type CandidateDraft } from './experiment-requests';
import type { ExperimentWorkspaceData } from './experiment-workspace.store';
import type { FormProblem } from './new-experiment-form';

/**
 * View-model helpers for the Experiments pages (kept out of the page files so the folder barrel
 * only exports components).
 */

/** Lists page by 50 (W2ObsQStatesExp). */
export const EXPERIMENTS_PAGE_SIZE = 50;

/* Experiments list ------------------------------------------------------------------------- */

/** "Check suite 5a1e…a001 1.4.0 · 2 versions · 1 question group · created 26 Nov, 09:31" */
export function experimentMeta(experiment: EvaluationExperiment, now = Date.now()): string {
  return [
    suiteLabel(experiment.suite),
    plural(experiment.variants.length, 'version'),
    plural(experiment.cohorts.length, 'question group'),
    `created ${formatClockTime(experiment.createdAt, now)}`,
  ].join(' · ');
}

/* Baselines ---------------------------------------------------------------------------------- */

/** "Check runs from Thu 26 Nov 06:00 to Thu 26 Nov 08:15 · 2 runs" */
export function baselineRunsLabel(baseline: Pick<EvaluationBaseline, 'sourceResultFrom' | 'sourceResultTo' | 'sourceResultIds'>): string {
  const count = baseline.sourceResultIds.length;
  return `Check runs from ${formatRunDate(baseline.sourceResultFrom)} to ${formatRunDate(baseline.sourceResultTo)} · ${count} ${count === 1 ? 'run' : 'runs'}`;
}

/** Candidates first, then baselines in use; newest first within each. */
export function sortBaselines(items: readonly EvaluationBaseline[]): EvaluationBaseline[] {
  return [...items].sort((a, b) => (a.state === b.state ? b.createdAt.localeCompare(a.createdAt) : a.state === 'candidate' ? -1 : 1));
}

export function baselineExperimentLabel(data: ExperimentWorkspaceData, baseline: EvaluationBaseline): string {
  const experiment = experimentForBaseline(data, baseline);
  return experiment ? experimentTitle(experiment) : `Experiment ${baseline.experiment.resourceVersion}`;
}

/* Compare ------------------------------------------------------------------------------------ */

/** "2 baseline runs vs 2 runs of this version · groups tools-core and tools-calendar · all results present" */
export function comparisonMeta(regression: EvaluationRegression): string {
  const base = regression.baselineResultIds.length;
  const cand = regression.candidateResultIds.length;
  const groups = regression.cohortIds.length ? `groups ${joinAnd(regression.cohortIds)}` : 'no question groups';
  return `${base} baseline ${base === 1 ? 'run' : 'runs'} vs ${cand} ${cand === 1 ? 'run' : 'runs'} of this version · ${groups} · ${evidenceLabel(regression.evidenceState).toLowerCase()}`;
}

/* History ------------------------------------------------------------------------------------ */

/** Newest first. */
export function sortHistory(items: readonly EvaluationHistoryEntry[]): EvaluationHistoryEntry[] {
  return [...items].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

/**
 * History sentence with a readable name when the record is loaded:
 * 'Experiment "qwen3:8b vs gpt-5" created', 'Baseline "current-gpt5 1.0.0" made the baseline'.
 */
export function historySentence(data: ExperimentWorkspaceData, entry: EvaluationHistoryEntry): string {
  if (entry.resourceType === 'experiment') {
    const experiment = data.experiments?.items.find((item) => item.experimentId === entry.resourceId && (!entry.resourceVersion || item.experimentVersion === entry.resourceVersion));
    if (experiment) return historyChangeLabel({ ...entry, resourceVersion: null }).replace(/^Experiment/, `Experiment "${experimentTitle(experiment)}"`);
  }
  if (entry.resourceType === 'baseline') {
    const baseline = data.baselines?.items.find((item) => item.baselineId === entry.resourceId && (!entry.resourceVersion || item.baselineVersion === entry.resourceVersion));
    if (baseline) return historyChangeLabel({ ...entry, resourceVersion: null }).replace(/^Baseline/, `Baseline "${baselineName(baseline)}"`);
  }
  return historyChangeLabel(entry);
}

/** "model gpt-5 2025-08 · deployment 41 · config cfg-12 · prompt p-17 · policy pol-9 · component aura-tools 3.2.0" */
export function variantBindingLine(variant: EvaluationExperimentVariant): string {
  const components = variant.components.map((item) => `component ${item.componentId} ${item.componentVersion}`).join(' · ');
  return [
    `model ${variant.model.modelId} ${variant.model.modelVersion}`,
    `deployment ${variant.deploymentRevision}`,
    `config ${variant.configurationRevision}`,
    `prompt ${variant.promptRevision}`,
    `policy ${variant.policyRevision}`,
    components,
  ].filter(Boolean).join(' · ');
}

/** "results 6c11…, 0f3b… · tool_call_match ≥ 0.85" */
export function candidateSourceLine(baseline: EvaluationBaseline): string {
  const results = baseline.sourceResultIds.map((id) => shortId(id)).join(', ') || 'none';
  const marks = baseline.thresholds.map((item) => `${item.metric} ${item.direction === 'higher_is_better' ? '≥' : '≤'} ${item.thresholdValue}`).join(', ') || 'no pass mark';
  return `results ${results} · ${marks}`;
}

/* New baseline candidate --------------------------------------------------------------------- */

/** Plain problems with a baseline candidate draft, in form order. */
export function candidateDraftProblems(data: ExperimentWorkspaceData, draft: CandidateDraft): FormProblem[] {
  const problems: FormProblem[] = [];
  if (!draft.experiment) return [{ field: 'experiment', title: 'Pick an experiment', message: 'The candidate is one version of an experiment.' }];
  if (!draft.variantId) problems.push({ field: 'variant', title: 'Pick the version', message: 'The version that should become the baseline.' });
  if (!draft.cohortIds.length) problems.push({ field: 'cohorts', title: 'Pick at least one question group', message: 'The baseline covers these questions.' });
  if (draft.variantId && !draft.resultIds.length) problems.push({ field: 'runs', title: 'Pick at least one check run', message: 'Its results become the known-good values.' });
  const allowed = resultsForExperiment(data, draft.experiment, draft.variantId);
  if (draft.resultIds.some((id) => !allowed.some((result) => result.resultId === id))) {
    problems.push({ field: 'runs', title: 'One of the check runs belongs to another version', message: 'Pick runs of this version only.' });
  }
  if (!draft.evaluatorKey) problems.push({ field: 'judge', title: 'Pick a judge', message: 'The judge decides what is measured.' });
  else if (!draft.metric) problems.push({ field: 'judge', title: "This judge's measure isn't known", message: 'Pick another judge, or check Judges in Test setup.' });
  const value = Number(draft.thresholdValue);
  if (draft.thresholdValue.trim() === '' || !Number.isFinite(value) || value < 0 || value > 1) {
    problems.push({ field: 'threshold', title: 'Set a pass mark between 0 and 1', message: 'For example 0.85.' });
  }
  return problems;
}

/** Value of the input or select that fired an event (templates may not use $any). */
export function eventValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value;
}
