/**
 * Plain words for the Quality tab (OBS-Q-01..06, 17, 18). The API speaks in keys, ids and raw
 * states; every page in this folder turns them into owner-facing wording through these helpers.
 * Raw values stay reachable behind "Technical details" / "Advanced".
 */
import type {
  EvaluationHistoryEntry,
  EvaluationRegressionOutcome,
  EvaluationResultStatus,
  EvaluationScore,
  EvaluationSuite,
  QualityTrend,
} from '@aura/observatory-api-client';

export type QualityTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';
export type ScoreOutcome = EvaluationScore['outcome'];

/** Known measure keys with a plain name. Unknown keys are humanized ("tool_call_match" -> "Tool call match"). */
const METRIC_LABELS: Readonly<Record<string, string>> = {
  tool_call_match: 'Right tool used',
  answer_quality: 'Answer quality',
  human_label: 'Your review',
  human_review: 'Your review',
  exact_answer: 'Exact answer',
  exact_match: 'Exact answer',
  latency: 'Answered fast enough',
  latency_ms: 'Answered fast enough',
  pass_rate: 'Pass rate',
};

/** "tool_call_match" / "tool-call.match" -> "Tool call match". */
export function humanizeKey(key: string | null | undefined): string {
  if (!key) return 'Unknown';
  const words = key.replace(/[_.\-:/]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  if (!words) return 'Unknown';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Plain measure name; the raw key belongs in a tooltip or Technical details. */
export function metricLabel(key: string | null | undefined): string {
  if (!key) return 'A measure';
  return METRIC_LABELS[key] ?? humanizeKey(key);
}

export function scoreOutcomeLabel(outcome: ScoreOutcome | undefined): string {
  if (outcome === 'pass') return 'Pass';
  if (outcome === 'fail') return 'Fail';
  return 'Not sure';
}

export function scoreOutcomeTone(outcome: ScoreOutcome | undefined): QualityTone {
  if (outcome === 'pass') return 'success';
  if (outcome === 'fail') return 'danger';
  return 'neutral';
}

/** Past-tense outcome for before/after rows ("Before: passed", "Now: failed"). */
export function outcomePastTense(outcome: ScoreOutcome | undefined): string {
  if (outcome === 'pass') return 'passed';
  if (outcome === 'fail') return 'failed';
  return 'not sure';
}

/** How a score counts: "Rule-based, counts", "Advice only", ... */
export function scoreDispositionLabel(disposition: EvaluationScore['scoreDisposition']): string {
  switch (disposition) {
    case 'deterministic': return 'Rule-based, counts';
    case 'advisory_only': return 'Advice only';
    case 'calibrated_enabled': return 'AI judge, counts';
    case 'human_review': return 'Your review';
    default: return humanizeKey(disposition);
  }
}

/** A check run (evaluation result) status in plain words. */
export function resultStatusLabel(status: EvaluationResultStatus): string {
  switch (status) {
    case 'completed': return 'Finished';
    case 'failed': return "Didn't finish";
    case 'cancelled': return 'Stopped';
    default: return humanizeKey(status);
  }
}

export function resultStatusTone(status: EvaluationResultStatus): QualityTone {
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'danger';
  return 'neutral';
}

/** Trend of a check set between its last two buckets. */
export function trendLabel(trend: QualityTrend): string {
  switch (trend) {
    case 'better': return 'Better';
    case 'steady': return 'No change';
    case 'worse': return 'Worse';
    default: return 'Not enough runs yet';
  }
}

export function trendTone(trend: QualityTrend): QualityTone {
  if (trend === 'better') return 'success';
  if (trend === 'worse') return 'danger';
  return 'neutral';
}

/** Difference in percentage points between two ratios: "−7 pts", "+2 pts", "no change", or "—". */
export function pointsChange(latest: number | null | undefined, previous: number | null | undefined): string {
  if (latest === null || latest === undefined || previous === null || previous === undefined) return '—';
  if (!Number.isFinite(latest) || !Number.isFinite(previous)) return '—';
  const points = Math.round((latest - previous) * 100);
  if (points === 0) return 'no change';
  return points > 0 ? `+${points} pts` : `−${Math.abs(points)} pts`;
}

/** "Slightly worse" / "Much better" / "About the same" for the score card. */
export function changeWords(latest: number | null | undefined, previous: number | null | undefined): string | null {
  if (latest === null || latest === undefined || previous === null || previous === undefined) return null;
  const points = Math.round((latest - previous) * 100);
  if (Math.abs(points) < 1) return 'About the same';
  const size = Math.abs(points) >= 5 ? 'Much' : 'Slightly';
  return `${size} ${points > 0 ? 'better' : 'worse'}`;
}

/**
 * A measure value. Ratios (0…1) and "ratio"/"score" units read as percent ("81%"), times as ms
 * ("1,240 ms"), other numbers keep up to 2 decimals. Null reads "No result".
 */
export function formatMetricValue(value: number | null | undefined, unit?: string | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No result';
  if (unit === 'milliseconds') return `${Math.round(value).toLocaleString('en-GB')} ms`;
  if (unit === 'ratio' || ((unit === undefined || unit === null || unit === 'score') && value >= 0 && value <= 1)) {
    return `${Math.round(value * 100)}%`;
  }
  return Number.isInteger(value) ? value.toLocaleString('en-GB') : value.toFixed(2);
}

/** A raw score value for the score table ("1.00", "0.72"); null reads "No result". */
export function formatScoreValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No result';
  return value.toFixed(2);
}

/** What the regression decision says, in plain words. */
export function regressionDecisionLabel(decision: EvaluationRegressionOutcome): string {
  switch (decision) {
    case 'regressed': return 'Got worse';
    case 'unchanged': return 'No change';
    case 'inconclusive': return 'Not sure yet';
    case 'unavailable': return 'Not enough data';
    case 'incompatible': return "Can't be compared";
    default: return humanizeKey(decision);
  }
}

/** One sentence for the most likely cause of a change (attribution binding kind). */
export function causeSentence(bindingKind: string, componentId?: string | null): string {
  switch (bindingKind) {
    case 'model': return 'The AI model used for these questions changed.';
    case 'prompt': return "The instructions Aura follows (its prompt) changed.";
    case 'policy': return 'The safety rules changed.';
    case 'deployment': return 'Aura was updated to a new version.';
    case 'configuration': return 'A setting changed.';
    case 'component': return componentId ? `A part of Aura changed (${humanizeKey(componentId)}).` : 'A part of Aura changed.';
    default: return 'Something in the setup changed.';
  }
}

/**
 * Plain name for a check set. Suites have no name field yet (backend need), so the name comes
 * from the parts of Aura it checks, falling back to "Check set" plus a short id.
 */
export function suiteLabel(suiteId: string, suites?: ReadonlyArray<EvaluationSuite> | null): string {
  const suite = suites?.find((item) => item.suiteId === suiteId);
  const parts = suite?.componentIds ?? [];
  if (parts.length === 1) return humanizeKey(parts[0]);
  if (parts.length > 1) return `${humanizeKey(parts[0])} and ${parts.length - 1} more`;
  return `Check set ${shortId(suiteId)}`;
}

/** First 8 characters of an id, for plain labels; full ids live in Technical details. */
export function shortId(id: string | null | undefined): string {
  if (!id) return '—';
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** Store scope keys -> plain part names (OBS-Q-17). */
const SCOPE_LABELS: Readonly<Record<string, string>> = {
  results: 'check results',
  scores: 'scores',
  datasets: 'test question sets',
  cases: 'test questions',
  suites: 'check suites',
  evaluators: 'judges',
  jobs: 'check jobs',
  artifacts: 'check files',
  reviews: 'human reviews',
  calibrations: 'calibration',
  qualifications: 'judge qualification',
  history: 'history',
};

export function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? humanizeKey(scope).toLowerCase();
}

/** "check results, scores and history" / "check results, scores, history and 2 more". */
export function scopeList(scopes: ReadonlyArray<string>, max = 3): string {
  const names = scopes.map(scopeLabel);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** Sentence-case first letter ("check results" -> "Check results"). */
export function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * The 9 admission reasons of EvaluationWorkspaceStore.jobAdmissionReason in plain words (OBS-Q-06).
 * `field` says which control the reason belongs to, so the dialog can show it next to it.
 */
export interface AdmissionReason {
  readonly field: 'suite' | 'judge' | 'questions' | 'runner' | 'form';
  readonly message: string;
}

export function admissionReasonPlain(reason: string | null | undefined, suiteName?: string): AdmissionReason | null {
  if (!reason) return null;
  const suite = suiteName ? `“${suiteName}”` : 'the chosen suite';
  if (reason.startsWith('Select and inspect an authoritative dataset')) return { field: 'questions', message: 'Pick a test question set first.' };
  if (reason.startsWith('Select an authoritative suite')) return { field: 'suite', message: 'Pick a check suite first.' };
  if (reason.startsWith('Select an authoritative evaluator')) return { field: 'judge', message: 'Pick a judge first.' };
  if (reason.includes('bound to a different dataset version')) return { field: 'suite', message: 'This suite uses a different version of the test question set.' };
  if (reason.includes('not an immutable member')) return { field: 'judge', message: `This judge isn't part of ${suite}. Pick one of its judges.` };
  if (reason.includes('no loaded case membership')) return { field: 'questions', message: 'The test question set has no questions loaded. Open it in More to check.' };
  if (reason.includes('no authoritative component binding')) return { field: 'suite', message: "This suite doesn't say which part of Aura to check." };
  if (reason.includes('no authoritative execution limits')) return { field: 'suite', message: 'This suite has no time or size limits set.' };
  if (reason.includes('reproducibility metadata is unavailable')) return { field: 'runner', message: 'Runner details are missing. Fill them in under Advanced runner details.' };
  return { field: 'form', message: reason };
}

/** The "Can't start yet: ..." line next to Start. */
export function admissionSummary(reason: AdmissionReason | null): string | null {
  if (!reason) return null;
  const text = reason.message.charAt(0).toLowerCase() + reason.message.slice(1);
  return `Can't start yet: ${text}`;
}

/** Setup changes (old "Evaluation history") resource type in plain words. */
export function resourceTypeLabel(type: string): string {
  const labels: Readonly<Record<string, string>> = {
    dataset: 'Test question set', case: 'Test question', suite: 'Check suite', evaluator: 'Judge', job: 'Check job',
    attempt: 'Check attempt', result: 'Check run', score: 'Score', artifact: 'Check file', review: 'Human review',
    calibration: 'Calibration', qualification: 'Judge qualification', experiment: 'Experiment', baseline: 'Baseline',
    regression: 'Regression', attribution: 'Cause analysis', deletion: 'Cleanup',
  };
  return labels[type] ?? humanizeKey(type);
}

export function historyChangeLabel(change: EvaluationHistoryEntry['change']): string {
  const labels: Readonly<Record<string, string>> = {
    created: 'Created', updated: 'Updated', state_changed: 'Status changed', cancel_requested: 'Stop requested',
    qualified: 'Qualified', revoked: 'Revoked', candidate_created: 'Candidate created', promoted: 'Promoted',
    comparison_completed: 'Compared', attribution_completed: 'Cause found', deletion_requested: 'Delete requested', deleted: 'Deleted',
  };
  return labels[change] ?? humanizeKey(change);
}
