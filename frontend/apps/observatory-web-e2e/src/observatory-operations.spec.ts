import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { createInsightsRequestLog, handleInsightsRequest } from './support/observatory-insights-fixture';
import {
  contentLink,
  expectPath,
  openDestination,
  openTab,
  pageHeading,
  sectionTabs,
} from './support/observatory-nav';

/**
 * The old Operations workspace, split by the redesign (design summary section 5):
 * - live alerts and incidents are Problems tabs: `/problems/alerts` (OBS-P-05, P-06, M-14, M-17
 *   dialogs 1-2) and `/problems/incidents` (OBS-P-07..09, M-16, M-17 dialog 5);
 * - the setup is More › Alerts and dashboards: dashboards `/more/alerts[/dashboards/:id]`
 *   (OBS-M-11..13), quiet periods `/more/alerts/quiet` (OBS-M-15), notes `/more/alerts/notes`
 *   (OBS-M-18);
 * - saved queries are Activity charts › Saved views `/more/charts/saved` (OBS-M-10).
 * `/operations` opens `/problems/alerts`.
 */

const observedAt = '2026-10-21T09:00:00.000Z';
const csrf = 'operations-fixture-csrf-token-0123456789abcdef';
const query = {
  queryId: 'query-1',
  queryVersion: '1.0.0',
  name: 'Latency by component',
  definition: {
    kind: 'analytics',
    metric: 'operation_duration_ms',
    unit: 'milliseconds',
    aggregation: 'p95',
    window: 'twenty_four_hours',
    bucket: 'auto',
    groupBy: 'component',
    focus: 'all',
    facets: [],
    seriesLimit: 12,
    pointLimit: 200,
  },
  createdAt: observedAt,
};
const runQuery = {
  queryId: 'query-run',
  queryVersion: '1.0.0',
  name: 'Recent runs',
  definition: {
    kind: 'run_search',
    window: 'twenty_four_hours',
    statuses: [],
    components: [],
    deployments: [],
    models: [],
    pageSize: 50,
  },
  createdAt: observedAt,
};
const dashboard = {
  dashboardId: 'dashboard-1',
  dashboardVersion: '1.0.0',
  name: 'Owner operations',
  description: 'Bounded metadata',
  panels: [
    {
      panelId: 'panel-1',
      title: 'Latency',
      query: { queryId: 'query-1', queryVersion: '1.0.0' },
      visualization: 'table',
      size: 'full_width',
      position: 0,
    },
    {
      panelId: 'panel-2',
      title: 'Latency trend',
      query: { queryId: 'query-1', queryVersion: '1.0.0' },
      visualization: 'line',
      size: 'large',
      position: 1,
    },
    {
      panelId: 'panel-run',
      title: 'Run results',
      query: { queryId: 'query-run', queryVersion: '1.0.0' },
      visualization: 'table',
      size: 'medium',
      position: 2,
    },
    {
      panelId: 'panel-incompatible',
      title: 'Incompatible analytics panel',
      query: { queryId: 'query-1', queryVersion: '1.0.0' },
      visualization: 'comparison',
      size: 'medium',
      position: 3,
    },
  ],
  createdAt: observedAt,
};
const traceQuery = {
  queryId: 'query-trace',
  queryVersion: '1.0.0',
  name: 'Trace candidates',
  definition: {
    kind: 'trace_search',
    window: 'twenty_four_hours',
    components: [],
    outcomes: [],
    pageSize: 50,
  },
  createdAt: observedAt,
};
const comparisonQuery = {
  queryId: 'query-comparison',
  queryVersion: '1.0.0',
  name: 'Compare runs',
  definition: { kind: 'run_comparison', baselineRunId: 'run-1', candidateRunId: 'run-2' },
  createdAt: observedAt,
};
const regressionQuery = {
  queryId: 'query-regression',
  queryVersion: '1.0.0',
  name: 'Regression decisions',
  definition: {
    kind: 'regression_search',
    window: 'seven_days',
    outcomes: [],
    experimentReferences: [],
    pageSize: 50,
  },
  createdAt: observedAt,
};
const healthQuery = {
  queryId: 'query-health',
  queryVersion: '1.0.0',
  name: 'Component health',
  definition: {
    kind: 'component_health',
    componentId: 'component-a',
    componentVersion: '1.0.0',
    window: 'twenty_four_hours',
    pointLimit: 50,
  },
  createdAt: observedAt,
};
const allKindsDashboard = {
  dashboardId: 'dashboard-all-kinds',
  dashboardVersion: '1.0.0',
  name: 'All result kinds',
  description: 'Bounded result coverage',
  panels: [
    {
      panelId: 'panel-all-analytics',
      title: 'Analytics measurements',
      query: { queryId: 'query-1', queryVersion: '1.0.0' },
      visualization: 'line',
      size: 'medium',
      position: 0,
    },
    {
      panelId: 'panel-all-runs',
      title: 'Run results',
      query: { queryId: 'query-run', queryVersion: '1.0.0' },
      visualization: 'table',
      size: 'medium',
      position: 1,
    },
    {
      panelId: 'panel-all-traces',
      title: 'Trace results',
      query: { queryId: 'query-trace', queryVersion: '1.0.0' },
      visualization: 'trace',
      size: 'medium',
      position: 2,
    },
    {
      panelId: 'panel-all-comparison',
      title: 'Run comparison',
      query: { queryId: 'query-comparison', queryVersion: '1.0.0' },
      visualization: 'comparison',
      size: 'medium',
      position: 3,
    },
    {
      panelId: 'panel-all-regression',
      title: 'Regression decisions',
      query: { queryId: 'query-regression', queryVersion: '1.0.0' },
      visualization: 'regression',
      size: 'medium',
      position: 4,
    },
    {
      panelId: 'panel-all-health',
      title: 'Component health',
      query: { queryId: 'query-health', queryVersion: '1.0.0' },
      visualization: 'table',
      size: 'medium',
      position: 5,
    },
  ],
  createdAt: observedAt,
};
const runPage = {
  items: [
    {
      runId: 'run-1',
      status: 'succeeded',
      startedAt: '2026-10-21T08:30:00.000Z',
      finishedAt: observedAt,
      durationMs: 470,
      model: 'local-model',
      deploymentId: 'deploy-1',
      componentIds: ['component-a'],
      traceId: 'trace-1',
    },
  ],
  nextCursor: null,
  snapshotAt: observedAt,
  latestObservationId: 'obs-1',
  partial: false,
};
const comparisonResult = {
  snapshotAt: observedAt,
  left: {
    role: 'left',
    runId: '00000000-0000-4000-8000-000000000001',
    evidence: 'available',
    status: 'succeeded',
    outcome: 'succeeded',
    startedAt: observedAt,
    finishedAt: observedAt,
    durationMs: 420,
    traceId: '0123456789abcdef0123456789abcdef',
    modelId: { availability: 'available', value: 'model-a' },
    modelVersion: { availability: 'available', value: 'v1' },
    deploymentId: { availability: 'available', value: 'deploy-a' },
    gitCommit: { availability: 'available', value: 'commit-a' },
    imageVersion: { availability: 'available', value: 'image-a' },
    configurationVersion: { availability: 'available', value: 'config-a' },
    agentRevision: { availability: 'available', value: 'agent-a' },
    promptBundleRevision: { availability: 'available', value: 'bundle-a' },
    policyRevision: { availability: 'available', value: 'policy-a' },
    componentVersions: [
      { componentId: 'aura.core.api', version: { availability: 'available', value: 'v1' } },
    ],
    partial: false,
  },
  right: {
    role: 'right',
    runId: '00000000-0000-4000-8000-000000000002',
    evidence: 'available',
    status: 'succeeded',
    outcome: 'succeeded',
    startedAt: observedAt,
    finishedAt: observedAt,
    durationMs: 470,
    traceId: '1123456789abcdef0123456789abcdef',
    modelId: { availability: 'available', value: 'model-b' },
    modelVersion: { availability: 'available', value: 'v1' },
    deploymentId: { availability: 'available', value: 'deploy-b' },
    gitCommit: { availability: 'available', value: 'commit-b' },
    imageVersion: { availability: 'available', value: 'image-b' },
    configurationVersion: { availability: 'available', value: 'config-b' },
    agentRevision: { availability: 'available', value: 'agent-b' },
    promptBundleRevision: { availability: 'available', value: 'bundle-b' },
    policyRevision: { availability: 'available', value: 'policy-b' },
    componentVersions: [
      { componentId: 'aura.core.api', version: { availability: 'available', value: 'v2' } },
    ],
    partial: false,
  },
  markerCorrelations: [
    {
      marker: 'deployment_id',
      state: 'changed',
      left: { availability: 'available', value: 'deploy-a' },
      right: { availability: 'available', value: 'deploy-b' },
    },
  ],
  components: [
    {
      componentId: 'aura.core.api',
      operation: 'request',
      alignment: 'matched',
      left: {
        componentVersion: { availability: 'available', value: 'v1' },
        durationMs: 100,
        outcome: 'succeeded',
        spanCount: 1,
        partial: false,
      },
      right: {
        componentVersion: { availability: 'available', value: 'v2' },
        durationMs: 120,
        outcome: 'succeeded',
        spanCount: 1,
        partial: false,
      },
      measurements: [
        {
          name: 'duration_ms',
          unit: 'milliseconds',
          state: 'changed',
          left: { availability: 'available', value: 100 },
          right: { availability: 'available', value: 120 },
          absoluteDelta: 20,
        },
      ],
    },
  ],
  trace: {
    leftTraceId: '0123456789abcdef0123456789abcdef',
    rightTraceId: '1123456789abcdef0123456789abcdef',
    leftEvidence: 'available',
    rightEvidence: 'available',
    leftIntegrity: ['complete'],
    rightIntegrity: ['complete'],
    alignedSpans: [],
    partial: false,
  },
  freshness: { latestObservedAt: observedAt, lagMs: 0, state: 'fresh' },
  partial: false,
  partialReasons: [],
  unavailableMarkerCount: 0,
  scan: { scannedRows: 2, scanLimit: 1000000, executionMs: 4, executionLimitMs: 5000 },
  limits: {
    runCount: 2,
    maximumObservationsPerRun: 10000,
    maximumSpansPerRun: 5000,
    maximumMeasurements: 2000,
    maximumScannedRows: 1000000,
    executionTimeoutMs: 5000,
  },
  capturePolicy: 'metadata_only',
};
const healthResult = {
  componentId: 'component-a',
  summary: {
    sampleCount: 4,
    latencyP50Ms: 280,
    latencyP95Ms: 470,
    errorRate: 0,
    outcomes: { succeeded: 4, failed: 0, cancelled: 0, unknown: 0 },
  },
  points: [
    {
      startAt: '2026-10-21T08:30:00.000Z',
      endAt: observedAt,
      summary: {
        sampleCount: 4,
        latencyP50Ms: 280,
        latencyP95Ms: 470,
        errorRate: 0,
        outcomes: { succeeded: 4, failed: 0, cancelled: 0, unknown: 0 },
      },
    },
  ],
};
const regressionResult = {
  items: [
    {
      regressionId: 'regression-1',
      decision: 'unchanged',
      evidenceState: 'complete',
      createdAt: observedAt,
      capturePolicy: 'metadata_only',
    },
  ],
  nextCursor: null,
  snapshotAt: observedAt,
  partial: false,
};
/** The rule behind the alert, so the alert reads as "Slow answers" instead of an id. */
const alertRule = {
  ruleId: 'rule-1',
  ruleVersion: '1.0.0',
  name: 'Slow answers',
  severity: 'warning',
  condition: { metric: 'operation_duration_ms', aggregation: 'p95', comparator: 'greater_than', threshold: 400 },
  cadence: { evaluationIntervalSeconds: 60 },
  state: 'enabled',
  createdAt: observedAt,
  updatedAt: observedAt,
};
const incident = {
  incidentId: 'incident-1',
  incidentVersion: '1.0.0',
  title: 'Elevated latency',
  state: 'investigating',
  severity: 'warning',
  impact: 'degraded',
  relatedAlerts: [
    { resourceType: 'alert_instance', resourceId: 'instance-1', resourceVersion: '1.0.0' },
  ],
  evidence: [],
  resolutionNote: null,
  createdAt: observedAt,
  updatedAt: observedAt,
};
/** A fixed incident: its only forward move is the final Closed step, which asks first. */
const resolvedIncident = {
  incidentId: 'incident-2',
  incidentVersion: '1.0.0',
  title: 'Queue backlog',
  state: 'resolved',
  severity: 'error',
  impact: 'limited',
  relatedAlerts: [],
  evidence: [],
  resolutionNote: 'Resolved through Observatory owner workflow.',
  createdAt: '2026-10-21T07:00:00.000Z',
  updatedAt: '2026-10-21T08:00:00.000Z',
};
/** An earlier, finished pause: listed in Quiet periods, nothing to clear. */
const endedSuppression = {
  suppressionId: 'suppression-1',
  suppressionVersion: '1.0.0',
  scope: 'rule',
  target: { resourceType: 'alert_rule', resourceId: 'rule-1', resourceVersion: '1.0.0' },
  startsAt: '2026-10-20T09:00:00.000Z',
  endsAt: '2026-10-20T10:00:00.000Z',
  state: 'expired',
  reason: 'maintenance',
  createdAt: '2026-10-20T09:00:00.000Z',
  clearedAt: null,
};
const annotation = {
  annotationId: 'annotation-1',
  annotationVersion: '1.0.0',
  target: { targetType: 'run', targetId: 'run-1', targetVersion: '1.0.0' },
  text: 'Investigate the bounded latency sample.',
  createdAt: observedAt,
  updatedAt: observedAt,
};
const analyticsSnapshot = {
  snapshotAt: observedAt,
  percentileMethod: 'clickhouse_quantile_exact',
  capturePolicy: 'metadata_only',
  query: {
    metric: 'operation_duration_ms',
    unit: 'milliseconds',
    aggregation: 'p95',
    focus: 'all',
    from: '2026-10-21T08:00:00.000Z',
    to: observedAt,
    bucket: 'auto',
    bucketSeconds: 1800,
    groupBy: 'component',
    filters: { component: 'aura.observatory.operations' },
    seriesLimit: 12,
    pointLimit: 200,
  },
  series: [
    {
      seriesKey: 'aura.observatory.operations',
      facets: { component: 'aura.observatory.operations' },
      summary: {
        sampleCount: 4,
        minimum: 120,
        maximum: 480,
        average: 280,
        p50: 280,
        p90: 450,
        p95: 470,
        p99: 480,
        ratePerInterval: null,
        rateIntervalSeconds: null,
      },
      points: [
        {
          startAt: '2026-10-21T08:00:00.000Z',
          endAt: '2026-10-21T08:30:00.000Z',
          value: 420,
          sampleCount: 2,
          availability: 'available',
          partial: false,
        },
        {
          startAt: '2026-10-21T08:30:00.000Z',
          endAt: '2026-10-21T09:00:00.000Z',
          value: 470,
          sampleCount: 2,
          availability: 'available',
          partial: false,
        },
      ],
      availability: 'available',
      partial: false,
    },
  ],
  breakdowns: [
    { groupBy: 'component', value: 'aura.observatory.operations', count: 4, partial: false },
  ],
  freshness: { latestObservedAt: observedAt, lagMs: 0, state: 'fresh' },
  partial: false,
  partialReasons: [],
  unavailableSignals: [],
  scan: { scannedRows: 4, scanLimit: 1000000, executionMs: 12, executionLimitMs: 5000 },
};
const instance = {
  instanceId: 'instance-1',
  instanceVersion: '1.0.0',
  rule: { resourceType: 'alert_rule', resourceId: 'rule-1', resourceVersion: '1.0.0' },
  groupingId: 'group-1',
  groupingFacets: [],
  severity: 'warning',
  state: 'firing',
  evidenceState: 'complete',
  observedValue: 420,
  unit: 'milliseconds',
  sampleSize: 10,
  evidence: [],
  firstObservedAt: observedAt,
  lastObservedAt: observedAt,
  occurrenceCount: 3,
  suppressed: false,
  acknowledged: false,
};
const collection = (items: ReadonlyArray<unknown>) => ({
  items,
  nextCursor: null,
  snapshotAt: observedAt,
  partial: false,
});
const savedQueryExecution = (kind: string, queryId: string, result: unknown) => ({
  kind,
  query: { queryId, queryVersion: '1.0.0' },
  state: 'complete',
  partial: false,
  snapshotAt: observedAt,
  freshness: { state: 'fresh', measuredAt: observedAt, lagMs: 0 },
  result,
  ...(kind === 'run_search' || kind === 'trace_search' || kind === 'regression_search'
    ? { nextCursor: null }
    : {}),
});
const executionResults: Readonly<Record<string, () => unknown>> = {
  'query-1': () => savedQueryExecution('analytics', 'query-1', analyticsSnapshot),
  'query-run': () => savedQueryExecution('run_search', 'query-run', runPage),
  'query-trace': () => savedQueryExecution('trace_search', 'query-trace', runPage),
  'query-comparison': () => savedQueryExecution('run_comparison', 'query-comparison', comparisonResult),
  'query-regression': () => savedQueryExecution('regression_search', 'query-regression', regressionResult),
  'query-health': () => savedQueryExecution('component_health', 'query-health', healthResult),
};

type Json = Record<string, unknown>;

type OperationsFixtureOptions = {
  readonly allKinds?: boolean;
  /**
   * Serve the operations stream with a short reconnect delay, so an event queued with
   * `queueLiveEvent()` reaches the page within about a second.
   */
  readonly liveEvents?: boolean;
};

type OperationsFixture = {
  /** Every command the page sent (POST), with its JSON body. */
  readonly posts: Array<{ readonly path: string; readonly body: Json }>;
  /** Paths of every saved-query execution (one per dashboard panel run). */
  readonly executions: string[];
  /** The next operations stream connection delivers one `operations.changed` event. */
  queueLiveEvent(): void;
  /** While on, every saved-query execution answers 503 (a panel refresh that fails). */
  setPanelFailures(on: boolean): void;
};

function readBody(postData: string | null): Json {
  if (!postData) return {};
  try {
    const parsed: unknown = JSON.parse(postData);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Json) : {};
  } catch {
    return {};
  }
}

/**
 * The mocked operations API. It keeps state like the real service (an acknowledged alert stays
 * acknowledged, a new incident shows up in the list), so every flow can check the page after
 * the change instead of only the request.
 */
async function installOperationsFixture(
  pageHandle: Page,
  options: OperationsFixtureOptions = {},
): Promise<OperationsFixture> {
  const posts: Array<{ readonly path: string; readonly body: Json }> = [];
  const executions: string[] = [];
  const insightsLog = createInsightsRequestLog();
  let queuedLiveEvents = 0;
  let panelFailures = false;
  let created = 0;
  let currentInstance: Json = { ...instance };
  let suppressions: Json[] = [endedSuppression];
  let incidents: Json[] = [incident, resolvedIncident];
  let annotations: Json[] = [annotation];
  const dashboards: Json[] = [options.allKinds ? allKindsDashboard : dashboard];
  const queries: Json[] = options.allKinds
    ? [query, runQuery, traceQuery, comparisonQuery, regressionQuery, healthQuery]
    : [query, runQuery];

  await pageHandle.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const nowIso = new Date().toISOString();
    if (path.endsWith('/auth/me')) {
      await route.fulfill({ json: { csrfToken: csrf } });
      return;
    }
    if (path.endsWith('/operations/events')) {
      const event = queuedLiveEvents > 0;
      if (event) queuedLiveEvents -= 1;
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
        body: `${options.liveEvents ? 'retry: 300\n' : ''}${
          event
            ? `id: live-${Date.now()}\nevent: operations.changed\ndata: {"resourceType":"dashboard","resourceId":"dashboard-1","resourceVersion":"1.0.0"}\n\n`
            : ': connected\n\n'
        }`,
      });
      return;
    }
    if (await handleInsightsRequest(route, path, url, method, {}, insightsLog)) return;

    if (method === 'POST') {
      const body = readBody(request.postData());
      posts.push({ path, body });
      if (path.endsWith('/alert-instances/instance-1/acknowledgements')) {
        currentInstance = { ...currentInstance, acknowledged: true };
        await route.fulfill({
          status: 201,
          json: {
            acknowledgementId: 'ack-1',
            acknowledgementVersion: '1.0.0',
            instance: { resourceType: 'alert_instance', resourceId: 'instance-1', resourceVersion: '1.0.0' },
            reason: body['reason'] ?? 'investigating',
            acknowledgedAt: nowIso,
          },
        });
        return;
      }
      if (path.endsWith('/alert-suppressions')) {
        const suppression = {
          suppressionId: `suppression-new-${++created}`,
          suppressionVersion: '1.0.0',
          scope: body['scope'] ?? 'instance',
          target: body['target'] ?? { resourceType: 'alert_instance', resourceId: 'instance-1', resourceVersion: '1.0.0' },
          startsAt: nowIso,
          endsAt: null,
          state: 'active',
          reason: body['reason'] ?? 'noise_reduction',
          createdAt: nowIso,
          clearedAt: null,
        };
        suppressions = [...suppressions, suppression];
        currentInstance = { ...currentInstance, suppressed: true };
        await route.fulfill({ status: 201, json: suppression });
        return;
      }
      const clearMatch = /\/alert-suppressions\/([^/]+)\/clear$/.exec(path);
      if (clearMatch) {
        const id = decodeURIComponent(clearMatch[1] ?? '');
        suppressions = suppressions.map((item) =>
          item['suppressionId'] === id ? { ...item, state: 'cleared', clearedAt: nowIso } : item,
        );
        currentInstance = { ...currentInstance, suppressed: false };
        await route.fulfill({ json: suppressions.find((item) => item['suppressionId'] === id) ?? {} });
        return;
      }
      const transitionMatch = /\/incidents\/([^/]+)\/transitions$/.exec(path);
      if (transitionMatch) {
        const id = decodeURIComponent(transitionMatch[1] ?? '');
        incidents = incidents.map((item) =>
          item['incidentId'] === id
            ? { ...item, state: body['targetState'], impact: body['impact'] ?? item['impact'], updatedAt: nowIso }
            : item,
        );
        await route.fulfill({ status: 201, json: incidents.find((item) => item['incidentId'] === id) ?? {} });
        return;
      }
      if (path.endsWith('/incidents')) {
        const opened = {
          incidentId: `incident-new-${++created}`,
          incidentVersion: '1.0.0',
          title: body['title'],
          state: 'open',
          severity: body['severity'],
          impact: body['impact'],
          relatedAlerts: body['relatedAlerts'] ?? [],
          evidence: [],
          resolutionNote: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        incidents = [...incidents, opened];
        await route.fulfill({ status: 201, json: opened });
        return;
      }
      const deleteMatch = /\/annotations\/([^/]+)\/versions\/[^/]+\/delete$/.exec(path);
      if (deleteMatch) {
        const id = decodeURIComponent(deleteMatch[1] ?? '');
        annotations = annotations.filter((item) => item['annotationId'] !== id);
        await route.fulfill({ status: 204 });
        return;
      }
      if (path.endsWith('/annotations')) {
        const note = {
          annotationId: `annotation-new-${++created}`,
          annotationVersion: '1.0.0',
          target: body['target'],
          text: body['text'],
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        annotations = [...annotations, note];
        await route.fulfill({ status: 201, json: note });
        return;
      }
      if (path.endsWith('/dashboards')) {
        const made = {
          dashboardId: `dashboard-new-${++created}`,
          dashboardVersion: '1.0.0',
          name: body['name'],
          description: body['description'] ?? '',
          panels: body['panels'] ?? [],
          createdAt: nowIso,
        };
        dashboards.push(made);
        await route.fulfill({ status: 201, json: made });
        return;
      }
      if (path.endsWith('/saved-queries')) {
        const saved = {
          queryId: `query-new-${++created}`,
          queryVersion: '1.0.0',
          name: body['name'],
          definition: body['definition'],
          createdAt: nowIso,
        };
        queries.push(saved);
        await route.fulfill({ status: 201, json: saved });
        return;
      }
      await route.fulfill({ status: 201, json: { ok: true } });
      return;
    }

    const executeMatch = /\/saved-queries\/([^/]+)\/versions\/[^/]+\/execute$/.exec(path);
    if (executeMatch) {
      executions.push(path);
      if (panelFailures) {
        await route.fulfill({ status: 503, json: { code: 'unavailable', detail: 'panel refresh unavailable' } });
        return;
      }
      const result = executionResults[decodeURIComponent(executeMatch[1] ?? '')];
      await route.fulfill(result ? { json: result() } : { status: 404, json: { code: 'not_found' } });
      return;
    }
    if (path.endsWith('/dashboard-presets')) {
      await route.fulfill({
        json: collection([
          {
            presetId: 'system-overview',
            presetVersion: '1.0.0',
            kind: 'system',
            name: 'System overview',
            panels: [],
            immutable: true,
          },
        ]),
      });
      return;
    }
    if (path.endsWith('/dashboards')) {
      await route.fulfill({ json: collection(dashboards) });
      return;
    }
    if (path.endsWith('/saved-queries')) {
      await route.fulfill({ json: collection(queries) });
      return;
    }
    if (path.endsWith('/alert-rules')) {
      await route.fulfill({ json: collection([alertRule]) });
      return;
    }
    if (path.endsWith('/alert-instances')) {
      await route.fulfill({ json: collection([currentInstance]) });
      return;
    }
    if (path.endsWith('/alert-suppressions')) {
      await route.fulfill({ json: collection(suppressions) });
      return;
    }
    if (path.endsWith('/incidents')) {
      await route.fulfill({ json: collection(incidents) });
      return;
    }
    if (path.endsWith('/annotations')) {
      await route.fulfill({ json: collection(annotations) });
      return;
    }
    if (path.endsWith('/overview')) {
      await route.fulfill({
        json: {
          observedAt,
          systemState: 'healthy',
          observationCount: 0,
          runCount: 0,
          latestObservationId: null,
          ingest: {
            state: 'healthy',
            counts: { accepted: 0, rejected: 0, duplicate: 0, malformed: 0, storageFailure: 0 },
            lastAcceptedAt: observedAt,
            lastFailureAt: null,
          },
        },
      });
      return;
    }
    if (path.endsWith('/runs')) {
      await route.fulfill({ json: runPage });
      return;
    }
    if (path.endsWith('/analytics/metrics')) {
      await route.fulfill({
        json: {
          snapshotAt: observedAt,
          capturePolicy: 'metadata_only',
          limits: {
            defaultWindowHours: 24,
            maximumWindowDays: 31,
            maximumPointsPerSeries: 200,
            maximumSeries: 12,
            maximumBreakdowns: 50,
            maximumScannedRows: 1000000,
            executionTimeoutMs: 5000,
          },
          items: [],
        },
      });
      return;
    }
    if (path.endsWith('/analytics/query')) {
      await route.fulfill({ json: analyticsSnapshot });
      return;
    }
    // Any other read is an empty collection, so pages show their honest empty state.
    await route.fulfill({ json: collection([]) });
  });

  return {
    posts,
    executions,
    queueLiveEvent: () => {
      queuedLiveEvents += 1;
    },
    setPanelFailures: (on: boolean) => {
      panelFailures = on;
    },
  };
}

/** Opens the signed-in app at `path` and waits for the header, the section tabs and the h1. */
async function openApp(pageHandle: Page, path: string): Promise<void> {
  await pageHandle.goto(path);
  await expect(pageHandle.getByRole('banner').getByText('Aura Observatory', { exact: true })).toBeVisible();
  await expect(sectionTabs(pageHandle)).toBeVisible();
  await expect(pageHeading(pageHandle)).toBeVisible();
}

/** Problems › Alerts or Incidents, the way the owner gets there: Problems tab, then the tab. */
async function openProblemsTab(pageHandle: Page, tab: 'Alerts' | 'Incidents', keyboard = false): Promise<void> {
  await openTab(pageHandle, 'Problems', keyboard);
  const link = pageHandle
    .getByRole('navigation', { name: 'Kind of problem' })
    .getByRole('link', { name: new RegExp(`^${tab}\\b`) });
  if (keyboard) {
    await link.focus();
    await link.press('Enter');
  } else {
    await link.click();
  }
  await expectPath(pageHandle, tab === 'Alerts' ? '/problems/alerts' : '/problems/incidents');
  await expect(pageHandle.getByRole('heading', { level: 2, name: tab === 'Alerts' ? 'Alerts in this period' : 'Incidents', exact: true })).toBeVisible();
}

/** More › Alerts and dashboards, then the dashboard row with this name. */
async function openDashboard(pageHandle: Page, name: string): Promise<void> {
  await openDestination(pageHandle, 'Alerts and dashboards');
  await pageHandle.getByRole('main').getByRole('link', { name: new RegExp(name) }).first().click();
  await expect(pageHeading(pageHandle)).toHaveText(name);
}

function panel(pageHandle: Page, title: string): Locator {
  return pageHandle.getByRole('main').getByRole('article', { name: title, exact: true });
}

function toast(pageHandle: Page, text: string | RegExp): Locator {
  return pageHandle.getByRole('region', { name: 'Notifications' }).getByText(text);
}

function headerRefresh(pageHandle: Page): Locator {
  return pageHandle.getByRole('banner').getByRole('button', { name: 'Refresh', exact: true });
}

async function expectNoPageScroll(pageHandle: Page): Promise<void> {
  await pageHandle.evaluate(() => {
    window.scrollTo(500, 0);
  });
  const layout = await pageHandle.evaluate(() => ({
    rootWidth: document.documentElement.getBoundingClientRect().width,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollX: window.scrollX,
  }));
  expect(layout.rootWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
  expect(layout.scrollX).toBe(0);
}

async function expectNothingStored(pageHandle: Page): Promise<void> {
  await expect(
    pageHandle.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).resolves.toEqual({ local: 0, session: 0 });
}

async function expectNoAxeViolations(pageHandle: Page): Promise<void> {
  const result = await new AxeBuilder({ page: pageHandle }).include('#main-content').analyze();
  expect(result.violations).toEqual([]);
}

test.describe('Observatory operations: Problems › Alerts and Incidents, More › Alerts and dashboards', () => {
  test('triages a firing alert with a reason, keeps the choice on cancel, and keeps operation state in memory only', async ({
    page,
  }) => {
    const fixture = await installOperationsFixture(page);
    // The old Operations address opens the live alerts.
    await openApp(page, '/operations');
    await expectPath(page, '/problems/alerts');
    await expect(page.getByRole('heading', { level: 2, name: 'Alerts in this period' })).toBeVisible();

    const alerts = page.getByRole('region', { name: 'Alerts in this period' });
    await expect(alerts.getByRole('rowheader', { name: /Slow answers/ })).toBeVisible();
    await expect(alerts.getByText('Firing', { exact: true })).toBeVisible();
    await expect(alerts.getByText('Warning', { exact: true })).toBeVisible();
    await expect(alerts.getByText('420 ms', { exact: true })).toBeVisible();
    await expect(page.getByText('1 firing', { exact: true })).toBeVisible();
    // Raw rule, group and instance ids sit behind Advanced.
    await page.getByRole('main').getByText('Advanced', { exact: true }).click();
    await expect(page.getByText(/rule rule-1 · group group-1 · instance instance-1/)).toBeVisible();

    const acknowledge = page.getByRole('button', { name: 'Acknowledge Slow answers', exact: true });
    await acknowledge.focus();
    await acknowledge.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Acknowledge "Slow answers"?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("This tells Aura you've seen it. It doesn't fix anything.");
    await expect(dialog).toContainText('The alert stays in the list and still recovers by itself.');
    await expect(dialog.getByRole('radio', { name: /I'm looking into it/ })).toBeChecked();
    await dialog.getByRole('radio', { name: /Known issue/ }).check();
    expect(fixture.posts.filter((post) => post.path.endsWith('/acknowledgements'))).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(acknowledge).toBeFocused();
    expect(fixture.posts).toHaveLength(0);

    // Reopening keeps the reason picked before Cancel.
    await acknowledge.press('Enter');
    await expect(dialog.getByRole('radio', { name: /Known issue/ })).toBeChecked();
    await dialog.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/acknowledgements')).length).toBe(1);
    expect(fixture.posts[0]?.body['reason']).toBe('known_issue');
    await expect(dialog).toBeHidden();
    await expect(toast(page, 'Alert acknowledged')).toBeVisible();
    await expect(alerts.getByText('Acknowledged: Known issue', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Acknowledge Slow answers', exact: true })).toHaveCount(0);

    await expect(
      page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
        url: location.href,
      })),
    ).resolves.toMatchObject({
      local: 0,
      session: 0,
      url: expect.not.stringMatching(/Slow|known_issue|Known/),
    });
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(page.locator('body')).toHaveCSS('overflow-x', 'visible');
    await expectNoPageScroll(page);
  });

  test('pauses an alert after a confirm and clears the pause again in Quiet periods', async ({ page }) => {
    const fixture = await installOperationsFixture(page);
    await openApp(page, '/health');
    await openProblemsTab(page, 'Alerts');

    const pause = page.getByRole('button', { name: 'Pause Slow answers', exact: true });
    await pause.focus();
    await pause.press('Enter');
    const pauseDialog = page.getByRole('dialog', { name: 'Pause "Slow answers"?' });
    await expect(pauseDialog).toContainText("You won't be warned when this alert fires again, until you clear the pause.");
    await expect(pauseDialog).toContainText('Aura keeps recording it, so the numbers stay complete.');
    await page.keyboard.press('Escape');
    await expect(pauseDialog).toBeHidden();
    await expect(pause).toBeFocused();
    expect(fixture.posts).toHaveLength(0);

    await pause.press('Enter');
    const suppression = page.waitForRequest(
      (request) => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/alert-suppressions'),
    );
    await pauseDialog.getByRole('button', { name: 'Pause alert', exact: true }).click();
    await suppression;
    expect(fixture.posts[0]?.body).toMatchObject({
      scope: 'instance',
      target: { resourceType: 'alert_instance', resourceId: 'instance-1' },
    });
    await expect(toast(page, 'Alert paused.')).toBeVisible();
    const alerts = page.getByRole('region', { name: 'Alerts in this period' });
    await expect(alerts.getByText('Firing · paused', { exact: true })).toBeVisible();
    await expect(alerts.getByRole('link', { name: 'Paused · Clear in More' })).toBeVisible();

    // The toast leads to Quiet periods, where the new pause can be cleared after a confirm.
    await page
      .getByRole('region', { name: 'Notifications' })
      .getByRole('button', { name: 'See quiet periods', exact: true })
      .click();
    await expectPath(page, '/more/alerts/quiet');
    const quiet = page.getByRole('region', { name: 'Quiet periods' });
    await expect(quiet.getByText('Paused', { exact: true })).toBeVisible();
    await expect(quiet.getByText('Ended', { exact: true })).toBeVisible();
    await expect(page.getByText('1 paused now · 1 earlier', { exact: true })).toBeVisible();

    const clear = quiet.getByRole('button', { name: 'Clear the pause on Slow answers', exact: true });
    await clear.click();
    const clearDialog = page.getByRole('alertdialog', { name: 'Start warning you again?' });
    await expect(clearDialog).toContainText('This clears the pause on “Slow answers”.');
    await page.keyboard.press('Escape');
    await expect(clearDialog).toBeHidden();
    await expect(clear).toBeFocused();
    await clear.click();
    await clearDialog.getByRole('button', { name: 'Clear pause', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/clear')).length).toBe(1);
    await expect(toast(page, "Pause cleared. You'll be warned again.")).toBeVisible();
    await expect(page.getByText('0 paused now · 2 earlier', { exact: true })).toBeVisible();
    await expect(quiet.getByRole('button', { name: /^Clear/ })).toHaveCount(0);
  });

  test('moves an incident along its lifecycle, asks before the final Closed step, and avoids page overflow at narrow zoom', async ({
    page,
  }) => {
    const fixture = await installOperationsFixture(page);
    await openApp(page, '/health');
    await openDashboard(page, 'Owner operations');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await expectNoPageScroll(page);
    await page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });

    await openProblemsTab(page, 'Incidents');
    const elevated = page.getByRole('article', { name: 'Elevated latency' });
    await expect(elevated.getByText('Looking into it', { exact: true }).first()).toBeVisible();
    await expect(elevated.getByRole('list', { name: 'Status: Looking into it' })).toBeVisible();
    await expect(elevated.getByText('Degraded: some things fail')).toBeVisible();
    await expect(elevated.getByRole('link', { name: 'Slow answers' })).toBeVisible();
    const moveTo = elevated.getByLabel('Move to');
    await expect(moveTo).toHaveValue('mitigated');
    await expect(moveTo.locator('option')).toHaveCount(3);
    await expect(moveTo.locator('option').allTextContents()).resolves.toEqual([
      'Worked around',
      'Fixed',
      'Back to Open',
    ]);
    await elevated.getByRole('button', { name: 'Change status', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/incident-1/transitions')).length).toBe(1);
    expect(fixture.posts[0]?.body).toMatchObject({ targetState: 'mitigated', impact: 'degraded' });
    await expect(toast(page, 'Status changed to Worked around')).toBeVisible();
    await expect(elevated.getByRole('list', { name: 'Status: Worked around' })).toBeVisible();

    // Closed is final, so it asks first; Escape changes nothing and returns focus.
    const backlog = page.getByRole('article', { name: 'Queue backlog' });
    await expect(backlog.getByLabel('Move to')).toHaveValue('closed');
    const change = backlog.getByRole('button', { name: 'Change status', exact: true });
    await change.click();
    const closeDialog = page.getByRole('alertdialog', { name: 'Close "Queue backlog"?' });
    await expect(closeDialog).toContainText("Closing is final: a closed incident can't be reopened or changed.");
    await expect(closeDialog).toContainText('Status goes from Fixed to Closed.');
    await page.keyboard.press('Escape');
    await expect(closeDialog).toBeHidden();
    await expect(change).toBeFocused();
    expect(fixture.posts.filter((post) => post.path.endsWith('/incident-2/transitions'))).toHaveLength(0);
    await change.click();
    await closeDialog.getByRole('button', { name: 'Close incident', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/incident-2/transitions')).length).toBe(1);
    await expect(toast(page, 'Incident closed')).toBeVisible();
    await expect(backlog.getByText('Closed. No further changes.')).toBeVisible();
    await expect(backlog.getByLabel('Move to')).toHaveCount(0);

    await openProblemsTab(page, 'Alerts');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      )
      .toBeTruthy();
    await page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
  });

  test('opens an incident from the form, which needs a title and a firing alert', async ({ page }) => {
    const fixture = await installOperationsFixture(page);
    await openApp(page, '/problems/incidents');
    await expect(page.getByRole('heading', { level: 2, name: 'Incidents' })).toBeVisible();

    await page.getByRole('main').getByRole('button', { name: 'Open an incident', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Open an incident' });
    await expect(dialog).toContainText('Related alerts (firing now)');
    await dialog.getByRole('button', { name: 'Create incident', exact: true }).click();
    await expect(dialog).toContainText('Give the incident a short title.');
    await expect(dialog).toContainText('Pick at least one.');
    expect(fixture.posts).toHaveLength(0);

    await dialog.getByLabel('Title').fill('Answers time out');
    await dialog.getByLabel('Impact').selectOption({ label: 'Major: a main feature is down' });
    await dialog.getByRole('checkbox', { name: /Slow answers/ }).check();
    await dialog.getByRole('button', { name: 'Create incident', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/incidents')).length).toBe(1);
    expect(fixture.posts[0]?.body).toMatchObject({
      title: 'Answers time out',
      impact: 'major',
      relatedAlerts: [{ resourceType: 'alert_instance', resourceId: 'instance-1' }],
    });
    await expect(dialog).toBeHidden();
    await expect(toast(page, 'Incident opened')).toBeVisible();
    const opened = page.getByRole('article', { name: 'Answers time out' });
    await expect(opened.getByText('New', { exact: true })).toBeVisible();
    await expect(opened.getByRole('list', { name: 'Status: Open' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Answers time out' })).toBeFocused();
  });

  test('supports keyboard navigation between the alert pages and keeps live content out of browser persistence', async ({
    page,
  }) => {
    await installOperationsFixture(page);
    await openApp(page, '/health');
    await openProblemsTab(page, 'Alerts', true);
    await openProblemsTab(page, 'Incidents', true);

    await openDestination(page, 'Alerts and dashboards', true);
    await expect(pageHeading(page)).toHaveText('Alerts and dashboards');
    await expect(page.getByRole('heading', { level: 2, name: 'Your dashboards' })).toBeVisible();
    if ((page.viewportSize()?.width ?? 1280) <= 560) {
      // Phones get one "Show" menu instead of the section tabs.
      const show = page.getByRole('combobox', { name: 'Show' });
      await expect(show).toBeVisible();
      await show.selectOption('quiet');
    } else {
      const sections = page.getByRole('navigation', { name: 'Alerts and dashboards sections' });
      await expect(sections).toBeVisible();
      const quietTab = sections.getByRole('link', { name: /^Quiet periods/ });
      await quietTab.focus();
      await quietTab.press('Enter');
    }
    await expectPath(page, '/more/alerts/quiet');
    await expect(page.getByRole('region', { name: 'Quiet periods' })).toBeVisible();

    // Saved queries are Activity charts › Saved views now.
    await openDestination(page, 'Activity charts', true);
    const savedViews = contentLink(page, 'Saved views');
    await savedViews.focus();
    await savedViews.press('Enter');
    await expectPath(page, '/more/charts/saved');
    await expect(pageHeading(page)).toHaveText('Saved views');
    await expect(page.getByRole('region', { name: 'Saved views' }).getByText('Latency by component')).toBeVisible();
    const newView = page.getByRole('button', { name: 'New saved view', exact: true });
    await newView.focus();
    await newView.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Save this view' });
    await expect(dialog.getByLabel('Name')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog.getByLabel('Name')).toBeVisible();
    await expectNothingStored(page);
    await expect(page.locator('body')).toHaveCSS('overflow-x', 'visible');
  });

  test('renders bounded dashboard panels with their measured numbers and honest gaps', async ({ page }) => {
    await installOperationsFixture(page);
    await openApp(page, '/health');
    await openDestination(page, 'Alerts and dashboards');
    const row = page.getByRole('main').getByRole('link', { name: /Owner operations/ });
    await row.focus();
    await row.press('Enter');
    await expectPath(page, '/more/alerts/dashboards/dashboard-1');
    await expect(pageHeading(page)).toHaveText('Owner operations');
    await expect(page.getByText(/Bounded metadata 4 panels, each one fetched on its own\./)).toBeVisible();

    const latency = panel(page, 'Latency');
    const summary = latency.getByRole('region', { name: 'Latency summary' });
    await expect(summary).toBeVisible();
    await expect(summary.getByRole('cell', { name: '470 ms', exact: true })).toBeVisible();
    await expect(latency.getByText('Results by group (1)')).toBeVisible();
    await expect(latency.getByText(/^Data from /)).toBeVisible();

    const trend = panel(page, 'Latency trend');
    await expect(
      trend.getByRole('img', { name: /Latency trend, line chart for .*: 2 of 2 points have data, from 420 ms to 470 ms\./ }),
    ).toBeVisible();
    await trend.getByText('Show the numbers', { exact: true }).click();
    const points = trend.getByRole('region', { name: /^Latency trend numbers, / });
    await expect(points.locator('tbody tr')).toHaveCount(2);
    await expect(points.locator('tbody tr').nth(0)).toContainText('420 ms');
    await expect(points.locator('tbody tr').nth(1)).toContainText('470 ms');

    const runs = panel(page, 'Run results').getByRole('region', { name: 'Run results' });
    await expect(runs).toBeVisible();
    await expect(runs.getByRole('link', { name: /^Open run/ })).toHaveAttribute('href', '/problems/run-1');

    const incompatible = panel(page, 'Incompatible analytics panel');
    await expect(incompatible.getByText("This panel can't be shown", { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry panel', exact: true })).toHaveCount(0);

    // Ids and versions sit behind Advanced.
    await page.getByRole('main').getByText('Advanced', { exact: true }).click();
    await expect(page.getByText('Dashboard dashboard-1 · version 1.0.0.')).toBeVisible();
  });

  test('creates a dashboard from a saved view and opens it', async ({ page }) => {
    const fixture = await installOperationsFixture(page);
    await openApp(page, '/more/alerts');
    await page.getByRole('main').getByRole('button', { name: 'New dashboard', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New dashboard' });
    await expect(dialog).toContainText('A dashboard starts with one panel made from a saved view.');
    await dialog.getByRole('button', { name: 'Create dashboard', exact: true }).click();
    await expect(dialog).toContainText('Give the dashboard a name.');
    await expect(dialog).toContainText('Choose a saved view for the first panel.');
    await expect(dialog.getByLabel('Name')).toBeFocused();
    expect(fixture.posts).toHaveLength(0);

    await dialog.getByLabel('Name').fill('Morning check');
    await dialog.getByLabel('First panel').selectOption({ label: 'Latency by component' });
    await dialog.getByRole('button', { name: 'Create dashboard', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/dashboards')).length).toBe(1);
    expect(fixture.posts[0]?.body).toMatchObject({
      name: 'Morning check',
      panels: [{ query: { queryId: 'query-1', queryVersion: '1.0.0' } }],
    });
    await expect(dialog).toBeHidden();
    await expect(toast(page, 'Dashboard "Morning check" created.')).toBeVisible();
    await page
      .getByRole('region', { name: 'Notifications' })
      .getByRole('button', { name: 'Open it', exact: true })
      .click();
    await expect(page).toHaveURL(/\/more\/alerts\/dashboards\/dashboard-new-\d+$/);
    await expect(pageHeading(page)).toHaveText('Morning check');
    await expect(panel(page, 'Latency by component').getByRole('region', { name: 'Latency by component summary' })).toBeVisible();
  });

  test('keeps all result kinds local and focusable at mobile 400 percent zoom', async ({ page }) => {
    await installOperationsFixture(page, { allKinds: true });
    await openApp(page, '/health');
    await openDestination(page, 'Alerts and dashboards');
    await page.setViewportSize({ width: 390, height: 844 });
    const shellHeading = pageHeading(page);
    const beforeActivation = await shellHeading.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { right: rect.right, scrollX: window.scrollX, viewportWidth: document.documentElement.clientWidth };
    });
    expect(beforeActivation.scrollX).toBe(0);
    expect(beforeActivation.right).toBeLessThanOrEqual(beforeActivation.viewportWidth + 1);
    const row = page.getByRole('main').getByRole('link', { name: /All result kinds/ });
    await row.focus();
    await row.press('Enter');
    await expect(pageHeading(page)).toHaveText('All result kinds');
    await expectNoPageScroll(page);

    await page.evaluate(() => {
      document.documentElement.style.zoom = '4';
    });
    const resultTableScroller = page.getByRole('region', { name: 'Run results', exact: true });
    await expect(resultTableScroller).toBeVisible();
    await resultTableScroller.focus();
    await expect(resultTableScroller).toBeFocused();
    const beforeTableScroll = await resultTableScroller.evaluate((element) => ({
      left: element.scrollLeft,
      width: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(beforeTableScroll.width).toBeGreaterThan(beforeTableScroll.clientWidth);
    await resultTableScroller.press('ArrowRight');
    await expect
      .poll(() => resultTableScroller.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(beforeTableScroll.left);

    const analytics = panel(page, 'Analytics measurements');
    await analytics.getByText('Show the numbers', { exact: true }).click();
    await expect(analytics.getByRole('region', { name: /^Analytics measurements numbers, / })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Trace results', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Run comparison', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Regression decisions', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Component health', exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const active = document.activeElement;
          if (!(active instanceof HTMLElement)) return false;
          const rect = active.getBoundingClientRect();
          return rect.left < window.innerWidth && rect.right > 0 && rect.top < window.innerHeight && rect.bottom > 0;
        }),
      )
      .toBeTruthy();
    await expectNoPageScroll(page);
    const afterActivation = await page.evaluate(() => {
      const heading = document.querySelector<HTMLElement>('#main-content h1');
      const main = document.querySelector<HTMLElement>('#main-content');
      const bounds = (element: HTMLElement | null) => {
        const rect = element?.getBoundingClientRect();
        return rect ? { left: rect.left, right: rect.right } : null;
      };
      return {
        heading: bounds(heading),
        main: bounds(main),
        scrollX: window.scrollX,
        viewportWidth: document.documentElement.clientWidth,
      };
    });
    expect(afterActivation.scrollX).toBe(0);
    expect(afterActivation.heading?.left).toBeGreaterThanOrEqual(-1);
    expect(afterActivation.heading?.right).toBeLessThanOrEqual(afterActivation.viewportWidth + 1);
    expect(afterActivation.main?.left).toBeGreaterThanOrEqual(-1);
    expect(afterActivation.main?.right).toBeLessThanOrEqual(afterActivation.viewportWidth + 1);
    await page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
  });

  test('re-runs the open dashboard on a live update and shows the gap once its version is removed', async ({
    page,
  }) => {
    const fixture = await installOperationsFixture(page, { liveEvents: true });
    const analyticsRuns = () => fixture.executions.filter((path) => path.includes('/saved-queries/query-1/')).length;
    await openApp(page, '/health');
    await openDashboard(page, 'Owner operations');
    const trend = panel(page, 'Latency trend');
    await trend.getByText('Show the numbers', { exact: true }).click();
    const points = trend.getByRole('region', { name: /^Latency trend numbers, / });
    // Same number of rows as the series has points.
    await expect(points.locator('tbody tr')).toHaveCount(analyticsSnapshot.series[0]?.points.length ?? 0);
    await expect(points.locator('tbody tr').nth(1)).toContainText('470 ms');
    await expect.poll(analyticsRuns).toBeGreaterThanOrEqual(2);
    const beforeLiveUpdate = analyticsRuns();

    fixture.queueLiveEvent();
    await expect.poll(analyticsRuns).toBeGreaterThan(beforeLiveUpdate);

    await page.route('**/api/v1/dashboards**', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: { items: [], nextCursor: null, snapshotAt: observedAt, partial: false } });
        return;
      }
      await route.fallback();
    });
    await headerRefresh(page).click();
    await expect(page.getByRole('heading', { name: "We can't find this dashboard" })).toBeVisible();
    await expect(panel(page, 'Latency')).toHaveCount(0);
  });

  test('keeps measured panel numbers and offers Retry panel when a manual refresh fails', async ({ page }) => {
    const fixture = await installOperationsFixture(page);
    await openApp(page, '/health');
    await openDashboard(page, 'Owner operations');
    const latency = panel(page, 'Latency');
    await expect(latency.getByRole('region', { name: 'Latency summary' }).getByRole('cell', { name: '470 ms', exact: true })).toBeVisible();

    fixture.setPanelFailures(true);
    await headerRefresh(page).click();
    await expect(latency.getByText("This panel couldn't refresh", { exact: true })).toBeVisible();
    await expect(latency.getByText(/^Showing the numbers from /)).toBeVisible();
    await expect(latency.getByRole('region', { name: 'Latency summary' }).getByRole('cell', { name: '470 ms', exact: true })).toBeVisible();
    await expect(panel(page, 'Run results').getByRole('region', { name: 'Run results' })).toBeVisible();

    // Each panel retries on its own.
    fixture.setPanelFailures(false);
    await latency.getByRole('button', { name: 'Retry panel', exact: true }).click();
    await expect(latency.getByText("This panel couldn't refresh", { exact: true })).toHaveCount(0);
    await expect(latency.getByRole('region', { name: 'Latency summary' })).toBeVisible();
  });

  test('keeps measured panel numbers and announces a refresh that fails after a live update', async ({ page }) => {
    const fixture = await installOperationsFixture(page, { liveEvents: true });
    await openApp(page, '/health');
    await openDashboard(page, 'Owner operations');
    const latency = panel(page, 'Latency');
    await expect(latency.getByRole('region', { name: 'Latency summary' })).toBeVisible();

    fixture.setPanelFailures(true);
    fixture.queueLiveEvent();
    await expect(latency.getByRole('status').filter({ hasText: "This panel couldn't refresh" })).toBeVisible();
    await expect(latency.getByRole('region', { name: 'Latency summary' }).getByRole('cell', { name: '470 ms', exact: true })).toBeVisible();
    await expect(latency.getByRole('button', { name: 'Retry panel', exact: true })).toBeVisible();
    await expect(panel(page, 'Run results').getByRole('region', { name: 'Run results' })).toBeVisible();
  });

  test('retains a saved-view draft and shows the error inside the dialog when saving is rejected', async ({ page }) => {
    await installOperationsFixture(page);
    await page.route('**/api/v1/saved-queries', async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({ status: 422, json: { detail: 'saved query rejected by bounded validation' } });
        return;
      }
      await route.fallback();
    });
    await openApp(page, '/more/charts/saved');
    await page.getByRole('button', { name: 'New saved view', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this view' });
    const name = dialog.getByLabel('Name');
    await name.fill('Keep this draft');
    await dialog.getByRole('button', { name: 'Save view', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText("Couldn't save the view");
    await expect(dialog.getByRole('alert')).toContainText("The Observatory didn't answer. Try again.");
    await expect(dialog).toBeVisible();
    await expect(name).toHaveValue('Keep this draft');
    await expect(page.getByText('saved query rejected by bounded validation')).toHaveCount(0);
  });

  test('saves a note and keeps the text when the first save is rejected', async ({ page }) => {
    const fixture = await installOperationsFixture(page);
    let annotationPosts = 0;
    await page.route('**/api/v1/annotations', async (route) => {
      if (route.request().method() === 'POST' && annotationPosts++ === 0) {
        await route.fulfill({ status: 503, json: { code: 'unavailable' } });
        return;
      }
      await route.fallback();
    });
    await openApp(page, '/more/alerts/notes');
    await expect(page.getByRole('heading', { level: 2, name: 'Add a note' })).toBeVisible();
    await page.getByRole('radiogroup', { name: 'What is it about?' }).getByText('An incident', { exact: true }).click();
    await page.getByLabel('Which incident?').selectOption({ label: 'Elevated latency' });
    const text = page.getByLabel('Note', { exact: true });
    await text.fill('Latency rose after the evening release.');
    await page.getByRole('button', { name: 'Save note', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't save the note" })).toContainText(
      'Your note is still here. Try again in a moment.',
    );
    await expect(text).toHaveValue('Latency rose after the evening release.');

    await page.getByRole('button', { name: 'Save note', exact: true }).click();
    await expect.poll(() => fixture.posts.filter((post) => post.path.endsWith('/annotations')).length).toBe(1);
    expect(fixture.posts[0]?.body).toMatchObject({
      target: { targetType: 'incident', targetId: 'incident-1', targetVersion: '1.0.0' },
      text: 'Latency rose after the evening release.',
    });
    await expect(toast(page, 'Note saved.')).toBeVisible();
    await expect(text).toHaveValue('');
    await expect(page.getByText('Latency rose after the evening release.', { exact: true })).toBeVisible();
    expect(page.url()).not.toContain('Latency');
    await expectNothingStored(page);
  });

  test('deletes a note after a confirm and moves focus to the notes list', async ({ page }) => {
    await installOperationsFixture(page);
    await openApp(page, '/health');
    await openDestination(page, 'Alerts and dashboards');
    if ((page.viewportSize()?.width ?? 1280) <= 560) {
      await page.getByRole('combobox', { name: 'Show' }).selectOption('notes');
    } else {
      await page
        .getByRole('navigation', { name: 'Alerts and dashboards sections' })
        .getByRole('link', { name: /^Notes/ })
        .click();
    }
    await expectPath(page, '/more/alerts/notes');
    await expect(page.getByText('Investigate the bounded latency sample.', { exact: true })).toBeVisible();
    const deleteButton = page.getByRole('button', { name: 'Delete this note', exact: true });
    await deleteButton.focus();
    await deleteButton.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: 'Delete this note?' });
    await expect(dialog).toContainText('“Investigate the bounded latency sample.”');
    await expect(dialog).toContainText('The note is deleted for good.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(deleteButton).toBeFocused();
    await deleteButton.press('Enter');
    await dialog.getByRole('button', { name: 'Delete note', exact: true }).click();
    await expect(toast(page, 'Note deleted.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Recent notes' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Delete this note', exact: true })).toHaveCount(0);
    await expect(page.getByText('No notes yet', { exact: true })).toBeVisible();
  });

  test('passes axe in ready dark reduced-motion high-contrast mode', async ({ page }) => {
    await installOperationsFixture(page);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', forcedColors: 'active' });
    await openApp(page, '/health');
    await openDashboard(page, 'Owner operations');
    await expect(page.getByRole('region', { name: 'Latency summary' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Run results', exact: true })).toBeVisible();
    await expectNoAxeViolations(page);

    await openProblemsTab(page, 'Alerts');
    await expect(page.getByRole('region', { name: 'Alerts in this period' })).toBeVisible();
    await expectNoAxeViolations(page);
    await openProblemsTab(page, 'Incidents');
    await expect(page.getByRole('article', { name: 'Elevated latency' })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('passes axe while the alerts are loading', async ({ page }) => {
    await installOperationsFixture(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/alert-instances*', async (route) => {
      await held;
      await route.fallback();
    });
    await openApp(page, '/problems/alerts');
    await expect(page.getByRole('status').filter({ hasText: 'Loading alerts' })).toBeAttached();
    await expectNoAxeViolations(page);
    release();
    await expect(page.getByRole('region', { name: 'Alerts in this period' })).toBeVisible();
  });

  test('passes axe when the alert list is rejected while the rest loads', async ({ page }) => {
    await installOperationsFixture(page);
    await page.route('**/api/v1/alert-instances*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 422, json: { detail: 'bounded fixture rejection' } });
        return;
      }
      await route.fallback();
    });
    await openApp(page, '/problems/alerts');
    await expect(page.getByRole('heading', { name: "Couldn't load alerts" })).toBeVisible();
    await expect(page.getByText('bounded fixture rejection')).toHaveCount(0);
    await expectNoAxeViolations(page);

    await openDestination(page, 'Alerts and dashboards');
    await expect(page.getByRole('status').filter({ hasText: "Some lists couldn't load" })).toContainText(
      "We couldn't load alerts. Everything else is up to date.",
    );
    await page.getByRole('main').getByRole('link', { name: /Owner operations/ }).click();
    await expect(pageHeading(page)).toHaveText('Owner operations');
    await expect(page.getByRole('region', { name: 'Latency summary' })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('shows the empty alert and incident states with a way forward', async ({ page }) => {
    await installOperationsFixture(page);
    await page.route('**/api/v1/alert-instances*', async (route) => {
      await route.fulfill({ json: collection([]) });
    });
    await page.route('**/api/v1/incidents*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: collection([]) });
        return;
      }
      await route.fallback();
    });
    await openApp(page, '/problems/alerts');
    await expect(page.getByRole('heading', { name: 'No alerts open' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'See alert rules' })).toHaveAttribute('href', '/more/alerts');
    await openProblemsTab(page, 'Incidents');
    await expect(page.getByRole('heading', { name: 'No incidents' })).toBeVisible();
  });
});
