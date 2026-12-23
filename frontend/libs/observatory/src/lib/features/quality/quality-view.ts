/**
 * Pure view models for the Quality tab: rollup -> score card, trend, Got worse rows, Latest checks;
 * score pages -> changed questions. No Angular, no I/O, so everything here is unit tested.
 */
import type {
  EvaluationResult,
  EvaluationScore,
  EvaluationSuite,
  QualityPoint,
  QualityRegression,
  QualityRollup,
  QualitySeries,
} from '@aura/observatory-api-client';
import { formatClockTime, formatPercent, plural } from '../../ui/obs-format';
import {
  changeWords,
  formatMetricValue,
  metricLabel,
  pointsChange,
  suiteLabel,
  trendLabel,
  trendTone,
  type QualityTone,
  type ScoreOutcome,
} from './quality-wording';

export type QualityBucket = 'day' | 'week';

/** Days covered by each bucket choice (the API allows up to 92). */
export const QUALITY_WINDOW_DAYS: Readonly<Record<QualityBucket, number>> = { day: 30, week: 91 };

export function qualityQuery(bucket: QualityBucket, now: number = Date.now()): { from: string; to: string; bucket: QualityBucket } {
  const to = new Date(now);
  const from = new Date(now - QUALITY_WINDOW_DAYS[bucket] * 86_400_000);
  return { from: from.toISOString(), to: to.toISOString(), bucket };
}

/** One point on the overall pass-rate line. */
export interface TrendPoint {
  readonly at: string;
  readonly passRate: number | null;
  readonly passed: number;
  readonly failed: number;
  readonly inconclusive: number;
}

const rate = (passed: number, failed: number): number | null => (passed + failed > 0 ? passed / (passed + failed) : null);

/** Sums every check set's points per bucket, oldest first. Pass rate counts pass and fail only. */
export function overallTrend(series: ReadonlyArray<QualitySeries>): ReadonlyArray<TrendPoint> {
  const buckets = new Map<string, { passed: number; failed: number; inconclusive: number }>();
  for (const item of series) {
    for (const point of item.points) {
      const key = point.bucketStart;
      const current = buckets.get(key) ?? { passed: 0, failed: 0, inconclusive: 0 };
      buckets.set(key, {
        passed: current.passed + point.passed,
        failed: current.failed + point.failed,
        inconclusive: current.inconclusive + point.inconclusive,
      });
    }
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => Date.parse(a) - Date.parse(b))
    .map(([at, counts]) => ({ at, ...counts, passRate: rate(counts.passed, counts.failed) }));
}

export interface ScoreCard {
  /** "92%" or "—". */
  readonly value: string;
  readonly passRate: number | null;
  readonly tone: QualityTone;
  /** "was 94% on 25 Nov · Slightly worse" or null when there is no earlier point. */
  readonly comparison: string | null;
  /** "460 of 500 test questions passed" */
  readonly counts: string;
  /** Bucket the big number belongs to (latest), for "on Thu 26 Nov". */
  readonly at: string | null;
  /** "4 not sure" */
  readonly inconclusive: string | null;
}

/** Big number = latest bucket; falls back to the whole window when no bucket has pass/fail data. */
export function scoreCard(rollup: QualityRollup, trend: ReadonlyArray<TrendPoint>, bucket: QualityBucket): ScoreCard {
  const scored = trend.filter((point) => point.passRate !== null);
  const latest = scored[scored.length - 1] ?? null;
  const previous = scored[scored.length - 2] ?? null;
  const passRate = latest?.passRate ?? rollup.overall.passRate;
  const passed = latest ? latest.passed : rollup.overall.passed;
  const total = latest ? latest.passed + latest.failed : rollup.overall.passed + rollup.overall.failed;
  const inconclusive = latest ? latest.inconclusive : rollup.overall.inconclusive;
  const words = previous ? changeWords(passRate, previous.passRate) : null;
  const before = previous ? `${bucket === 'week' ? 'the week of' : 'on'} ${bucketDay(previous.at)}` : '';
  return {
    value: formatPercent(passRate),
    passRate,
    tone: passRate === null ? 'neutral' : words?.endsWith('worse') ? 'warning' : 'success',
    comparison: previous ? `was ${formatPercent(previous.passRate)} ${before}${words ? ` · ${words}` : ''}` : null,
    counts: `${passed.toLocaleString('en-GB')} of ${plural(total, 'test question')} passed`,
    at: latest?.at ?? null,
    inconclusive: inconclusive > 0 ? `${inconclusive.toLocaleString('en-GB')} not sure` : null,
  };
}

/** Got worse row (OBS-Q-01) and the head of its panel (OBS-Q-02). */
/** "25 Nov" for a UTC bucket start. */
export function bucketDay(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'an unknown day';
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export interface GotWorseRow {
  readonly regressionId: string;
  readonly title: string;
  readonly meta: string;
  readonly before: string;
  readonly after: string;
  readonly metricKey: string | null;
  readonly createdAt: string;
  readonly exampleResultIds: ReadonlyArray<string>;
  readonly source: QualityRegression;
}

export function gotWorseRow(item: QualityRegression): GotWorseRow {
  const worst = item.worst;
  const measures = Math.max(item.regressedMetricCount, worst ? 1 : 0);
  const title = worst?.metric ? metricLabel(worst.metric) : 'A check';
  return {
    regressionId: item.regressionId,
    title,
    meta: `${plural(measures, 'measure')} got worse`,
    before: formatMetricValue(worst?.baselineValue),
    after: formatMetricValue(worst?.candidateValue),
    metricKey: worst?.metric ?? null,
    createdAt: item.createdAt,
    exampleResultIds: item.exampleResultIds,
    source: item,
  };
}

/** Latest checks table row: one per check set and model. */
export interface LatestCheckRow {
  readonly key: string;
  readonly suiteId: string;
  readonly name: string;
  readonly modelId: string;
  readonly passed: string;
  readonly passRate: string;
  readonly result: string;
  readonly resultTone: QualityTone;
  readonly change: string;
  /** Newest run time when the check run is loaded, else the bucket day ("26 Nov"). */
  readonly lastRun: string;
  /** Model id, shown only with technical details or to tell two rows of one check set apart. */
  readonly showModel: boolean;
  /** Newest check run of this suite in the loaded results, for the name link (W2ObsQRun). */
  readonly latestResultId: string | null;
}

export function latestCheckRows(
  series: ReadonlyArray<QualitySeries>,
  suites?: ReadonlyArray<EvaluationSuite> | null,
  results?: ReadonlyArray<EvaluationResult> | null,
): ReadonlyArray<LatestCheckRow> {
  const names = series.map((item) => suiteLabel(item.suiteId, suites));
  return series.map((item, index) => {
    const last = lastScoredPoint(item.points);
    const passed = last ? last.passed : item.passed;
    const total = last ? last.passed + last.failed : item.passed + item.failed;
    const latest = newestResultForSuite(item.suiteId, results);
    return {
      key: `${item.suiteId}:${item.suiteVersion ?? ''}:${item.modelId}`,
      suiteId: item.suiteId,
      name: names[index],
      modelId: item.modelId,
      passed: `${passed.toLocaleString('en-GB')} / ${total.toLocaleString('en-GB')}`,
      passRate: formatPercent(item.latestPassRate ?? item.passRate),
      result: trendLabel(item.trend),
      resultTone: trendTone(item.trend),
      change: pointsChange(item.latestPassRate, item.previousPassRate),
      lastRun: latest ? formatClockTime(latest.completedAt ?? latest.createdAt) : last ? bucketDay(last.bucketStart) : '—',
      showModel: names.filter((name) => name === names[index]).length > 1,
      latestResultId: latest?.resultId ?? null,
    };
  });
}

function lastScoredPoint(points: ReadonlyArray<QualityPoint>): QualityPoint | null {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index].passed + points[index].failed + points[index].inconclusive > 0) return points[index];
  }
  return null;
}

export function newestResultForSuite(suiteId: string, results?: ReadonlyArray<EvaluationResult> | null): EvaluationResult | null {
  let best: EvaluationResult | null = null;
  for (const result of results ?? []) {
    if (result.provenance.suite.resourceId !== suiteId) continue;
    if (!best || Date.parse(result.completedAt ?? result.createdAt) > Date.parse(best.completedAt ?? best.createdAt)) best = result;
  }
  return best;
}

/** A question (case + measure) whose outcome changed between the baseline and the new runs. */
export interface ChangedQuestion {
  readonly key: string;
  readonly caseId: string;
  readonly metric: string;
  readonly measure: string;
  readonly before: ScoreOutcome | null;
  readonly now: ScoreOutcome;
  readonly beforeValue: number | null;
  readonly nowValue: number | null;
  readonly kind: 'newly_failing' | 'newly_passing' | 'changed';
  /** Check run the "now" score belongs to (link to /quality/runs/:resultId). */
  readonly resultId: string;
  readonly beforeResultId: string | null;
}

/**
 * Compares scores per question and measure. A question "now fails" when it passed (or had no
 * score) before and fails now. Newly failing first, then the rest; order inside is stable by case.
 */
export function changedQuestions(
  baseline: ReadonlyArray<EvaluationScore>,
  candidate: ReadonlyArray<EvaluationScore>,
): ReadonlyArray<ChangedQuestion> {
  const before = new Map<string, EvaluationScore>();
  for (const score of baseline) before.set(`${score.caseId}|${score.metric}`, score);
  const seen = new Set<string>();
  const rows: ChangedQuestion[] = [];
  for (const score of candidate) {
    const key = `${score.caseId}|${score.metric}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const previous = before.get(key) ?? null;
    const was = previous?.outcome ?? null;
    if (was === score.outcome) continue;
    if (!previous && score.outcome !== 'fail') continue;
    const kind: ChangedQuestion['kind'] = score.outcome === 'fail' ? 'newly_failing' : score.outcome === 'pass' ? 'newly_passing' : 'changed';
    rows.push({
      key,
      caseId: score.caseId,
      metric: score.metric,
      measure: metricLabel(score.metric),
      before: was,
      now: score.outcome,
      beforeValue: previous?.value ?? null,
      nowValue: score.value,
      kind,
      resultId: score.resultId,
      beforeResultId: previous?.resultId ?? null,
    });
  }
  const rank = { newly_failing: 0, changed: 1, newly_passing: 2 } as const;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rank[a.row.kind] - rank[b.row.kind] || a.index - b.index)
    .map(({ row }) => row);
}

export function newlyFailingCount(rows: ReadonlyArray<ChangedQuestion>): number {
  return rows.filter((row) => row.kind === 'newly_failing').length;
}

/** Stable "Question 3" numbering by first appearance of each case in the candidate scores. */
export function questionNumbers(candidate: ReadonlyArray<EvaluationScore>): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>();
  for (const score of candidate) if (!numbers.has(score.caseId)) numbers.set(score.caseId, numbers.size + 1);
  return numbers;
}
