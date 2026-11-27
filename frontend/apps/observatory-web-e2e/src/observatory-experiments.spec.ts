import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { createInsightsRequestLog, handleInsightsRequest } from './support/observatory-insights-fixture';
import { expectPath, isPhoneLayout, openDestination, pageHeading } from './support/observatory-nav';

const observedAt = '2026-10-21T09:00:00.000Z';
const experimentId = '11111111-1111-4111-8111-111111111111';
const baselineId = '22222222-2222-4222-8222-222222222222';
const suiteId = '33333333-3333-4333-8333-333333333333';
const resultId = '44444444-4444-4444-8444-444444444444';
const candidateResultId = '55555555-5555-4555-8555-555555555555';
const datasetId = '66666666-6666-4666-8666-666666666666';
const evaluatorId = '77777777-7777-4777-8777-777777777777';
const caseId = '88888888-8888-4888-8888-888888888888';
const evaluationCatchupEventId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac';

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
        `retry: 25\nid: ${evaluationCatchupEventId}\nevent: evaluation.changed\ndata: {"schemaVersion":1,"eventId":"${evaluationCatchupEventId}","eventType":"evaluation.changed","occurredAt":"${observedAt}","resourceType":"evaluation_result","resourceId":"${candidateResultId}","change":"updated","state":"completed","capturePolicy":"metadata_only"}\n\n`,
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
const component = {
  componentId: 'aura.core.api',
  componentVersion: '1.0.0',
  codeRevision: 'code-1',
  imageDigest: 'a'.repeat(64),
  configurationRevision: 'config-1',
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
const evaluator = {
  schemaVersion: 1,
  resourceType: 'evaluator',
  evaluatorId,
  evaluatorVersion: '1.0.0',
  kind: 'deterministic',
  metric: 'quality.pass_rate',
  componentIds: ['aura.core.api'],
  retentionMode: 'manual_only',
  provenance: {
    createdByComponent: 'aura.observatory.evaluator',
    createdByVersion: '1.0.0',
    sourceDigest: 'e'.repeat(64),
  },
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
  components: [component],
  caseBudget: 10,
  timeoutMs: 30000,
  limits: {
    timeoutMs: 30000,
    maxConcurrency: 1,
    maxAttempts: 1,
    maxCases: 10,
    maxInputBytes: 0,
    maxOutputBytes: 0,
    maxTokens: 0,
  },
  retentionMode: 'manual_only',
  provenance: {
    createdByComponent: 'aura.observatory.suite',
    createdByVersion: '1.0.0',
    sourceDigest: 's'.repeat(64),
  },
  state: 'active',
  createdAt: observedAt,
};
const result = (id: string, modelId: string, deploymentRevision: string) => ({
  schemaVersion: 1,
  resourceType: 'result',
  resultId: id,
  jobId: '99999999-9999-4999-8999-999999999999',
  attemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  status: 'completed',
  captureClassification: 'metadata_only',
  scoreCount: 1,
  artifactCount: 0,
  partialEvidence: false,
  reproducible: true,
  provenance: {
    dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
    suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
    evaluators: [{ evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' }],
    components: [component],
    model: { modelId, modelVersion: '1.0.0', modelDigest: 'b'.repeat(64) },
    deploymentRevision,
    reproducibility,
  },
  createdAt: observedAt,
  completedAt: '2026-10-21T09:30:00.000Z',
});
const controlResult = result(resultId, 'control-model', 'deployment-control');
const candidateResult = result(candidateResultId, 'candidate-model', 'deployment-candidate');
const envelope = (items: unknown[] = []) => ({
  items,
  nextCursor: null,
  snapshotAt: observedAt,
  partial: false,
});
const variant = (variantId: string, source: ReturnType<typeof result>) => ({
  variantId,
  components: source.provenance.components,
  model: source.provenance.model,
  configurationRevision: source.provenance.components[0].configurationRevision,
  promptRevision: source.provenance.reproducibility.promptRevision,
  policyRevision: source.provenance.reproducibility.policyRevision,
  deploymentRevision: source.provenance.deploymentRevision,
});
const experiment = {
  schemaVersion: 1,
  resourceType: 'experiment',
  experimentId,
  experimentVersion: '1.0.0',
  state: 'active',
  suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
  variants: [variant('control', controlResult), variant('candidate', candidateResult)],
  cohorts: [{ cohortId: 'cohort-1', caseIds: [caseId] }],
  captureClassification: 'metadata_only',
  retentionMode: 'manual_only',
  provenance: suite.provenance,
  createdAt: observedAt,
};
const threshold = {
  metric: 'quality.pass_rate',
  metricClass: 'quality',
  evaluator: { evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' },
  unit: 'score',
  aggregation: 'mean',
  direction: 'higher_is_better',
  comparisonMode: 'relative',
  thresholdValue: 0.05,
  minimumSampleSize: 1,
  missingEvidencePolicy: 'inconclusive',
};
const baseline = {
  schemaVersion: 1,
  resourceType: 'baseline',
  baselineId,
  baselineVersion: '1.0.0',
  state: 'candidate',
  experiment: { resourceId: experimentId, resourceVersion: '1.0.0' },
  suite: { resourceId: suiteId, resourceVersion: '1.0.0' },
  variantId: 'control',
  cohortIds: ['cohort-1'],
  sourceResultIds: [resultId],
  sourceResultFrom: observedAt,
  sourceResultTo: '2026-10-21T09:30:00.000Z',
  thresholds: [threshold],
  captureClassification: 'metadata_only',
  reproducibility,
  immutable: true,
  promotionMode: 'manual_owner_action',
  manualPromotionRecordId: null,
  promotedAt: null,
  retentionMode: 'manual_only',
  provenance: experiment.provenance,
  createdAt: observedAt,
};
const regression = {
  schemaVersion: 1,
  resourceType: 'regression_decision',
  regressionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  regressionVersion: '1.0.0',
  experiment: { resourceId: experimentId, resourceVersion: '1.0.0' },
  baseline: { resourceId: baselineId, resourceVersion: '1.0.0' },
  variant: variant('candidate', candidateResult),
  cohortIds: ['cohort-1'],
  baselineResultIds: [resultId],
  candidateResultIds: [candidateResultId],
  comparisons: [
    {
      ...threshold,
      baselineValue: 0.94,
      candidateValue: 0.92,
      difference: -0.02,
      relativeChange: -0.02,
      baselineSampleSize: 1,
      candidateSampleSize: 1,
      outcome: 'unchanged',
    },
  ],
  decision: 'unchanged',
  evidenceState: 'complete',
  evidence: [
    { kind: 'result', id: resultId, digest: 'd'.repeat(64), version: '1.0.0' },
    { kind: 'result', id: candidateResultId, digest: 'f'.repeat(64), version: '1.0.0' },
  ],
  attribution: {
    attributionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    attributionVersion: '1.0.0',
    regression: { resourceId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', resourceVersion: '1.0.0' },
    availability: 'available',
    candidates: [
      {
        rank: 1,
        bindingKind: 'deployment',
        componentId: null,
        beforeRevision: 'deployment-control',
        afterRevision: 'deployment-candidate',
        affectedCohortIds: ['cohort-1'],
        unaffectedCohortIds: [],
        evidence: [
          { kind: 'result', id: candidateResultId, digest: 'f'.repeat(64), version: '1.0.0' },
        ],
      },
    ],
    capturePolicy: 'metadata_only',
    createdAt: observedAt,
  },
  capturePolicy: 'metadata_only',
  createdAt: observedAt,
};

async function installFixture(
  page: Page,
  options: { evaluationEventsUrl?: string } = {},
): Promise<{
  promotionRequests: Array<{ headers: Record<string, string>; body: Record<string, unknown> }>;
  experimentRequests: Record<string, unknown>[];
  candidateRequests: Record<string, unknown>[];
  regressionRequests: Record<string, unknown>[];
  expireExperimentSession: () => void;
  triggerIdentityStoreOutage: () => void;
  recoverIdentityStore: () => void;
  getExperimentRequests: () => number;
  completeRetention: () => void;
}> {
  const idleSse = options.evaluationEventsUrl ? null : await startIdleEvaluationSseFixture();
  page.once('close', () => {
    void idleSse?.close();
  });
  const promotionRequests: Array<{
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }> = [];
  const experimentRequests: Record<string, unknown>[] = [];
  const candidateRequests: Record<string, unknown>[] = [];
  const regressionRequests: Record<string, unknown>[] = [];
  let experimentGetRequests = 0;
  let promotionAttempt = 0;
  let baselinePromoted = false;
  let experimentUnauthorized = false;
  let identityStoreUnavailable = false;
  let experimentServiceUnavailable = false;
  let retentionCompleted = false;
  const insightsLog = createInsightsRequestLog();
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    // Header Problems count and Quality's rollup come from the shared insights fixture.
    if (
      (path.includes('/insights/') || path.endsWith('/evaluation/quality')) &&
      (await handleInsightsRequest(route, path, url, request.method(), {}, insightsLog))
    )
      return;
    if (path.endsWith('/auth/me')) {
      if (identityStoreUnavailable) {
        await route.fulfill({ status: 503, json: { code: 'identity_unavailable' } });
        return;
      }
      await route.fulfill({
        json: { csrfToken: 'fixture-evaluation-csrf-token-0123456789abcdef' },
      });
      return;
    }
    if (path.endsWith('/evaluation/events')) {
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
        body: 'retry: 60000\nevent: heartbeat\ndata: {}\n\n',
      });
      return;
    }
    if (path.endsWith('/retention/actions') && request.method() === 'POST') {
      retentionCompleted = true;
      await route.fulfill({
        status: 202,
        json: {
          actionId: '99999999-9999-4999-8999-999999999999',
          action: 'delete_before',
          cutoff: '2026-10-01T00:00:00.000Z',
          status: 'succeeded',
          createdAt: observedAt,
          startedAt: observedAt,
          finishedAt: observedAt,
          deletedObservationCount: 1,
          deletedReceiptCount: 0,
          deletedRunCount: 1,
          failureCode: null,
        },
      });
      return;
    }
    if (path.includes('/retention/actions/')) {
      await route.fulfill({
        json: {
          actionId: '99999999-9999-4999-8999-999999999999',
          action: 'delete_before',
          cutoff: '2026-10-01T00:00:00.000Z',
          status: 'succeeded',
          createdAt: observedAt,
          startedAt: observedAt,
          finishedAt: observedAt,
          deletedObservationCount: 1,
          deletedReceiptCount: 0,
          deletedRunCount: 1,
          failureCode: null,
        },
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
    if (
      path.endsWith('/health/history') ||
      path.endsWith('/runs') ||
      path.endsWith('/components') ||
      path.endsWith('/metrics')
    ) {
      await route.fulfill({ json: envelope() });
      return;
    }
    if (path.endsWith('/analytics/query')) {
      await route.fulfill({ status: 503, json: { code: 'unavailable' } });
      return;
    }
    if (path.endsWith('/evaluation/suites') && request.method() === 'GET') {
      await route.fulfill({ json: envelope([suite]) });
      return;
    }
    if (path.endsWith('/evaluation/evaluators') && request.method() === 'GET') {
      await route.fulfill({ json: envelope([evaluator]) });
      return;
    }
    if (path.endsWith('/evaluation/results') && request.method() === 'GET') {
      await route.fulfill({ json: envelope([controlResult, candidateResult]) });
      return;
    }
    if (path.includes('/evaluation/datasets/') && path.includes('/cases')) {
      await route.fulfill({
        json: envelope([
          {
            schemaVersion: 1,
            resourceType: 'case',
            caseId,
            caseVersion: '1.0.0',
            dataset: { resourceId: datasetId, resourceVersion: '1.0.0' },
            sourceKind: 'synthetic',
            scopeIds: ['public_project'],
            captureClassification: 'metadata_only',
            artifactIds: [],
            retentionMode: 'manual_only',
            provenance: suite.provenance,
            createdAt: observedAt,
          },
        ]),
      });
      return;
    }
    if (path.endsWith('/deployments')) {
      await route.fulfill({
        json: {
          items: [
            {
              deploymentId: 'deployment-control',
              gitCommit: 'commit-control',
              environment: 'test',
              hostId: 'host-1',
              serviceRoles: ['api'],
              firstSeenAt: observedAt,
              lastSeenAt: observedAt,
            },
            {
              deploymentId: 'deployment-candidate',
              gitCommit: 'commit-candidate',
              environment: 'test',
              hostId: 'host-1',
              serviceRoles: ['api'],
              firstSeenAt: observedAt,
              lastSeenAt: observedAt,
            },
          ],
          snapshotAt: observedAt,
        },
      });
      return;
    }
    if (path.endsWith('/evaluation/experiments') && request.method() === 'GET') {
      experimentGetRequests += 1;
      if (experimentUnauthorized) {
        await route.fulfill({ status: 401, json: { code: 'session_required' } });
        return;
      }
      if (experimentServiceUnavailable) {
        experimentServiceUnavailable = false;
        await route.fulfill({ status: 503, json: { code: 'temporarily_unavailable' } });
        return;
      }
      await route.fulfill({ json: envelope(retentionCompleted ? [] : [experiment]) });
      return;
    }
    if (path.endsWith('/evaluation/baselines') && request.method() === 'GET') {
      await route.fulfill({
        json: envelope([
          {
            ...baseline,
            state: baselinePromoted ? 'promoted' : 'candidate',
            manualPromotionRecordId: baselinePromoted
              ? 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
              : null,
            promotedAt: baselinePromoted ? observedAt : null,
          },
        ]),
      });
      return;
    }
    if (path.endsWith('/evaluation/regressions') && request.method() === 'GET') {
      await route.fulfill({ json: envelope([regression]) });
      return;
    }
    if (path.endsWith('/evaluation/history')) {
      await route.fulfill({
        json: envelope([
          {
            historyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            resourceType: 'regression',
            resourceId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            resourceVersion: '1.0.0',
            change: 'comparison_completed',
            state: 'inconclusive',
            occurredAt: observedAt,
          },
        ]),
      });
      return;
    }
    if (path.includes('/attribution')) {
      await route.fulfill({ json: regression.attribution });
      return;
    }
    if (path.endsWith('/evaluation/experiments') && request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      experimentRequests.push(body);
      await route.fulfill({ status: 201, json: { ...experiment, variants: body['variants'] } });
      return;
    }
    if (path.endsWith('/evaluation/baselines') && request.method() === 'POST') {
      candidateRequests.push(request.postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 201, json: baseline });
      return;
    }
    if (path.endsWith('/evaluation/regressions') && request.method() === 'POST') {
      regressionRequests.push(request.postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 201, json: regression });
      return;
    }
    if (path.includes('/promotion')) {
      promotionAttempt += 1;
      promotionRequests.push({
        headers: request.headers(),
        body: request.postDataJSON() as Record<string, unknown>,
      });
      if (promotionAttempt === 1) {
        await route.abort('timedout');
        return;
      }
      baselinePromoted = true;
      await route.fulfill({
        json: {
          ...baseline,
          state: 'promoted',
          manualPromotionRecordId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          promotedAt: observedAt,
        },
      });
      return;
    }
    await route.fulfill({ json: envelope() });
  });
  return {
    promotionRequests,
    experimentRequests,
    candidateRequests,
    regressionRequests,
    expireExperimentSession: () => {
      experimentUnauthorized = true;
    },
    triggerIdentityStoreOutage: () => {
      identityStoreUnavailable = true;
      experimentServiceUnavailable = true;
    },
    recoverIdentityStore: () => {
      identityStoreUnavailable = false;
    },
    getExperimentRequests: () => experimentGetRequests,
    completeRetention: () => {
      retentionCompleted = true;
    },
  };
}

// Experiments and baselines is More › Experiments and baselines (OBS-Q-19..28): a hub plus one
// page per section, with the section list on the left (desktop) or a "Section" picker (phones).
const EXPERIMENTS_HUB = '/more/experiments';
const experimentTitle = 'control-model vs candidate-model';
const SECTION_PATHS = {
  Overview: EXPERIMENTS_HUB,
  Experiments: `${EXPERIMENTS_HUB}/list`,
  Baselines: `${EXPERIMENTS_HUB}/baselines`,
  'Compare with baseline': `${EXPERIMENTS_HUB}/compare`,
  Regressions: `${EXPERIMENTS_HUB}/regressions`,
  History: `${EXPERIMENTS_HUB}/history`,
} as const;
type ExperimentsSection = keyof typeof SECTION_PATHS;

function main(page: Page): Locator {
  return page.getByRole('main');
}

/** A toast (the visible stack, not its screen-reader announcement). */
function toast(page: Page, text: string | RegExp): Locator {
  return page.getByRole('region', { name: 'Notifications' }).getByText(text);
}

/** Opens Experiments and baselines from the More tab, the way the owner gets there. */
async function openExperiments(page: Page): Promise<void> {
  await page.goto('/health');
  await expect(pageHeading(page)).toBeVisible();
  await openDestination(page, 'Experiments and baselines');
  await expect(pageHeading(page)).toHaveText('Experiments and baselines');
}

/** One section of the list (desktop) or the "Section" picker (phones). */
async function openExperimentsSection(page: Page, section: ExperimentsSection): Promise<void> {
  if (isPhoneLayout(page)) {
    await page.getByLabel('Section', { exact: true }).selectOption({ label: section });
  } else {
    await page
      .getByRole('navigation', { name: 'Experiments and baselines sections' })
      .getByRole('link', { name: section, exact: true })
      .click();
  }
  await expectPath(page, SECTION_PATHS[section]);
}

/** The Experiments rows list (the side list also has a group called "Experiments", without headings). */
function experimentRows(page: Page): Locator {
  return main(page)
    .getByRole('list', { name: 'Experiments', exact: true })
    .filter({ has: page.getByRole('heading') });
}

function experimentRow(page: Page): Locator {
  return main(page).getByRole('heading', { name: experimentTitle, exact: true });
}

/** Storage and cleanup › Delete older records (the old Retention delete-before). */
async function deleteRecordsBefore(page: Page, cutoffLocal: string): Promise<void> {
  await openDestination(page, 'Storage and cleanup');
  await main(page).getByLabel('Delete records from before').fill(cutoffLocal);
  await main(page).getByRole('button', { name: 'Delete older records…', exact: true }).click();
  const confirmation = page.getByRole('alertdialog', { name: /^Delete records from before/ });
  const confirm = confirmation.getByRole('button', { name: 'Delete records', exact: true });
  await expect(confirm).toBeDisabled();
  await confirmation.getByLabel('Type DELETE to confirm').fill('DELETE');
  await confirm.click();
  await expect(confirmation).toBeHidden();
}

test.describe('Observatory experiments, baselines, and regressions', () => {
  test('supports responsive navigation and typed irreversible promotion safety', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await openExperiments(page);
    await openExperimentsSection(page, 'Baselines');
    await expect(pageHeading(page)).toHaveText('Baselines');
    const baselines = main(page).getByRole('list', { name: 'Baselines', exact: true });
    const baselineRow = baselines.getByRole('listitem').filter({ hasText: 'control 1.0.0' });
    await expect(baselineRow).toContainText('Candidate');

    // New experiment (OBS-Q-20) with the inline remove confirm (OBS-Q-21).
    await openExperimentsSection(page, 'Experiments');
    await main(page).getByRole('link', { name: 'New experiment', exact: true }).first().click();
    await expectPath(page, `${EXPERIMENTS_HUB}/new`);
    await expect(pageHeading(page)).toHaveText('New experiment');
    const versionsHeading = main(page).getByRole('heading', { name: /^2\. Versions to compare/ });
    await expect(versionsHeading).toContainText('2 of 16, at least 2');
    await main(page).getByRole('button', { name: 'Add version', exact: true }).click();
    await expect(versionsHeading).toContainText('3 of 16, at least 2');
    await expect(main(page).getByRole('button', { name: /^Remove version \d+$/ })).toHaveCount(3);
    await main(page).getByRole('button', { name: 'Remove version 3', exact: true }).click();
    const removal = main(page).getByRole('group', { name: /^Remove version 3\?/ });
    await expect(removal).toContainText('Remove version 3? You can add it back with the same check run.');
    await removal.getByRole('button', { name: 'Remove version', exact: true }).click();
    await expect(versionsHeading).toContainText('2 of 16, at least 2');
    await expect(main(page).getByRole('button', { name: /^Remove version \d+$/ })).toHaveCount(2);

    await main(page).getByLabel('Check suite', { exact: true }).selectOption(`${suiteId}@1.0.0`);
    await main(page).getByLabel('Question group name').fill('cohort-1');
    await main(page)
      .getByRole('group', { name: 'Questions to include' })
      .getByRole('checkbox')
      .check();
    for (const [index, name, source] of [
      [1, 'control', resultId],
      [2, 'candidate', candidateResultId],
    ] as const) {
      const version = main(page).getByRole('group', { name: `Version ${index}`, exact: true });
      await version.getByLabel('Version name').fill(name);
      await version.getByLabel('Based on check run').selectOption(source);
    }
    await main(page).getByText('Advanced: experiment ID and version', { exact: true }).click();
    await main(page).getByLabel('Experiment ID').fill(experimentId);
    await main(page).getByRole('button', { name: 'Create experiment', exact: true }).click();
    await expect.poll(() => fixture.experimentRequests.length).toBe(1);
    const experimentBody = fixture.experimentRequests[0];
    expect(Array.isArray(experimentBody['variants'])).toBe(true);
    expect((experimentBody['variants'] as unknown[]).length).toBeGreaterThanOrEqual(2);
    expect((experimentBody['variants'] as unknown[]).length).toBeLessThanOrEqual(16);
    expect(experimentBody['experimentId']).toBe(experimentId);
    expect(experimentBody['cohorts']).toEqual([{ cohortId: 'cohort-1', caseIds: [caseId] }]);
    expect(experimentBody['captureAuthorization']).toEqual(
      expect.objectContaining({
        captureClassification: 'metadata_only',
        retentionMode: 'manual_only',
      }),
    );
    expect((experimentBody['variants'] as Array<Record<string, unknown>>)[0]['components']).toEqual(
      [component],
    );
    expect(Object.keys(experimentBody).sort()).toEqual(
      [
        'captureAuthorization',
        'cohorts',
        'createdAt',
        'experimentId',
        'experimentVersion',
        'limits',
        'provenance',
        'retentionMode',
        'suite',
        'variants',
      ].sort(),
    );

    // New baseline candidate (OBS-Q-22), opened from the experiment's row.
    await expectPath(page, SECTION_PATHS.Experiments);
    await expect(experimentRow(page)).toBeVisible();
    await main(page)
      .getByRole('link', { name: `Make a baseline candidate from ${experimentTitle}`, exact: true })
      .click();
    await expectPath(page, `${EXPERIMENTS_HUB}/baselines/new`);
    await expect(main(page).getByLabel('Experiment', { exact: true })).toHaveValue(`${experimentId}@1.0.0`);
    await main(page).getByLabel('Version', { exact: true }).selectOption('control');
    await main(page)
      .getByRole('group', { name: 'Question groups' })
      .getByRole('checkbox', { name: /cohort-1/ })
      .check();
    await main(page)
      .getByRole('group', { name: 'Check runs to use' })
      .getByRole('checkbox', { name: /control-model/ })
      .check();
    await main(page).getByLabel('Judge', { exact: true }).selectOption(`${evaluatorId}@1.0.0`);
    await main(page).getByLabel('Pass mark', { exact: true }).fill('0.05');
    await main(page).getByRole('button', { name: 'Create candidate', exact: true }).click();
    await expect.poll(() => fixture.candidateRequests.length).toBe(1);
    expect(fixture.candidateRequests[0]['sourceResultIds']).toEqual([resultId]);
    expect(fixture.candidateRequests[0]['cohortIds']).toEqual(['cohort-1']);
    expect(fixture.candidateRequests[0]['variantId']).toBe('control');
    expect(
      (fixture.candidateRequests[0]['thresholds'] as Array<Record<string, unknown>>)[0][
        'evaluator'
      ],
    ).toEqual({ evaluatorId, evaluatorVersion: '1.0.0', kind: 'deterministic' });
    expect(fixture.candidateRequests[0]['reproducibility']).toEqual(reproducibility);

    // Make baseline (OBS-Q-25): typed confirm, Escape returns focus, an unknown outcome retries
    // with the same idempotency key.
    await expectPath(page, SECTION_PATHS.Baselines);
    const promote = baselineRow.getByRole('button', { name: 'Make baseline…', exact: true });
    await promote.click();
    const dialog = page.getByRole('alertdialog', { name: 'Make “control 1.0.0” the baseline?' });
    await expect(dialog).toContainText("You can't undo this.");
    await expect(dialog).toContainText(
      /at least 0\.05 \(compared with the baseline\), averaged, at least 1 question; missing results count as not sure/,
    );
    await dialog.getByText('Exact details', { exact: true }).click();
    const exactThreshold = dialog.getByRole('listitem').filter({ hasText: 'quality.pass_rate' });
    await expect(exactThreshold).toContainText(`judge ${evaluatorId} 1.0.0`);
    await expect(exactThreshold).toContainText(
      'relative · higher_is_better · 0.05 score · mean · minimum 1 · missing inconclusive',
    );
    const close = dialog.getByRole('button', { name: 'Close', exact: true }).last();
    await close.focus();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(promote).toBeFocused();
    await promote.click();
    const makeBaseline = dialog.getByRole('button', { name: 'Make baseline', exact: true });
    await expect(makeBaseline).toBeDisabled();
    const typed = dialog.getByLabel('Type make baseline to continue');
    await typed.fill('make baseline');
    await expect(makeBaseline).toBeEnabled();
    // Keyboard order inside the dialog: the typed confirm, then Close, then Make baseline.
    await typed.focus();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(makeBaseline).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    await makeBaseline.click();
    await expect.poll(() => fixture.promotionRequests.length).toBe(1);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('alert')).toContainText("We're not sure it worked");
    await expect(dialog.getByRole('button', { name: 'Retry safely', exact: true })).toBeVisible();
    await expect(close).toBeEnabled();
    await close.click();
    await expect(dialog).toBeHidden();
    await promote.click();
    await typed.fill('make baseline');
    await makeBaseline.click();
    await expect.poll(() => fixture.promotionRequests.length).toBe(2);
    expect(fixture.promotionRequests[0].headers['idempotency-key']).toBeTruthy();
    expect(fixture.promotionRequests[1].headers['idempotency-key']).toBe(
      fixture.promotionRequests[0].headers['idempotency-key'],
    );
    expect(fixture.promotionRequests[1].headers['x-observatory-confirmation']).toBe(
      'PROMOTE_IMMUTABLE_BASELINE',
    );
    expect(fixture.promotionRequests[1].body).toEqual(fixture.promotionRequests[0].body);
    await expect(dialog).toBeHidden();
    await expect(toast(page, 'control 1.0.0 is now the baseline.')).toBeVisible();
    await expect(baselineRow).toContainText('In use');
    await expect(baselineRow).toContainText('Locked');

    // Compare with baseline (OBS-Q-26), opened from the promoted baseline.
    await baselineRow.getByRole('link', { name: 'Compare with control 1.0.0', exact: true }).click();
    await expectPath(page, SECTION_PATHS['Compare with baseline']);
    await expect(main(page).getByLabel('Baseline', { exact: true })).toHaveValue(`${baselineId}@1.0.0`);
    await main(page).getByLabel('Version to test').selectOption('candidate');
    await expect(
      main(page).getByRole('group', { name: 'Question groups' }).getByRole('checkbox', { name: /cohort-1/ }),
    ).toBeChecked();
    await main(page)
      .getByRole('group', { name: 'Check runs of this version' })
      .getByRole('checkbox', { name: /candidate-model/ })
      .check();
    await main(page).getByRole('button', { name: 'Compare', exact: true }).click();
    await expect.poll(() => fixture.regressionRequests.length).toBe(1);
    expect(fixture.regressionRequests[0]['variantId']).toBe('candidate');
    expect(fixture.regressionRequests[0]['baselineResultIds']).toEqual([resultId]);
    expect(fixture.regressionRequests[0]['candidateResultIds']).toEqual([candidateResultId]);
    expect(fixture.regressionRequests[0]['cohortIds']).toEqual(['cohort-1']);
    await expect(
      main(page).getByRole('heading', { name: 'candidate is as good as the baseline' }),
    ).toBeFocused();

    // One regression (OBS-Q-27): exact versions and the likely cause.
    await main(page).getByRole('link', { name: 'Find the likely cause' }).click();
    await expectPath(page, `${SECTION_PATHS.Regressions}/${regression.regressionId}`);
    const detail = main(page).getByRole('article', { name: 'candidate: no change' });
    await expect(detail).toBeVisible();
    await detail.getByText('Exact versions used', { exact: true }).click();
    const bindingDefinitions = detail.getByRole('definition');
    await expect(bindingDefinitions.filter({ hasText: 'candidate · parts aura.core.api 1.0.0' })).toBeVisible();
    await expect(bindingDefinitions.filter({ hasText: 'candidate-model · 1.0.0' })).toBeVisible();
    await expect(bindingDefinitions.filter({ hasText: 'deployment-candidate' })).toBeVisible();
    await expect(bindingDefinitions.filter({ hasText: 'config-1' })).toBeVisible();
    await expect(bindingDefinitions.filter({ hasText: 'prompt-1 / policy-1' })).toBeVisible();
    await expect(bindingDefinitions.filter({ hasText: `${evaluatorId} 1.0.0` })).toBeVisible();
    const cause = detail.getByRole('region', { name: 'Likely cause' });
    await expect(cause).toContainText('The deployment changed: deployment-control → deployment-candidate');
    await expect(cause).toContainText('Affects cohort-1');

    // History (OBS-Q-28).
    await openExperimentsSection(page, 'History');
    await expect(pageHeading(page)).toHaveText('History');
    const history = main(page).getByRole('list', { name: 'History, newest first' });
    await expect(history.getByRole('listitem').filter({ hasText: 'Comparison 1.0.0 recorded' })).toContainText('Not sure');
  });

  test('propagates an experiment endpoint 401 into shell sign-in recovery', async ({ page }) => {
    const fixture = await installFixture(page);
    await openExperiments(page);
    await openExperimentsSection(page, 'Experiments');
    await expect(experimentRow(page)).toBeVisible();
    fixture.expireExperimentSession();
    await page.getByRole('banner').getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Your session expired' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in as owner' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(experimentId);
    await expect(page.locator('body')).not.toContainText(experimentTitle);
  });

  test('clears experiment selections and refetches after retention completion', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await openExperiments(page);
    await openExperimentsSection(page, 'Experiments');
    await expect(experimentRow(page)).toBeVisible();
    const initialReads = fixture.getExperimentRequests();
    await deleteRecordsBefore(page, '2026-10-01T00:00');
    await expect(main(page).getByText('Cleanup finished', { exact: true })).toBeVisible();
    await openDestination(page, 'Experiments and baselines');
    await openExperimentsSection(page, 'Experiments');
    await expect.poll(() => fixture.getExperimentRequests()).toBeGreaterThan(initialReads);
    await expect(main(page).getByText('No experiments yet', { exact: true })).toBeVisible();
    await expect(main(page)).not.toContainText(experimentTitle);
    await expect(main(page)).not.toContainText(experimentId);
  });

  test('keeps the workspace usable with metadata-only evaluation SSE and catches up with Last-Event-ID', async ({
    page,
  }) => {
    const nativeSse = await startNativeEvaluationSseFixture();
    try {
      const fixture = await installFixture(page, { evaluationEventsUrl: nativeSse.url });
      await openExperiments(page);
      await openExperimentsSection(page, 'Experiments');
      await expect
        .poll(() => fixture.getExperimentRequests(), { timeout: 10000 })
        .toBeGreaterThan(0);
      await expect(experimentRow(page)).toBeVisible();
      nativeSse.releaseInitialEvent();
      // The native EventSource reconnect carries the persisted cursor; the
      // loopback fixture rejects every reconnect until the exact cursor arrives.
      await expect
        .poll(() => nativeSse.lastEventIds, { timeout: 10000 })
        .toContain(evaluationCatchupEventId);
      await expect.poll(() => nativeSse.isCatchupAccepted(), { timeout: 10000 }).toBe(true);
      await expect(experimentRow(page)).toBeVisible();
      const renderedExperimentShell = (await main(page).textContent()) ?? '';
      expect(renderedExperimentShell).not.toContain('PRIVATE CONTENT VALUE');
      expect(renderedExperimentShell).not.toContain('PRIVATE_PROMPT_MARKER');
    } finally {
      await nativeSse.close();
    }
  });

  test('keeps the authenticated snapshot during a transient 5xx identity-store outage and recovers', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await openExperiments(page);
    await openExperimentsSection(page, 'Experiments');
    await expect(experimentRow(page)).toBeVisible();

    fixture.triggerIdentityStoreOutage();
    const identityProbeStatus = await page.evaluate(
      async () => (await fetch('/api/v1/auth/me', { credentials: 'same-origin' })).status,
    );
    expect(identityProbeStatus).toBe(503);
    const outageRefreshes = fixture.getExperimentRequests();
    const refresh = page.getByRole('banner').getByRole('button', { name: 'Refresh', exact: true });
    await refresh.click();
    await expect.poll(() => fixture.getExperimentRequests()).toBeGreaterThan(outageRefreshes);
    await expect(main(page)).toContainText(
      /Some sources are unavailable|Live updates paused|Showing the last good data|Couldn't refresh/,
    );
    await expect(experimentRow(page)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Account menu/ })).toBeVisible();
    expect(await page.locator('body').textContent()).not.toMatch(
      /session expired|signed out of the Observatory/i,
    );

    fixture.recoverIdentityStore();
    const recoveryRefreshes = fixture.getExperimentRequests();
    await expect(refresh).toBeEnabled();
    await refresh.click();
    await expect.poll(() => fixture.getExperimentRequests()).toBeGreaterThan(recoveryRefreshes);
    await expect(experimentRow(page)).toBeVisible();
  });

  test('keeps the experiment workspace usable at narrow widths and announces empty recovery', async ({
    page,
  }) => {
    await installFixture(page);
    await openExperiments(page);
    await openExperimentsSection(page, 'Experiments');
    await expect(pageHeading(page)).toHaveText('Experiments');
    await expect(experimentRows(page)).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toBeVisible();
    await expect(
      main(page).getByText('Protected repository golden results are not changed.'),
    ).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(page.getByLabel('Section', { exact: true })).toBeVisible();
    const compactLayout = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(compactLayout.documentWidth).toBeLessThanOrEqual(compactLayout.viewportWidth + 1);
    await page.setViewportSize({ width: 640, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    const layout = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(layout.reduced).toBe(true);
  });
});
