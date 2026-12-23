import { Injectable, inject } from '@angular/core';
import type {
  EvaluationAttribution,
  EvaluationRegression,
  EvaluationResult,
  EvaluationScore,
  EvaluationScorePage,
  QualityRegression,
  QualityRollup,
} from '@aura/observatory-api-client';
import { blankInput, OBSERVATORY_GATEWAY, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { parseEvaluationResult, parseEvaluationScorePage } from '../evaluation/evaluation-dto-adapter';
import { qualityQuery, type QualityBucket } from './quality-view';

/** Thrown when an id resolves to nothing (404, or not in the scanned rollup window). */
export class QualityNotFoundError extends Error {
  constructor(what: string) { super(`${what} was not found.`); this.name = 'QualityNotFoundError'; }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Shape check for the rollup (the generated client is transport only). */
export function parseQualityRollup(value: unknown): QualityRollup | null {
  if (!isRecord(value) || !isRecord(value['overall']) || !Array.isArray(value['series']) || !Array.isArray(value['gotWorse'])) return null;
  if (typeof value['partial'] !== 'boolean') return null;
  const seriesOk = (value['series'] as unknown[]).every((item) => isRecord(item) && typeof item['suiteId'] === 'string' && Array.isArray(item['points']));
  const worseOk = (value['gotWorse'] as unknown[]).every((item) => isRecord(item) && typeof item['regressionId'] === 'string' && Array.isArray(item['exampleResultIds']));
  return seriesOk && worseOk ? (value as unknown as QualityRollup) : null;
}

function isNotFound(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : String(cause);
  return /\b404\b|not found/i.test(message);
}

/**
 * Read-only Quality reads that are not in EvaluationWorkspaceStore: the rollup, one regression
 * decision and its cause, one check run and its scores. Every call takes the caller's AbortSignal
 * and never touches the shared store, so it cannot cancel the store's own requests.
 */
@Injectable({ providedIn: 'root' })
export class QualityApi {
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;

  async rollup(bucket: QualityBucket, signal?: AbortSignal): Promise<QualityRollup> {
    const raw = await this.gateway.execute('getQualityRollup', { ...blankInput('getQualityRollup'), query: qualityQuery(bucket) }, signal);
    const parsed = parseQualityRollup(raw);
    if (!parsed) throw new Error('The quality summary was malformed.');
    return parsed;
  }

  /** Finds one Got worse entry in the widest rollup window (deep link /quality/regressions/:id). */
  async gotWorseEntry(regressionId: string, signal?: AbortSignal): Promise<QualityRegression> {
    const rollup = await this.rollup('week', signal);
    const entry = rollup.gotWorse.find((item) => item.regressionId === regressionId);
    if (!entry) throw new QualityNotFoundError('This change');
    return entry;
  }

  /**
   * The full regression decision. getRegression needs a version the rollup does not carry, so it is
   * looked up in listRegressions filtered by experiment and baseline (at most 3 pages).
   */
  async regression(entry: QualityRegression, signal?: AbortSignal): Promise<EvaluationRegression | null> {
    let cursor: string | undefined;
    for (let page = 0; page < 3; page += 1) {
      const response = await this.gateway.execute('listRegressions', {
        ...blankInput('listRegressions'),
        query: { experiment_id: entry.experimentId, baseline_id: entry.baselineId, page_size: 50, ...(cursor ? { cursor } : {}) },
      }, signal);
      const found = response.items.find((item) => item.regressionId === entry.regressionId);
      if (found) return found;
      if (!response.nextCursor) return null;
      cursor = response.nextCursor;
    }
    return null;
  }

  /** Most likely cause; null when the service has none (unavailable is not an error). */
  async attribution(decision: EvaluationRegression, signal?: AbortSignal): Promise<EvaluationAttribution | null> {
    try {
      return await this.gateway.execute('getRegressionAttribution', {
        ...blankInput('getRegressionAttribution'),
        path: { regression_id: decision.regressionId },
        query: { version: decision.regressionVersion },
      }, signal);
    } catch (cause) {
      if (isNotFound(cause)) return null;
      throw cause;
    }
  }

  async result(resultId: string, signal?: AbortSignal): Promise<EvaluationResult> {
    try {
      const raw = await this.gateway.execute('getEvaluationResult', { ...blankInput('getEvaluationResult'), path: { result_id: resultId }, query: {} }, signal);
      const parsed = parseEvaluationResult(raw);
      if (!parsed) throw new Error('The check run response was malformed.');
      return parsed;
    } catch (cause) {
      if (isNotFound(cause)) throw new QualityNotFoundError('This check run');
      throw cause;
    }
  }

  async scores(resultId: string, cursor?: string | null, signal?: AbortSignal): Promise<EvaluationScorePage> {
    const raw = await this.gateway.execute('listEvaluationScores', {
      ...blankInput('listEvaluationScores'),
      path: { result_id: resultId },
      query: { page_size: 100, ...(cursor ? { cursor } : {}) },
    }, signal);
    const parsed = parseEvaluationScorePage(raw);
    if (!parsed) throw new Error('The scores response was malformed.');
    return parsed;
  }

  /** Every score of several check runs (up to `maxPages` pages each). `partial` says a bound was hit. */
  async allScores(resultIds: ReadonlyArray<string>, signal?: AbortSignal, maxPages = 5): Promise<{ scores: ReadonlyArray<EvaluationScore>; partial: boolean }> {
    let partial = false;
    const perResult = await Promise.all(resultIds.map(async (resultId) => {
      const items: EvaluationScore[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < maxPages; page += 1) {
        const response: EvaluationScorePage = await this.scores(resultId, cursor, signal);
        items.push(...response.items);
        if (response.partial) partial = true;
        cursor = response.nextCursor;
        if (!cursor) break;
        if (page === maxPages - 1) partial = true;
      }
      return items;
    }));
    return { scores: perResult.flat(), partial };
  }
}
