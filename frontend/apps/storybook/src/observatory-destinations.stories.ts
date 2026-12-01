import { applicationConfig, componentWrapperDecorator } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { signal, type Provider } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import {
  DEFAULT_ANALYTICS_FILTERS,
  OBSERVATORY_GATEWAY,
  ObsAllRunsPageComponent,
  ObsChartsPageComponent,
  ObsPartDetailPageComponent,
  ObsPartsPageComponent,
  ObservatoryStore,
  OperationsWorkspaceStore,
  type AnalyticsFilters,
  type AnalyticsResource,
  type AnalyticsViewState,
  type ComponentCatalogueSelection,
  type ObservatoryGatewayPort,
  type ObservatoryResourceState,
  type ObservatorySnapshot,
  type ObservatoryViewState,
  type RunFilters,
} from '@aura/observatory';
import type {
  AnalyticsMetricCatalogue,
  ComponentCollection,
  ComponentDefinition,
  ComponentDependencyTopology,
  ComponentHealth,
  ComponentSummary,
  HealthSummary,
  OperationalAnalyticsSnapshot,
  RunPage,
  RunSummary,
} from '@aura/observatory-api-client';

/**
 * State matrix for the pages that replaced the old Runs, Components and Analytics destinations:
 * Problems › All runs, More › Parts of Aura (+ one part) and More › Activity charts.
 * Each page reads the root ObservatoryStore, so the stories fake that store (as the page specs do).
 */

const observedAt = '2026-10-21T09:00:00.000Z';

const shell = componentWrapperDecorator(
  (story) => `<div style="display:block;max-width:1280px;padding:24px;background:var(--canvas)">${story}</div>`,
);

const providers = (store: ObservatoryStore, extra: ReadonlyArray<Provider> = []) =>
  applicationConfig({
    providers: [
      provideRouter([], withDisabledInitialNavigation()),
      { provide: OBSERVATORY_GATEWAY, useValue: inertGateway() },
      { provide: ObservatoryStore, useValue: store },
      ...extra,
    ],
  });

/** All runs only uses the gateway for "Load 50 more"; it never answers, so the button shows its busy state. */
function inertGateway(): ObservatoryGatewayPort {
  const noop = (): void => undefined;
  return {
    execute: (() => new Promise<never>(() => undefined)) as unknown as ObservatoryGatewayPort['execute'],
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

const baseSnapshot = (runs: RunPage | null, components: ComponentCollection | null = null, state: ObservatoryViewState = 'ready'): ObservatorySnapshot => ({
  overview: null,
  runs,
  components,
  deployments: null,
  state,
  lastUpdatedAt: observedAt,
  lastEventId: 'obs-storybook',
  error: null,
  partial: false,
  resourceErrors: [],
});

// ---------------------------------------------------------------- Problems › All runs

const PARTS_IN_RUNS = ['aura.chat.replies', 'aura.integrations.calendar_sync', 'aura.memory.extraction'];

/** `limited`: an older run where the model and trace were not recorded. */
const run = (index: number, limited = false): RunSummary => ({
  runId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  status: index % 3 === 0 ? 'failed' : 'succeeded',
  startedAt: new Date(Date.parse(observedAt) - index * 60_000).toISOString(),
  finishedAt: observedAt,
  durationMs: 420 + index * 30,
  model: limited ? null : 'qwen3:8b',
  deploymentId: 'deploy-storybook',
  componentIds: [PARTS_IN_RUNS[index % PARTS_IN_RUNS.length]],
  traceId: limited ? null : `${String(index).padStart(32, '0')}`,
});

const runsPage = (items: ReadonlyArray<RunSummary>, nextCursor: string | null = null): RunPage => ({
  items,
  nextCursor,
  latestObservationId: 'obs-storybook',
  snapshotAt: observedAt,
});

function runsStore(state: ObservatoryResourceState, items: ReadonlyArray<RunSummary> = [run(1), run(2, true), run(3)], options: { nextCursor?: string; view?: ObservatoryViewState } = {}): ObservatoryStore {
  const page = state === 'loading' || state === 'error' ? null : runsPage(items, options.nextCursor ?? null);
  return {
    snapshot: signal(baseSnapshot(page, null, options.view ?? 'ready')),
    filters: signal<RunFilters>({}),
    components: signal<ReadonlyArray<ComponentSummary>>([]),
    authState: signal('authenticated'),
    resourceState: (resource: string) => (resource === 'runs' ? state : 'ready'),
    setFilters: () => undefined,
    load: async () => undefined,
    requireSession: () => undefined,
    activateRunsView: () => undefined,
    deactivateRunsView: () => undefined,
  } as unknown as ObservatoryStore;
}

// ---------------------------------------------------------------- More › Parts of Aura

const health = (sampleCount: number, errorRate: number | null, latencyP95Ms: number | null = 3_100): HealthSummary => ({
  sampleCount,
  latencyP50Ms: latencyP95Ms === null ? null : 900,
  latencyP95Ms,
  errorRate,
  outcomes: { succeeded: sampleCount, failed: 0, cancelled: 0, unknown: 0 },
});

const part = (componentId: string, state: ComponentSummary['definitionState'], versions: string[], h: HealthSummary): ComponentSummary => ({
  componentId,
  versions,
  firstSeenAt: '2026-10-01T00:00:00.000Z',
  lastSeenAt: observedAt,
  health: h,
  definitionState: state,
  definitionVersions: state === 'declared' ? versions : undefined,
});

const PARTS: ReadonlyArray<ComponentSummary> = [
  part('aura.chat.replies', 'declared', ['5.0.2', '5.0.1'], health(1_904, 0.02, 4_800)),
  part('aura.integrations.calendar_sync', 'declared', ['1.4.0', '1.3.2'], health(318, 0.12)),
  part('aura.tools.web_reader', 'observed_only', ['0.9.4'], health(96, 0.14, 6_200)),
  part('aura.memory.extraction', 'declared', ['2.1.0'], health(0, null, null)),
];

const MANY_PARTS: ReadonlyArray<ComponentSummary> = Array.from({ length: 60 }, (_, index) =>
  part(`aura.component.part_${index + 1}`, index % 4 === 0 ? 'observed_only' : 'declared', ['1.0.0'], health(20 + index, index % 7 === 0 ? 0.2 : 0)),
);

const definition: ComponentDefinition = {
  componentId: 'aura.integrations.calendar_sync',
  componentVersion: '1.4.0',
  owner: 'integrations',
  category: 'connector',
  inputSchemaId: 'calendar.sync.request.v2',
  outputSchemaId: 'calendar.sync.result.v2',
  measurements: ['calendar_sync_duration_ms', 'calendar_sync_outcome'],
  evaluators: [],
  dependencies: [],
};

function topology(): ComponentDependencyTopology {
  const node = (dependencyId: string, componentVersion: string | null, h: HealthSummary | null, kind: 'component' | 'provider' = 'component') => ({
    dependencyId,
    kind,
    componentVersion,
    definitionState: 'declared' as const,
    deployedVersions: componentVersion ? [componentVersion] : [],
    availability: h ? ('observed' as const) : ('unobserved' as const),
    health: h,
    partialHealth: false,
  });
  return {
    rootComponentId: 'aura.integrations.calendar_sync',
    rootComponentVersion: '1.4.0',
    nodes: [
      node('aura.integrations.calendar_provider', '2.0.1', health(800, 0.01)),
      node('aura.settings.settings_store', '1.1.0', health(400, 0)),
      node('aura.briefings.briefing_builder', '1.2.1', null),
    ],
    edges: [
      { sourceId: 'aura.integrations.calendar_sync', sourceVersion: '1.4.0', targetId: 'aura.integrations.calendar_provider', targetVersion: '2.0.1', targetKind: 'component', resolution: 'resolved' },
      { sourceId: 'aura.integrations.calendar_sync', sourceVersion: '1.4.0', targetId: 'aura.settings.settings_store', targetVersion: '1.1.0', targetKind: 'component', resolution: 'resolved' },
      { sourceId: 'aura.briefings.briefing_builder', sourceVersion: '1.2.1', targetId: 'aura.integrations.calendar_sync', targetVersion: '1.4.0', targetKind: 'component', resolution: 'resolved' },
    ],
    directDependencyIds: ['aura.integrations.calendar_provider', 'aura.settings.settings_store'],
    reverseDependencyIds: ['aura.briefings.briefing_builder'],
    partial: false,
    snapshotAt: observedAt,
  };
}

const componentHealth = (): ComponentHealth => ({
  componentId: 'aura.integrations.calendar_sync',
  summary: health(318, 0.12),
  points: [13, 7, 16, 41, 17].map((count, index) => ({
    startAt: `2026-10-21T0${index}:00:00.000Z`,
    endAt: `2026-10-21T0${index}:59:59.000Z`,
    summary: { ...health(count, 0.1), outcomes: { succeeded: count - 1, failed: 1, cancelled: 0, unknown: 0 } },
  })),
});

function partsStore(state: ObservatoryResourceState, items: ReadonlyArray<ComponentSummary> = PARTS, detail: 'ready' | 'partial' = 'ready'): ObservatoryStore {
  const selectedComponent = signal<ComponentCatalogueSelection | null>(null);
  const componentHealthById = signal<Record<string, ComponentHealth>>({});
  const componentHealthErrors = signal<Record<string, string>>(detail === 'partial' ? { 'aura.integrations.calendar_sync': 'Component health is unavailable.' } : {});
  return {
    components: signal(state === 'loading' || state === 'error' ? [] : items),
    selectedComponent,
    componentHealthById,
    componentHealthErrors,
    resourceState: (resource: string) => (resource === 'components' ? state : 'ready'),
    isComponentHealthLoading: () => false,
    load: async () => undefined,
    closeComponent: () => selectedComponent.set(null),
    componentHealth: async (id: string) => {
      if (detail === 'partial') return null;
      const value = componentHealth();
      componentHealthById.update((current) => ({ ...current, [id]: value }));
      return value;
    },
    openComponent: async (componentId: string, componentVersion: string) => {
      selectedComponent.set(
        detail === 'partial'
          ? { componentId, componentVersion, definition, topology: null, state: 'partial', error: 'Some component details are unavailable: dependencies.' }
          : { componentId, componentVersion, definition, topology: topology(), state: 'ready', error: null },
      );
    },
  } as unknown as ObservatoryStore;
}

// ---------------------------------------------------------------- More › Activity charts

const catalogue = {
  snapshotAt: observedAt,
  capturePolicy: 'metadata_only',
  limits: { defaultWindowHours: 24, maximumWindowDays: 31, maximumPointsPerSeries: 200, maximumSeries: 12, maximumBreakdowns: 50, maximumScannedRows: 1000000, executionTimeoutMs: 5000 },
  items: [
    { metric: 'operation_duration_ms', unit: 'milliseconds', focusAreas: ['all'], supportedAggregations: ['p50', 'p95'], supportedGroupings: ['none', 'provider', 'component'], availability: 'available', unavailableSignals: [] },
    { metric: 'tool_execution_duration_ms', unit: 'milliseconds', focusAreas: ['tool'], supportedAggregations: ['p50'], supportedGroupings: ['none'], availability: 'available', unavailableSignals: [] },
  ],
} as unknown as AnalyticsMetricCatalogue;

const chartFilters: AnalyticsFilters = { ...DEFAULT_ANALYTICS_FILTERS, aggregation: 'p50', groupBy: 'provider' };

function analyticsSnapshot(seriesCount: number, partial = false): OperationalAnalyticsSnapshot {
  return {
    snapshotAt: observedAt,
    query: {
      metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p50', focus: 'all',
      from: '2026-10-14T09:00:00Z', to: '2026-10-21T09:00:00Z', bucket: 'six_hours', bucketSeconds: 21_600,
      groupBy: 'provider', filters: {}, seriesLimit: 12, pointLimit: 200,
    },
    percentileMethod: 'clickhouse_quantile_exact',
    series: Array.from({ length: seriesCount }, (_, index) => ({
      seriesKey: `provider-${index}`,
      facets: { provider: index === 0 ? 'ollama' : `service-${index}` },
      availability: 'available' as const,
      partial: partial && index === 1,
      summary: { sampleCount: 10, minimum: 400, maximum: 5900, average: 1300, p50: 1100 + index * 50, p90: null, p95: null, p99: null, ratePerInterval: null, rateIntervalSeconds: null },
      points: [0, 1, 2, 3].map((step) => ({
        startAt: `2026-10-2${step}T03:00:00Z`,
        endAt: `2026-10-2${step}T09:00:00Z`,
        value: 900 + step * 120 + index * 40,
        sampleCount: 10,
        availability: 'available' as const,
        partial: false,
      })),
    })),
    breakdowns: seriesCount
      ? [{ groupBy: 'outcome', value: 'succeeded', count: 1889, partial: false }, { groupBy: 'outcome', value: 'failed', count: 25, partial: false }]
      : [],
    freshness: { latestObservedAt: null, lagMs: null, state: 'fresh' },
    partial,
    partialReasons: partial ? ['series_limit'] : [],
    unavailableSignals: [],
    scan: { scannedRows: 1914, scanLimit: 1_000_000, executionMs: 42, executionLimitMs: 5000 },
    capturePolicy: 'metadata_only',
  };
}

function chartsStore(state: AnalyticsViewState, snapshot: OperationalAnalyticsSnapshot | null, error: string | null = null): ObservatoryStore {
  const analyticsFilters = signal<AnalyticsFilters>(chartFilters);
  const resource: AnalyticsResource = { catalogue: state === 'loading' ? null : catalogue, snapshot, state, error };
  return {
    analytics: signal(resource),
    analyticsFilters,
    activateAnalyticsView: () => undefined,
    deactivateAnalyticsView: () => undefined,
    refreshAnalytics: () => undefined,
    setAnalyticsFilters: (next: AnalyticsFilters) => analyticsFilters.set(next),
  } as unknown as ObservatoryStore;
}

/** "Save view" saves through OperationsWorkspaceStore; the story keeps it inert. */
const savedViewsStore = {
  state: signal('ready'),
  data: signal({ queries: { items: [], nextCursor: null, snapshotAt: observedAt, partial: false } }),
  lastFetchedAt: signal<string | null>(null),
  retainLive: () => undefined,
  releaseLive: () => undefined,
  refresh: () => undefined,
  createSavedQuery: async () => undefined,
} as unknown as OperationsWorkspaceStore;

const charts = (store: ObservatoryStore) => providers(store, [{ provide: OperationsWorkspaceStore, useValue: savedViewsStore }]);

// ---------------------------------------------------------------- Stories

const meta: Meta = { title: 'Observatory/Destination state matrix', decorators: [shell], parameters: { a11y: { test: 'error' } } };
export default meta;
type RunsStory = StoryObj<ObsAllRunsPageComponent> & { component?: typeof ObsAllRunsPageComponent };
type PartsStory = StoryObj<ObsPartsPageComponent> & { component?: typeof ObsPartsPageComponent };
type PartStory = StoryObj<ObsPartDetailPageComponent> & { component?: typeof ObsPartDetailPageComponent };
type ChartsStory = StoryObj<ObsChartsPageComponent> & { component?: typeof ObsChartsPageComponent };
const mobile = { viewport: { defaultViewport: 'mobile1' } };

export const RunsReadyLimitedProjection: RunsStory = {
  name: 'All runs · ready, some details not recorded',
  component: ObsAllRunsPageComponent,
  decorators: [providers(runsStore('ready'))],
};
export const RunsLoading: RunsStory = { name: 'All runs · loading', component: ObsAllRunsPageComponent, decorators: [providers(runsStore('loading'))] };
export const RunsEmpty: RunsStory = { name: 'All runs · empty', component: ObsAllRunsPageComponent, decorators: [providers(runsStore('empty', []))] };
export const RunsStale: RunsStory = { name: 'All runs · stale (last known rows)', component: ObsAllRunsPageComponent, decorators: [providers(runsStore('stale'))] };
export const RunsDisconnected: RunsStory = {
  name: 'All runs · live updates paused',
  component: ObsAllRunsPageComponent,
  decorators: [providers(runsStore('ready', undefined, { view: 'disconnected' }))],
};
export const RunsError: RunsStory = { name: 'All runs · error', component: ObsAllRunsPageComponent, decorators: [providers(runsStore('error', []))] };
export const RunsLargeBounded: RunsStory = {
  name: 'All runs · 50 rows with Load more',
  component: ObsAllRunsPageComponent,
  parameters: { viewport: { defaultViewport: 'desktop' } },
  decorators: [providers(runsStore('ready', Array.from({ length: 50 }, (_, index) => run(index + 1, index % 5 === 0)), { nextCursor: 'cursor-page-2' }))],
};
export const RunsNarrow: RunsStory = { name: 'All runs · narrow screen', component: ObsAllRunsPageComponent, parameters: mobile, decorators: [providers(runsStore('ready'))] };

export const ComponentsReady: PartsStory = { name: 'Parts of Aura · ready catalogue', component: ObsPartsPageComponent, decorators: [providers(partsStore('ready'))] };
export const ComponentsLargeBounded: PartsStory = {
  name: 'Parts of Aura · 60 parts, paged',
  component: ObsPartsPageComponent,
  decorators: [providers(partsStore('ready', MANY_PARTS))],
};
export const ComponentsSearch: PartsStory = {
  name: 'Parts of Aura · opened with a search',
  component: ObsPartsPageComponent,
  args: { search: 'calendar' },
  decorators: [providers(partsStore('ready'))],
};
export const ComponentsLoading: PartsStory = { name: 'Parts of Aura · loading', component: ObsPartsPageComponent, decorators: [providers(partsStore('loading'))] };
export const ComponentsEmpty: PartsStory = { name: 'Parts of Aura · empty', component: ObsPartsPageComponent, decorators: [providers(partsStore('empty', []))] };
export const ComponentsStale: PartsStory = { name: 'Parts of Aura · stale', component: ObsPartsPageComponent, decorators: [providers(partsStore('stale'))] };
export const ComponentsPartialError: PartsStory = { name: 'Parts of Aura · error', component: ObsPartsPageComponent, decorators: [providers(partsStore('error', []))] };
export const ComponentsNarrow: PartsStory = { name: 'Parts of Aura · narrow screen', component: ObsPartsPageComponent, parameters: mobile, decorators: [providers(partsStore('ready'))] };

export const PartDetailReady: PartStory = {
  name: 'One part · description, connections and outcomes',
  component: ObsPartDetailPageComponent,
  args: { componentId: 'aura.integrations.calendar_sync', componentVersion: '1.4.0' },
  decorators: [providers(partsStore('ready'))],
};
export const PartDetailPartial: PartStory = {
  name: 'One part · some details missing',
  component: ObsPartDetailPageComponent,
  args: { componentId: 'aura.integrations.calendar_sync', componentVersion: '1.4.0' },
  decorators: [providers(partsStore('ready', PARTS, 'partial'))],
};

export const AnalyticsReady: ChartsStory = { name: 'Activity charts · ready', component: ObsChartsPageComponent, decorators: [charts(chartsStore('ready', analyticsSnapshot(3)))] };
export const AnalyticsManyLines: ChartsStory = {
  name: 'Activity charts · many lines (show more)',
  component: ObsChartsPageComponent,
  decorators: [charts(chartsStore('ready', analyticsSnapshot(9)))],
};
export const AnalyticsLoading: ChartsStory = { name: 'Activity charts · loading', component: ObsChartsPageComponent, decorators: [charts(chartsStore('loading', null))] };
export const AnalyticsEmpty: ChartsStory = { name: 'Activity charts · no measurements', component: ObsChartsPageComponent, decorators: [charts(chartsStore('empty', analyticsSnapshot(0)))] };
export const AnalyticsStale: ChartsStory = {
  name: 'Activity charts · stale (showing earlier charts)',
  component: ObsChartsPageComponent,
  decorators: [charts(chartsStore('stale', analyticsSnapshot(3), 'Observatory request failed (503)'))],
};
export const AnalyticsDisconnected: ChartsStory = {
  name: 'Activity charts · live updates paused',
  component: ObsChartsPageComponent,
  decorators: [charts(chartsStore('disconnected', analyticsSnapshot(3)))],
};
export const AnalyticsPartial: ChartsStory = {
  name: 'Activity charts · partial (line limit reached)',
  component: ObsChartsPageComponent,
  decorators: [charts(chartsStore('ready', analyticsSnapshot(3, true)))],
};
export const AnalyticsError: ChartsStory = {
  name: 'Activity charts · error',
  component: ObsChartsPageComponent,
  decorators: [charts(chartsStore('error', null, 'Observatory request failed (503)'))],
};
export const AnalyticsNarrow: ChartsStory = {
  name: 'Activity charts · narrow screen',
  component: ObsChartsPageComponent,
  parameters: mobile,
  decorators: [charts(chartsStore('ready', analyticsSnapshot(3)))],
};
