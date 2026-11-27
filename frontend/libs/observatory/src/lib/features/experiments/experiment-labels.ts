import type {
  EvaluationAttributionCandidate,
  EvaluationBaseline,
  EvaluationBaselineState,
  EvaluationRegression,
  EvaluationResult,
  EvaluationExperiment,
  EvaluationExperimentVariant,
  EvaluationHistoryEntry,
  EvaluationRegressionEvidenceState,
  EvaluationRegressionOutcome,
} from '@aura/observatory-api-client';
import type { ExperimentSource } from './experiment-workspace.store';

/**
 * Plain wording for More › Experiments and baselines (OBS-Q-19…28). Raw keys, ids and states stay
 * available under "Advanced" / "Exact versions used"; these helpers only produce the plain view.
 */

export type ExperimentTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

/** "2c7e…6b88" for long ids; short ids are returned as they are. The full id belongs in a tooltip. */
export function shortId(id: string | null | undefined): string {
  if (!id) return '—';
  return id.length > 12 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id;
}

const METRIC_LABELS: Readonly<Record<string, string>> = {
  tool_call_match: 'Right tool used',
  answer_latency_ok: 'Answered fast enough',
  answer_quality: 'Answer quality',
  exact_match: 'Exact answer',
  human_review: 'Your review',
};

/** Plain measure name ("Right tool used"); unknown keys are turned into words ("recall_at_5" → "Recall at 5"). */
export function metricLabel(key: string): string {
  const known = METRIC_LABELS[key];
  if (known) return known;
  const words = key.replace(/[._:-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** Whole-comparison decision ("Got worse"). */
export function decisionLabel(decision: EvaluationRegressionOutcome): string {
  switch (decision) {
    case 'regressed': return 'Got worse';
    case 'unchanged': return 'No change';
    case 'inconclusive': return 'Not sure';
    case 'unavailable': return 'No result';
    case 'incompatible': return "Can't compare";
  }
}

export function decisionTone(decision: EvaluationRegressionOutcome): ExperimentTone {
  switch (decision) {
    case 'regressed': return 'danger';
    case 'unchanged': return 'success';
    case 'inconclusive': return 'warning';
    case 'unavailable': return 'neutral';
    case 'incompatible': return 'warning';
  }
}

/** Per-measure outcome in the measure table ("Worse", "Same"). */
export function measureOutcomeLabel(outcome: EvaluationRegressionOutcome): string {
  switch (outcome) {
    case 'regressed': return 'Worse';
    case 'unchanged': return 'Same';
    case 'inconclusive': return 'Not sure';
    case 'unavailable': return 'No result';
    case 'incompatible': return "Can't compare";
  }
}

export function measureOutcomeTone(outcome: EvaluationRegressionOutcome): ExperimentTone {
  return outcome === 'regressed' ? 'danger' : outcome === 'unchanged' ? 'neutral' : 'warning';
}

/** Evidence completeness ("All results present"). */
export function evidenceLabel(state: EvaluationRegressionEvidenceState): string {
  switch (state) {
    case 'complete': return 'All results present';
    case 'partial': return 'Some results missing';
    case 'insufficient': return 'Not enough results';
    case 'missing': return 'Results missing';
    case 'incompatible': return "Results can't be compared";
    case 'late': return 'Late results (closed)';
  }
}

export function evidenceTone(state: EvaluationRegressionEvidenceState): ExperimentTone {
  return state === 'complete' ? 'success' : state === 'partial' ? 'info' : 'warning';
}

/** Baseline state: a candidate, or "In use" (promoted, locked). */
export function baselineStateLabel(state: EvaluationBaselineState): string {
  return state === 'promoted' ? 'In use' : 'Candidate';
}

export function baselineStateTone(state: EvaluationBaselineState): ExperimentTone {
  return state === 'promoted' ? 'success' : 'info';
}

/** Readable name of one version (variant): its id, as the owner named it. */
export function variantLabel(variant: EvaluationExperimentVariant): string {
  return variant.variantId;
}

/**
 * Experiment title built from its versions' models ("qwen3:8b vs gpt-5"). The API has no
 * experiment name (backend-assumptions, Quality). When every version uses the same model, the
 * version names are used instead ("prompt-v5 vs prompt-v4").
 */
export function experimentTitle(experiment: Pick<EvaluationExperiment, 'variants'>): string {
  const models = [...new Set(experiment.variants.map((variant) => variant.model.modelId))];
  const parts = models.length === experiment.variants.length ? models : experiment.variants.map(variantLabel);
  if (!parts.length) return 'Experiment';
  if (parts.length <= 3) return parts.join(' vs ');
  return `${parts.slice(0, 2).join(' vs ')} and ${parts.length - 2} more`;
}

/** "Check suite 2c7e…6b88 1.4.0": suites have no name in the API yet. */
export function suiteLabel(suite: { readonly resourceId: string; readonly resourceVersion: string }): string {
  return `Check suite ${shortId(suite.resourceId)} ${suite.resourceVersion}`;
}

/** Likely-cause sentence ("The model changed: gpt-5 → qwen3:8b"). */
export function attributionLabel(candidate: Pick<EvaluationAttributionCandidate, 'bindingKind' | 'componentId' | 'beforeRevision' | 'afterRevision'>): string {
  const change = `${candidate.beforeRevision} → ${candidate.afterRevision}`;
  switch (candidate.bindingKind) {
    case 'component': return `A part of Aura changed${candidate.componentId ? ` (${candidate.componentId})` : ''}: ${change}`;
    case 'model': return `The model changed: ${change}`;
    case 'deployment': return `The deployment changed: ${change}`;
    case 'prompt': return `The prompt changed: ${change}`;
    case 'policy': return `The policy changed: ${change}`;
    case 'configuration': return `The settings changed: ${change}`;
  }
}

/** "Affects tools-core · not tools-calendar" */
export function cohortImpactLabel(affected: readonly string[], unaffected: readonly string[]): string {
  if (!affected.length && !unaffected.length) return 'No question groups named';
  const parts: string[] = [];
  if (affected.length) parts.push(`Affects ${joinAnd(affected)}`);
  else parts.push('Affects no named group');
  if (unaffected.length) parts.push(`not ${joinAnd(unaffected)}`);
  return parts.join(' · ');
}

export function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const RESOURCE_LABELS: Partial<Record<EvaluationHistoryEntry['resourceType'], string>> = {
  experiment: 'Experiment',
  baseline: 'Baseline',
  regression: 'Comparison',
  attribution: 'Likely cause',
  suite: 'Check suite',
  dataset: 'Test question set',
  evaluator: 'Judge',
  job: 'Check job',
  result: 'Check result',
  deletion: 'Deletion',
};

const CHANGE_LABELS: Record<EvaluationHistoryEntry['change'], string> = {
  created: 'created',
  updated: 'updated',
  state_changed: 'changed state',
  cancel_requested: 'stop requested',
  qualified: 'qualified',
  revoked: 'revoked',
  candidate_created: 'candidate created',
  promoted: 'made the baseline',
  comparison_completed: 'recorded',
  attribution_completed: 'likely cause found',
  deletion_requested: 'deletion requested',
  deleted: 'deleted',
};

/** History row sentence ("Baseline 1.1.0 made the baseline", "Comparison recorded"). */
export function historyChangeLabel(entry: Pick<EvaluationHistoryEntry, 'resourceType' | 'resourceVersion' | 'change'>): string {
  const resource = RESOURCE_LABELS[entry.resourceType] ?? metricLabel(entry.resourceType);
  const version = entry.resourceVersion ? ` ${entry.resourceVersion}` : '';
  return `${resource}${version} ${CHANGE_LABELS[entry.change] ?? entry.change.replace(/_/g, ' ')}`;
}

/** History state pill ("Saved", "Candidate", "In use", "Got worse"). */
export function historyStateLabel(state: string): string {
  const known: Record<string, string> = {
    active: 'Saved', draft: 'Draft', retired: 'Retired', candidate: 'Candidate', promoted: 'In use',
    regressed: 'Got worse', unchanged: 'No change', inconclusive: 'Not sure', unavailable: 'No result', incompatible: "Can't compare",
    completed: 'Done', available: 'Found', insufficient_evidence: 'Not enough evidence',
  };
  return known[state] ?? metricLabel(state);
}

export function historyStateTone(state: string): ExperimentTone {
  if (state === 'regressed') return 'danger';
  if (state === 'promoted' || state === 'unchanged' || state === 'completed' || state === 'active') return 'success';
  if (state === 'candidate') return 'info';
  if (state === 'inconclusive' || state === 'incompatible' || state === 'insufficient_evidence') return 'warning';
  return 'neutral';
}

/** Measure value ("0.88"); integers stay whole, non-finite reads "—". */
export function formatMeasure(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2);
}

/** Signed change with a real minus ("−0.07", "+0.01", "0"). */
export function formatChange(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not available';
  if (value === 0) return '0';
  const text = formatMeasure(Math.abs(value));
  return value < 0 ? `−${text}` : `+${text}`;
}

const UNIT_SUFFIX: Readonly<Record<string, string>> = {
  milliseconds: ' ms', bytes: ' bytes', tokens: ' tokens', count: '', operations: ' operations', per_second: '/s', ratio: '', score: '',
};

/** Measure value with its unit when it isn't a plain score ("0.88", "120 ms"). */
export function formatMeasureUnit(value: number | null | undefined, unit: string): string {
  const text = formatMeasure(value);
  return text === '—' ? text : `${text}${UNIT_SUFFIX[unit] ?? ` ${unit}`}`;
}

/** Signed change with its unit ("−0.07", "+40 ms"). */
export function formatChangeUnit(value: number | null | undefined, unit: string): string {
  const text = formatChange(value);
  return text === 'Not available' || text === '0' ? text : `${text}${UNIT_SUFFIX[unit] ?? ` ${unit}`}`;
}

/** "Thu 26 Nov 06:00" (local time); invalid reads "Unknown time". */
export function formatRunDate(iso: string | null | undefined): string {
  if (!iso) return 'Unknown time';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'Unknown time';
  const day = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${time}`;
}

const RESULT_STATUS: Readonly<Record<string, string>> = {
  completed: 'finished', failed: 'failed', running: 'running', queued: 'waiting', cancelled: 'stopped', partial: 'partly finished',
};

/** Check run label for pickers: "Thu 26 Nov 06:00 · qwen3:8b · finished". */
export function runLabel(result: Pick<EvaluationResult, 'createdAt' | 'status' | 'provenance'>): string {
  return `${formatRunDate(result.createdAt)} · ${result.provenance.model.modelId} · ${RESULT_STATUS[result.status] ?? result.status.replace(/_/g, ' ')}`;
}

/** A baseline is one experiment version, frozen: "current-gpt5 1.1.0". */
export function baselineName(baseline: Pick<EvaluationBaseline, 'variantId' | 'baselineVersion'>): string {
  return `${baseline.variantId} ${baseline.baselineVersion}`;
}

/** Row title for a comparison: "try-qwen3 vs baseline 1.0.0". */
export function regressionTitle(regression: Pick<EvaluationRegression, 'variant' | 'baseline'>): string {
  return `${regression.variant.variantId} vs baseline ${regression.baseline.resourceVersion}`;
}

/** Result sentence: "try-qwen3 got worse than the baseline". */
export function regressionHeadline(regression: Pick<EvaluationRegression, 'variant' | 'decision'>): string {
  const name = regression.variant.variantId;
  switch (regression.decision) {
    case 'regressed': return `${name} got worse than the baseline`;
    case 'unchanged': return `${name} is as good as the baseline`;
    case 'inconclusive': return `Not sure whether ${name} changed`;
    case 'unavailable': return `No result for ${name} yet`;
    case 'incompatible': return `${name} can't be compared with the baseline`;
  }
}

const SOURCE_LABELS: Record<ExperimentSource, string> = {
  experiments: 'experiments',
  baselines: 'baselines',
  regressions: 'regressions',
  history: 'history',
  suites: 'check suites',
  evaluators: 'judges',
  results: 'check runs',
  deployments: 'deployments',
};

/** "history, regressions" for the single "Some sources are unavailable" banner. */
export function failedSourcesLabel(sources: readonly ExperimentSource[]): string {
  return sources.map((source) => SOURCE_LABELS[source]).join(', ');
}
