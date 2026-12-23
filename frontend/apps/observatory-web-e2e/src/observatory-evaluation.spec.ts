import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { createInsightsRequestLog, handleInsightsRequest } from './support/observatory-insights-fixture';
import {
  contentLink,
  expectPath,
  isPhoneLayout,
  openDestination,
  openTab,
  pageHeading,
  sectionTab,
} from './support/observatory-nav';

const datasetId = '11111111-1111-4111-8111-111111111111';
const actionId = '22222222-2222-4222-8222-222222222222';
const observedAt = '2026-10-21T00:00:00.000Z';
const csrfToken = 'fixture-evaluation-csrf-token-0123456789abcdef';
const suiteId = '22222222-2222-4222-8222-222222222222';
const evaluatorId = '33333333-3333-4333-8333-333333333333';
const caseId = '44444444-4444-4444-8444-444444444444';
// Exact deterministic Observatory job ID observed in the composed provider
// response. Its UUID-shaped value intentionally has no RFC marker bits.
const jobId = 'aad8f7e5-52ca-6190-4d92-4ca1324f8e94';
const resultId = '66666666-6666-4666-8666-666666666666';
const attemptId = '77777777-7777-4777-8777-777777777777';
const scoreId = '88888888-8888-4888-8888-888888888888';
const authRecordId = '99999999-9999-4999-8999-999999999999';
const evaluationCatchupEventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab';

async function startNativeEvaluationSseFixture(): Promise<{
  url: string;
  lastEventIds: string[];
  isCatchupAccepted: () => boolean;
  releaseInitialEvent: () => void;
  close: () => Promise<void>;
}> {
  const lastEventIds: string[] = [];
  let eventDelivered = false;
  let catchupAccepted = false;
  let releaseInitialEvent: (() => void) | null = null;
  const initialEventReleased = new Promise<void>((resolve) => {
    releaseInitialEvent = resolve;
  });
  const server = createServer(async (request, response) => {
    const lastEventId =
      typeof request.headers['last-event-id'] === 'string' ? request.headers['last-event-id'] : '';
    lastEventIds.push(lastEventId);
    const corsOrigin = request.headers.origin ?? '*';
    const headers = {
      'access-control-allow-credentials': 'true',
      'access-control-allow-origin': corsOrigin,
      'cache-control': 'no-store',
      'content-type': 'text/event-stream',
    };
    if (!eventDelivered) {
      await initialEventReleased;
      eventDelivered = true;
      response.writeHead(200, headers);
      response.end(
        `retry: 25\nid: ${evaluationCatchupEventId}\nevent: evaluation.changed\ndata: {"schemaVersion":1,"eventId":"${evaluationCatchupEventId}","eventType":"evaluation.changed","occurredAt":"${observedAt}","resourceType":"evaluation_job","resourceId":"${jobId}","change":"updated","state":"running","capturePolicy":"metadata_only"}\n\n`,
      );
      return;
    }
    if (lastEventId !== evaluationCatchupEventId) {
      response.writeHead(409, { ...headers, 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 'catchup_cursor_required' }));
      return;
    }
    catchupAccepted = true;
    response.writeHead(200, headers);
    response.write('retry: 60000\nevent: heartbeat\ndata: {}\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/evaluation-events`,
    lastEventIds,
    isCatchupAccepted: () => catchupAccepted,
    releaseInitialEvent: () => {
      releaseInitialEvent?.();
      releaseInitialEvent = null;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function startIdleEvaluationSseFixture(): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = createServer((request, response) => {
    const corsOrigin = request.headers.origin ?? '*';
    response.writeHead(200, {
      'access-control-allow-credentials': 'true',
      'access-control-allow-origin': corsOrigin,
      'cache-control': 'no-store',
      'content-type': 'text/event-stream',
    });
    response.write('retry: 60000\nevent: heartbeat\ndata: {}\n\n');
    const keepAlive = setInterval(() => response.write(': heartbeat\n\n'), 10_000);
    response.on('close', () => clearInterval(keepAlive));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/evaluation-events`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function startEvaluationRefreshBurstFixture(
  options: {
    readonly eventCount?: number;
    readonly intervalMs?: number;
    readonly resourceTypes?: ReadonlyArray<'evaluation_suite' | 'evaluation_evaluator' | 'evaluation_job'>;
  } = {},
): Promise<{
  url: string;
  release: () => void;
  close: () => Promise<void>;
}> {
  let release: (() => void) | null = null;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = createServer(async (request, response) => {
    const corsOrigin = request.headers.origin ?? '*';
    response.writeHead(200, {
      'access-control-allow-credentials': 'true',
      'access-control-allow-origin': corsOrigin,
      'cache-control': 'no-store',
      'content-type': 'text/event-stream',
    });
    response.write('retry: 60000\nevent: heartbeat\ndata: {}\n\n');
    await released;
    let eventNumber = 0;
    const eventCount = options.eventCount ?? 12;
    const intervalMs = options.intervalMs ?? 40;
    const resourceTypes = options.resourceTypes ?? ['evaluation_suite'];
    const burst = setInterval(() => {
      eventNumber += 1;
      const resourceType = resourceTypes[(eventNumber - 1) % resourceTypes.length];
      response.write(
        `id: burst-${eventNumber}\nevent: evaluation.changed\ndata: {"schemaVersion":1,"eventId":"aaaaaaaa-aaaa-4aaa-8aaa-${String(eventNumber).padStart(12, '0')}","eventType":"evaluation.changed","occurredAt":"${observedAt}","resourceType":"${resourceType}","resourceId":"${resourceType === 'evaluation_suite' ? suiteId : resourceType === 'evaluation_evaluator' ? evaluatorId : jobId}","change":"updated","state":"active","capturePolicy":"metadata_only"}\n\n`,
      );
      if (eventNumber >= eventCount) clearInterval(burst);
    }, intervalMs);
    response.on('close', () => clearInterval(burst));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/evaluation-events`,
    release: () => {
      release?.();
      release = null;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

const componentBinding = {
  componentId: 'aura.core.api',
  componentVersion: '1.0.0',
  codeRevision: 'rev-core-1',
  imageDigest: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  configurationRevision: 'cfg-core-1',
};
const limits = {
  timeoutMs: 30_000,
  maxConcurrency: 1,
  maxAttempts: 1,
  maxCases: 2,
  maxInputBytes: 0,
  maxOutputBytes: 0,
  maxTokens: 0,
};
const modelBinding = {
  modelId: 'local-fixture-model',
  modelVersion: '1.0.0',
  modelDigest: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
};
const reproducibility = {
  seed: 7,
  clockMode: 'fixed',
  timeZone: 'UTC',
  locale: 'en-US',
  fixtureRevision: 'fixture-1',
  promptRevision: 'prompt-1',
  policyRevision: 'policy-1',
};
const executionProvenance = {
  dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
  suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
  evaluators: [{ evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' }],
  components: [componentBinding],
  model: modelBinding,
  deploymentRevision: 'deploy-fixture-1',
  reproducibility,
};
const runnerExecutionProvenance = {
  ...executionProvenance,
  dataset: { id: datasetId, version: '1.0.0' },
  suite: { id: suiteId, version: '1.0.0' },
};

/** Reads the shell and other areas make on every page; they are not this spec's concern. */
const SHELL_READS =
  /\/api\/v1\/(alert-instances|alert-rules|alert-suppressions|incidents|annotations|dashboards|dashboard-presets|saved-queries|operations\/history|deployments|components|analytics\/metrics|health\/history|runs)$/;
const envelope = (items: unknown[] = []) => ({
  items,
  nextCursor: null,
  snapshotAt: observedAt,
  partial: false,
});
type EvaluationFixtureOptions = {
  anonymous?: boolean;
  evaluationEventsUrl?: string;
  delayAllSuiteRequestsMs?: number;
  suiteAbsentRequests?: number;
  providerSuiteProjection?: boolean;
  providerEvaluatorProjection?: boolean;
  providerUnavailable?: boolean;
  rejectDatasets?: boolean;
  rejectQualification?: boolean;
  deferQualification?: boolean;
  seedAllTables?: boolean;
  jobStatus?: 'queued' | 'running' | 'succeeded' | 'cancelled' | 'failed';
  jobAbsentRequests?: number;
  deferJobSubmit?: boolean;
  deferResult?: boolean;
};
const dataset = {
  schemaVersion: 1,
  resourceType: 'dataset',
  datasetId,
  datasetVersion: '1.0.0',
  sourceKind: 'synthetic',
  scopeIds: ['private'],
  captureClassification: 'metadata_only',
  caseCount: 2,
  retentionMode: 'manual_only',
  provenance: {
    createdByComponent: 'aura.observatory.evaluation_api',
    createdByVersion: '1.0.0',
    sourceDigest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  },
  state: 'active',
  createdAt: observedAt,
};
const caseItem = {
  schemaVersion: 1,
  resourceType: 'case',
  caseId,
  caseVersion: '1.0.0',
  dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
  sourceKind: 'synthetic',
  scopeIds: ['private'],
  captureClassification: 'metadata_only',
  artifactIds: [],
  retentionMode: 'manual_only',
  provenance: dataset.provenance,
  createdAt: observedAt,
};
const suite = {
  schemaVersion: 1,
  resourceType: 'suite',
  suiteId,
  suiteVersion: '1.0.0',
  dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
  evaluators: [{ evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' }],
  componentIds: ['aura.core.api'],
  components: [componentBinding],
  caseBudget: 2,
  timeoutMs: 30_000,
  limits,
  retentionMode: 'manual_only',
  provenance: dataset.provenance,
  state: 'active',
  createdAt: observedAt,
};
const evaluator = {
  schemaVersion: 1,
  resourceType: 'evaluator',
  evaluatorId,
  evaluatorVersion: '1.0.0',
  kind: 'deterministic',
  metric: 'quality.pass_rate',
  componentIds: ['aura.core.api'],
  rubricVersion: '1.0.0',
  calibrationVersion: '1.0.0',
  retentionMode: 'manual_only',
  provenance: dataset.provenance,
  createdAt: observedAt,
};
const job = (status: 'queued' | 'running' | 'succeeded' | 'cancelled' | 'failed') => ({
  schemaVersion: 1,
  resourceType: 'job',
  jobId,
  suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
  status,
  captureClassification: 'metadata_only',
  attemptCount: 1,
  resultCount: status === 'succeeded' ? 1 : 0,
  artifactCount: 0,
  deadlineAt: '2026-10-21T01:00:00.000Z',
  failureCode: status === 'failed' ? 'runner_failed' : null,
  provenance: runnerExecutionProvenance,
  createdAt: observedAt,
  updatedAt: observedAt,
});
const result = {
  schemaVersion: 1,
  resourceType: 'result',
  resultId,
  jobId,
  attemptId,
  status: 'completed',
  captureClassification: 'metadata_only',
  scoreCount: 1,
  artifactCount: 0,
  partialEvidence: false,
  reproducible: true,
  provenance: executionProvenance,
  createdAt: observedAt,
  completedAt: observedAt,
};
const score = {
  schemaVersion: 1,
  resourceType: 'score',
  scoreId,
  resultId,
  caseId,
  evaluator: { evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' },
  component: componentBinding,
  metric: 'quality.pass_rate',
  value: 1,
  outcome: 'pass',
  evidenceStatus: 'observed',
  uncertainty: { method: 'none', lower: 1, upper: 1 },
  scoreDisposition: 'deterministic',
  provenance: executionProvenance,
  createdAt: observedAt,
};
const judgeDefinitionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae';
const calibrationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaba';
const calibration = {
  calibrationId,
  calibrationVersion: '1.0.0',
  dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
  suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
  evaluator: { evaluatorId, evaluatorVersion: '1.0.0', kind: 'local_judge' },
  judgeDefinition: { resourceId: judgeDefinitionId, resourceVersion: '1.0.0' },
  sampleCount: 2,
  agreementRate: 1,
  meanAbsoluteError: 0,
  disagreementRate: 0,
  eligibility: 'eligible',
  advisory: false,
  provenance: dataset.provenance,
  createdAt: observedAt,
};
const qualification = (state: 'qualified' | 'revoked') => ({
  schemaVersion: 1,
  resourceType: 'judge_qualification',
  qualificationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  qualificationVersion: '1.0.0',
  state,
  dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
  suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
  evaluator: { evaluatorId, evaluatorVersion: '1.0.0', kind: 'local_judge' },
  judgeDefinition: { resourceId: judgeDefinitionId, resourceVersion: '1.0.0' },
  calibration: { resourceId: calibrationId, resourceVersion: '1.0.0' },
  calibrationResultId: resultId,
  authorizationRecordId: authRecordId,
  scoreDisposition: state === 'qualified' ? 'calibrated_enabled' : 'advisory_only',
  provenance: dataset.provenance,
  createdAt: observedAt,
});
const reviewItem = {
  schemaVersion: 1,
  resourceType: 'human_review',
  reviewId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
  reviewVersion: '1.0.0',
  calibration: { resourceId: calibrationId, resourceVersion: '1.0.0' },
  caseId,
  resultId,
  scoreId,
  reviewScore: 1,
  reviewOutcome: 'pass',
  reviewLabel: 'accepted',
  disagreement: 'none',
  authorizationRecordId: authRecordId,
  commentArtifactId: null,
  provenance: dataset.provenance,
  createdAt: observedAt,
};
const historyItem = {
  historyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
  resourceType: 'evaluation_job',
  resourceId: jobId,
  resourceVersion: '1.0.0',
  change: 'created',
  state: 'queued',
  occurredAt: observedAt,
};
const artifact = (artifactId: string, purpose: 'judge_prompt' | 'judge_rubric') => ({
  schemaVersion: 1,
  resourceType: 'artifact',
  artifactId,
  artifactVersion: '1.0.0',
  jobId: null,
  resultId: null,
  purpose,
  mediaClassification: 'evaluation_context',
  mediaType: 'text/plain',
  digest: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  byteCount: 32,
  captureClassification: 'metadata_only',
  authorizationRecordId: authRecordId,
  retentionMode: 'manual_only',
  deletionStatus: 'retained',
  provenance: executionProvenance,
  createdAt: observedAt,
});

async function installEvaluationFixture(
  page: Page,
  options: EvaluationFixtureOptions = {},
): Promise<{
  deletionRequests: Array<{ body: Record<string, unknown>; headers: Record<string, string> }>;
  commandRequests: Array<{
    path: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }>;
  evaluationGetRequests: string[];
  /** GET paths the fixture had no handler for (outside SHELL_READS); tests assert this stays empty. */
  unexpectedGetPaths: string[];
  completeJob: () => void;
  getEvaluationEventConnections: () => number;
  restoreSession: () => void;
  releaseJobSubmit: () => void;
  releaseResult: () => void;
  /** True once the held result response has reached the page. */
  resultDelivered: () => boolean;
  releaseQualification: () => void;
}> {
  const idleSse = options.evaluationEventsUrl ? null : await startIdleEvaluationSseFixture();
  page.once('close', () => {
    void idleSse?.close();
  });
  const deletionRequests: Array<{
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }> = [];
  const commandRequests: Array<{
    path: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }> = [];
  const evaluationGetRequests: string[] = [];
  const unexpectedGetPaths: string[] = [];
  let deletionPolls = 0;
  let jobStatus: 'queued' | 'running' | 'succeeded' | 'cancelled' | 'failed' =
    options.jobStatus ?? 'queued';
  let activeSuite: Record<string, unknown> = suite;
  if (options.providerSuiteProjection) {
    const providerProjection = { ...suite } as Record<string, unknown>;
    delete providerProjection['components'];
    delete providerProjection['limits'];
    activeSuite = providerProjection;
  }
  let activeEvaluator: Record<string, unknown> = evaluator;
  if (options.providerEvaluatorProjection) {
    const providerProjection = { ...evaluator } as Record<string, unknown>;
    delete providerProjection['rubricVersion'];
    delete providerProjection['calibrationVersion'];
    activeEvaluator = providerProjection;
  }
  let qualificationState: 'qualified' | 'revoked' | null = options.seedAllTables
    ? 'qualified'
    : null;
  let eventConnections = 0;
  let suiteRequests = 0;
  let jobRequests = 0;
  let loggedOut = options.anonymous ?? false;
  let jobSubmitResolver: (() => void) | null = null;
  let resultResolver: (() => void) | null = null;
  let resultDelivered = false;
  let qualificationResolver: (() => void) | null = null;
  let qualificationRejected = false;
  const insightsLog = createInsightsRequestLog();
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    // The four-tab shell and Quality read the summary endpoints (header Problems count, quality
    // rollup); answer them from the shared insights fixture so every page renders its real state.
    if (
      !loggedOut &&
      (path.includes('/insights/') || path.endsWith('/evaluation/quality')) &&
      (await handleInsightsRequest(route, path, url, request.method(), {}, insightsLog))
    )
      return;
    if (path.endsWith('/auth/logout') && request.method() === 'POST') {
      loggedOut = true;
      await route.fulfill({ status: 204 });
      return;
    }
    if (path.endsWith('/auth/me')) {
      if (loggedOut) {
        await route.fulfill({ status: 401, json: { code: 'session_required' } });
        return;
      }
      await route.fulfill({ json: { csrfToken } });
      return;
    }
    if (path.endsWith('/evaluation/events')) {
      eventConnections += 1;
      if (options.evaluationEventsUrl ?? idleSse?.url) {
        await route.continue({ url: options.evaluationEventsUrl ?? idleSse?.url });
        return;
      }
      await route.abort();
      return;
    }
    if (path.endsWith('/events')) {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
        body: `retry: 60000\nid: 33333333-3333-4333-8333-333333333333\nevent: heartbeat\ndata: {}\n\n`,
      });
      return;
    }
    if (path.endsWith('/overview')) {
      await route.fulfill({
        json: {
          observedAt,
          systemState: 'healthy',
          observationCount: 1,
          runCount: 0,
          latestObservationId: null,
          ingest: {
            state: 'healthy',
            counts: { accepted: 1, rejected: 0, duplicate: 0, malformed: 0, storageFailure: 0 },
            lastAcceptedAt: observedAt,
            lastFailureAt: null,
          },
        },
      });
      return;
    }
    if (path.endsWith('/health/history')) {
      await route.fulfill({ json: envelope() });
      return;
    }
    if (path.endsWith('/runs')) {
      await route.fulfill({ json: { ...envelope(), latestObservationId: null } });
      return;
    }
    if (path.endsWith('/components')) {
      await route.fulfill({ json: { snapshotAt: observedAt, items: [] } });
      return;
    }
    if (path.endsWith('/deployments')) {
      await route.fulfill({ json: envelope() });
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
            maximumScannedRows: 1000,
            executionTimeoutMs: 5000,
          },
          items: [],
        },
      });
      return;
    }
    if (path.includes('/analytics/query')) {
      await route.fulfill({
        json: {
          snapshotAt: observedAt,
          percentileMethod: 'clickhouse_quantile_exact',
          capturePolicy: 'metadata_only',
          query: {},
          series: [],
          breakdowns: [],
          freshness: { latestObservedAt: observedAt, lagMs: 0, state: 'fresh' },
          partial: false,
          partialReasons: [],
          unavailableSignals: [],
          scan: { scannedRows: 0, scanLimit: 1000, executionMs: 1, executionLimitMs: 5000 },
        },
      });
      return;
    }
    if (path.startsWith('/api/v1/evaluation/')) {
      if (request.method() === 'GET') evaluationGetRequests.push(path);
      if (path.endsWith('/datasets') && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        await route.fulfill({ status: 201, json: dataset });
        return;
      }
      if (path.endsWith('/suites') && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        const requestDataset = (body['dataset'] ?? {}) as Record<string, unknown>;
        const requestLimits = (body['limits'] ?? {}) as Record<string, unknown>;
        activeSuite = {
          ...suite,
          suiteId: String(body['suiteId']),
          suiteVersion: String(body['suiteVersion']),
          dataset: {
            resourceId: String(requestDataset['id']),
            resourceVersion: String(requestDataset['version']),
          },
          evaluators: (body['evaluators'] ?? suite.evaluators) as typeof suite.evaluators,
          components: (body['components'] ?? suite.components) as typeof suite.components,
          caseBudget: Number(requestLimits['maxCases']),
          timeoutMs: Number(requestLimits['timeoutMs']),
          limits: requestLimits as typeof suite.limits,
          provenance: (body['provenance'] ?? suite.provenance) as typeof suite.provenance,
        };
        await route.fulfill({ status: 201, json: activeSuite });
        return;
      }
      if (path.endsWith('/jobs') && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        if (options.providerUnavailable) {
          await route.fulfill({
            status: 503,
            json: {
              code: 'provider_unavailable',
              message: 'local judge provider unavailable',
              retryable: true,
            },
          });
          return;
        }
        if (options.deferJobSubmit)
          await new Promise<void>((resolve) => {
            jobSubmitResolver = resolve;
          });
        jobStatus = 'running';
        await route.fulfill({ status: 202, json: job(jobStatus) });
        return;
      }
      if (path.endsWith(`/jobs/${jobId}/cancel`) && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        jobStatus = 'cancelled';
        await route.fulfill({ status: 202, json: job(jobStatus) });
        return;
      }
      if (path.endsWith('/reviews') && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        await route.fulfill({
          status: 201,
          json: {
            schemaVersion: 1,
            resourceType: 'human_review',
            reviewId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
            reviewVersion: '1.0.0',
            calibration: { resourceId: calibrationId, resourceVersion: '1.0.0' },
            caseId,
            resultId,
            scoreId,
            reviewScore: 1,
            reviewOutcome: 'pass',
            reviewLabel: 'accepted',
            disagreement: 'none',
            authorizationRecordId: authRecordId,
            commentArtifactId: null,
            provenance: dataset.provenance,
            createdAt: observedAt,
          },
        });
        return;
      }
      if (path.endsWith('/qualifications') && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        if (options.rejectQualification && !qualificationRejected) {
          qualificationRejected = true;
          if (options.deferQualification)
            await new Promise<void>((resolve) => {
              qualificationResolver = resolve;
            });
          await route.fulfill({
            status: 503,
            json: {
              code: 'evaluation_command_rejected',
              message: 'raw provider diagnostic must not reach the browser',
            },
          });
          return;
        }
        qualificationState = 'qualified';
        await route.fulfill({ status: 201, json: qualification('qualified') });
        return;
      }
      if (
        path.includes('/qualifications/') &&
        path.endsWith('/revoke') &&
        request.method() === 'POST'
      ) {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        commandRequests.push({ path, body, headers: request.headers() });
        qualificationState = 'revoked';
        await route.fulfill({ status: 202, json: qualification('revoked') });
        return;
      }
      if (path.endsWith('/deletion-actions') && request.method() === 'POST') {
        const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
        deletionRequests.push({ body, headers: request.headers() });
        await route.fulfill({
          status: 202,
          json: {
            actionId,
            scope: body['kind'],
            resourceId: null,
            resourceVersion: null,
            cutoff: body['cutoff'] ?? null,
            status: 'queued',
            deletedArtifactCount: 0,
            deletedMetadataCount: 0,
            failureCode: null,
            createdAt: observedAt,
            startedAt: null,
            finishedAt: null,
          },
        });
        return;
      }
      if (path.endsWith(`/deletion-actions/${actionId}`)) {
        deletionPolls += 1;
        await route.fulfill({
          json: {
            actionId,
            scope: 'purge_all',
            resourceId: null,
            resourceVersion: null,
            cutoff: null,
            status: deletionPolls > 1 ? 'succeeded' : 'running',
            deletedArtifactCount: deletionPolls > 1 ? 1 : 0,
            deletedMetadataCount: deletionPolls > 1 ? 1 : 0,
            failureCode: null,
            createdAt: observedAt,
            startedAt: observedAt,
            finishedAt: deletionPolls > 1 ? observedAt : null,
          },
        });
        return;
      }
      if (path.endsWith('/datasets')) {
        if (options.rejectDatasets) {
          await route.fulfill({ status: 503, json: { code: 'evaluation_scope_rejected' } });
          return;
        }
        const pageData = url.searchParams.has('cursor')
          ? { ...dataset, datasetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf' }
          : dataset;
        await route.fulfill({
          json: {
            ...envelope([pageData]),
            nextCursor: url.searchParams.has('cursor') ? null : 'datasets-next',
          },
        });
        return;
      }
      if (path.endsWith('/cases')) {
        await route.fulfill({ json: envelope([caseItem]) });
        return;
      }
      if (path.endsWith('/suites')) {
        suiteRequests += 1;
        const delayMs = options.delayAllSuiteRequestsMs;
        if (delayMs) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        await route.fulfill({
          json: envelope(suiteRequests <= (options.suiteAbsentRequests ?? 0) ? [] : [activeSuite]),
        });
        return;
      }
      if (path.endsWith('/evaluators')) {
        await route.fulfill({ json: envelope([activeEvaluator]) });
        return;
      }
      if (path.endsWith('/jobs')) {
        jobRequests += 1;
        await route.fulfill({ json: envelope(jobRequests <= (options.jobAbsentRequests ?? 0) ? [] : [job(jobStatus)]) });
        return;
      }
      if (path.endsWith('/results')) {
        await route.fulfill({ json: envelope([result]) });
        return;
      }
      if (path.includes('/results/') && !path.endsWith('/scores')) {
        if (options.deferResult)
          await new Promise<void>((resolve) => {
            resultResolver = resolve;
          });
        await route.fulfill({ json: result });
        if (options.deferResult) resultDelivered = true;
        return;
      }
      if (path.endsWith('/scores')) {
        await route.fulfill({ json: envelope([score]) });
        return;
      }
      if (path.endsWith('/calibrations')) {
        await route.fulfill({ json: envelope([calibration]) });
        return;
      }
      if (path.endsWith('/qualifications')) {
        await route.fulfill({
          json: envelope(qualificationState ? [qualification(qualificationState)] : []),
        });
        return;
      }
      if (path.endsWith('/reviews')) {
        await route.fulfill({ json: envelope(options.seedAllTables ? [reviewItem] : []) });
        return;
      }
      if (path.endsWith('/history')) {
        await route.fulfill({ json: envelope(options.seedAllTables ? [historyItem] : []) });
        return;
      }
      if (path.endsWith('/artifacts')) {
        await route.fulfill({
          json: envelope([
            artifact('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac', 'judge_prompt'),
            artifact('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad', 'judge_rubric'),
          ]),
        });
        return;
      }
      await route.fulfill({ json: envelope() });
      return;
    }
    // Shell-level reads of other areas (alerts, incidents, parts...) answer an empty collection
    // instead of the dev server. Any other unserved read is recorded so tests can assert none.
    if (request.method() === 'GET') {
      if (!SHELL_READS.test(path)) unexpectedGetPaths.push(path);
      await route.fulfill({ json: envelope() });
      return;
    }
    await route.continue();
  });
  return {
    deletionRequests,
    commandRequests,
    evaluationGetRequests,
    unexpectedGetPaths,
    completeJob: () => {
      jobStatus = 'succeeded';
    },
    getEvaluationEventConnections: () => eventConnections,
    restoreSession: () => {
      loggedOut = false;
    },
    releaseJobSubmit: () => {
      jobSubmitResolver?.();
      jobSubmitResolver = null;
    },
    releaseResult: () => {
      resultResolver?.();
      resultResolver = null;
    },
    resultDelivered: () => resultDelivered,
    releaseQualification: () => {
      qualificationResolver?.();
      qualificationResolver = null;
    },
  };
}

// The evaluation setup now lives on its own pages under More › Experiments and baselines
// (OBS-Q-07..15), and running checks and their results under Quality (OBS-Q-01..06). The shared
// EvaluationWorkspaceStore is memory-only, so a flow that carries a selection from one page to the
// next (set, suite, judge, then Run checks) navigates inside the app instead of reloading.
const EXPERIMENTS_HUB = '/more/experiments';
const SETUP_PAGES = {
  'Test question sets': { path: `${EXPERIMENTS_HUB}/datasets`, heading: 'Test question sets' },
  'Check suites': { path: `${EXPERIMENTS_HUB}/suites`, heading: 'Check suites' },
  Judges: { path: `${EXPERIMENTS_HUB}/judges`, heading: 'Judges' },
  'Check files': { path: `${EXPERIMENTS_HUB}/artifacts`, heading: 'Check files' },
  'Check jobs': { path: `${EXPERIMENTS_HUB}/jobs`, heading: 'Check jobs' },
  'Human reviews': { path: `${EXPERIMENTS_HUB}/reviews`, heading: 'Human reviews' },
  'Judge qualification': { path: `${EXPERIMENTS_HUB}/qualification`, heading: 'Judge qualification' },
} as const;
type SetupSection = keyof typeof SETUP_PAGES;
type SetupVia = 'link' | 'keyboard' | 'picker';

const runnerValues = [
  ['Model', modelBinding.modelId],
  ['Model version', modelBinding.modelVersion],
  ['Model digest', modelBinding.modelDigest],
  ['Deployment revision', 'deploy-fixture-1'],
  ['Seed', '7'],
  ['Fixture revision', 'fixture-1'],
  ['Prompt revision', 'prompt-1'],
  ['Policy revision', 'policy-1'],
] as const;

const promptArtifactId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac';
const rubricArtifactId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad';

function main(page: Page): Locator {
  return page.getByRole('main');
}

/** A toast (the visible stack, not its screen-reader announcement). */
function toast(page: Page, text: string | RegExp): Locator {
  return page.getByRole('region', { name: 'Notifications' }).getByText(text);
}

/** Back to the Experiments and baselines hub the way the owner does: the back link, else More. */
async function returnToHub(page: Page): Promise<void> {
  await expect(pageHeading(page)).toBeVisible();
  if (new URL(page.url()).pathname === EXPERIMENTS_HUB) return;
  const back = main(page).getByRole('link', { name: 'Back to Experiments and baselines', exact: true });
  if (await back.isVisible()) await back.click();
  else await openDestination(page, 'Experiments and baselines');
  await expectPath(page, EXPERIMENTS_HUB);
  await expect(pageHeading(page)).toHaveText('Experiments and baselines');
}

/**
 * Opens one setup page from the hub: its card link (any width), the desktop section list by
 * keyboard, or the phone "Section" picker.
 */
async function openEvaluationSetup(page: Page, section: SetupSection, via: SetupVia = 'link'): Promise<void> {
  await returnToHub(page);
  if (via === 'picker') {
    await page.getByLabel('Section', { exact: true }).selectOption({ label: section });
  } else {
    const link =
      via === 'keyboard'
        ? page.getByRole('navigation', { name: 'Experiments and baselines sections' }).getByRole('link', { name: section, exact: true })
        : page.getByRole('list', { name: 'Sections', exact: true }).getByRole('link', { name: section, exact: true });
    if (via === 'keyboard') {
      await link.focus();
      await page.keyboard.press('Enter');
    } else {
      await link.click();
    }
  }
  await expectPath(page, SETUP_PAGES[section].path);
  await expect(pageHeading(page)).toHaveText(SETUP_PAGES[section].heading);
}

/** Opens a closed <details> disclosure by its summary text. */
async function openDisclosure(scope: Locator, summary: string): Promise<void> {
  await scope.getByText(summary, { exact: true }).click();
}

/** "Use this version" on the first row of a setup list; the button reads its in-use label after. */
async function useFirstVersion(page: Page, list: 'Check suites' | 'Judges', inUseLabel: string): Promise<Locator> {
  const row = main(page).getByRole('list', { name: list, exact: true }).getByRole('listitem').first();
  const button = row.getByRole('button', { name: /^(Use this version|In use for )/ });
  await expect(button).toBeVisible();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toContainText(inUseLabel);
  return button;
}

function evaluationRows(page: Page, list: string): Locator {
  return main(page).getByRole('list', { name: list, exact: true }).getByRole('listitem');
}

function overflowWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** Header account menu, then Sign out (OBS-H-11). */
async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: "You're signed out of the Observatory" })).toBeVisible();
}

function commandsTo(fixture: { commandRequests: Array<{ path: string }> }, suffix: string): number {
  return fixture.commandRequests.filter((request) => request.path.endsWith(suffix)).length;
}

/**
 * The old "inspect cases → select suite → select evaluator → bind runner metadata" flow: see the
 * set's questions, use the suite and the judge, then Check jobs › Run checks opens Quality's
 * "Run checks now" with that selection. The 8 runner details are typed in explicitly.
 */
async function prepareRunChecks(page: Page): Promise<Locator> {
  await page.goto(SETUP_PAGES['Test question sets'].path);
  await expect(pageHeading(page)).toHaveText('Test question sets');
  await evaluationRows(page, 'Test question sets').first().getByRole('link', { name: 'See questions' }).click();
  await expectPath(page, `${SETUP_PAGES['Test question sets'].path}/${datasetId}`);
  await expect(main(page).getByRole('row', { name: /Question 1/ })).toBeVisible();
  await openEvaluationSetup(page, 'Check suites');
  await useFirstVersion(page, 'Check suites', 'In use for the next run');
  await openEvaluationSetup(page, 'Judges');
  await useFirstVersion(page, 'Judges', 'In use for new suites');
  await openEvaluationSetup(page, 'Check jobs');
  await main(page).getByRole('link', { name: 'Run checks', exact: true }).first().click();
  await expectPath(page, '/quality');
  const dialog = page.getByRole('dialog', { name: 'Run checks now' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Check suite', { exact: true })).toHaveValue(`${suiteId}@1.0.0`);
  await expect(dialog.getByLabel('Judge', { exact: true })).toHaveValue(`${evaluatorId}@1.0.0`);
  const model = dialog.getByLabel('Model', { exact: true });
  if (!(await model.isVisible())) await openDisclosure(dialog, 'Advanced runner details');
  for (const [label, value] of runnerValues) await dialog.getByLabel(label, { exact: true }).fill(value);
  await expect(dialog.getByRole('button', { name: 'Start checks' })).toBeEnabled();
  return dialog;
}

/** Fills the qualify form (OBS-Q-14): 5 main fields plus the exact IDs under Advanced. */
async function fillQualification(page: Page): Promise<Locator> {
  const form = main(page).getByRole('form', { name: 'Qualify an AI judge' });
  await form.getByLabel('Calibration', { exact: true }).selectOption(calibrationId);
  await form.getByLabel('Model the judge runs on').fill(modelBinding.modelId);
  await form.getByLabel('Judge instructions').selectOption(promptArtifactId);
  await form.getByLabel('Scoring guide').selectOption(rubricArtifactId);
  await form.getByLabel('Owner approval ID').fill(authRecordId);
  await openDisclosure(form, 'Advanced: exact IDs');
  await form.getByLabel('Calibration result ID').fill(resultId);
  await expect(form.getByLabel('Judge definition ID')).toHaveValue(judgeDefinitionId);
  await form.getByLabel('Judge definition version').fill('1.0.0');
  await form.getByLabel('Model version').fill(modelBinding.modelVersion);
  await form.getByLabel('Model digest').fill(modelBinding.modelDigest);
  const qualify = form.getByRole('button', { name: 'Qualify judge' });
  await expect(qualify).not.toHaveAttribute('aria-disabled', 'true');
  return qualify;
}

test.describe('Observatory evaluation setup and checks browser acceptance', () => {
  test('renders the exact persisted provider suite projection for selection', async ({ page }) => {
    await installEvaluationFixture(page, { providerSuiteProjection: true });
    await page.goto(SETUP_PAGES['Check suites'].path);
    await expect(pageHeading(page)).toHaveText('Check suites');
    await expect(evaluationRows(page, 'Check suites')).toHaveCount(1);
    await useFirstVersion(page, 'Check suites', 'In use for the next run');
    await openDisclosure(main(page), 'Technical details');
    await expect(main(page)).toContainText(`${suiteId} 1.0.0`);
  });

  test('renders and selects the exact persisted provider evaluator projection', async ({ page }) => {
    await installEvaluationFixture(page, { providerEvaluatorProjection: true });
    await page.goto(SETUP_PAGES.Judges.path);
    await expect(pageHeading(page)).toHaveText('Judges');
    await expect(evaluationRows(page, 'Judges')).toHaveCount(1);
    await useFirstVersion(page, 'Judges', 'In use for new suites');
    await openDisclosure(main(page), 'Advanced');
    await expect(main(page)).toContainText(evaluatorId);
  });

  test('materializes and selects suites when live events arrive during initial metadata loading', async ({ page }) => {
    const events = await startEvaluationRefreshBurstFixture();
    try {
      const fixture = await installEvaluationFixture(page, {
        delayAllSuiteRequestsMs: 200,
        evaluationEventsUrl: events.url,
      });
      events.release();
      await page.goto(SETUP_PAGES['Check suites'].path);
      await expect(pageHeading(page)).toHaveText('Check suites');
      await useFirstVersion(page, 'Check suites', 'In use for the next run');
      await expect
        .poll(() => fixture.evaluationGetRequests.filter((path) => path.endsWith('/suites')).length)
        .toBeGreaterThan(1);
    } finally {
      await events.close();
    }
  });

  test('reconciles a missing suite without starving on a live replay burst', async ({ page }) => {
    const events = await startEvaluationRefreshBurstFixture({ eventCount: 500, intervalMs: 20 });
    try {
      const fixture = await installEvaluationFixture(page, {
        delayAllSuiteRequestsMs: 300,
        evaluationEventsUrl: events.url,
        suiteAbsentRequests: 4,
      });
      await page.goto(SETUP_PAGES['Check suites'].path);
      await expect(pageHeading(page)).toHaveText('Check suites');
      await expect(main(page).getByText('No suites yet', { exact: true })).toBeVisible();

      events.release();
      await expect
        .poll(
          () => fixture.evaluationGetRequests.filter((path) => path.endsWith('/suites')).length,
          { timeout: 5_000 },
        )
        .toBeGreaterThan(1);
      const row = evaluationRows(page, 'Check suites').first();
      await expect(row).toBeVisible({ timeout: 5_000 });
      const button = row.getByRole('button', { name: /^(Use this version|In use for )/ });
      await button.click({ timeout: 5_000 });
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    } finally {
      await events.close();
    }
  });

  test('walks every setup section by keyboard or section picker, fits narrow widths, and confirms check data cleanup', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page, { seedAllTables: true });
    await page.goto(EXPERIMENTS_HUB);
    await expect(pageHeading(page)).toHaveText('Experiments and baselines');
    const viewport = page.viewportSize() ?? { width: 1280, height: 900 };
    const phone = isPhoneLayout(page);
    const sectionList = page.getByRole('navigation', { name: 'Experiments and baselines sections' });
    if (phone) {
      // Phones get one "Section" picker instead of the side list (W2ObsQExpPhone).
      await expect(sectionList).toBeHidden();
      await expect(page.getByLabel('Section', { exact: true })).toBeVisible();
    } else {
      await expect(sectionList).toBeVisible();
      await expect(sectionList.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    }

    for (const section of Object.keys(SETUP_PAGES) as SetupSection[]) {
      await openEvaluationSetup(page, section, phone ? 'picker' : 'keyboard');
      switch (section) {
        case 'Test question sets':
        case 'Check suites':
        case 'Judges':
        case 'Check jobs':
          await expect(evaluationRows(page, section).first()).toBeVisible();
          break;
        case 'Check files':
          await expect(main(page).getByRole('columnheader')).toHaveText(['File', 'Belongs to', 'Type', 'Size', 'Fingerprint', 'Status']);
          await expect(main(page).getByRole('row', { name: /Judge instructions/ })).toBeVisible();
          await expect(main(page).getByRole('row', { name: /Scoring guide/ })).toBeVisible();
          break;
        case 'Human reviews':
          await expect(main(page).getByRole('heading', { name: 'Your reviews' })).toBeVisible();
          await expect(main(page).getByRole('heading', { name: 'Calibration results' })).toBeVisible();
          break;
        case 'Judge qualification':
          await expect(main(page).getByRole('heading', { name: 'Qualification history' })).toBeVisible();
          await expect(main(page).getByText('Trusted', { exact: true })).toBeVisible();
          break;
        default: {
          // A new setup section must get its own content check here.
          const unchecked: never = section;
          throw new Error(`No content check for setup section ${String(unchecked)}`);
        }
      }
      for (const width of [viewport.width, 320]) {
        await page.setViewportSize({ width, height: viewport.height });
        await expect(pageHeading(page)).toHaveText(SETUP_PAGES[section].heading);
        expect(await overflowWidth(page)).toBeLessThanOrEqual(2);
      }
      await page.setViewportSize(viewport);
    }

    // Every setup page was served by the fixture: no read fell through to an empty answer.
    expect(fixture.unexpectedGetPaths).toEqual([]);

    // The set's questions table keeps its columns at 320px.
    await openEvaluationSetup(page, 'Test question sets');
    await evaluationRows(page, 'Test question sets').first().getByRole('link', { name: 'See questions' }).click();
    await expect(main(page).getByRole('columnheader')).toHaveText(['Question', 'Question ID', 'Version', 'Files']);
    await page.setViewportSize({ width: 320, height: viewport.height });
    expect(await overflowWidth(page)).toBeLessThanOrEqual(2);
    await page.setViewportSize(viewport);

    // The old in-workspace Data retention tab is the Quality check data card on Storage and cleanup.
    await openDestination(page, 'Storage and cleanup');
    const card = main(page).getByRole('region', { name: 'Quality check data' });
    await expect(card).toBeVisible();
    await card.getByLabel('Delete check data from before').fill('2026-10-01T00:00');
    const deleteOlder = card.getByRole('button', { name: 'Delete older check data', exact: true });
    await deleteOlder.scrollIntoViewIfNeeded();
    await deleteOlder.click();
    const deletionDialog = page.getByRole('alertdialog', { name: /^Delete check data from before/ });
    await expect(deletionDialog).toContainText('Results, scores and files from before');
    await expect(deletionDialog).toContainText("This can't be undone.");
    await expect(deletionDialog).toContainText('Kept: suites, judges, baselines and the audit history.');
    await expect(deletionDialog.getByRole('button', { name: 'Keep it', exact: true })).toBeFocused();
    await expect.poll(() => fixture.deletionRequests.length).toBe(0);
    await page.keyboard.press('Escape');
    await expect(deletionDialog).toBeHidden();
    await expect(deleteOlder).toBeFocused();
    await deleteOlder.click();
    await deletionDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => fixture.deletionRequests.length).toBe(1);
    expect(fixture.deletionRequests[0]?.body['kind']).toBe('cutoff');
    expect(fixture.deletionRequests[0]?.headers['x-observatory-csrf']).toBe(csrfToken);
    expect(fixture.deletionRequests[0]?.headers['idempotency-key']).toBeTruthy();
    expect(fixture.deletionRequests[0]?.headers['x-observatory-confirmation']).toBe(
      'DELETE_EVALUATION_ARTIFACTS',
    );
    await expect(card.getByText('Check data cleaned up', { exact: true })).toBeVisible({ timeout: 10_000 });

    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      url: location.href,
    }));
    expect(storage.local.join(' ')).not.toMatch(/dataset|evaluation|api/i);
    expect(storage.session.join(' ')).not.toMatch(/dataset|evaluation|api/i);
    expect(storage.url).not.toMatch(/token|credential|secret/i);
    const axe = await new AxeBuilder({ page }).include('main').analyze();
    expect(axe.violations).toEqual([]);
    const deleteAll = card.getByRole('button', { name: 'Delete all check data', exact: true });
    for (const equivalentWidth of [640, 320]) {
      await page.setViewportSize({ width: equivalentWidth, height: viewport.height });
      await expect(card).toBeVisible();
      // Reach the action by keyboard so the focus ring is the one keyboard users see.
      await deleteAll.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(deleteAll).toBeFocused();
      const layout = await deleteAll.evaluate((action) => {
        const rect = action.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          actionReachable: rect.width > 0 && rect.height > 0,
          focusOutline: getComputedStyle(action).outlineStyle,
        };
      });
      expect(layout.overflow).toBeLessThanOrEqual(2);
      expect(layout.actionReachable).toBe(true);
      expect(layout.focusOutline).not.toBe('none');
    }
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(card).toBeVisible();
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--on-danger').trim(),
      ),
    ).toBe('#2a111b');
  });

  test('walks authoritative dataset, case, suite, judge, job progress, and finished result pages', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page);
    const dialog = await prepareRunChecks(page);
    await expect.poll(() => fixture.getEvaluationEventConnections()).toBeGreaterThan(0);
    await dialog.getByRole('button', { name: 'Start checks' }).click();
    await expect.poll(() => commandsTo(fixture, '/jobs')).toBe(1);
    const submission = fixture.commandRequests.find((request) => request.path.endsWith('/jobs'));
    expect(submission?.body).toMatchObject({
      requestId: expect.any(String),
      dataset: { id: datasetId, version: '1.0.0' },
      suite: { id: suiteId, version: '1.0.0' },
      evaluator: { id: evaluatorId, version: '1.0.0' },
      captureClassification: 'metadata_only',
    });
    const requestData = submission?.body['requestData'] as Record<string, unknown>;
    expect(requestData['caseIds']).toEqual([caseId]);
    expect((requestData['provenance'] as Record<string, unknown>)['model']).toEqual(modelBinding);
    await expect(dialog).toBeHidden();
    await expect(toast(page, /^Checks started on /)).toBeVisible();

    await openEvaluationSetup(page, 'Check jobs');
    const jobRow = evaluationRows(page, 'Check jobs').first();
    await expect(jobRow).toContainText('Running');
    await openDisclosure(main(page), 'Advanced');
    await expect(main(page)).toContainText(jobId);
    fixture.completeJob();
    await page.getByRole('banner').getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(jobRow).toContainText('Done');

    await openTab(page, 'Quality');
    await contentLink(page, 'Check history').click();
    await expectPath(page, '/quality/history');
    await main(page).getByRole('link', { name: /1 score/ }).first().click();
    await expectPath(page, `/quality/runs/${resultId}`);
    await expect(main(page).getByRole('heading', { name: 'Scores', exact: true })).toBeVisible();
    await expect(main(page).getByRole('row', { name: /^Question 1/ })).toBeVisible();
  });

  test('composes an authoritative immutable suite with bounded metadata', async ({ page }) => {
    const fixture = await installEvaluationFixture(page);
    await page.goto(SETUP_PAGES['Check suites'].path);
    await main(page).getByRole('link', { name: 'New suite' }).first().click();
    await expectPath(page, `${SETUP_PAGES['Check suites'].path}/new`);
    await expect(pageHeading(page)).toHaveText('New check suite');
    const form = main(page).getByRole('form', { name: 'New check suite' });
    await form.getByLabel('Test question set').selectOption(`${datasetId}|1.0.0`);
    await form.getByLabel('Judge', { exact: true }).selectOption(`${evaluatorId}|1.0.0`);
    await form.getByLabel('Version', { exact: true }).fill('2.0.0');
    await form.getByLabel('Pass mark', { exact: true }).fill('0.8');
    await openDisclosure(form, 'Limits · defaults are fine for most suites');
    // The form asks for whole minutes, so the 30 s limit of the old form is now its 1 minute minimum.
    for (const [label, value] of [
      ['Questions per run', '2'],
      ['Most questions allowed', '2'],
      ['Time limit (minutes)', '1'],
      ['Checks at the same time', '1'],
      ['Tries per question', '1'],
      ['Largest question (KB)', '0'],
      ['Largest answer (KB)', '0'],
      ['Longest answer (tokens)', '0'],
    ] as const)
      await form.getByLabel(label, { exact: true }).fill(value);
    await openDisclosure(form, 'Advanced: which part of Aura, and where it came from');
    for (const [label, value] of [
      ['Part of Aura (component ID)', 'aura.core.api'],
      ['Component version', '1.0.0'],
      ['Code revision', 'rev-core-1'],
      ['Image digest', componentBinding.imageDigest],
      ['Configuration revision', 'cfg-core-1'],
      ['Created by (component)', 'aura.observatory.evaluation_api'],
      ['Created by (version)', '1.0.0'],
      ['Source digest', dataset.provenance.sourceDigest],
    ] as const)
      await form.getByLabel(label, { exact: true }).fill(value);
    await expect(form.getByLabel('Measure key')).toHaveValue('quality.pass_rate');
    await expect(form.getByText(/must be at least the pass mark/)).toBeVisible();
    await expect(form.getByRole('status').filter({ hasText: 'Ready to create' })).toBeVisible();
    const create = form.getByRole('button', { name: 'Create suite' });
    await create.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => commandsTo(fixture, '/suites')).toBe(1);
    const request = fixture.commandRequests.find((item) => item.path.endsWith('/suites'));
    expect(request?.body).toMatchObject({
      suiteVersion: '2.0.0',
      dataset: { id: datasetId, version: '1.0.0' },
      evaluators: [{ evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' }],
      components: [componentBinding],
      limits: { ...limits, timeoutMs: 60_000 },
      manualThresholds: { 'quality.pass_rate': 0.8 },
      retentionMode: 'manual_only',
      provenance: {
        createdByComponent: 'aura.observatory.evaluation_api',
        createdByVersion: '1.0.0',
        sourceDigest: dataset.provenance.sourceDigest,
      },
    });
    expect(request?.body['suiteId']).not.toBe(suiteId);
    const createdSuiteId = String(request?.body['suiteId']);
    await expectPath(page, SETUP_PAGES['Check suites'].path);
    const created = main(page).getByRole('status').filter({ hasText: 'Suite created:' });
    await expect(created).toContainText('Suite created: Sample set checks 2.0.0');
    await expect(created).toContainText('80% or more of answers pass (averaged)');
    await expect(created).toContainText('1 min per run · 1 at once · 1 try');
    await openDisclosure(main(page), 'Technical details');
    await expect(main(page)).toContainText(`${createdSuiteId} 2.0.0`);
    const runWithIt = created.getByRole('link', { name: 'Run checks with it' });
    if (isPhoneLayout(page)) {
      await page.setViewportSize({ width: 320, height: 900 });
      const layout = await created.evaluate((summary) => {
        const rect = summary.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          summaryOverflow: summary.scrollWidth - summary.clientWidth,
          summaryHeight: rect.height,
        };
      });
      expect(layout.overflow).toBeLessThanOrEqual(2);
      expect(layout.summaryOverflow).toBeLessThanOrEqual(2);
      expect(layout.summaryHeight).toBeGreaterThan(0);
      const actionBox = await runWithIt.boundingBox();
      expect((actionBox?.width ?? 0) > 0 && (actionBox?.height ?? 0) > 0).toBe(true);
    }
    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
    }));
    expect(storage.local.join(' ')).not.toMatch(/suite|dataset|evaluation|api/i);
    expect(storage.session.join(' ')).not.toMatch(/suite|dataset|evaluation|api/i);
  });

  test('keeps invalid suite metadata from saving, focuses the first invalid control, and avoids compact overflow', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page);
    await page.goto(`${SETUP_PAGES['Check suites'].path}/new`);
    await expect(pageHeading(page)).toHaveText('New check suite');
    const form = main(page).getByRole('form', { name: 'New check suite' });
    const check = form.getByRole('button', { name: 'Check what is missing' });
    // Defaults copy the newest suite's part of Aura; only the source digest is left to fill in.
    await check.click();
    await expect(form.getByLabel('Source digest', { exact: true })).toBeFocused();
    await form.getByLabel('Version', { exact: true }).fill('not-semver');
    await form.getByLabel('Image digest', { exact: true }).fill('not-a-digest');
    await openDisclosure(form, 'Limits · defaults are fine for most suites');
    await form.getByLabel('Questions per run', { exact: true }).fill('0');
    await check.click();
    await expect(form.getByLabel('Version', { exact: true })).toBeFocused();
    await expect(
      form.getByRole('alert').filter({ hasText: /things to fix before you can create this suite/ }),
    ).toBeVisible();
    await form.getByRole('button', { name: 'Create suite' }).click();
    await expect(form.getByLabel('Version', { exact: true })).toBeFocused();
    await page.setViewportSize({ width: 320, height: 900 });
    expect(await overflowWidth(page)).toBeLessThanOrEqual(2);
    const suiteFormBounds = await form.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    });
    expect(suiteFormBounds.left).toBeGreaterThanOrEqual(0);
    expect(suiteFormBounds.right).toBeLessThanOrEqual(320);
    expect(suiteFormBounds.width).toBeGreaterThan(0);
    const checkBox = await check.boundingBox();
    expect((checkBox?.width ?? 0) > 0 && (checkBox?.height ?? 0) > 0).toBe(true);
    expect(commandsTo(fixture, '/suites')).toBe(0);
  });

  test('cancels a running job with exact confirmation and stable idempotency', async ({ page }) => {
    const fixture = await installEvaluationFixture(page);
    const dialog = await prepareRunChecks(page);
    await dialog.getByRole('button', { name: 'Start checks' }).click();
    await expect(dialog).toBeHidden();
    await openEvaluationSetup(page, 'Check jobs');
    const jobRow = evaluationRows(page, 'Check jobs').first();
    await expect(jobRow).toContainText('Running');
    const cancelJob = jobRow.getByRole('button', { name: 'Cancel', exact: true });
    await cancelJob.click();
    const cancelDialog = page.getByRole('alertdialog', { name: 'Stop checks on “Sample set checks”?' });
    await expect(cancelDialog).toContainText('Sample set checks · check job started');
    await expect(cancelDialog).toContainText('Only this job');
    await expect(cancelDialog).toContainText('It stops and shows as cancelled. Results so far are kept.');
    await expect.poll(() => commandsTo(fixture, `/jobs/${jobId}/cancel`)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(cancelDialog).toBeHidden();
    await expect(cancelJob).toBeFocused();
    await cancelJob.click();
    await cancelDialog.getByRole('button', { name: 'Stop checks', exact: true }).click();
    await expect.poll(() => commandsTo(fixture, `/jobs/${jobId}/cancel`)).toBe(1);
    const cancellation = fixture.commandRequests.find((request) =>
      request.path.endsWith(`/jobs/${jobId}/cancel`),
    );
    expect(cancellation?.headers['x-observatory-confirmation']).toBe('cancel-job');
    expect(cancellation?.body).toEqual({ action: 'cancel', reason: 'OWNER_REQUESTED' });
    await expect(cancelDialog).toBeHidden();
    await expect(jobRow).toContainText('Cancelled');
  });

  test('keeps a rejected evaluation command recoverable inside its confirmation dialog', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page, {
      rejectQualification: true,
      deferQualification: true,
    });
    await page.goto(SETUP_PAGES['Judge qualification'].path);
    await expect(pageHeading(page)).toHaveText('Judge qualification');
    const qualify = await fillQualification(page);
    await qualify.click();
    const dialog = page.getByRole('alertdialog', { name: 'Trust this AI judge?' });
    await expect(dialog).toContainText(`Pass rate judge · ${calibrationId}`);
    await expect(dialog).toContainText('Quality scores from this judge');
    await expect(dialog).toContainText(
      'Its scores start counting on Quality for the exact setup picked in this form.',
    );
    await expect.poll(() => commandsTo(fixture, '/qualifications')).toBe(0);

    const confirm = dialog.getByRole('button', { name: 'Qualify judge', exact: true });
    await confirm.click();
    await expect.poll(() => commandsTo(fixture, '/qualifications')).toBe(1);
    await expect(dialog.getByRole('button', { name: 'Working…' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Working…' }).click({ force: true });
    await expect.poll(() => commandsTo(fixture, '/qualifications')).toBe(1);

    fixture.releaseQualification();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('alert')).toContainText("Couldn't qualify the judge");
    await expect(dialog.getByRole('alert')).toContainText(
      "The calibration may no longer be trusted, or the check service didn't answer. Pick another calibration or try again.",
    );
    await expect(dialog).not.toContainText(/raw provider diagnostic|evaluation_command_rejected/i);
    await expect(dialog.getByRole('button', { name: 'Keep it', exact: true })).toBeEnabled();
    const retry = dialog.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeEnabled();
    await retry.focus();
    await expect(retry).toBeFocused();

    await retry.click();
    await expect.poll(() => commandsTo(fixture, '/qualifications')).toBe(2);
    await expect(dialog).toBeHidden();
    await expect(qualify).toBeFocused();
  });

  test('records human review and qualification lifecycle without exposing content', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page);
    await page.goto(SETUP_PAGES['Human reviews'].path);
    await expect(pageHeading(page)).toHaveText('Human reviews');
    const reviewForm = main(page).getByRole('form', { name: 'Record a human review' });
    await reviewForm.getByLabel('Check run').selectOption(resultId);
    const scorePick = reviewForm.getByLabel('Score to review');
    await expect(scorePick).toBeEnabled();
    await scorePick.selectOption(scoreId);
    await reviewForm.getByLabel('Calibration set').selectOption(calibrationId);
    await reviewForm.getByLabel('Your score (0 to 1)').fill('1');
    await reviewForm.getByLabel('Owner approval ID').fill(authRecordId);
    const record = reviewForm.getByRole('button', { name: 'Record review' });
    await expect(record).not.toHaveAttribute('aria-disabled', 'true');
    await record.click();
    await expect.poll(() => commandsTo(fixture, '/reviews')).toBe(1);
    expect(fixture.commandRequests.find((request) => request.path.endsWith('/reviews'))?.body).toMatchObject({
      calibration: { calibrationId, calibrationVersion: '1.0.0' },
      caseId,
      resultId,
      scoreId,
      reviewScore: 1,
      authorizationRecordId: authRecordId,
    });
    await expect(toast(page, 'Review recorded.')).toBeVisible();

    await openEvaluationSetup(page, 'Judge qualification');
    const qualify = await fillQualification(page);
    await qualify.click();
    const qualificationDialog = page.getByRole('alertdialog', { name: 'Trust this AI judge?' });
    await expect(qualificationDialog).toContainText(`Pass rate judge · ${calibrationId}`);
    await expect(qualificationDialog).toContainText(
      'Its scores start counting on Quality for the exact setup picked in this form.',
    );
    await expect.poll(() => commandsTo(fixture, '/qualifications')).toBe(0);
    await qualificationDialog.getByRole('button', { name: 'Qualify judge', exact: true }).click();
    await expect.poll(() => commandsTo(fixture, '/qualifications')).toBe(1);
    expect(fixture.commandRequests.find((request) => request.path.endsWith('/qualifications'))?.body).toMatchObject({
      dataset: { id: datasetId, version: '1.0.0' },
      suite: { id: suiteId, version: '1.0.0' },
      evaluator: { evaluatorId, evaluatorVersion: '1.0.0' },
      calibration: { calibrationId, calibrationVersion: '1.0.0' },
      prompt: { artifactId: promptArtifactId },
      rubric: { artifactId: rubricArtifactId },
      calibrationResultId: resultId,
      authorizationRecordId: authRecordId,
    });
    await expect(qualificationDialog).toBeHidden();
    const history = main(page).getByRole('list', { name: 'Qualification history' });
    await expect(history).toContainText('Trusted');
    const revoke = history.getByRole('button', { name: 'Revoke', exact: true });
    await revoke.click();
    const revokeDialog = page.getByRole('alertdialog', { name: 'Stop trusting this judge?' });
    await expect(revokeDialog).toContainText('This qualification only');
    await expect(revokeDialog).toContainText('Its scores become advice only and stop counting on Quality.');
    await expect.poll(() => commandsTo(fixture, '/revoke')).toBe(0);
    await revokeDialog.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect.poll(() => commandsTo(fixture, '/revoke')).toBe(1);
    expect(
      fixture.commandRequests.find((request) => request.path.endsWith('/revoke'))?.headers[
        'x-observatory-confirmation'
      ],
    ).toBe('revoke-qualification');
    await expect(history).toContainText('Revoked');
    expect(await page.locator('body').textContent()).not.toMatch(
      /prompt content|rubric content|secret|credential/i,
    );
  });

  test('loads the next cursor page and exercises every deletion scope with duplicate-safe commands', async ({
    page,
  }) => {
    // A finished job: only waiting or running jobs offer Cancel instead of Delete.
    const fixture = await installEvaluationFixture(page, { jobStatus: 'succeeded' });
    await page.goto(SETUP_PAGES['Test question sets'].path);
    await expect(pageHeading(page)).toHaveText('Test question sets');
    await expect(evaluationRows(page, 'Test question sets')).toHaveCount(1);
    await main(page).getByRole('button', { name: 'Load more' }).click();
    await expect(evaluationRows(page, 'Test question sets')).toHaveCount(2);
    await openDisclosure(main(page), 'Advanced');
    await expect(main(page)).toContainText('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf');

    const deleteSet = main(page).getByRole('button', { name: 'Delete Sample set version 1.0.0' }).first();
    await deleteSet.click();
    await page.getByRole('alertdialog', { name: 'Delete “Sample set”?' }).getByRole('button', { name: 'Delete set', exact: true }).click();
    await expect.poll(() => fixture.deletionRequests.length).toBe(1);
    // Delete turns back on once the deletion finished (only one cleanup runs at a time).
    await expect(deleteSet).toBeEnabled({ timeout: 10_000 });

    await openEvaluationSetup(page, 'Check suites');
    const deleteSuite = main(page).getByRole('button', { name: 'Delete Sample set checks version 1.0.0' });
    await deleteSuite.click();
    await page.getByRole('alertdialog', { name: 'Delete this check suite?' }).getByRole('button', { name: 'Delete suite', exact: true }).click();
    await expect.poll(() => fixture.deletionRequests.length).toBe(2);
    await expect(deleteSuite).toBeEnabled({ timeout: 10_000 });

    await openEvaluationSetup(page, 'Check jobs');
    const deleteJob = evaluationRows(page, 'Check jobs').first().getByRole('button', { name: /^Delete check job / });
    await deleteJob.click();
    await page.getByRole('alertdialog', { name: 'Delete this check job?' }).getByRole('button', { name: 'Delete job', exact: true }).click();
    await expect.poll(() => fixture.deletionRequests.length).toBe(3);
    await expect(deleteJob).toBeEnabled({ timeout: 10_000 });

    await openDestination(page, 'Storage and cleanup');
    const card = main(page).getByRole('region', { name: 'Quality check data' });
    await expect(card.getByText('Check data cleaned up', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Delete all check data', exact: true }).click();
    const purgeDialog = page.getByRole('alertdialog', { name: 'Delete all check data?' });
    const purge = purgeDialog.getByRole('button', { name: 'Delete all', exact: true });
    await expect(purge).toBeDisabled();
    await purgeDialog.getByLabel('Type delete all check data to confirm').fill('delete all check data');
    await purge.click();
    await expect.poll(() => fixture.deletionRequests.length).toBe(4);
    expect(fixture.deletionRequests.map((request) => request.body['kind'])).toEqual([
      'dataset',
      'suite',
      'job',
      'purge_all',
    ]);
    expect(fixture.deletionRequests[0]?.body['datasetId']).toBe(datasetId);
    expect(fixture.deletionRequests[1]?.body['suiteId']).toBe(suiteId);
    expect(fixture.deletionRequests[2]?.body['jobId']).toBe(jobId);
    expect(
      new Set(fixture.deletionRequests.map((request) => request.headers['idempotency-key'])).size,
    ).toBe(4);
    expect(
      fixture.deletionRequests.every(
        (request) =>
          request.headers['x-observatory-confirmation'] === 'DELETE_EVALUATION_ARTIFACTS',
      ),
    ).toBe(true);
    await expect(card.getByText('Check data cleaned up', { exact: true })).toBeVisible({ timeout: 10_000 });
  });

  test('recovers from an initial signed-out session without exposing evaluation routes', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page, { anonymous: true });
    await page.goto('/quality');
    await expect(page.getByRole('heading', { name: 'Sign in to the Observatory' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in as owner' })).toHaveAttribute(
      'href',
      /auth\/login/,
    );
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);
    expect(fixture.evaluationGetRequests).toEqual([]);
    fixture.restoreSession();
    await page.reload();
    await expect(pageHeading(page)).toHaveText('Quality');
    await expect(sectionTab(page, 'Quality')).toHaveAttribute('aria-current', 'page');
  });

  test('reconnects evaluation SSE with Last-Event-ID and renders disconnected recovery', async ({
    page,
  }) => {
    const nativeSse = await startNativeEvaluationSseFixture();
    try {
      const fixture = await installEvaluationFixture(page, { evaluationEventsUrl: nativeSse.url });
      await page.goto(SETUP_PAGES['Test question sets'].path);
      await expect(evaluationRows(page, 'Test question sets').first()).toBeVisible();
      nativeSse.releaseInitialEvent();
      await expect
        .poll(() => nativeSse.lastEventIds, { timeout: 10000 })
        .toContain(evaluationCatchupEventId);
      await expect.poll(() => nativeSse.isCatchupAccepted(), { timeout: 10000 }).toBe(true);
      expect(fixture.getEvaluationEventConnections()).toBeGreaterThan(1);
      await expect(evaluationRows(page, 'Test question sets').first()).toBeVisible();
    } finally {
      await nativeSse.close();
    }
  });

  test('maps provider-unavailable job admission to bounded recovery copy', async ({ page }) => {
    const fixture = await installEvaluationFixture(page, { providerUnavailable: true });
    const dialog = await prepareRunChecks(page);
    await dialog.getByRole('button', { name: 'Start checks' }).click();
    await expect(dialog.getByRole('alert')).toContainText("Couldn't start the checks");
    await expect(dialog.getByRole('alert')).toContainText("Aura's check service didn't answer. Your choices are kept.");
    await expect(main(page).getByText("The AI judge isn't running", { exact: true })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/provider_unavailable|local judge provider unavailable/);
    expect(commandsTo(fixture, '/jobs')).toBe(1);
  });

  test('prevents duplicate job admission while the first request is uncertain', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page, { deferJobSubmit: true });
    const dialog = await prepareRunChecks(page);
    await dialog.getByRole('button', { name: 'Start checks' }).click();
    await expect.poll(() => commandsTo(fixture, '/jobs')).toBe(1);
    const starting = dialog.getByRole('button', { name: 'Starting…' });
    await expect(starting).toBeDisabled();
    await starting.click({ force: true });
    await expect.poll(() => commandsTo(fixture, '/jobs')).toBe(1);
    fixture.releaseJobSubmit();
    await expect(dialog).toBeHidden();
    await openEvaluationSetup(page, 'Check jobs');
    await expect(evaluationRows(page, 'Check jobs').first()).toContainText('Running');
    expect(commandsTo(fixture, '/jobs')).toBe(1);
  });

  test('retains a submitted job while live list reconciliation catches up', async ({ page }) => {
    const events = await startEvaluationRefreshBurstFixture({
      eventCount: 1,
      resourceTypes: ['evaluation_job'],
    });
    try {
      const fixture = await installEvaluationFixture(page, {
        evaluationEventsUrl: events.url,
        jobAbsentRequests: 4,
      });
      const dialog = await prepareRunChecks(page);
      await expect.poll(() => fixture.getEvaluationEventConnections(), { timeout: 5_000 }).toBeGreaterThan(0);
      await dialog.getByRole('button', { name: 'Start checks' }).click();
      await expect(dialog).toBeHidden();
      await openEvaluationSetup(page, 'Check jobs');
      const row = evaluationRows(page, 'Check jobs').first();
      await expect(row).toBeVisible();
      await openDisclosure(main(page), 'Advanced');
      await expect(main(page)).toContainText(jobId);
      fixture.completeJob();
      events.release();
      await expect(row).toContainText('Done', { timeout: 8_000 });
    } finally {
      await events.close();
    }
  });

  test('clears deferred evaluation responses after sign-out', async ({ page }) => {
    const fixture = await installEvaluationFixture(page, { deferResult: true });
    await page.goto('/quality/history');
    await expect(pageHeading(page)).toHaveText('Check history');
    await main(page).getByRole('link', { name: /1 score/ }).first().click();
    await expectPath(page, `/quality/runs/${resultId}`);
    await signOut(page);
    fixture.releaseResult();
    // Absence only counts once the held response has actually reached the page.
    await expect.poll(() => fixture.resultDelivered()).toBe(true);
    await expect(page.getByRole('heading', { name: "You're signed out of the Observatory" })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('How this run was made');
  });

  test('cancels the remainder of a queued live refresh batch on sign-out', async ({ page }) => {
    const events = await startEvaluationRefreshBurstFixture({
      eventCount: 30,
      intervalMs: 20,
      resourceTypes: ['evaluation_suite', 'evaluation_evaluator'],
    });
    try {
      const fixture = await installEvaluationFixture(page, {
        delayAllSuiteRequestsMs: 1000,
        evaluationEventsUrl: events.url,
      });
      await page.goto(SETUP_PAGES['Check suites'].path);
      await expect(evaluationRows(page, 'Check suites').first()).toBeVisible();
      const initialSuiteGets = fixture.evaluationGetRequests.filter((path) => path.endsWith('/suites')).length;
      const initialEvaluatorGets = fixture.evaluationGetRequests.filter((path) => path.endsWith('/evaluators')).length;
      events.release();
      await expect
        .poll(
          () => fixture.evaluationGetRequests.filter((path) => path.endsWith('/suites')).length,
          { timeout: 5_000 },
        )
        .toBeGreaterThan(initialSuiteGets);
      await signOut(page);
      const requestCountAfterClear = fixture.evaluationGetRequests.length;
      await expect
        .poll(
          () => fixture.evaluationGetRequests.length,
          { timeout: 2_000, intervals: [250, 500] },
        )
        .toBe(requestCountAfterClear);
      expect(fixture.evaluationGetRequests.filter((path) => path.endsWith('/evaluators')).length).toBeGreaterThanOrEqual(
        initialEvaluatorGets,
      );
      expect(await page.locator('body').textContent()).not.toContain('Sample set checks');
    } finally {
      await events.close();
    }
  });

  test('shows sanitized failed-job recovery without exposing causes', async ({ page }) => {
    await installEvaluationFixture(page, { jobStatus: 'failed' });
    await page.goto(SETUP_PAGES['Check jobs'].path);
    const row = evaluationRows(page, 'Check jobs').first();
    await expect(row).toContainText('Failed');
    await expect(row).toContainText('The check runner stopped with an error.');
    const whatHappened = row.getByRole('button', { name: 'What happened' });
    await whatHappened.click();
    await expect(whatHappened).toHaveAttribute('aria-expanded', 'true');
    await expect(row.getByRole('heading', { name: 'Why “Sample set checks” failed' })).toBeVisible();
    await row.getByRole('button', { name: 'Run again' }).click();
    await expectPath(page, '/quality');
    const dialog = page.getByRole('dialog', { name: 'Run checks now' });
    await expect(dialog).toContainText('Filled in from the run you chose.');
    await expect(dialog.getByLabel('Model', { exact: true })).toHaveValue(modelBinding.modelId);
    await expect(dialog.getByRole('button', { name: 'Start checks' })).toBeEnabled();
    expect(await page.locator('body').textContent()).not.toMatch(
      /stack trace|secret|credential|prompt content/i,
    );
  });

  test('keeps storage 503 generic instead of labeling it a judge outage', async ({ page }) => {
    const fixture = await installEvaluationFixture(page, { providerUnavailable: false });
    await page.goto('/quality');
    await expect(pageHeading(page)).toHaveText('Quality');
    await expect.poll(() => fixture.evaluationGetRequests.some((path) => path.endsWith('/datasets'))).toBe(true);
    await expect(main(page).getByRole('heading', { name: 'Latest checks' })).toBeVisible();
    await expect(main(page)).not.toContainText("The AI judge isn't running");
  });

  test('distinguishes rejected scope recovery from a fulfilled partial snapshot', async ({
    page,
  }) => {
    const fixture = await installEvaluationFixture(page, { rejectDatasets: true });
    await page.goto('/quality');
    await expect(pageHeading(page)).toHaveText('Quality');
    const banner = main(page).getByRole('alert').filter({ hasText: "Test question sets couldn't be loaded" });
    await expect(banner).toContainText('The Observatory refused this part of the request.');
    await expect(main(page)).not.toContainText(/Some check data is unavailable/);
    const retry = banner.getByRole('button', { name: 'Retry test question sets' });
    await expect(retry).toBeVisible();
    const initialDatasetGets = fixture.evaluationGetRequests.filter((path) =>
      path.endsWith('/datasets'),
    ).length;
    const initialSuiteGets = fixture.evaluationGetRequests.filter((path) =>
      path.endsWith('/suites'),
    ).length;
    await retry.click();
    await expect
      .poll(() => fixture.evaluationGetRequests.filter((path) => path.endsWith('/datasets')).length)
      .toBe(initialDatasetGets + 1);
    expect(fixture.evaluationGetRequests.filter((path) => path.endsWith('/suites')).length).toBe(
      initialSuiteGets,
    );
  });
});
