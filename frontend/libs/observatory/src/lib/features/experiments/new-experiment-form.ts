import { EXPERIMENT_VARIANT_MIN, VARIANT_ID_PATTERN } from './experiment-contract-guards';
import { joinAnd } from './experiment-labels';
import { resultsForSuite, type ExperimentDraft } from './experiment-requests';
import type { ExperimentWorkspaceData } from './experiment-workspace.store';

/** Question group names the API accepts. */
export const COHORT_ID_PATTERN = /^[A-Za-z0-9._:+-]{1,128}$/;
/** Experiment ids are UUIDs; versions are semantic versions. */
export const EXPERIMENT_ID_PATTERN = /^[0-9a-fA-F-]{36}$/;
export const EXPERIMENT_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+$/;

export interface FormProblem {
  /** The control the problem belongs to ('suite', 'cohort', 'cases', 'versions', 'version-<n>', 'advanced'). */
  readonly field: string;
  readonly title: string;
  readonly message: string;
}

/** An experiment needs an active suite and at least 2 finished runs of it (W2ObsQStatesExp4 "Nothing to compare yet"). */
export function hasSomethingToCompare(data: ExperimentWorkspaceData): boolean {
  return (data.suites?.items ?? []).some((suite) => suite.state === 'active' && resultsForSuite(data, suite).length >= EXPERIMENT_VARIANT_MIN);
}

/** Plain problems with the draft, in form order (empty when it can be created). */
export function experimentDraftProblems(data: ExperimentWorkspaceData, draft: ExperimentDraft): FormProblem[] {
  const problems: FormProblem[] = [];
  if (!draft.suite) problems.push({ field: 'suite', title: 'Pick a check suite', message: 'The experiment runs on the questions of one check suite.' });
  else if (draft.suite.state !== 'active' || !draft.suite.limits) problems.push({ field: 'suite', title: "This check suite can't be used", message: 'Pick an active check suite with run limits set.' });
  if (!draft.cohortId.trim()) problems.push({ field: 'cohort', title: 'Name the question group', message: 'A short name for the questions you pick, like tools-core.' });
  else if (!COHORT_ID_PATTERN.test(draft.cohortId)) problems.push({ field: 'cohort', title: 'Use a shorter name without spaces', message: 'Letters, numbers and . _ : + - only.' });
  if (draft.suite && !draft.caseIds.length) problems.push({ field: 'cases', title: 'Pick at least one question', message: 'Choose the questions both versions answer.' });

  const filled = draft.variants.filter((item) => item.variantId || item.sourceResultId);
  if (filled.length < EXPERIMENT_VARIANT_MIN || draft.variants.length < EXPERIMENT_VARIANT_MIN) {
    problems.push({
      field: 'versions',
      title: 'Add at least 2 versions to compare',
      message: `You have ${filled.length} ${filled.length === 1 ? 'version' : 'versions'}. Add another with a different check run.`,
    });
  }
  draft.variants.forEach((item, index) => {
    const label = `Version ${index + 1}`;
    if (!item.variantId) problems.push({ field: `version-${index}`, title: `Name ${label}`, message: 'Short, no spaces. Like current-gpt5.' });
    else if (!VARIANT_ID_PATTERN.test(item.variantId)) problems.push({ field: `version-${index}`, title: `${label}: use a name without spaces`, message: 'Letters, numbers and . _ - only, up to 64 characters.' });
    if (!item.sourceResultId) problems.push({ field: `version-${index}`, title: `Pick a check run for ${label}`, message: 'Model, prompt and settings are copied from this run.' });
  });
  const byRun = new Map<string, number[]>();
  draft.variants.forEach((item, index) => {
    if (item.sourceResultId) byRun.set(item.sourceResultId, [...(byRun.get(item.sourceResultId) ?? []), index + 1]);
  });
  for (const indexes of byRun.values()) {
    if (indexes.length > 1) {
      problems.push({
        field: 'versions',
        title: 'Each version needs its own check run',
        message: `${joinAnd(indexes.map((index) => `Version ${index}`))} use the same run. Pick a different run for one of them.`,
      });
    }
  }
  const names = draft.variants.map((item) => item.variantId).filter(Boolean);
  if (new Set(names).size !== names.length) problems.push({ field: 'versions', title: 'Each version needs its own name', message: 'Two versions have the same name.' });
  if (draft.suite) {
    const results = resultsForSuite(data, draft.suite);
    draft.variants.forEach((item, index) => {
      const result = results.find((entry) => entry.resultId === item.sourceResultId);
      if (item.sourceResultId && !result?.provenance.components.length) {
        problems.push({ field: `version-${index}`, title: `Version ${index + 1}: this run can't be used`, message: 'It has no recorded parts of Aura to copy. Pick another finished run.' });
      }
    });
  }
  if (!EXPERIMENT_ID_PATTERN.test(draft.experimentId) || !EXPERIMENT_VERSION_PATTERN.test(draft.experimentVersion)) {
    problems.push({ field: 'advanced', title: 'Check the experiment ID and version', message: 'Under Advanced: the ID is 36 characters and the version looks like 1.0.0.' });
  }
  return problems;
}
