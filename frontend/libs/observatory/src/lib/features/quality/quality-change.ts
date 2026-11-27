import type { EvaluationAttribution, EvaluationRegression, QualityRegression } from '@aura/observatory-api-client';
import type { QualityApi } from './quality-api';
import { changedQuestions, questionNumbers, type ChangedQuestion } from './quality-view';
import { causeSentence } from './quality-wording';

/** Everything the "what changed" panel and the all-questions page show for one Got worse entry. */
export interface QualityChange {
  readonly decision: EvaluationRegression | null;
  readonly attribution: EvaluationAttribution | null;
  readonly cause: string | null;
  /** Questions whose result changed; null when the decision (and so the baseline runs) is unknown. */
  readonly questions: ReadonlyArray<ChangedQuestion> | null;
  readonly numbers: ReadonlyMap<string, number>;
  /** A bound was hit (too many runs or score pages), so the list may be incomplete. */
  readonly partial: boolean;
  /** The compared check runs kept per-question scores at all (false: only totals were kept). */
  readonly scored: boolean;
  /** First Problems run id among the decision's evidence, for "Open a run behind it in Problems". */
  readonly runId: string | null;
}

export interface QualityChangeLimits {
  /** Check runs read per side (baseline / now). */
  readonly results: number;
  /** Score pages (100 each) per check run. */
  readonly pages: number;
}

export const PANEL_LIMITS: QualityChangeLimits = { results: 3, pages: 3 };
export const FULL_LIMITS: QualityChangeLimits = { results: 10, pages: 10 };

/** Plain cause sentence from the best attribution candidate, or null. */
export function attributionCause(attribution: EvaluationAttribution | null): string | null {
  if (!attribution || attribution.availability !== 'available' || !attribution.candidates.length) return null;
  const best = [...attribution.candidates].sort((a, b) => a.rank - b.rank)[0];
  return causeSentence(best.bindingKind, best.componentId);
}

/** Loads decision, cause and the changed questions. Only the decision lookup is required to succeed. */
export async function loadQualityChange(api: QualityApi, entry: QualityRegression, signal: AbortSignal, limits: QualityChangeLimits): Promise<QualityChange> {
  const decision = await api.regression(entry, signal);
  if (!decision) {
    return { decision: null, attribution: null, cause: null, questions: null, numbers: new Map(), partial: false, scored: false, runId: null };
  }
  const baselineIds = decision.baselineResultIds.slice(0, limits.results);
  const candidateIds = (decision.candidateResultIds.length ? decision.candidateResultIds : entry.exampleResultIds).slice(0, limits.results);
  const [attribution, baseline, candidate] = await Promise.all([
    api.attribution(decision, signal).catch(() => null),
    api.allScores(baselineIds, signal, limits.pages),
    api.allScores(candidateIds, signal, limits.pages),
  ]);
  const cut = decision.baselineResultIds.length > baselineIds.length || decision.candidateResultIds.length > candidateIds.length;
  return {
    decision,
    attribution,
    cause: attributionCause(attribution),
    questions: changedQuestions(baseline.scores, candidate.scores),
    numbers: questionNumbers(candidate.scores),
    partial: cut || baseline.partial || candidate.partial,
    scored: candidate.scores.length > 0,
    runId: decision.evidence.find((item) => item.kind === 'run')?.id ?? null,
  };
}
