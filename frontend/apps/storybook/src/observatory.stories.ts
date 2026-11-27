import { applicationConfig, componentWrapperDecorator } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { signal } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import {
  OBSERVATORY_GATEWAY,
  ObsHealthPageComponent,
  ObservatorySessionRequiredError,
  ObservatoryStore,
  type ObservatoryGatewayPort,
  type ObservatoryHealthHistory,
  type ObservatorySnapshot,
} from '@aura/observatory';
import type { HealthLandingSummary, UsageModelTotal, UsageReport } from '@aura/observatory-api-client';

/**
 * Health landing page (/health), the successor of the old Overview states. HealthSummaryStore is
 * root-provided and reads `getHealthSummary` + `getUsageReport` through the gateway, so each story
 * fakes the gateway. Summaries are built when the page asks, so "Checked just now" stays true.
 */

const MINUTE = 60_000;
const iso = (msAgo: number): string => new Date(Date.now() - msAgo).toISOString();

type Answer = (() => unknown) | 'pending' | Error;

function storyGateway(answers: Readonly<Record<string, Answer>>): ObservatoryGatewayPort {
  const noop = (): void => undefined;
  const execute = (operation: string): Promise<unknown> => {
    const answer = answers[operation] ?? 'pending';
    if (answer === 'pending') return new Promise<never>(() => undefined);
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(answer());
  };
  return {
    execute: execute as unknown as ObservatoryGatewayPort['execute'],
    ensureSession: async () => undefined,
    logout: async () => 'already_absent' as const,
    connectLive: noop,
    reconnectLive: noop,
    disconnectLive: noop,
    connectEvaluationLive: noop,
    reconnectEvaluationLive: noop,
    disconnectEvaluationLive: noop,
    connectOperationsLive: noop,
    reconnectOperationsLive: noop,
    disconnectOperationsLive: noop,
  };
}

function usageModel(overrides: Partial<UsageModelTotal> = {}): UsageModelTotal {
  return {
    model: 'qwen3:8b',
    pricing: 'priced',
    inputTokens: 1000,
    outputTokens: 4000,
    outputWordsEstimate: 3000,
    modelCalls: 10,
    cost: 0.42,
    ...overrides,
  };
}

type SummaryOverrides = Partial<Omit<HealthLandingSummary, 'freshness' | 'today' | 'speed'>> & {
  readonly freshness?: Partial<HealthLandingSummary['freshness']>;
  readonly today?: Partial<HealthLandingSummary['today']>;
  readonly speed?: Partial<HealthLandingSummary['speed']>;
};

/** A summary observed just now (fictional parts and models). */
function summary(overrides: SummaryOverrides = {}): HealthLandingSummary {
  const base: HealthLandingSummary = {
    observedAt: iso(0),
    dayStartedAt: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(),
    verdict: 'ok',
    reasons: [],
    freshness: { latestObservationAt: iso(40_000), dataAgeMs: 40_000, staleAfterMs: 900_000, stale: false, observatoryState: 'healthy' },
    today: { answers: 211, failures: 3, cancelled: 0 },
    speed: { sampleCount: 211, p50Ms: 1200, p95Ms: 4800, firstReplyP50Ms: 400, firstReplyP95Ms: 900 },
    work: {
      waiting: 0,
      inProgress: 1,
      stuck: 0,
      background: [{ componentId: 'aura.memory.indexer', metric: 'backlog', value: 2, observedAt: iso(MINUTE) }],
    },
    parts: [{ componentId: 'aura.runtime.model_inference', state: 'ok', observations: 120, failures: 1, lastSeenAt: iso(MINUTE) }],
    needsLook: [{ kind: 'failed_runs', count: 3, componentId: null, runId: null }],
    usageLast7Days: {
      window: { from: iso(7 * 24 * 60 * MINUTE), to: iso(0) },
      currency: 'EUR',
      models: [usageModel(), usageModel({ model: 'local-large', outputTokens: 1600, outputWordsEstimate: 1200, cost: 0.9 })],
      totals: { inputTokens: 2000, outputTokens: 5600, outputWordsEstimate: 4200, cost: 1.32, knownCost: 1.32, costComplete: true, unpricedModels: [] },
      partial: false,
    },
    partial: false,
    capturePolicy: 'metadata_only',
  };
  return {
    ...base,
    ...overrides,
    freshness: { ...base.freshness, ...overrides.freshness },
    today: { ...base.today, ...overrides.today },
    speed: { ...base.speed, ...overrides.speed },
  };
}

function usageReport(empty = false): UsageReport {
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(Date.now() - (6 - index) * 24 * 60 * MINUTE).toISOString().slice(0, 10);
    const outputTokens = empty ? 0 : [3200, 4100, 2800, 5200, 4600, 3900, 6100][index];
    return { day, inputTokens: 0, outputTokens, cost: null, knownCost: 0, costComplete: false, models: [] };
  });
  return {
    window: { from: iso(7 * 24 * 60 * MINUTE), to: iso(0) },
    currency: 'EUR',
    estimator: 'chars_div_4_ceil',
    days,
    models: [],
    totals: { inputTokens: 0, outputTokens: 0, outputWordsEstimate: 0, cost: null, knownCost: 0, costComplete: false, unpricedModels: [] },
    partial: false,
    capturePolicy: 'metadata_only',
  };
}

const observedAt = '2026-10-15T09:00:00.000Z';
const healthyOverview = {
  observedAt,
  systemState: 'healthy' as const,
  observationCount: 128,
  runCount: 12,
  latestObservationId: 'obs-128',
  ingest: {
    state: 'healthy' as const,
    counts: { accepted: 128, rejected: 1, duplicate: 3, malformed: 0, storageFailure: 0 },
    lastAcceptedAt: observedAt,
    lastFailureAt: null,
  },
};
const baseSnapshot: ObservatorySnapshot = {
  overview: healthyOverview,
  runs: null,
  components: null,
  deployments: null,
  state: 'ready',
  lastUpdatedAt: observedAt,
  lastEventId: 'obs-128',
  error: null,
  partial: false,
  resourceErrors: [],
};

/** The Technical details disclosure reads the live snapshot and health history from ObservatoryStore. */
function liveStore(snapshot: ObservatorySnapshot = baseSnapshot, liveDisconnected = false): ObservatoryStore {
  const history: ObservatoryHealthHistory = { page: null, state: 'empty', error: null };
  return {
    snapshot: signal(snapshot),
    healthHistory: signal(history),
    liveDisconnected: signal(liveDisconnected),
    load: async () => undefined,
    refreshHealthHistory: () => undefined,
    reconnectLive: () => undefined,
  } as unknown as ObservatoryStore;
}

const withHealth = (healthSummary: Answer, store: ObservatoryStore = liveStore(), usage: Answer = () => usageReport()) =>
  applicationConfig({
    providers: [
      provideRouter([], withDisabledInitialNavigation()),
      { provide: OBSERVATORY_GATEWAY, useFactory: () => storyGateway({ getHealthSummary: healthSummary, getUsageReport: usage }) },
      { provide: ObservatoryStore, useValue: store },
    ],
  });

const darkTokens =
  '--canvas:#191517;--surface:#251e21;--surface-raised:#2d2528;--surface-subtle:#30272a;--text:#f6eef1;' +
  '--text-muted:#c7b8be;--border:#55464c;--control-border:#bcaab2;--accent:#e38aa8;--accent-hover:#f0a5be;' +
  '--on-accent:#24141b;--accent-soft:#51303d;--focus:#8fc7ff;--success:#72d39d;--success-surface:#183d2a;' +
  '--success-text:#a9eac3;--warning-surface:#493817;--warning-text:#ffdda0;--danger:#ff8798;' +
  '--danger-surface:#4b2029;--danger-text:#ffc0c9;--info-surface:#19354c;--info-text:#b9ddff;';

const meta: Meta<ObsHealthPageComponent> = {
  title: 'Observatory/Health states',
  component: ObsHealthPageComponent,
  parameters: { a11y: { test: 'error' } },
  decorators: [
    componentWrapperDecorator((story) => `<div style="display:block;max-width:1100px;padding:24px;background:var(--canvas)">${story}</div>`),
  ],
};
export default meta;
type Story = StoryObj<ObsHealthPageComponent>;

export const Loading: Story = { name: 'Loading', decorators: [withHealth('pending')] };

export const Healthy: Story = { name: 'Everything is working', decorators: [withHealth(() => summary())] };

export const NeedsLook: Story = {
  name: 'Something needs a look',
  decorators: [
    withHealth(() =>
      summary({
        verdict: 'needs_look',
        reasons: ['high_failure_rate', 'part_failing'],
        today: { answers: 180, failures: 21 },
        parts: [{ componentId: 'aura.integrations.calendar_sync', state: 'failing', observations: 60, failures: 18, lastSeenAt: iso(MINUTE) }],
        needsLook: [
          { kind: 'failed_runs', count: 21, componentId: null, runId: null },
          { kind: 'part_failing', count: 18, componentId: 'aura.integrations.calendar_sync', runId: null },
        ],
      }),
    ),
  ],
};

export const Partial: Story = { name: 'Partial numbers', decorators: [withHealth(() => summary({ partial: true }))] };

export const Stale: Story = {
  name: 'Stale numbers (last known)',
  decorators: [
    withHealth(() =>
      summary({
        observedAt: iso(2 * 60 * MINUTE),
        freshness: { latestObservationAt: iso(2 * 60 * MINUTE), dataAgeMs: 2 * 60 * MINUTE, stale: true, observatoryState: 'delayed' },
      }),
    ),
  ],
};

export const Disconnected: Story = {
  name: 'Live updates paused (see Technical details)',
  decorators: [withHealth(() => summary(), liveStore({ ...baseSnapshot, state: 'disconnected', error: 'Live updates are disconnected.' }, true))],
};

export const Empty: Story = {
  name: 'Quiet day, nothing recorded yet',
  decorators: [
    withHealth(
      () =>
        summary({
          today: { answers: 0, failures: 0, cancelled: 0 },
          speed: { sampleCount: 0, p50Ms: null, p95Ms: null, firstReplyP50Ms: null, firstReplyP95Ms: null },
          work: { waiting: 0, inProgress: 0, stuck: 0, background: [] },
          parts: [],
          needsLook: [],
          usageLast7Days: {
            window: { from: iso(7 * 24 * 60 * MINUTE), to: iso(0) },
            currency: 'EUR',
            models: [],
            totals: { inputTokens: 0, outputTokens: 0, outputWordsEstimate: 0, cost: 0, knownCost: 0, costComplete: true, unpricedModels: [] },
            partial: false,
          },
        }),
      liveStore({ ...baseSnapshot, overview: { ...healthyOverview, observationCount: 0, runCount: 0, latestObservationId: null }, state: 'empty' }),
      () => usageReport(true),
    ),
  ],
};

export const ServiceUnavailable: Story = {
  name: 'Observatory not answering',
  decorators: [withHealth(new Error('Observatory request failed (503)'), liveStore({ ...baseSnapshot, overview: null, state: 'error' }), new Error('503'))],
};

export const SessionEnded: Story = {
  name: 'Owner session ended',
  decorators: [withHealth(new ObservatorySessionRequiredError(), liveStore({ ...baseSnapshot, overview: null, state: 'error' }), new ObservatorySessionRequiredError())],
};

export const Dark: Story = {
  name: 'Everything is working (dark)',
  decorators: [
    withHealth(() => summary()),
    componentWrapperDecorator(
      (story) => `<div data-theme="dark" style="display:block;max-width:1100px;padding:24px;${darkTokens}background:var(--canvas);color:var(--text);color-scheme:dark">${story}</div>`,
    ),
  ],
};
