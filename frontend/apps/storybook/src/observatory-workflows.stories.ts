import { provideRouter, withComponentInputBinding } from '@angular/router';
import { applicationConfig, componentWrapperDecorator } from '@storybook/angular';
import type { Decorator, Meta, StoryObj } from '@storybook/angular';
import { ObsAutomationsPageComponent, OBSERVATORY_GATEWAY, type ObservatoryGatewayPort } from '@aura/observatory';
import type { WorkflowMonitoringSnapshot } from '@aura/observatory-api-client';

/**
 * More › Automations (successor of the old Workflow monitoring dashboard). The page provides its
 * own WorkflowMonitoringStore, so the stories fake the Observatory gateway underneath it: the real
 * store parses the fixture exactly as it parses a live response.
 */

const runId = '6f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a01';
const summary = (p50: number | null, p95: number | null, maximum: number | null, sampleCount: number) => ({
  sampleCount,
  minimum: p50,
  maximum,
  average: p50,
  p50,
  p90: p95,
  p95,
  p99: maximum,
  ratePerInterval: null,
  rateIntervalSeconds: null,
});

const snapshot = {
  snapshotAt: '2026-11-26T10:01:58.000Z',
  window: { from: '2026-11-25T10:00:00.000Z', to: '2026-11-26T10:00:00.000Z', bucket: 'six_hours', bucketSeconds: 21_600 },
  lifecycleCounts: [
    { metric: 'workflow_transition_outcome', operation: 'workflow.transition', outcome: 'succeeded', count: 1_190, partial: false },
    { metric: 'workflow_transition_outcome', operation: 'workflow.transition', outcome: 'failed', count: 9, partial: false },
    { metric: 'workflow_command_outcome', operation: 'workflow.command', outcome: 'failed', count: 2, partial: false },
    { metric: 'workflow_repository_outcome', operation: 'workflow.repository', outcome: 'succeeded', count: 1_268, partial: false },
  ],
  latencySummaries: [
    { metric: 'workflow_agent_run_step_duration_ms', unit: 'milliseconds', summary: summary(4_200, 11_800, 31_000, 412), availability: 'available', partial: false },
    { metric: 'workflow_transition_duration_ms', unit: 'milliseconds', summary: summary(38, 140, 900, 1_199), availability: 'available', partial: false },
    { metric: 'workflow_wait_lag_ms', unit: 'milliseconds', summary: summary(600, 2_400, 9_100, 88), availability: 'available', partial: false },
    { metric: 'workflow_settlement_duration_ms', unit: 'milliseconds', summary: summary(null, null, null, 0), availability: 'no_data', partial: false },
  ],
  series: [
    {
      metric: 'workflow_agent_run_step_duration_ms',
      unit: 'milliseconds',
      summary: summary(4_200, 11_800, 31_000, 412),
      points: [
        { startAt: '2026-11-25T10:00:00.000Z', endAt: '2026-11-25T16:00:00.000Z', value: 4_000, sampleCount: 20, availability: 'available', partial: false },
        { startAt: '2026-11-25T16:00:00.000Z', endAt: '2026-11-25T22:00:00.000Z', value: null, sampleCount: 0, availability: 'no_data', partial: false },
        { startAt: '2026-11-25T22:00:00.000Z', endAt: '2026-11-26T04:00:00.000Z', value: 5_100, sampleCount: 31, availability: 'available', partial: false },
      ],
      availability: 'available',
      partial: false,
    },
  ],
  failureBreakdowns: [
    { component: 'aura.automation.workflow_state', operation: 'persist', outcome: 'failed', errorClass: 'database', count: 5, partial: false },
    { component: 'aura.automation.workflow_step.agent_run', operation: 'execute', outcome: 'failed', errorClass: 'timeout', count: 7, partial: false },
    { component: 'aura.automation.workflow_step.wait_until', operation: 'resume', outcome: 'failed', errorClass: 'validation', count: 2, partial: false },
  ],
  recentCorrelations: [
    {
      metric: 'workflow_agent_run_step_duration_ms',
      runId,
      traceId: '0123456789abcdef0123456789abcdef',
      observedAt: '2026-11-26T09:12:00.000Z',
      component: 'aura.automation.workflow_step.agent_run',
      operation: 'execute',
      outcome: 'failed',
      errorClass: 'timeout',
    },
  ],
  freshness: { latestObservedAt: '2026-11-26T10:01:40.000Z', lagMs: 18_000, state: 'fresh' },
  partial: false,
  partialReasons: [],
  unavailableSignals: [],
  limits: {
    defaultWindowHours: 24,
    maximumWindowDays: 31,
    maximumScannedRows: 1000000,
    scannedRows: 18_400,
    maximumSeries: 12,
    returnedSeries: 1,
    maximumPointsPerSeries: 200,
    returnedPoints: 3,
    maximumFailureBreakdowns: 50,
    returnedFailureBreakdowns: 3,
    maximumRecentCorrelations: 25,
    returnedRecentCorrelations: 1,
    executionLimitMs: 5000,
    executionMs: 4,
    truncatedByExecutionLimit: false,
    truncatedByStorageLimit: false,
  },
  capturePolicy: 'metadata_only',
} as WorkflowMonitoringSnapshot;

const partialAndStale = {
  ...snapshot,
  partial: true,
  partialReasons: ['late_data', 'point_limit'],
  freshness: { ...snapshot.freshness, state: 'stale', lagMs: 3_600_000 },
} as WorkflowMonitoringSnapshot;

const emptySnapshot = {
  ...snapshot,
  lifecycleCounts: [],
  latencySummaries: [],
  series: [],
  failureBreakdowns: [],
  recentCorrelations: [],
  limits: { ...snapshot.limits, returnedSeries: 0, returnedPoints: 0, returnedFailureBreakdowns: 0, returnedRecentCorrelations: 0 },
} as WorkflowMonitoringSnapshot;

type Respond = () => Promise<unknown>;
const never: Respond = () => new Promise<never>(() => undefined);
const noop = (): void => undefined;

/** A signed-in gateway whose `getWorkflowMonitoring` answers with `respond()`. */
function gateway(respond: Respond): ObservatoryGatewayPort {
  return {
    execute: (() => respond()) as unknown as ObservatoryGatewayPort['execute'],
    ensureSession: async () => undefined,
    logout: async () => 'already_absent',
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

const withGateway = (respond: Respond) =>
  applicationConfig({
    providers: [provideRouter([], withComponentInputBinding()), { provide: OBSERVATORY_GATEWAY, useValue: gateway(respond) }],
  });

const theme = (mode: 'light' | 'dark'): Decorator => (story) => {
  document.documentElement.dataset['theme'] = mode;
  return story();
};

const meta: Meta<ObsAutomationsPageComponent> = {
  title: 'Observatory/Automations',
  component: ObsAutomationsPageComponent,
  parameters: { a11y: { test: 'error' }, layout: 'fullscreen' },
  decorators: [
    theme('light'),
    componentWrapperDecorator((story) => `<div style="display:block;padding:24px;background:var(--canvas);color:var(--text)">${story}</div>`),
  ],
};
export default meta;
type Story = StoryObj<ObsAutomationsPageComponent>;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const assertAutomationsStory = async ({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> => {
  await settle();
  const heading = canvasElement.querySelector('h1');
  if (!heading?.textContent?.includes('Automations')) throw new Error('Automations stories must render the page heading.');
  if (!canvasElement.querySelector('button')) throw new Error('Automations stories must expose keyboard-operable controls (the period chips).');
};

export const Healthy: Story = {
  name: 'Healthy workflow runs',
  decorators: [withGateway(async () => snapshot)],
  play: assertAutomationsStory,
};

export const PartialAndStale: Story = {
  name: 'Partial numbers from a source that is behind',
  decorators: [withGateway(async () => partialAndStale)],
  play: assertAutomationsStory,
};

export const Loading: Story = {
  name: 'Loading',
  decorators: [withGateway(never)],
  play: assertAutomationsStory,
};

export const Empty: Story = {
  name: 'No workflow runs in this period',
  decorators: [withGateway(async () => emptySnapshot)],
  play: assertAutomationsStory,
};

export const Unavailable: Story = {
  name: 'Data service not answering',
  decorators: [withGateway(async () => { throw new Error('503 Observatory unavailable'); })],
  play: assertAutomationsStory,
};

export const Dark: Story = {
  name: 'Healthy workflow runs · dark theme',
  decorators: [theme('dark'), withGateway(async () => snapshot)],
  play: assertAutomationsStory,
};
