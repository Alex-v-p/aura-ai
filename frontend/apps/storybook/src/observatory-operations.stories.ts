import { computed, signal } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { applicationConfig, componentWrapperDecorator, moduleMetadata } from '@storybook/angular';
import type { Decorator, Meta, StoryObj } from '@storybook/angular';
import {
  OBSERVATORY_GATEWAY,
  ObsAlertsHubPageComponent,
  ObsAlertsTabComponent,
  ObsDashboardPageComponent,
  ObsIncidentsTabComponent,
  OperationsWorkspaceStore,
  type DashboardExecution,
  type ObservatoryGatewayPort,
  type OperationsWorkspaceData,
  type OperationsWorkspaceState,
} from '@aura/observatory';
import type {
  AlertInstance,
  AlertRule,
  ComponentHealth,
  EvaluationRegressionPage,
  Incident,
  OperationalAnalyticsSnapshot,
  RunComparison,
  RunPage,
} from '@aura/observatory-api-client';

/**
 * Alerts, incidents and dashboards (successor of the old Operations workspace). Dashboards and
 * quiet periods live in More › Alerts and dashboards; live alerts and incidents live in
 * Problems › Alerts and Problems › Incidents. OperationsWorkspaceStore is a root store, so the
 * stories replace it with a fixture that has the members these pages read.
 */

const observedAt = '2026-10-21T09:00:00.000Z';
const page = <T,>(items: ReadonlyArray<T>, partial = false) => ({ items, nextCursor: null, snapshotAt: observedAt, partial });

// ---------- Dashboard panel results (one per visualization the old workspace showed) ----------

const dashboardSnapshot = {
  snapshotAt: observedAt,
  percentileMethod: 'clickhouse_quantile_exact',
  capturePolicy: 'metadata_only',
  query: { metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p95', focus: 'all', from: '2026-10-21T08:00:00.000Z', to: observedAt, bucket: 'auto', bucketSeconds: 3600, groupBy: 'component', filters: {}, seriesLimit: 12, pointLimit: 200 },
  series: [
    {
      seriesKey: 'aura.observatory.operations',
      facets: {},
      summary: { sampleCount: 4, minimum: 120, maximum: 480, average: 280, p50: 280, p90: 450, p95: 470, p99: 480, ratePerInterval: null, rateIntervalSeconds: null },
      points: [
        { startAt: '2026-10-21T08:00:00.000Z', endAt: '2026-10-21T08:30:00.000Z', value: 420, sampleCount: 2, availability: 'available', partial: false },
        { startAt: '2026-10-21T08:30:00.000Z', endAt: observedAt, value: 470, sampleCount: 2, availability: 'available', partial: false },
      ],
      availability: 'available',
      partial: false,
    },
  ],
  breakdowns: [{ groupBy: 'component', value: 'aura.observatory.operations', count: 4, partial: false }],
  freshness: { latestObservedAt: observedAt, lagMs: 0, state: 'fresh' },
  partial: false,
  partialReasons: [],
  unavailableSignals: [],
  scan: { scannedRows: 4, scanLimit: 1000000, executionMs: 12, executionLimitMs: 5000 },
} as unknown as OperationalAnalyticsSnapshot;
const runPageFixture = {
  items: [{ runId: 'run-1', status: 'succeeded', startedAt: '2026-10-21T08:30:00.000Z', finishedAt: observedAt, durationMs: 470, model: 'local-model', deploymentId: 'deploy-1', componentIds: ['aura.chat'], traceId: 'trace-1' }],
  nextCursor: null,
  snapshotAt: observedAt,
  latestObservationId: 'obs-1',
} as unknown as RunPage;
const comparisonFixture = {
  snapshotAt: observedAt,
  left: { role: 'left', runId: 'run-1', evidence: 'available', status: 'succeeded', outcome: 'succeeded', durationMs: 420, partial: false },
  right: { role: 'right', runId: 'run-2', evidence: 'available', status: 'succeeded', outcome: 'succeeded', durationMs: 470, partial: false },
  freshness: { latestObservedAt: observedAt, lagMs: 0, state: 'fresh' },
  partial: false,
} as unknown as RunComparison;
const regressionPageFixture = {
  items: [{ regressionId: 'regression-1', decision: 'unchanged', evidenceState: 'complete', createdAt: observedAt, capturePolicy: 'metadata_only' }],
  nextCursor: null,
  snapshotAt: observedAt,
  partial: false,
} as unknown as EvaluationRegressionPage;
const healthSummary = { sampleCount: 4, latencyP50Ms: 280, latencyP95Ms: 470, errorRate: 0, outcomes: { succeeded: 4, failed: 0, cancelled: 0, unknown: 0 } };
const healthFixture = {
  componentId: 'aura.chat',
  summary: healthSummary,
  points: [{ startAt: '2026-10-21T08:30:00.000Z', endAt: observedAt, summary: healthSummary }],
} as unknown as ComponentHealth;

const fresh = { state: 'fresh', measuredAt: observedAt, lagMs: 0 } as const;
const ready = (kind: DashboardExecution['kind'], result: DashboardExecution['result'], snapshot: OperationalAnalyticsSnapshot | null = null): DashboardExecution => ({
  state: 'ready', kind, snapshot, result, freshness: fresh, snapshotAt: observedAt, nextCursor: null, error: null,
});
/** Keys follow dashboardExecutionKey: `queryId:queryVersion:panelId:visualization`. */
const dashboardExecutions: Record<string, DashboardExecution> = {
  'query-1:1.0.0:panel-line:line': ready('analytics', null, dashboardSnapshot),
  'query-run:1.0.0:panel-table:table': ready('run_search', { kind: 'run_search', value: runPageFixture } as DashboardExecution['result']),
  'query-trace:1.0.0:panel-trace:trace': ready('trace_search', { kind: 'trace_search', value: runPageFixture } as DashboardExecution['result']),
  'query-comparison:1.0.0:panel-comparison:comparison': ready('run_comparison', { kind: 'run_comparison', value: comparisonFixture } as DashboardExecution['result']),
  'query-regression:1.0.0:panel-regression:regression': ready('regression_search', { kind: 'regression_search', value: regressionPageFixture } as DashboardExecution['result']),
  'query-health:1.0.0:panel-health:table': ready('component_health', { kind: 'component_health', value: healthFixture } as DashboardExecution['result']),
  'query-1:1.0.0:panel-incompatible:comparison': {
    state: 'incompatible', kind: 'analytics', snapshot: dashboardSnapshot, result: null, freshness: fresh, snapshotAt: observedAt, nextCursor: null,
    error: 'Visualization "comparison" is incompatible with the analytics saved query.',
  },
};

// ---------- Workspace lists ----------

const rule = {
  ruleId: 'rule-slow-answers',
  ruleVersion: '1',
  name: 'Slow answers in the last hour',
  severity: 'warning',
  condition: {} as AlertRule['condition'],
  cadence: 'five_minutes',
  state: 'enabled',
  createdAt: '2026-10-01T08:00:00.000Z',
  updatedAt: '2026-10-01T08:00:00.000Z',
} as AlertRule;
const alert = (overrides: Partial<AlertInstance> = {}): AlertInstance => ({
  instanceId: 'alert-1',
  instanceVersion: '3',
  rule: { resourceType: 'alert_rule', resourceId: 'rule-slow-answers', resourceVersion: '1' },
  groupingId: 'a1b2c3d4e5f60718',
  groupingFacets: [],
  severity: 'warning',
  state: 'firing',
  evidenceState: 'complete',
  observedValue: 4800,
  unit: 'milliseconds',
  sampleSize: 12,
  evidence: [],
  firstObservedAt: '2026-10-21T08:10:00.000Z',
  lastObservedAt: '2026-10-21T08:55:00.000Z',
  occurrenceCount: 4,
  suppressed: false,
  acknowledged: false,
  ...overrides,
} as AlertInstance);
const incident = {
  incidentId: 'incident-1',
  incidentVersion: '2',
  title: 'Elevated latency',
  state: 'investigating',
  severity: 'warning',
  impact: 'degraded',
  relatedAlerts: [{ resourceType: 'alert_instance', resourceId: 'alert-1', resourceVersion: '3' }],
  evidence: [],
  resolutionNote: null,
  createdAt: observedAt,
  updatedAt: observedAt,
} as Incident;

const panels = [
  { panelId: 'panel-line', title: 'Latency trend', query: { queryId: 'query-1', queryVersion: '1.0.0' }, visualization: 'line', size: 'large', position: 0 },
  { panelId: 'panel-table', title: 'Run results', query: { queryId: 'query-run', queryVersion: '1.0.0' }, visualization: 'table', size: 'medium', position: 1 },
  { panelId: 'panel-trace', title: 'Trace results', query: { queryId: 'query-trace', queryVersion: '1.0.0' }, visualization: 'trace', size: 'medium', position: 2 },
  { panelId: 'panel-comparison', title: 'Run comparison', query: { queryId: 'query-comparison', queryVersion: '1.0.0' }, visualization: 'comparison', size: 'medium', position: 3 },
  { panelId: 'panel-regression', title: 'Regression decisions', query: { queryId: 'query-regression', queryVersion: '1.0.0' }, visualization: 'regression', size: 'medium', position: 4 },
  { panelId: 'panel-health', title: 'Component health', query: { queryId: 'query-health', queryVersion: '1.0.0' }, visualization: 'table', size: 'medium', position: 5 },
  { panelId: 'panel-incompatible', title: 'Incompatible analytics panel', query: { queryId: 'query-1', queryVersion: '1.0.0' }, visualization: 'comparison', size: 'medium', position: 6 },
];
const queries = [
  { queryId: 'query-1', queryVersion: '1.0.0', name: 'Latency by component', definition: { kind: 'analytics', metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p95', window: 'twenty_four_hours', bucket: 'auto', groupBy: 'component', focus: 'all', facets: [], seriesLimit: 12, pointLimit: 200 }, createdAt: observedAt },
  { queryId: 'query-run', queryVersion: '1.0.0', name: 'Recent runs', definition: { kind: 'run_search', window: 'twenty_four_hours', statuses: [], components: [], deployments: [], models: [], pageSize: 50 }, createdAt: observedAt },
  { queryId: 'query-trace', queryVersion: '1.0.0', name: 'Trace candidates', definition: { kind: 'trace_search', window: 'twenty_four_hours', components: [], outcomes: [], pageSize: 50 }, createdAt: observedAt },
  { queryId: 'query-comparison', queryVersion: '1.0.0', name: 'Compare runs', definition: { kind: 'run_comparison', baselineRunId: 'run-1', candidateRunId: 'run-2' }, createdAt: observedAt },
  { queryId: 'query-regression', queryVersion: '1.0.0', name: 'Regression decisions', definition: { kind: 'regression_search', window: 'seven_days', outcomes: [], experimentReferences: [], pageSize: 50 }, createdAt: observedAt },
  { queryId: 'query-health', queryVersion: '1.0.0', name: 'Component health', definition: { kind: 'component_health', componentId: 'aura.chat', componentVersion: '1.0.0', window: 'twenty_four_hours', pointLimit: 50 }, createdAt: observedAt },
];

const data = (withRows = true): OperationsWorkspaceData => ({
  presets: page(withRows ? [{ presetId: 'system-overview', presetVersion: '1.0.0', kind: 'system', name: 'System overview', panels: [], immutable: true }] : []),
  dashboards: page(withRows ? [{ dashboardId: 'dashboard-1', dashboardVersion: '1.0.0', name: 'Owner operations', description: 'Bounded metadata', panels, createdAt: observedAt }] : []),
  queries: page(withRows ? queries : []),
  rules: page([rule]),
  instances: page(withRows ? [alert(), alert({ instanceId: 'alert-2', groupingId: 'f0e1d2c3b4a59687', suppressed: true, acknowledged: true })] : []),
  suppressions: page([]),
  incidents: page(withRows ? [incident] : []),
  annotations: page([]),
} as unknown as OperationsWorkspaceData);

const nothingLoaded: OperationsWorkspaceData = {
  presets: null, dashboards: null, queries: null, rules: null, instances: null, suppressions: null, incidents: null, annotations: null,
};

type StoreOptions = {
  readonly state?: OperationsWorkspaceState;
  readonly data?: OperationsWorkspaceData;
  readonly error?: string | null;
  readonly unavailableScopes?: ReadonlyArray<string>;
  readonly rejectedScopes?: ReadonlyArray<string>;
};

/** The members the Alerts, Incidents and dashboard pages read; actions resolve without effect. */
function fakeStore(options: StoreOptions = {}): OperationsWorkspaceStore {
  const value = signal<OperationsWorkspaceData>(options.data ?? data());
  const done = async () => undefined;
  return {
    state: signal<OperationsWorkspaceState>(options.state ?? 'ready'),
    data: value,
    error: signal<string | null>(options.error ?? null),
    notice: signal<string | null>(null),
    busyAction: signal<string | null>(null),
    lastUpdatedAt: signal<string | null>(observedAt),
    lastFetchedAt: signal<string | null>(observedAt),
    rejectedScopes: signal<ReadonlyArray<string>>(options.rejectedScopes ?? []),
    unavailableScopes: signal<ReadonlyArray<string>>(options.unavailableScopes ?? []),
    dashboardExecutions: signal<Record<string, DashboardExecution>>(dashboardExecutions),
    liveHolds: signal(0),
    alertCount: computed(() => value().instances?.items.filter((item) => item.state === 'firing' && !item.suppressed).length ?? 0),
    openIncidentCount: computed(() => value().incidents?.items.filter((item) => item.state !== 'closed' && item.state !== 'resolved').length ?? 0),
    retainLive: () => undefined,
    releaseLive: () => undefined,
    load: done,
    refresh: () => undefined,
    disconnect: () => undefined,
    createDashboard: done,
    executeDashboardQuery: done,
    acknowledge: done,
    suppress: done,
    clearSuppression: done,
    createIncident: done,
    transitionIncident: done,
    createAnnotation: done,
    deleteAnnotation: done,
  } as unknown as OperationsWorkspaceStore;
}

const noop = (): void => undefined;
/** ObservatoryStore (root) needs a gateway; nothing on these pages calls it. */
const inertGateway: ObservatoryGatewayPort = {
  execute: (async () => ({})) as unknown as ObservatoryGatewayPort['execute'],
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

const providers = (store: OperationsWorkspaceStore) =>
  applicationConfig({
    providers: [
      provideRouter([], withComponentInputBinding()),
      { provide: OperationsWorkspaceStore, useValue: store },
      { provide: OBSERVATORY_GATEWAY, useValue: inertGateway },
    ],
  });

const theme = (mode: 'light' | 'dark'): Decorator => (story) => {
  document.documentElement.dataset['theme'] = mode;
  return story();
};

const meta: Meta = {
  title: 'Observatory/Alerts and dashboards',
  parameters: { a11y: { test: 'error' }, layout: 'fullscreen' },
  decorators: [
    theme('light'),
    moduleMetadata({ imports: [ObsAlertsHubPageComponent, ObsDashboardPageComponent, ObsAlertsTabComponent, ObsIncidentsTabComponent] }),
    componentWrapperDecorator((story) => `<div style="display:block;padding:24px;background:var(--canvas);color:var(--text)">${story}</div>`),
  ],
};
export default meta;
type Story = StoryObj;

const hub = () => ({ template: '<obs-alerts-hub-page />' });
const dashboard = () => ({ template: '<obs-dashboard-page dashboardId="dashboard-1" />' });
const alertsTab = () => ({ template: '<obs-alerts-tab />' });
const incidentsTab = () => ({ template: '<obs-incidents-tab />' });

const waitFor = async (check: () => boolean, message: string): Promise<void> => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(message);
};

const assertDashboardFits = async ({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> => {
  await waitFor(() => Boolean(canvasElement.querySelector('obs-dashboard-panel')), 'The dashboard must render its panels.');
  if (!canvasElement.textContent?.includes("This panel can't be shown")) throw new Error('The incompatible panel must explain itself.');
  const root = canvasElement.ownerDocument.documentElement;
  if (root.scrollWidth > root.clientWidth) throw new Error('The dashboard must not scroll the page sideways; tables scroll inside their own box.');
  const region = canvasElement.querySelector<HTMLElement>('aura-table-box [role="region"]');
  if (!region || region.tabIndex !== 0 || !region.getAttribute('aria-label')) throw new Error('Panel tables must sit in a named, keyboard-scrollable region.');
};

export const Ready: Story = {
  name: 'Dashboard · every panel kind, one incompatible',
  decorators: [providers(fakeStore())],
  render: dashboard,
  play: assertDashboardFits,
};

export const HubReady: Story = {
  name: 'Alerts and dashboards hub · ready',
  decorators: [providers(fakeStore())],
  render: hub,
};

export const Loading: Story = {
  name: 'Hub · loading',
  decorators: [providers(fakeStore({ state: 'loading', data: nothingLoaded }))],
  render: hub,
};

export const Partial: Story = {
  name: 'Hub · some lists could not load',
  decorators: [providers(fakeStore({ state: 'partial', data: { ...data(), suppressions: null, annotations: null }, unavailableScopes: ['suppressions', 'annotations'] }))],
  render: hub,
};

export const Rejected: Story = {
  name: 'Alerts · part of the list was rejected',
  decorators: [providers(fakeStore({ state: 'rejected', rejectedScopes: ['alert instances'], error: 'The alert view was rejected by bounded validation.' }))],
  render: alertsTab,
};

export const Unavailable: Story = {
  name: 'Hub · service unavailable, nothing loaded',
  decorators: [providers(fakeStore({ state: 'unavailable', data: nothingLoaded, error: 'The operation service is unavailable.' }))],
  render: hub,
};

export const Disconnected: Story = {
  name: 'Hub · live updates stopped, earlier data kept',
  decorators: [providers(fakeStore({ state: 'disconnected', error: 'Live operation updates are disconnected.' }))],
  render: hub,
};

export const AlertsFiring: Story = {
  name: 'Alerts · one firing, one paused and acknowledged',
  decorators: [providers(fakeStore())],
  render: alertsTab,
};

export const Empty: Story = {
  name: 'Alerts · quiet, nothing open',
  decorators: [providers(fakeStore({ data: data(false) }))],
  render: alertsTab,
};

export const Incidents: Story = {
  name: 'Incidents · one being investigated',
  decorators: [providers(fakeStore())],
  render: incidentsTab,
};

export const Dark: Story = {
  name: 'Dashboard · dark theme',
  decorators: [theme('dark'), providers(fakeStore())],
  render: dashboard,
  play: assertDashboardFits,
};

export const ConfirmationOpen: Story = {
  name: 'Alerts · Pause confirmation open',
  decorators: [providers(fakeStore())],
  render: alertsTab,
  play: async ({ canvasElement }) => {
    await waitFor(() => Boolean(canvasElement.querySelector('button[aria-label="Pause Slow answers in the last hour"]')), 'A firing alert must offer Pause.');
    canvasElement.querySelector<HTMLButtonElement>('button[aria-label="Pause Slow answers in the last hour"]')?.click();
    await waitFor(() => Boolean(canvasElement.ownerDocument.querySelector('dialog[open]')), 'Pause must open its confirmation dialog.');
  },
};
