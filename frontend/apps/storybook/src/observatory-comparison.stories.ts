import { applicationConfig, componentWrapperDecorator } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { signal } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import {
  ObsComparePageComponent,
  ObservatoryStore,
  type ObservatoryComparison,
  type ObservatoryComparisonState,
  type ObservatoryResourceState,
  type ObservatorySnapshot,
} from '@aura/observatory';
import type { RunComparison, RunPage } from '@aura/observatory-api-client';

/** More › Compare two runs (successor of the old Run comparison workspace), fed by a fake ObservatoryStore. */

const observedAt = '2026-10-18T09:01:01.000Z';
const observatoryDarkTokens =
  '--canvas:#191517;--surface:#251e21;--surface-raised:#2d2528;--surface-subtle:#30272a;--text:#f6eef1;' +
  '--text-muted:#c7b8be;--border:#55464c;--control-border:#bcaab2;--accent:#e38aa8;--accent-hover:#f0a5be;' +
  '--on-accent:#24141b;--accent-soft:#51303d;--focus:#8fc7ff;--success:#72d39d;--success-surface:#183d2a;' +
  '--success-text:#a9eac3;--warning-surface:#493817;--warning-text:#ffdda0;--danger:#ff8798;' +
  '--danger-surface:#4b2029;--danger-text:#ffc0c9;--info-surface:#19354c;--info-text:#b9ddff;';
const leftRunId = '00000000-0000-4000-8000-000000000001';
const rightRunId = '00000000-0000-4000-8000-000000000002';

const runs: RunPage = {
  items: [
    { runId: leftRunId, status: 'succeeded', startedAt: observedAt, finishedAt: observedAt, durationMs: 1000, model: 'qwen3:8b', deploymentId: 'deploy-a', componentIds: ['aura.core.api'], traceId: '0123456789abcdef0123456789abcdef' },
    { runId: rightRunId, status: 'failed', startedAt: observedAt, finishedAt: observedAt, durationMs: 1200, model: 'llama3.2:latest', deploymentId: 'deploy-b', componentIds: ['aura.core.api'], traceId: '1123456789abcdef0123456789abcdef' },
  ],
  nextCursor: null,
  latestObservationId: 'obs-2',
  snapshotAt: observedAt,
};

const available = <T,>(value: T) => ({ availability: 'available' as const, value });
const side = (role: 'left' | 'right', runId: string, outcome: 'succeeded' | 'failed', suffix: 'a' | 'b', durationMs: number) => ({
  runId, role, evidence: 'available', status: outcome, outcome, startedAt: observedAt, finishedAt: observedAt, durationMs,
  traceId: role === 'left' ? '0123456789abcdef0123456789abcdef' : '1123456789abcdef0123456789abcdef',
  modelId: available(role === 'left' ? 'qwen3:8b' : 'llama3.2:latest'), modelVersion: available(role === 'left' ? 'v1' : 'v2'),
  deploymentId: available(`deploy-${suffix}`), gitCommit: available(role === 'left' ? 'abcdef1' : 'abcdef2'),
  imageVersion: available(`image-${suffix}`), configurationVersion: available(`config-${suffix}`), agentRevision: available(`agent-${suffix}`),
  promptBundleRevision: available(`bundle-${suffix}`), policyRevision: available('policy-a'),
  componentVersions: [{ componentId: 'aura.core.api', version: available(role === 'left' ? 'v1' : 'v2') }], partial: false,
});
const span = (spanId: string, version: string, durationMs: number, outcome: 'succeeded' | 'failed', partial: boolean) => ({
  spanId, parentSpanId: null, componentId: 'aura.core.api', componentVersion: version, operation: 'request', startedAt: observedAt, durationMs, outcome, partial,
});

const readyResult = {
  snapshotAt: observedAt,
  left: side('left', leftRunId, 'succeeded', 'a', 1000),
  right: side('right', rightRunId, 'failed', 'b', 1200),
  markerCorrelations: [
    { marker: 'model_id', state: 'changed', left: available('qwen3:8b'), right: available('llama3.2:latest') },
    { marker: 'policy_revision', state: 'equal', left: available('policy-a'), right: available('policy-a') },
  ],
  components: [{
    componentId: 'aura.core.api', operation: 'request', alignment: 'matched',
    left: { componentVersion: available('v1'), durationMs: 100, outcome: 'succeeded', spanCount: 8, partial: false },
    right: { componentVersion: available('v2'), durationMs: 120, outcome: 'failed', spanCount: 8, partial: false },
    measurements: [{ name: 'duration_ms', unit: 'milliseconds', state: 'changed', left: available(100), right: available(120), absoluteDelta: 20 }],
  }],
  trace: {
    leftTraceId: '0123456789abcdef0123456789abcdef', rightTraceId: '1123456789abcdef0123456789abcdef',
    leftEvidence: 'available', rightEvidence: 'available', leftIntegrity: ['complete'], rightIntegrity: ['retained_partial', 'missing_parent'],
    alignedSpans: [{
      alignmentKey: 'aura.core.api:request:root', alignment: 'matched',
      left: span('aaaaaaaaaaaaaaaa', 'v1', 100, 'succeeded', false), right: span('bbbbbbbbbbbbbbbb', 'v2', 120, 'failed', true),
      leftIntegrity: ['complete'], rightIntegrity: ['retained_partial', 'missing_parent'],
    }],
    partial: true,
  },
  freshness: { latestObservedAt: observedAt, lagMs: 40, state: 'fresh' },
  partial: false, partialReasons: [], unavailableMarkerCount: 0,
  scan: { scannedRows: 2, scanLimit: 1000000, executionMs: 4, executionLimitMs: 5000 },
  limits: { runCount: 2, maximumObservationsPerRun: 10000, maximumSpansPerRun: 5000, maximumMeasurements: 2000, maximumScannedRows: 1000000, executionTimeoutMs: 5000 },
  capturePolicy: 'metadata_only',
} as unknown as RunComparison;
const partialResult = { ...readyResult, partial: true, partialReasons: ['missing_parent'], unavailableMarkerCount: 1 } as unknown as RunComparison;

const snapshot = (items: RunPage | null): ObservatorySnapshot => ({
  overview: null, runs: items, components: null, deployments: null, state: items?.items.length ? 'ready' : 'empty',
  lastUpdatedAt: observedAt, lastEventId: 'obs-2', error: null, partial: false, resourceErrors: [],
});

const idle: ObservatoryComparison = { leftRunId: null, rightRunId: null, result: null, state: 'idle', error: null, updatedAt: null };

function fixtureStore(
  state: ObservatoryComparisonState = 'idle',
  result: RunComparison | null = null,
  options: { runs?: RunPage | null; runsState?: ObservatoryResourceState } = {},
): ObservatoryStore {
  const picked = state !== 'idle';
  const comparison = signal<ObservatoryComparison>(
    picked
      ? { leftRunId, rightRunId, result, state, error: state === 'error' ? 'Comparison service is unavailable.' : null, updatedAt: result ? observedAt : null }
      : idle,
  );
  return {
    snapshot: signal(snapshot(options.runs === undefined ? runs : options.runs)),
    comparison,
    resourceState: () => options.runsState ?? 'ready',
    load: async () => undefined,
    compareRuns: async (left: string, right: string) => {
      comparison.set({ leftRunId: left, rightRunId: right, result: readyResult, state: 'ready', error: null, updatedAt: observedAt });
    },
    resetComparison: () => comparison.set(idle),
    activateComparisonView: () => undefined,
    deactivateComparisonView: () => undefined,
  } as unknown as ObservatoryStore;
}

const withStore = (store: ObservatoryStore) =>
  applicationConfig({ providers: [provideRouter([], withDisabledInitialNavigation()), { provide: ObservatoryStore, useValue: store }] });

const meta: Meta<ObsComparePageComponent> = {
  title: 'Observatory/Run comparison',
  component: ObsComparePageComponent,
  parameters: { a11y: { test: 'error' } },
  decorators: [componentWrapperDecorator((story) => `<div style="display:block;max-width:1200px;padding:24px;background:var(--canvas)">${story}</div>`)],
};
export default meta;
type Story = StoryObj<ObsComparePageComponent>;

export const Selection: Story = { name: 'Keyboard-operable selection', decorators: [withStore(fixtureStore())] };
export const FromLink: Story = {
  name: 'Opened from a link (?left=&right=) compares at once',
  args: { left: leftRunId, right: rightRunId },
  decorators: [withStore(fixtureStore())],
};
export const ReadyDense: Story = {
  name: 'Ready comparison (dark surface)',
  decorators: [
    componentWrapperDecorator(
      (story) => `<div data-theme="dark" style="display:block;max-width:1200px;padding:24px;${observatoryDarkTokens}background:var(--canvas);color:var(--text);color-scheme:dark">${story}</div>`,
    ),
    withStore(fixtureStore('ready', readyResult)),
  ],
};
export const Partial: Story = { name: 'Partial aligned evidence', decorators: [withStore(fixtureStore('partial', partialResult))] };
export const Disconnected: Story = { name: 'Live updates off, last comparison kept', decorators: [withStore(fixtureStore('disconnected', readyResult))] };
export const StaleRuns: Story = { name: 'Run list could not refresh', decorators: [withStore(fixtureStore('idle', null, { runsState: 'stale' }))] };
export const NoRuns: Story = { name: 'No runs to compare yet', decorators: [withStore(fixtureStore('idle', null, { runs: { ...runs, items: [] }, runsState: 'empty' }))] };
export const ServiceUnavailable: Story = { name: 'Service unavailable', decorators: [withStore(fixtureStore('error'))] };
