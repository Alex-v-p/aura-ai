/** Check run results (OBS-Q-05) view models. Pure. */
import type { EvaluationResult, EvaluationScore, EvaluationSuite } from '@aura/observatory-api-client';
import { formatDurationMs } from '../../observatory-models';
import { formatPercent } from '../../ui/obs-format';
import { questionNumbers } from './quality-view';
import {
  formatScoreValue,
  metricLabel,
  scoreDispositionLabel,
  scoreOutcomeLabel,
  scoreOutcomeTone,
  shortId,
  suiteLabel,
  type QualityTone,
} from './quality-wording';
import { judgeKindLabel } from './run-checks-form';

export interface ResultHeading {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly crumb: string;
}

function dateText(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'unknown time';
  return `${at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** "Rule-based judge", "AI judge", "your review" for "marked by …". */
export function judgeName(kind: EvaluationResult['provenance']['evaluators'][number]['kind']): string {
  if (kind === 'human_review') return 'your review';
  if (kind === 'local_judge') return 'AI judge';
  return `${judgeKindLabel(kind)} judge`;
}

export function resultHeading(result: EvaluationResult, suites?: ReadonlyArray<EvaluationSuite> | null): ResultHeading {
  const name = suiteLabel(result.provenance.suite.resourceId, suites);
  const when = dateText(result.completedAt ?? result.createdAt);
  const judge = result.provenance.evaluators[0];
  const judgeText = judge ? ` · marked by ${judgeName(judge.kind)} ${judge.evaluatorVersion}` : '';
  const took = result.completedAt ? Date.parse(result.completedAt) - Date.parse(result.createdAt) : null;
  const status = result.status === 'completed'
    ? took !== null && took >= 0 ? `Finished in ${formatDurationMs(took)}` : 'Finished'
    : result.status === 'failed' ? "Didn't finish" : 'Stopped before the end';
  return { name, title: `${name} · ${when}`, description: `${status}${judgeText}`, crumb: `${name}, ${when}` };
}

export interface ResultSummary {
  readonly passRate: string;
  readonly passNote: string;
  readonly tone: 'neutral' | 'success' | 'warning' | 'danger';
  readonly questions: number;
  readonly scoresNote: string;
}

export function resultSummary(scores: ReadonlyArray<EvaluationScore>): ResultSummary {
  const passed = scores.filter((score) => score.outcome === 'pass').length;
  const failed = scores.filter((score) => score.outcome === 'fail').length;
  const unsure = scores.length - passed - failed;
  const rate = passed + failed > 0 ? passed / (passed + failed) : null;
  const questions = questionNumbers(scores).size;
  const perQuestion = questions > 0 ? scores.length / questions : 0;
  const per = questions > 0 ? ` · ${Number.isInteger(perQuestion) ? perQuestion : perQuestion.toFixed(1)} per question` : '';
  return {
    passRate: formatPercent(rate),
    passNote: `${passed.toLocaleString('en-GB')} of ${(passed + failed).toLocaleString('en-GB')} passed${unsure ? ` · ${unsure.toLocaleString('en-GB')} not sure` : ''}`,
    tone: rate === null ? 'neutral' : failed === 0 ? 'success' : rate >= 0.85 ? 'success' : 'warning',
    questions,
    scoresNote: `${scores.length.toLocaleString('en-GB')} ${scores.length === 1 ? 'score' : 'scores'}${per}`,
  };
}

export interface ScoreRow {
  readonly scoreId: string;
  readonly question: string;
  readonly measure: string;
  readonly metric: string;
  readonly value: string;
  readonly result: string;
  readonly resultTone: QualityTone;
  readonly countedAs: string;
}

export function scoreRows(scores: ReadonlyArray<EvaluationScore>): ReadonlyArray<ScoreRow> {
  const numbers = questionNumbers(scores);
  return scores.map((score) => ({
    scoreId: score.scoreId,
    question: `Question ${numbers.get(score.caseId) ?? '?'}`,
    measure: metricLabel(score.metric),
    metric: score.metric,
    value: formatScoreValue(score.value),
    result: scoreOutcomeLabel(score.outcome),
    resultTone: scoreOutcomeTone(score.outcome),
    countedAs: scoreDispositionLabel(score.scoreDisposition),
  }));
}

/** "How this run was made" rows (label, value). */
export function madeOf(result: EvaluationResult, scores: ReadonlyArray<EvaluationScore>): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const { model, deploymentRevision, reproducibility, components, dataset, suite, evaluators } = result.provenance;
  const keys = [...new Set(scores.map((score) => score.metric))];
  return [
    { label: 'Model', value: `${model.modelId} · ${model.modelVersion} · ${model.modelDigest.slice(0, 4)}…${model.modelDigest.slice(-4)}` },
    { label: 'Deployment', value: deploymentRevision },
    { label: 'Code', value: components.length ? components.map((part) => `${part.componentId} ${part.componentVersion} @ ${part.codeRevision}`).join(', ') : '—' },
    { label: 'Seed', value: `${reproducibility.seed} · ${reproducibility.clockMode} clock` },
    { label: 'Revisions', value: `fixture ${reproducibility.fixtureRevision} · prompt ${reproducibility.promptRevision} · policy ${reproducibility.policyRevision}` },
    { label: 'Judges', value: evaluators.map((item) => `${item.kind} ${shortId(item.evaluatorId)} ${item.evaluatorVersion}`).join(', ') || '—' },
    { label: 'Measure keys', value: keys.length ? keys.join(' · ') : '—' },
    { label: 'Raw values', value: `status ${result.status} · partialEvidence ${result.partialEvidence} · reproducible ${result.reproducible}` },
    { label: 'Ids', value: `result ${result.resultId} · job ${result.jobId} · attempt ${result.attemptId}` },
    { label: 'Check suite', value: `${suite.resourceId} ${suite.resourceVersion}` },
    { label: 'Test question set', value: `${dataset.resourceId} ${dataset.resourceVersion}` },
  ];
}
