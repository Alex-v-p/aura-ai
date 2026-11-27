import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { createInsightsRequestLog, handleInsightsRequest } from './support/observatory-insights-fixture';
import { runDetail, runInspection, traceDetail } from './support/observatory-web-fixture';
import { expectPath, openDestination, pageHeading, sectionTabs } from './support/observatory-nav';

/**
 * More › Automations (OBS-M-06, OBS-M-07; was: Workflows monitoring). Period chips or
 * "Pick dates…" in the owner's own time, summary tiles, step counts, latency, numbers over time,
 * failed steps and recent assistant runs that open the run page (/problems/:runId[/steps]).
 */

const observedAt = '2026-10-28T08:00:00.000Z';
const workflowFrom = '2026-10-27T08:00:00.000Z';
const workflowTo = '2026-10-28T08:00:00.000Z';
/** Same run and trace as the shared fixture's run builders, so the run page can open it. */
const runId = '6f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a01';
const traceId = '0123456789abcdef0123456789abcdef';

const collection = (items: ReadonlyArray<unknown>) => ({ items, nextCursor: null, snapshotAt: observedAt, partial: false });

const workflowSnapshot = {
  snapshotAt: observedAt,
  window: { from: workflowFrom, to: workflowTo, bucket: 'one_hour', bucketSeconds: 3600 },
  lifecycleCounts: [
    { metric: 'workflow_transition_outcome', operation: 'workflow.transition', outcome: 'succeeded', count: 8, partial: false },
    { metric: 'workflow_command_outcome', operation: 'workflow.command', outcome: 'failed', count: 1, partial: false },
  ],
  latencySummaries: [
    {
      metric: 'workflow_wait_lag_ms',
      unit: 'milliseconds',
      availability: 'available',
      partial: false,
      summary: { sampleCount: 8, minimum: 10, maximum: 90, average: 44, p50: 40, p90: 75, p95: 80, p99: 90, ratePerInterval: null, rateIntervalSeconds: null },
    },
  ],
  series: [
    {
      metric: 'workflow_wait_lag_ms',
      unit: 'milliseconds',
      availability: 'available',
      partial: false,
      summary: { sampleCount: 2, minimum: 35, maximum: 52, average: 43.5, p50: 43.5, p90: 50, p95: 51, p99: 52, ratePerInterval: null, rateIntervalSeconds: null },
      points: [
        { startAt: '2026-10-27T08:00:00.000Z', endAt: '2026-10-27T09:00:00.000Z', value: 35, sampleCount: 4, availability: 'available', partial: false },
        { startAt: '2026-10-28T07:00:00.000Z', endAt: '2026-10-28T08:00:00.000Z', value: 52, sampleCount: 4, availability: 'available', partial: false },
      ],
    },
  ],
  failureBreakdowns: [
    { component: 'aura.automation.workflow_step.wait_until', operation: 'resume', outcome: 'failed', errorClass: 'timeout', count: 1, partial: false },
  ],
  recentCorrelations: [
    { metric: 'workflow_agent_run_step_duration_ms', runId, traceId, observedAt, component: 'aura.automation.workflow_step.agent_run', operation: 'execute', outcome: 'succeeded', errorClass: null },
  ],
  freshness: { state: 'fresh', latestObservedAt: observedAt, lagMs: 0 },
  partial: false,
  partialReasons: [],
  unavailableSignals: [],
  limits: {
    defaultWindowHours: 24,
    maximumWindowDays: 31,
    maximumScannedRows: 1000000,
    scannedRows: 12,
    maximumSeries: 12,
    returnedSeries: 1,
    maximumPointsPerSeries: 200,
    returnedPoints: 2,
    maximumFailureBreakdowns: 50,
    returnedFailureBreakdowns: 1,
    maximumRecentCorrelations: 25,
    returnedRecentCorrelations: 1,
    executionLimitMs: 5000,
    executionMs: 4,
    truncatedByExecutionLimit: false,
    truncatedByStorageLimit: false,
  },
  capturePolicy: 'metadata_only',
};

type MonitoringResponse = { readonly status?: number; readonly body: unknown };
type WorkflowFixtureOptions = {
  readonly monitoring?: MonitoringResponse | ReadonlyArray<MonitoringResponse>;
  readonly authStatus?: number;
};

async function installWorkflowFixture(pageHandle: Page, options: WorkflowFixtureOptions = {}): Promise<{ workflowRequests: string[] }> {
  const workflowRequests: string[] = [];
  const insightsLog = createInsightsRequestLog();
  let monitoringIndex = 0;
  await pageHandle.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/auth/me')) {
      await route.fulfill({ status: options.authStatus ?? 200, json: { csrfToken: 'fixture-observatory-csrf-token-0123456789abcdef' } });
      return;
    }
    if (path.endsWith('/events')) {
      // A terminal 204 keeps EventSource from reconnecting forever in a
      // mocked browser run; the page still exercises disconnected-state
      // handling without a retry storm starving Angular navigation.
      await route.fulfill({ status: 204 });
      return;
    }
    if (path.endsWith('/automation/workflows/monitoring')) {
      workflowRequests.push(request.url());
      const configured = options.monitoring;
      const responses: ReadonlyArray<MonitoringResponse> = Array.isArray(configured)
        ? configured
        : configured
          ? [configured as MonitoringResponse]
          : [{ body: workflowSnapshot }];
      const response = responses[Math.min(monitoringIndex++, responses.length - 1)] ?? { body: workflowSnapshot };
      await route.fulfill({ status: response.status ?? 200, json: response.body });
      return;
    }
    if (await handleInsightsRequest(route, path, url, request.method(), {}, insightsLog)) return;
    // The run the "Recent assistant runs" table links to.
    if (path.endsWith(`/runs/${runId}/inspection`)) {
      await route.fulfill({ json: runInspection('metadata', 1, runId) });
      return;
    }
    if (path.endsWith(`/runs/${runId}`)) {
      await route.fulfill({ json: runDetail() });
      return;
    }
    if (path.endsWith(`/traces/${traceId}`)) {
      await route.fulfill({ json: traceDetail() });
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
          ingest: { state: 'healthy', counts: { accepted: 0, rejected: 0, duplicate: 0, malformed: 0, storageFailure: 0 }, lastAcceptedAt: observedAt, lastFailureAt: null },
        },
      });
      return;
    }
    if (path.endsWith('/runs')) {
      await route.fulfill({ json: { items: [], nextCursor: null, snapshotAt: observedAt, latestObservationId: null } });
      return;
    }
    if (request.method() === 'POST') {
      await route.fulfill({ status: 201, json: { ok: true } });
      return;
    }
    // Any other read is an empty collection, so pages show their honest empty state.
    await route.fulfill({ json: collection([]) });
  });
  return { workflowRequests };
}

/** Opens the signed-in app and waits for the header, the section tabs and the h1. */
async function openApp(pageHandle: Page, path = '/health'): Promise<void> {
  await pageHandle.goto(path);
  await expect(pageHandle.getByRole('banner').getByText('Aura Observatory', { exact: true })).toBeVisible();
  await expect(sectionTabs(pageHandle)).toBeVisible();
  await expect(pageHeading(pageHandle)).toBeVisible();
}

async function openWorkflowDashboard(pageHandle: Page, options: WorkflowFixtureOptions = {}): Promise<{ workflowRequests: string[] }> {
  const fixture = await installWorkflowFixture(pageHandle, options);
  await openApp(pageHandle);
  await openDestination(pageHandle, 'Automations');
  await expect(pageHeading(pageHandle)).toHaveText('Automations');
  return fixture;
}

/** The wide table and the phone cards hold the same words; return the one on screen. */
function shown(pageHandle: Page, text: string | RegExp): Locator {
  return pageHandle.getByRole('main').getByText(text).filter({ visible: true }).first();
}

function windowOf(requestUrl: string | undefined): { from: number; to: number } {
  const params = new URL(requestUrl ?? 'http://invalid/').searchParams;
  return { from: Date.parse(params.get('from') ?? ''), to: Date.parse(params.get('to') ?? '') };
}

test.describe('Observatory automations (workflow monitoring)', () => {
  test('opens the bounded automations page from More and keeps period filters in memory', async ({ page }) => {
    const fixture = await installWorkflowFixture(page);
    await openApp(page);
    await openDestination(page, 'Automations');
    await expect(pageHeading(page)).toHaveText('Automations');
    await expect(page.getByRole('heading', { level: 2, name: 'What happened' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Automations summary' })).toBeVisible();
    await expect(shown(page, 'Assistant step · Run')).toBeVisible();
    await expect(shown(page, /Took too long/)).toBeVisible();
    await page.getByText('Show as table', { exact: true }).click();
    await expect(page.getByRole('region', { name: 'Late to resume over time' })).toBeVisible();

    // A preset period asks for exactly that window.
    const before = fixture.workflowRequests.length;
    await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: 'Last 7 days', exact: true }).click();
    await expect.poll(() => fixture.workflowRequests.length).toBeGreaterThan(before);
    const week = windowOf(fixture.workflowRequests.at(-1));
    expect(week.to - week.from).toBe(7 * 24 * 60 * 60 * 1000);

    // Pick dates: in the owner's own time, sent as UTC.
    await page.getByRole('button', { name: 'Pick dates…', exact: true }).click();
    const picker = page.getByRole('form', { name: 'Pick dates' });
    await picker.getByLabel('From', { exact: true }).fill('2026-10-26T08:00');
    await picker.getByLabel('To', { exact: true }).fill('2026-10-28T08:00');
    const afterPreset = fixture.workflowRequests.length;
    await picker.getByRole('button', { name: 'Show', exact: true }).click();
    await expect.poll(() => fixture.workflowRequests.length).toBeGreaterThan(afterPreset);
    const expected = await page.evaluate(() => ({
      from: encodeURIComponent(new Date('2026-10-26T08:00').toISOString()),
      to: encodeURIComponent(new Date('2026-10-28T08:00').toISOString()),
    }));
    expect(fixture.workflowRequests.at(-1)).toContain(`from=${expected.from}`);
    expect(fixture.workflowRequests.at(-1)).toContain(`to=${expected.to}`);
    expect(page.url()).not.toContain('2026-10-26');
    expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });
  });

  test('supports keyboard activation of the automations destination', async ({ page }) => {
    await installWorkflowFixture(page);
    await openApp(page);
    await openDestination(page, 'Automations', true);
    await expectPath(page, '/more/automations');
    await expect(pageHeading(page)).toHaveText('Automations');
    await expect(page.getByRole('heading', { level: 2, name: 'What happened' })).toBeVisible();
  });

  test('keeps partial and stale query evidence explicit', async ({ page }) => {
    await openWorkflowDashboard(page, {
      monitoring: {
        body: {
          ...workflowSnapshot,
          partial: true,
          partialReasons: ['late_data'],
          freshness: { ...workflowSnapshot.freshness, state: 'stale', lagMs: 3600000 },
          limits: { ...workflowSnapshot.limits, truncatedByStorageLimit: true },
        },
      },
    });
    const incomplete = page.getByRole('status').filter({ hasText: 'Some numbers are incomplete' });
    await expect(incomplete).toContainText('Incomplete because some data arrived late.');
    await expect(incomplete).toContainText('The period was too large, so only the first results are shown.');
    await expect(page.getByText('Source is behind', { exact: true })).toBeVisible();
    // The exact source time and lag sit behind the technical details.
    await page.getByText('Show technical details', { exact: true }).click();
    await expect(page.getByText(/newest record 2026-10-28 08:00:00 UTC \(3600 s behind\)/)).toBeVisible();
    await expect(page.getByText(/Partial reasons: late_data/)).toBeVisible();
  });

  test('renders an exact empty backend snapshot as empty without numeric zeroes', async ({ page }) => {
    const fixture = await openWorkflowDashboard(page, {
      monitoring: {
        body: {
          ...workflowSnapshot,
          lifecycleCounts: [],
          latencySummaries: [],
          series: [],
          failureBreakdowns: [],
          recentCorrelations: [],
          freshness: { state: 'unavailable', latestObservedAt: null, lagMs: null },
          unavailableSignals: ['lifecycle_counts', 'latency_summaries', 'time_series', 'failure_breakdowns', 'run_trace_correlation'],
          limits: { ...workflowSnapshot.limits, returnedSeries: 0, returnedPoints: 0, returnedFailureBreakdowns: 0, returnedRecentCorrelations: 0 },
        },
      },
    });
    await expect(page.getByRole('heading', { name: 'No workflow runs in this period' })).toBeVisible();
    await expect(page.getByText(/That doesn't mean zero, just no data\./)).toBeVisible();
    await expect(page.getByText("Can't tell how recent", { exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Automations summary' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'What happened' })).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
    const before = fixture.workflowRequests.length;
    await page.getByRole('button', { name: 'Show last 7 days', exact: true }).click();
    await expect.poll(() => fixture.workflowRequests.length).toBeGreaterThan(before);
    const week = windowOf(fixture.workflowRequests.at(-1));
    expect(week.to - week.from).toBe(7 * 24 * 60 * 60 * 1000);
  });

  test('rejects malformed responses without disclosing payload content', async ({ page }) => {
    await openWorkflowDashboard(page, { monitoring: { body: { unexpected: 'workflow-content-should-not-render' } } });
    const alert = page.getByRole('main').getByRole('alert').filter({ hasText: "The Observatory sent something we couldn't read" });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Nothing from it was shown.');
    await expect(page.getByText('workflow-content-should-not-render', { exact: true })).toHaveCount(0);
  });

  test('isolates an unavailable Observatory monitoring endpoint', async ({ page }) => {
    const fixture = await openWorkflowDashboard(page, { monitoring: { status: 503, body: { code: 'unavailable' } } });
    const alert = page.getByRole('main').getByRole('alert').filter({ hasText: "We couldn't load automations" });
    await expect(alert).toContainText("We couldn't load automations");
    await expect(alert).toContainText("The Observatory's data service isn't answering. Nothing was lost.");
    // The rest of the Observatory keeps working: the section tabs stay usable.
    await expect(sectionTabs(page)).toBeVisible();
    const before = fixture.workflowRequests.length;
    await alert.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => fixture.workflowRequests.length).toBeGreaterThan(before);
  });

  test('handles an expired owner session and resets the workflow view', async ({ page }) => {
    await openWorkflowDashboard(page, {
      monitoring: [{ body: workflowSnapshot }, { status: 401, body: { code: 'unauthorized' } }],
    });
    await expect(page.getByRole('heading', { level: 2, name: 'What happened' })).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('heading', { name: /session expired|signed out|sign-in was not authorized/i })).toBeVisible();
  });

  test('coalesces invalidations and refreshes delayed genuine observations', async ({ page }) => {
    await page.addInitScript(() => {
      type Listener = (event: Event) => void;
      class FixtureEventSource {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSED = 2;
        static readonly instances: FixtureEventSource[] = [];
        static eventSequence = 0;
        readonly listeners = new Map<string, Listener[]>();
        readyState = 0;
        withCredentials = true;
        onopen: (() => void) | null = null;
        onmessage: Listener | null = null;
        onerror: (() => void) | null = null;
        closed = false;
        constructor(readonly url: string) {
          FixtureEventSource.instances.push(this);
          setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0);
        }
        addEventListener(type: string, listener: Listener): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
        removeEventListener(type: string, listener: Listener): void { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== listener)); }
        close(): void { this.closed = true; this.readyState = 2; }
        // The stabilized backend removes only its exact query_api self event;
        // this public fixture represents genuine generic observations.
        emit(type: string): void {
          const event = new MessageEvent(type, { data: JSON.stringify({ resourceType: 'observation' }), lastEventId: `${type}-fixture-${++FixtureEventSource.eventSequence}` });
          for (const listener of this.listeners.get(type) ?? []) listener(event);
          if (type === 'message') this.onmessage?.(event);
        }
      }
      Object.defineProperty(window, 'EventSource', { configurable: true, value: FixtureEventSource });
      Object.defineProperty(window, '__emitWorkflowInvalidations', {
        configurable: true,
        value: (count = 1) => {
          // The main Observatory stream, not the evaluation or operations streams.
          const main = FixtureEventSource.instances.find((source) => !source.closed && !source.url.includes('/evaluation/') && !source.url.includes('/operations/'));
          for (let index = 0; index < count; index += 1) main?.emit('observation.changed');
        },
      });
    });
    const fixture = await openWorkflowDashboard(page);
    await expect(page.getByRole('heading', { level: 2, name: 'What happened' })).toBeVisible();
    const initialRequests = fixture.workflowRequests.length;
    await page.evaluate(() => {
      const emit = (window as Window & { __emitWorkflowInvalidations?: (count?: number) => void }).__emitWorkflowInvalidations;
      emit?.(3);
    });
    await expect.poll(() => fixture.workflowRequests.length, { timeout: 5000 }).toBe(initialRequests + 1);
    await page.waitForTimeout(2200);
    await page.evaluate(() => {
      const emit = (window as Window & { __emitWorkflowInvalidations?: (count?: number) => void }).__emitWorkflowInvalidations;
      emit?.();
    });
    await expect.poll(() => fixture.workflowRequests.length, { timeout: 5000 }).toBe(initialRequests + 2);
  });

  test('opens the run page and its steps from a bounded correlation', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openWorkflowDashboard(page);
    await expect(page.getByRole('heading', { level: 2, name: 'Recent assistant runs' })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Open run', exact: true }).filter({ visible: true }).first().click();
    await expectPath(page, `/problems/${runId}`);
    const runSections = page.getByRole('navigation', { name: 'Run sections' });
    await expect(runSections).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: "We can't find this run" })).toHaveCount(0);

    await page.goBack();
    await expectPath(page, '/more/automations');
    await page.getByRole('main').getByRole('link', { name: 'Open steps', exact: true }).filter({ visible: true }).first().click();
    await expectPath(page, `/problems/${runId}/steps`);
    await expect(runSections.getByRole('link', { name: /^Steps/ })).toHaveAttribute('aria-current', 'page');
    expect(pageErrors).toEqual([]);
  });

  test('remains accessible and usable with reduced motion and 200/400 percent zoom', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWorkflowDashboard(page);
    await expect(page.getByRole('heading', { level: 2, name: 'What happened' })).toBeVisible();
    for (const zoom of [2, 4]) {
      await page.evaluate((value) => { document.documentElement.style.zoom = String(value); }, zoom);
      const layout = await page.evaluate(() => ({ bodyWidth: document.body.scrollWidth, viewportWidth: document.documentElement.clientWidth }));
      expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    }
    await page.evaluate(() => { document.documentElement.style.zoom = '1'; });
    const axe = await new AxeBuilder({ page }).include('#main-content').analyze();
    expect(axe.violations, JSON.stringify(axe.violations)).toEqual([]);
  });
});
