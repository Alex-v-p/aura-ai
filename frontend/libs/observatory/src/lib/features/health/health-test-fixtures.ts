import type { HealthLandingSummary, UsageModelTotal, UsageReport } from '@aura/observatory-api-client';

/** Spec-only fixtures for the Health tab (fictional models and ids). Not exported from the barrel. */

export const FIXED_NOW = Date.parse('2026-11-26T10:44:00Z');

type Overrides = {
  [K in keyof HealthLandingSummary]?: HealthLandingSummary[K] extends object ? Partial<HealthLandingSummary[K]> : HealthLandingSummary[K];
};

export function model(overrides: Partial<UsageModelTotal> = {}): UsageModelTotal {
  return { model: 'qwen3:8b', pricing: 'priced', inputTokens: 1000, outputTokens: 4000, outputWordsEstimate: 3000, modelCalls: 10, cost: 0.42, ...overrides };
}

export function summary(overrides: Overrides = {}): HealthLandingSummary {
  const base: HealthLandingSummary = {
    observedAt: '2026-11-26T10:42:00Z',
    dayStartedAt: '2026-11-26T00:00:00Z',
    verdict: 'ok',
    reasons: [],
    freshness: { latestObservationAt: '2026-11-26T10:41:20Z', dataAgeMs: 40_000, staleAfterMs: 900_000, stale: false, observatoryState: 'healthy' },
    today: { answers: 211, failures: 3, cancelled: 0 },
    speed: { sampleCount: 211, p50Ms: 1200, p95Ms: 4800, firstReplyP50Ms: 400, firstReplyP95Ms: 900 },
    work: { waiting: 0, inProgress: 1, stuck: 0, background: [{ componentId: 'aura.memory.indexer', metric: 'backlog', value: 2, observedAt: '2026-11-26T10:41:00Z' }] },
    parts: [{ componentId: 'aura.runtime.model_inference', state: 'ok', observations: 120, failures: 1, lastSeenAt: '2026-11-26T10:41:00Z' }],
    needsLook: [{ kind: 'failed_runs', count: 3, componentId: null, runId: null }],
    usageLast7Days: {
      window: { from: '2026-11-19T10:42:00Z', to: '2026-11-26T10:42:00Z' },
      currency: 'EUR',
      models: [model(), model({ model: 'gpt-5', outputTokens: 1600, outputWordsEstimate: 1200, cost: 0.9 })],
      totals: { inputTokens: 2000, outputTokens: 5600, outputWordsEstimate: 4200, cost: 1.32, knownCost: 1.32, costComplete: true, unpricedModels: [] },
      partial: false,
    },
    partial: false,
    capturePolicy: 'metadata_only',
  };
  const merged = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(overrides)) {
    const current = (base as Record<string, unknown>)[key];
    merged[key] = value && typeof value === 'object' && !Array.isArray(value) && current && typeof current === 'object' && !Array.isArray(current) ? { ...current, ...value } : value;
  }
  return merged as HealthLandingSummary;
}

export function usageReport(outputTokensByDay: Record<string, number>): UsageReport {
  return {
    window: { from: '2026-11-19T10:42:00Z', to: '2026-11-26T10:42:00Z' },
    currency: 'EUR',
    estimator: 'chars_div_4_ceil',
    days: Object.entries(outputTokensByDay).map(([day, outputTokens]) => ({ day, inputTokens: 0, outputTokens, cost: null, knownCost: 0, costComplete: false, models: [] })),
    models: [],
    totals: { inputTokens: 0, outputTokens: 0, outputWordsEstimate: 0, cost: null, knownCost: 0, costComplete: false, unpricedModels: [] },
    partial: false,
    capturePolicy: 'metadata_only',
  };
}
