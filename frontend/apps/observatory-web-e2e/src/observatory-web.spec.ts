import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  observedAt,
  runId,
  comparisonRunId,
  traceId,
  run,
  comparisonRun,
  staleCatalogueRun,
  runDetail,
  traceDetail,
  runInspection,
  openFixture,
  openDestination,
  expectNoA11yViolations,
  installRunInvalidationBridge,
  type FixtureOptions,
} from './support/observatory-web-fixture';
import { expectPath, openTab, pageHeading } from './support/observatory-nav';

/**
 * All runs (OBS-P-10, P-11, was Runs) and the run page (OBS-P-12..22, was Trace): run list,
 * run page tabs What happened | Steps | Details, captured content (evidence) disclosure and
 * deletion, phases, background work, span tree, and the AURA-0114/0115/0116/0121/0122/0123
 * live reconciliation and request-count guarantees of ObservatoryStore.
 *
 * Tests that count run-list requests open All runs directly (`/problems/all`): the Problems
 * page scans succeeded runs for its Slow tab, and that scan would be counted as catalogue reads.
 */

/** Headline of the fixture run (succeeded in 5000 ms). */
const RUN_DONE = 'Run finished in 5.00 s';
/** Headline of `comparisonRun` (failed, 6200 ms, no failure in its log). */
const OTHER_RUN_FAILED = 'This run failed';
const DELETED_NOTICE = 'Captured content was deleted.';
const STAGE_LABELS = [
  'Got the request',
  'Found context',
  'Built the prompt',
  'Picked a model',
  'Writing the answer',
  'Showed its thinking',
  'Used tools',
  'Saved the chat',
  'Sent to the chat',
] as const;

type RunTab = 'What happened' | 'Steps' | 'Details';

function main(page: Page): Locator {
  return page.getByRole('main');
}

function allRunsTable(page: Page): Locator {
  return page.getByRole('table', { name: /All runs/ });
}

/** Links to one run page (not its Steps tab). */
function runHref(page: Page, id: string): Locator {
  return page.locator(`[href$="/problems/${id}"]`);
}

/** The run's title link in All runs (run ids show only with technical details on). */
function runLink(page: Page, id: string): Locator {
  return allRunsTable(page).getByRole('link').and(runHref(page, id));
}

function runSections(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Run sections' });
}

async function openAllRuns(page: Page, options: FixtureOptions = {}) {
  return openFixture(page, options, '/problems/all');
}

/** Opens the run page from All runs (going there through Problems when needed). */
async function openRun(page: Page, id: string = runId): Promise<void> {
  if (new URL(page.url()).pathname !== '/problems/all') await openDestination(page, 'All runs');
  await runLink(page, id).click();
  await expectPath(page, `/problems/${id}`);
  await expect(runSections(page)).toBeVisible();
}

async function openRunTab(page: Page, tab: RunTab): Promise<void> {
  const link = runSections(page).getByRole('link', { name: tab, exact: true });
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
}

function disclosureSummary(scope: Locator, name: string | RegExp): Locator {
  return scope.locator('summary').filter({ hasText: name }).first();
}

/** Opens a native disclosure (details/summary) by its summary text and returns the details. */
async function openDisclosure(scope: Locator, name: string | RegExp): Promise<Locator> {
  const summary = disclosureSummary(scope, name);
  await expect(summary).toBeVisible();
  const details = summary.locator('..');
  if ((await details.getAttribute('open')) === null) await summary.click();
  await expect(details).toHaveAttribute('open', '');
  return details;
}

/** Steps › Show all steps: the exact step list that holds the captured content. */
async function openAllSteps(page: Page): Promise<Locator> {
  return openDisclosure(main(page), 'Show all steps');
}

function allStepsList(page: Page): Locator {
  return page.getByRole('list', { name: 'All steps of this run' });
}

/** The first captured item's summary (the first step, "The request"). */
function firstEvidenceSummary(page: Page): Locator {
  return allStepsList(page).locator('summary').first();
}

function evidencePreview(page: Page): Locator {
  return main(page).getByLabel(/, captured text$/);
}

function deleteDialog(page: Page): Locator {
  return page.getByRole('alertdialog', { name: 'Delete the captured content of this run?' });
}

async function emitRunInvalidation(page: Page, id: string = runId): Promise<void> {
  await page.evaluate((selectedRunId) => {
    (window as unknown as { emitRunInvalidation: (runId: string) => void }).emitRunInvalidation(selectedRunId);
  }, id);
}

async function waitForInvalidationBridge(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { emitRunInvalidation?: unknown }).emitRunInvalidation))
    .toBe('function');
}

async function evidenceExecuted(page: Page): Promise<boolean | undefined> {
  return page.evaluate(() => (window as unknown as { __evidence_executed?: boolean }).__evidence_executed);
}

async function pickRun(page: Page, side: 'A' | 'B', id: string): Promise<void> {
  const box = page.getByRole('combobox', { name: side === 'A' ? 'A · compare against this' : 'B', exact: true });
  await box.fill(id);
  await box.press('Enter');
}

/** Catalogue reads only: the Problems Slow tab's own period scan carries `from`. */
function isCatalogueRead(url: string): boolean {
  return !new URL(url).searchParams.has('from');
}

test.describe('Observatory Web mocked browser acceptance: runs', () => {
  test('gives an empty All runs list a bounded next action and resets scroll on navigation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const fixture = await openFixture(page, { runsEmpty: true });
    await openDestination(page, 'All runs', true);

    const emptyTitle = main(page).getByRole('heading', { name: 'No recent runs', exact: true });
    await expect(emptyTitle).toBeVisible();
    const refreshRuns = main(page).getByRole('button', { name: 'Refresh runs', exact: true });
    await expect(refreshRuns).toBeVisible();
    const emptyLayout = await emptyTitle.evaluate((heading) => {
      const element = heading.closest('section') ?? heading;
      const rect = element.getBoundingClientRect();
      return {
        width: rect.width,
        parentWidth: element.parentElement?.getBoundingClientRect().width ?? 0,
      };
    });
    expect(emptyLayout.width).toBeGreaterThan(0);
    expect(emptyLayout.width).toBeLessThanOrEqual(emptyLayout.parentWidth + 1);
    const requestsBeforeRefresh = fixture.runsRequests.length;
    await refreshRuns.press('Enter');
    await expect.poll(() => fixture.runsRequests.length).toBeGreaterThan(requestsBeforeRefresh);

    // The old Trace page had no run to show without a selection; its address now opens
    // Problems, whose "See all runs" leads back to the list. Both moves start at the top.
    await page.evaluate(() => window.scrollTo(0, 600));
    await openTab(page, 'Problems', true);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await openDestination(page, 'All runs', true);
    await expect(main(page).getByRole('heading', { name: 'No recent runs', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('keeps first use of Compare as plain selection guidance when runs exist', async ({ page }) => {
    await openFixture(page, { comparisonFailure: 'partial' });
    await openDestination(page, 'Compare');
    await expect(
      main(page).getByRole('status').filter({ hasText: 'Pick two runs to compare' }),
    ).toBeVisible();
    await expect(
      main(page).getByText(/Your picks stay on this page only\. They aren't saved or added to the link\./),
    ).toBeVisible();
    await expect(
      main(page).getByRole('button', { name: 'Retry comparison', exact: true }),
    ).toHaveCount(0);
    await expect(
      main(page).getByRole('heading', { name: 'No runs are available to compare yet' }),
    ).toHaveCount(0);
  });

  test('gives a true empty run catalogue its own Retry runs action', async ({ page }) => {
    const fixture = await openFixture(page, { runsEmpty: true });
    await openDestination(page, 'Compare');
    await expect(
      main(page).getByRole('heading', { name: 'No runs are available to compare yet' }),
    ).toBeVisible();
    const retryRuns = main(page).getByRole('button', { name: 'Retry runs', exact: true });
    await expect(retryRuns).toBeVisible();
    await expect(
      main(page).getByRole('button', { name: 'Retry comparison', exact: true }),
    ).toHaveCount(0);
    const requestsBeforeRetry = fixture.runsRequests.length;
    await retryRuns.press('Enter');
    await expect.poll(() => fixture.runsRequests.length).toBe(requestsBeforeRetry + 1);
  });

  test('AURA-0123 does not start inactive workspace reads', async ({ page }) => {
    const fixture = await openFixture(page);
    await page.waitForTimeout(250);

    const startupPaths = fixture.apiRequests
      .filter(({ method }) => method === 'GET')
      .map(({ path }) => path);
    const inactiveWorkspaceReads = startupPaths.filter((path) =>
      /\/runs\/.+|\/components(?:\/|$)|\/deployments(?:\/|$)|\/analytics(?:\/|$)|\/comparison(?:\/|$)|\/evaluation\/(?!events(?:\/|$))|\/experiments(?:\/|$)|\/operations(?:\/|$)/i.test(
        path,
      ),
    );

    expect(startupPaths.some((path) => path.endsWith('/overview'))).toBe(true);
    expect(inactiveWorkspaceReads).toEqual([]);
  });

  test('AURA-0123 ignores generic observation invalidations without a REST feedback loop', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openFixture(page);
    await page.waitForTimeout(250);
    const observedResourceReads = (): Array<{
      method: string;
      path: string;
      resourceType: string;
    }> =>
      fixture.apiRequests.filter(
        ({ method, path, resourceType }) =>
          method === 'GET' &&
          resourceType !== 'eventsource' &&
          /\/overview$|\/health\/history$|\/runs(?:\/|$)|\/analytics(?:\/|$)|\/comparison(?:\/|$)|\/evaluation(?:\/|$)|\/experiments(?:\/|$)|\/operations(?:\/|$)/i.test(
            path,
          ),
      );
    const before = observedResourceReads().length;

    await page.evaluate(() => {
      (
        window as unknown as { emitGenericObservationInvalidation: () => void }
      ).emitGenericObservationInvalidation();
    });
    await page.waitForTimeout(500);

    expect(observedResourceReads().length).toBe(before);
  });

  test('AURA-0123 stops active All runs reads after a paginated catalogue converges', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openAllRuns(page, { runsNextCursor: 'runs-page-2' });

    await expect(runLink(page, runId)).toBeVisible();
    await expect(main(page).getByRole('button', { name: 'Load 50 more', exact: true })).toBeVisible();
    await expect.poll(() => fixture.runsRequests.length, { timeout: 10_000 }).toBeGreaterThan(0);

    const settledRunsReads = fixture.runsRequests.length;
    const settledOverviewReads = fixture.apiRequests.filter(
      ({ method, path }) => method === 'GET' && path.endsWith('/overview'),
    ).length;
    await page.waitForTimeout(2_500);

    expect(fixture.runsRequests.length).toBe(settledRunsReads);
    expect(
      fixture.apiRequests.filter(
        ({ method, path }) => method === 'GET' && path.endsWith('/overview'),
      ).length,
    ).toBe(settledOverviewReads);
  });

  test('AURA-0123 keeps selected-run projection recovery behind its two-second retry floor', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openAllRuns(page, { traceMaterializesAfterAttempts: 100 });

    await openRun(page);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect.poll(() => fixture.runDetailRequests.length).toBeGreaterThan(0);
    // Let any same-turn route transition settle before starting the measured
    // retry window; those requests are part of the initial projection load.
    await page.waitForTimeout(250);
    const initialDetailRequests = fixture.runDetailRequests.length;
    const lastInitialRequestAt = fixture.runDetailRequestTimes[initialDetailRequests - 1];

    // A projection-gap retry must not turn into a polling loop. This check
    // remains strictly below the two-second recovery floor after the initial
    // same-turn route transition has settled.
    await page.waitForTimeout(1_500);
    expect(fixture.runDetailRequests).toHaveLength(initialDetailRequests);
    await expect
      .poll(() => fixture.runDetailRequests.length, { timeout: 2_500 })
      .toBeGreaterThan(initialDetailRequests);
    const firstRetryAt = fixture.runDetailRequestTimes[initialDetailRequests];
    expect(firstRetryAt - lastInitialRequestAt).toBeGreaterThanOrEqual(1_900);
    await expectNoA11yViolations(page);
  });

  test('AURA-0123 cancels pending analytics and comparison refreshes after leaving', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openFixture(page, { multipleRuns: true });

    await openDestination(page, 'Analytics', true);
    await expect
      .poll(() => fixture.analyticsQueryUrls.length, { timeout: 10_000 })
      .toBeGreaterThan(0);
    const analyticsRequestsBeforeLeave = fixture.analyticsQueryUrls.length;
    await emitRunInvalidation(page);
    await openDestination(page, 'Overview', true);
    await page.waitForTimeout(750);
    expect(fixture.analyticsQueryUrls.length).toBe(analyticsRequestsBeforeLeave);

    await openDestination(page, 'Compare', true);
    await pickRun(page, 'A', runId);
    await pickRun(page, 'B', comparisonRunId);
    await main(page).getByRole('button', { name: 'Compare', exact: true }).click();
    await expect.poll(() => fixture.comparisonRequests.length, { timeout: 10_000 }).toBe(1);
    const comparisonRequestsBeforeLeave = fixture.comparisonRequests.length;
    await emitRunInvalidation(page);
    await openDestination(page, 'Overview', true);
    await page.waitForTimeout(750);
    expect(fixture.comparisonRequests.length).toBe(comparisonRequestsBeforeLeave);
  });

  test('AURA-0123 keeps a run invalidation burst live with one bounded trailing refresh', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    await openAllRuns(page);
    let detailRequests = 0;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstRequestBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const secondRequestBlocked = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      detailRequests += 1;
      const version = detailRequests;
      if (version === 1) await firstRequestBlocked;
      if (version === 2) await secondRequestBlocked;
      await route.fulfill({
        json: {
          ...runDetail(),
          durationMs: version === 1 ? 5000 : 7000,
          finishedAt: version === 1 ? '2026-10-15T09:00:00.000Z' : '2026-10-15T09:00:02.000Z',
        },
      });
    });

    await openRun(page);
    await expect.poll(() => detailRequests).toBe(1);

    const burstStartedAt = Date.now();
    await page.evaluate((selectedRunId) => {
      (
        window as unknown as { emitRunInvalidations: (runId: string, count: number) => void }
      ).emitRunInvalidations(selectedRunId, 100);
    }, runId);
    releaseFirst();

    await expect.poll(() => detailRequests, { timeout: 2_500 }).toBe(2);
    expect(Date.now() - burstStartedAt).toBeLessThanOrEqual(2_500);
    releaseSecond();
    await page.waitForTimeout(250);
    expect(detailRequests).toBe(2);
  });

  test('AURA-0123 lets idle Health converge without recurring REST reads', async ({ page }) => {
    const fixture = await openFixture(page);
    const observedResourceReads = (): Array<{
      method: string;
      path: string;
      resourceType: string;
    }> =>
      fixture.apiRequests.filter(
        ({ method, path, resourceType }) =>
          method === 'GET' &&
          resourceType !== 'eventsource' &&
          /\/overview$|\/health\/history$|\/runs(?:\/|$)|\/analytics(?:\/|$)|\/comparison(?:\/|$)|\/evaluation(?:\/|$)|\/experiments(?:\/|$)|\/operations(?:\/|$)/i.test(
            path,
          ),
      );
    await page.waitForTimeout(500);
    const converged = observedResourceReads().map(({ method, path }) => `${method} ${path}`);

    await page.waitForTimeout(10_000);

    expect(observedResourceReads().map(({ method, path }) => `${method} ${path}`)).toEqual(
      converged,
    );
  });

  test('reconciles a delayed run while SSE remains disconnected', async ({ page }) => {
    await openAllRuns(page, {
      sseDisconnected: true,
      // The overview has not observed the run yet; the independently
      // materialized run projection catches up after the initial retries.
      runCount: 0,
      runAppearsAfterAttempts: 5,
    });
    await expect(
      main(page).getByRole('status').filter({ hasText: /Live updates are paused\. Reconnecting/ }),
    ).toBeVisible();
    await expect(runLink(page, runId)).toBeVisible({ timeout: 20_000 });
  });

  test('reconciles an equal-length catalogue when the run identity is delayed', async ({ page }) => {
    await openAllRuns(page, {
      sseDisconnected: true,
      runCount: 1,
      replaceRunAfterAttempts: 5,
    });
    await expect(runLink(page, runId)).toBeVisible({ timeout: 20_000 });
  });

  test('reconciles an equal-length catalogue after a run-scoped invalidation', async ({ page }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openAllRuns(page, { runCount: 1, replaceRunAfterAttempts: 1 });
    await expect(runLink(page, staleCatalogueRun.runId)).toBeVisible();
    const requestsBeforeInvalidation = fixture.runsRequests.length;

    await emitRunInvalidation(page);

    await expect(runLink(page, runId)).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(() => fixture.runsRequests.length, { timeout: 10_000 })
      .toBeGreaterThan(requestsBeforeInvalidation);
    expect(fixture.runsRequests.length).toBeLessThanOrEqual(requestsBeforeInvalidation + 1);
    await page.waitForTimeout(2_500);
    expect(fixture.runsRequests.length).toBeLessThanOrEqual(requestsBeforeInvalidation + 1);
  });

  test('renders an authoritative All runs catalogue after activation without mutation delivery', async ({ page }) => {
    await page.clock.install();
    await installRunInvalidationBridge(page);
    await page.addInitScript(() => {
      // The router owns which page is mounted. Suppress mutation delivery to
      // prove activation is not dependent on a browser scheduling detail at
      // the route boundary.
      Object.defineProperty(window, 'MutationObserver', { configurable: true, writable: true, value: undefined });
    });
    const fixture = await openFixture(page, { sseDisconnected: true, runCount: 1, replaceRunAfterAttempts: 30 });
    const overviewRequestsBeforeActivation = fixture.apiRequests.filter(
      ({ method, path }) => method === 'GET' && path.endsWith('/overview'),
    ).length;
    const runsRequestsBeforeActivation = fixture.runsRequests.length;

    for (let attempt = 0; attempt < 32; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    expect(fixture.runsRequests.length).toBe(runsRequestsBeforeActivation);
    expect(
      fixture.apiRequests.filter(
        ({ method, path }) => method === 'GET' && path.endsWith('/overview'),
      ).length,
    ).toBe(overviewRequestsBeforeActivation);

    // Health is passive. Only entering All runs may start a bounded recovery
    // generation and obtain the authoritative catalogue.
    let activationRequests = 0;
    await page.route('**/api/v1/runs', async (route) => {
      if (isCatalogueRead(route.request().url())) activationRequests += 1;
      await route.fulfill({
        json: {
          items: [run],
          nextCursor: null,
          snapshotAt: observedAt,
          latestObservationId: 'b8fb4c57-95a8-46b4-9d8f-5c11fb8c7c22',
        },
      });
    });

    await openDestination(page, 'All runs');
    await emitRunInvalidation(page);
    await page.clock.runFor(2_000);
    await page.evaluate(() => Promise.resolve());
    await expect(runLink(page, runId)).toBeVisible();
    expect(activationRequests).toBeGreaterThan(0);
    expect(activationRequests).toBeLessThanOrEqual(2);
  });

  test('keeps run recovery alive while SSE repeatedly opens and errors', async ({ page }) => {
    await page.clock.install();
    const fixture = await openAllRuns(page, {
      sseFlapping: true,
      runCount: 1,
      replaceRunAfterAttempts: 5,
    });

    for (let attempt = 0; attempt < 8; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }

    await expect(runLink(page, runId)).toBeVisible();
    expect(fixture.runsRequests.length).toBeGreaterThan(5);
  });

  test('caps run recovery while SSE repeatedly opens and errors', async ({ page }) => {
    await page.clock.install();
    const fixture = await openAllRuns(page, {
      sseFlapping: true,
      runCount: 1,
      replaceRunAfterAttempts: 999,
    });

    for (let attempt = 0; attempt < 35; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    const requestsAtWindowEnd = fixture.runsRequests.length;
    expect(requestsAtWindowEnd).toBeGreaterThan(1);
    expect(requestsAtWindowEnd).toBeLessThanOrEqual(32);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    expect(fixture.runsRequests.length).toBe(requestsAtWindowEnd);
  });

  test('stops disconnected identity reconciliation after its bounded recovery window', async ({ page }) => {
    await page.clock.install();
    const fixture = await openAllRuns(page, { sseDisconnected: true, runCount: 1, replaceRunAfterAttempts: 999 });

    // `runFor` deliberately fires each due timer at most once. Advance one
    // bounded retry interval at a time so every refresh promise gets a turn
    // to settle before the following timer is scheduled.
    for (let attempt = 0; attempt < 32; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    const requestsAtWindowEnd = fixture.runsRequests.length;
    expect(requestsAtWindowEnd).toBeGreaterThan(1);
    expect(requestsAtWindowEnd).toBeLessThanOrEqual(32);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    expect(fixture.runsRequests.length).toBe(requestsAtWindowEnd);
  });

  test('starts a fresh All runs reconciliation window after the initial window caps', async ({ page }) => {
    await page.clock.install();
    await installRunInvalidationBridge(page);
    const fixture = await openFixture(page, {
      sseDisconnected: true,
      runCount: 1,
      // The initial Health snapshot is intentionally not reconciled. The
      // target is only made authoritative once All runs is opened below.
      replaceRunAfterAttempts: 999,
    });
    const requestsBeforeRunsActivation = fixture.runsRequests.length;

    for (let attempt = 0; attempt < 35; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    expect(fixture.runsRequests.length).toBe(requestsBeforeRunsActivation);
    let activationRequests = 0;
    await page.route('**/api/v1/runs', async (route) => {
      if (isCatalogueRead(route.request().url())) activationRequests += 1;
      await route.fulfill({
        json: {
          items: [run],
          nextCursor: null,
          snapshotAt: observedAt,
          latestObservationId: 'b8fb4c57-95a8-46b4-9d8f-5c11fb8c7c22',
        },
      });
    });

    await openDestination(page, 'All runs');
    await emitRunInvalidation(page);
    await page.clock.runFor(2_000);
    await page.evaluate(() => Promise.resolve());
    await expect(runLink(page, runId)).toBeVisible();
    expect(activationRequests).toBeGreaterThan(0);
    expect(activationRequests).toBeLessThanOrEqual(2);
  });

  test('reconciles a lagging run catalogue against the overview count', async ({ page }) => {
    await openAllRuns(page, { reconcileRuns: true });
    await expect(runLink(page, runId)).toBeVisible({ timeout: 10_000 });
  });

  test('keeps authoritative cached runs visible when a refresh becomes stale', async ({ page }) => {
    await openAllRuns(page, { runsRefreshFailure: true });
    await expect(
      main(page).getByRole('status').filter({ hasText: /Couldn't refresh runs\. Showing what we had at/ }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(runLink(page, runId)).toBeVisible();
  });

  test('keeps the open run visible when its refresh becomes unavailable', async ({ page }) => {
    await openAllRuns(page, { traceRefreshFailure: true });
    await openRun(page);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);

    // Leaving and returning to the run page refreshes it; the trace refresh fails.
    await openRun(page);
    await expect(
      main(page).getByRole('status').filter({ hasText: /Couldn't refresh this run\. You're seeing the last version/ }),
    ).toBeVisible();
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect(main(page).getByRole('heading', { name: 'What happened', exact: true })).toBeVisible();
  });

  test('reconciles a delayed first trace projection without hiding its loading state', async ({ page }) => {
    const fixture = await openAllRuns(page, { traceInitialFailure: true });
    await openRun(page);
    await expect(pageHeading(page)).toHaveText(RUN_DONE, { timeout: 20_000 });
    // The run page renders its headline while the bounded projection recovery
    // timer is still pending. Wait on the fixture's request ledger, rather
    // than coupling this assertion to the initial render race.
    await expect.poll(() => fixture.traceRequests.length, { timeout: 20_000 }).toBeGreaterThan(1);
  });

  test('reconciles an open run when its trace materializes after an observation invalidation', async ({ page }) => {
    await page.addInitScript(() => {
      class ObservationEventSource {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSED = 2;
        readyState = ObservationEventSource.CONNECTING;
        onopen: (() => void) | null = null;
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: (() => void) | null = null;
        private closed = false;
        constructor() {
          setTimeout(() => {
            if (this.closed) return;
            this.readyState = ObservationEventSource.OPEN;
            this.onopen?.();
            setTimeout(() => {
              if (this.closed) return;
              this.onmessage?.(new MessageEvent('observation.changed', { data: '{}' }));
            }, 750);
          }, 0);
        }
        addEventListener(): void { /* The callback above models a named invalidation. */ }
        close(): void { this.closed = true; this.readyState = ObservationEventSource.CLOSED; }
      }
      Object.defineProperty(window, 'EventSource', { configurable: true, writable: true, value: ObservationEventSource });
    });
    await openAllRuns(page, { traceMaterializesAfterAttempts: 1 });
    await openRun(page);
    await expect(pageHeading(page)).toHaveText(RUN_DONE, { timeout: 20_000 });
    await openRunTab(page, 'Details');
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    await expect(disclosureSummary(advanced, 'Raw step tree (spans)')).toBeVisible({ timeout: 20_000 });
  });

  test('AURA-0116 keeps the open run visible during a burst and settles one trailing refresh', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      let source: { emit: (eventName: string) => void } | null = null;
      class BurstEventSource {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSED = 2;
        readyState = BurstEventSource.CONNECTING;
        onopen: (() => void) | null = null;
        onmessage: ((event: Event) => void) | null = null;
        onerror: (() => void) | null = null;
        private readonly listeners = new Map<string, Array<(event: Event) => void>>();
        private closed = false;
        constructor(url: string) {
          if (!url.includes('/evaluation/') && !url.includes('/operations/')) {
            source = { emit: (eventName: string): void => this.emit(eventName) };
          }
          setTimeout(() => {
            if (this.closed) return;
            this.readyState = BurstEventSource.OPEN;
            this.onopen?.();
          }, 0);
        }
        addEventListener(eventName: string, listener: (event: Event) => void): void {
          const listeners = this.listeners.get(eventName) ?? [];
          listeners.push(listener);
          this.listeners.set(eventName, listeners);
        }
        emit(eventName: string): void {
          if (this.closed) return;
          // Run refreshes are explicitly scoped in the metadata-only SSE
          // contract; an unaddressed event must not refresh the run page.
          const event = new MessageEvent(eventName, {
            data: JSON.stringify({ resourceType: 'run', resourceId: '6f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a01' }),
          });
          this.listeners.get(eventName)?.forEach((listener) => listener(event));
          this.onmessage?.(event);
        }
        close(): void {
          this.closed = true;
          this.readyState = BurstEventSource.CLOSED;
        }
      }
      Object.defineProperty(window, 'EventSource', { configurable: true, writable: true, value: BurstEventSource });
      Object.defineProperty(window, 'emitRunInvalidations', {
        configurable: true,
        value: (count: number) => {
          for (let index = 0; index < count; index += 1) source?.emit('observation.changed');
        },
      });
    });

    await openAllRuns(page);
    let detailRequests = 0;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstRequestBlocked = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const secondRequestBlocked = new Promise<void>((resolve) => { releaseSecond = resolve; });
    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      detailRequests += 1;
      const version = detailRequests;
      if (version === 1) await firstRequestBlocked;
      if (version === 2) await secondRequestBlocked;
      await route.fulfill({
        json: {
          ...runDetail(),
          durationMs: version === 1 ? 5000 : 7000,
          finishedAt: version === 1 ? '2026-10-15T09:00:00.000Z' : '2026-10-15T09:00:02.000Z',
        },
      });
    });

    await openRun(page);
    await expect.poll(() => detailRequests).toBe(1);

    await page.evaluate(() => {
      (window as unknown as { emitRunInvalidations: (count: number) => void }).emitRunInvalidations(24);
    });
    releaseFirst();

    await expect.poll(() => detailRequests, { timeout: 10_000 }).toBe(2);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect(main(page).getByText('Succeeded', { exact: true }).first()).toBeVisible();

    releaseSecond();
    await expect(pageHeading(page)).toHaveText('Run finished in 7.00 s', { timeout: 10_000 });

    // A burst must not fan out into one request per invalidation, and the
    // trailing response must be the latest projection after the burst.
    await page.waitForTimeout(250);
    expect(detailRequests).toBe(2);
    await expectNoA11yViolations(page);
  });

  test('AURA-0116 preserves a live invalidation during the final reconciliation attempt', async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(() => {
      let source: { emit: (eventName: string) => void } | null = null;
      class FinalAttemptEventSource {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSED = 2;
        readyState = FinalAttemptEventSource.CONNECTING;
        onopen: (() => void) | null = null;
        onmessage: ((event: Event) => void) | null = null;
        onerror: (() => void) | null = null;
        private readonly listeners = new Map<string, Array<(event: Event) => void>>();
        private closed = false;
        constructor(url: string) {
          if (!url.includes('/evaluation/') && !url.includes('/operations/')) source = { emit: (eventName: string): void => this.emit(eventName) };
          setTimeout(() => {
            if (this.closed) return;
            this.readyState = FinalAttemptEventSource.OPEN;
            this.onopen?.();
          }, 0);
        }
        addEventListener(eventName: string, listener: (event: Event) => void): void {
          const listeners = this.listeners.get(eventName) ?? [];
          listeners.push(listener);
          this.listeners.set(eventName, listeners);
        }
        emit(eventName: string): void {
          if (this.closed) return;
          const event = new MessageEvent(eventName, {
            data: JSON.stringify({ resourceType: 'run', resourceId: '6f4f1d14-2adf-4e6d-9cc8-67a9ad4e9a01' }),
          });
          this.listeners.get(eventName)?.forEach((listener) => listener(event));
          this.onmessage?.(event);
        }
        close(): void { this.closed = true; this.readyState = FinalAttemptEventSource.CLOSED; }
      }
      Object.defineProperty(window, 'EventSource', { configurable: true, writable: true, value: FinalAttemptEventSource });
      Object.defineProperty(window, 'emitFinalRunInvalidation', {
        configurable: true,
        value: (): void => source?.emit('observation.changed'),
      });
    });

    const traceRequests: number[] = [];
    let releaseFinalResponse!: () => void;
    const finalResponseBlocked = new Promise<void>((resolve) => { releaseFinalResponse = resolve; });
    await openAllRuns(page);
    await page.route(`**/api/v1/traces/${traceId}`, async (route) => {
      traceRequests.push(Date.now());
      if (traceRequests.length < 31) {
        await route.abort('failed');
        return;
      }
      if (traceRequests.length === 31) {
        await page.evaluate(() => (window as unknown as { emitFinalRunInvalidation: () => void }).emitFinalRunInvalidation());
        await finalResponseBlocked;
      }
      await route.fulfill({ json: { ...traceDetail(), partial: false } });
    });

    await openRun(page);
    await expect.poll(() => traceRequests.length).toBe(1);

    for (let attempt = 0; attempt < 29; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
      await expect.poll(() => traceRequests.length).toBe(attempt + 2);
    }
    await page.clock.runFor(2_000);
    await page.evaluate(() => Promise.resolve());
    await expect.poll(() => traceRequests.length).toBe(31);

    releaseFinalResponse();
    await page.evaluate(() => Promise.resolve());
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect(main(page).getByText('Loading this run', { exact: true })).toHaveCount(0);
    // Ids are technical details: Details › Advanced names the run and its trace.
    await openRunTab(page, 'Details');
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    await expect(advanced.getByText(runId, { exact: true })).toBeVisible();
    await expect(advanced.getByText(traceId, { exact: true })).toBeVisible();
    const spanTree = await openDisclosure(advanced, 'Raw step tree (spans)');
    await expect(spanTree.getByRole('list', { name: 'Raw step tree' })).toBeVisible();
    await expect(advanced.getByText("The step tree hasn't arrived yet", { exact: false })).toHaveCount(0);
    await page.clock.runFor(2_000);
    await page.evaluate(() => Promise.resolve());
    await expect.poll(() => traceRequests.length).toBe(32);
    expect(traceRequests.length).toBe(32);
    await expectNoA11yViolations(page);
  });

  test('AURA-0116 fences a late completion from a previously opened run', async ({ page }) => {
    await installRunInvalidationBridge(page);
    await openAllRuns(page, { multipleRuns: true });
    let aRequests = 0;
    let bRequests = 0;
    let releaseA!: () => void;
    let releaseB!: () => void;
    const aBlocked = new Promise<void>((resolve) => { releaseA = resolve; });
    const bBlocked = new Promise<void>((resolve) => { releaseB = resolve; });

    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      aRequests += 1;
      await aBlocked;
      await route.fulfill({ json: runDetail() });
    });
    await page.route(`**/api/v1/runs/${comparisonRunId}`, async (route) => {
      bRequests += 1;
      await bBlocked;
      await route.fulfill({
        json: {
          ...runDetail(),
          ...comparisonRun,
          observations: runDetail().observations.map((observation) => ({
            ...observation,
            deploymentId: comparisonRun.deploymentId,
          })),
        },
      });
    });
    await page.route(`**/api/v1/traces/${comparisonRun.traceId}`, async (route) => {
      await route.fulfill({
        json: {
          ...traceDetail(),
          traceId: comparisonRun.traceId,
          runId: comparisonRunId,
        },
      });
    });

    await openRun(page, runId);
    await expect.poll(() => aRequests).toBe(1);
    await openRun(page, comparisonRunId);
    await expect.poll(() => bRequests).toBe(1);
    releaseB();

    await expect(pageHeading(page)).toHaveText(OTHER_RUN_FAILED, { timeout: 10_000 });
    await expect(main(page).getByText(/took 6\.20 s/)).toBeVisible();

    await emitRunInvalidation(page, runId);
    releaseA();
    await page.waitForTimeout(250);

    expect(aRequests).toBe(1);
    expect(bRequests).toBe(1);
    await expectPath(page, `/problems/${comparisonRunId}`);
    await expect(pageHeading(page)).toHaveText(OTHER_RUN_FAILED);
    await expect(main(page).getByText(/took 6\.20 s/)).toBeVisible();
  });

  test('AURA-0116 fences a queued refresh after switching away from run A', async ({ page }) => {
    await installRunInvalidationBridge(page);
    await openAllRuns(page, { multipleRuns: true });
    let aRequests = 0;
    let bRequests = 0;
    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      aRequests += 1;
      await route.fulfill({ json: runDetail() });
    });
    await page.route(`**/api/v1/runs/${comparisonRunId}`, async (route) => {
      bRequests += 1;
      await route.fulfill({
        json: {
          ...runDetail(),
          ...comparisonRun,
          observations: runDetail().observations.map((observation) => ({
            ...observation,
            deploymentId: comparisonRun.deploymentId,
          })),
        },
      });
    });
    await page.route(`**/api/v1/traces/${comparisonRun.traceId}`, async (route) => {
      await route.fulfill({
        json: {
          ...traceDetail(),
          traceId: comparisonRun.traceId,
          runId: comparisonRunId,
        },
      });
    });

    await openRun(page, runId);
    await expect.poll(() => aRequests).toBe(1);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);

    await emitRunInvalidation(page, runId);
    await page.waitForTimeout(100);

    await openRun(page, comparisonRunId);
    await expect.poll(() => bRequests).toBe(1);
    await expect(pageHeading(page)).toHaveText(OTHER_RUN_FAILED);

    // The queued A timer is now past its two-second delay, but its run identity
    // is fenced and must not issue a second A request or replace B.
    await page.waitForTimeout(2_250);
    expect(aRequests).toBe(1);
    expect(bRequests).toBe(1);
    await expect(pageHeading(page)).toHaveText(OTHER_RUN_FAILED);
    await expect(main(page).getByText(/took 6\.20 s/)).toBeVisible();
  });

  test('AURA-0116 drops a pending open-run refresh when the session expires', async ({ page }) => {
    await installRunInvalidationBridge(page);
    await openAllRuns(page);
    let detailRequests = 0;
    let expireRefresh = false;
    let releaseRefresh!: () => void;
    const refreshBlocked = new Promise<void>((resolve) => { releaseRefresh = resolve; });
    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      detailRequests += 1;
      if (detailRequests === 2) await refreshBlocked;
      if (expireRefresh) {
        await route.fulfill({ status: 401, json: { code: 'session_required' } });
        return;
      }
      await route.fulfill({ json: runDetail() });
    });

    await openRun(page);
    await expect.poll(() => detailRequests).toBe(1);
    await emitRunInvalidation(page);
    await expect.poll(() => detailRequests).toBe(2);

    // Expire the blocked open-run projection directly so this regression does
    // not depend on another page's form remaining in the DOM.
    expireRefresh = true;
    releaseRefresh();
    await expect(
      page.getByRole('heading', { name: 'Your session expired', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);

    releaseRefresh();
    await page.waitForTimeout(250);
    expect(detailRequests).toBe(2);
    await expect(runSections(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: RUN_DONE })).toHaveCount(0);
    await expect(page.getByText(runId, { exact: true })).toHaveCount(0);
  });

  test('stops initial trace reconciliation after its bounded recovery window', async ({ page }) => {
    await page.clock.install();
    const fixture = await openAllRuns(page, { traceUnavailable: true });
    await openRun(page);
    await openRunTab(page, 'Details');

    for (let attempt = 0; attempt < 70; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    await page.clock.runFor(1);
    for (let flush = 0; flush < 4; flush += 1) await page.evaluate(() => Promise.resolve());
    const requestsAtWindowEnd = fixture.traceRequests.length;
    expect(requestsAtWindowEnd).toBeGreaterThan(1);
    expect(requestsAtWindowEnd).toBeLessThanOrEqual(32);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await page.clock.runFor(2_000);
      await page.evaluate(() => Promise.resolve());
    }
    expect(fixture.traceRequests.length).toBe(requestsAtWindowEnd);
    await expect(main(page).getByText(/Refreshing this run/)).toHaveCount(0);
    await expect(main(page).getByText('Loading this run', { exact: true })).toHaveCount(0);
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    await expect(
      advanced.getByText("The step tree hasn't arrived yet, or it's older than the Observatory keeps."),
    ).toBeVisible();
    await expect(advanced.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  });

  test('reconciles a named observation.changed SSE event beyond the initial REST snapshot', async ({
    page,
  }) => {
    await openFixture(page);
    // Health › Show technical details › Saving incoming data: "Observations stored".
    // The summary reads "Hide technical details" once open, so click it directly.
    await disclosureSummary(main(page), 'Show technical details').click();
    await expect(disclosureSummary(main(page), 'Hide technical details')).toBeVisible();
    const ingest = main(page).getByRole('region', { name: 'Saving incoming data' });
    await expect(ingest.getByText('13', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(main(page).getByText('Live updates on', { exact: true })).toBeVisible();
  });

  test('filters All runs and opens a partial span tree with ordered parent-child spans', async ({
    page,
  }) => {
    await openFixture(page);
    await openDestination(page, 'All runs');
    await main(page).getByRole('button', { name: /^Filters/ }).click();
    const filters = page.getByRole('dialog', { name: 'Filter runs' });
    await expect(filters).toBeVisible();
    await filters.getByRole('button', { name: 'Succeeded', exact: true }).click();
    await expect(filters.getByLabel('Part of Aura')).toBeVisible();
    await filters.getByText('More filters', { exact: true }).click();
    await filters.getByLabel('Model', { exact: true }).selectOption('fixture-chat');
    await filters.getByRole('button', { name: 'Apply filters', exact: true }).click();
    await expect(filters).toBeHidden();
    await expect(main(page).getByRole('button', { name: /^Filters/ })).toContainText('2');
    await expect(allRunsTable(page).getByText('fixture-chat', { exact: true })).toBeVisible();

    await openRun(page);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await openRunTab(page, 'Details');
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    await openDisclosure(advanced, 'Raw step tree (spans)');
    const spanTree = page.getByRole('list', { name: 'Raw step tree' });
    await expect(spanTree).toHaveCount(1);
    await expect(spanTree.getByText('request', { exact: true })).toBeVisible();
    await expect(spanTree.getByText('job', { exact: true })).toBeVisible();
    await expect(spanTree.getByText('partial / missing parent', { exact: true })).toBeVisible();
    await expect(spanTree.getByRole('listitem')).toHaveCount(3);
  });

  test('AURA-0114 keeps terminal run headers readable and labels metadata-only evidence gaps', async ({
    page,
  }) => {
    await openAllRuns(page);
    const row = allRunsTable(page).getByRole('row').filter({ has: runHref(page, runId) });
    await expect(runLink(page, runId)).toBeVisible();

    // Columns: Run, Status, Started, Took, Model, Deployment, Open.
    const tookCell = row.getByRole('cell').nth(3);
    await expect(tookCell).toContainText('5.00 s');
    await expect(tookCell).not.toContainText('5000 ms');
    await expect(tookCell).toHaveAttribute('title', '5000 milliseconds');

    await openRun(page);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect(main(page).getByRole('heading', { name: 'What happened', exact: true })).toBeVisible();

    await openRunTab(page, 'Steps');
    // Metadata-only capture: content was not kept, and the page says why.
    await expect(
      main(page).getByRole('status').filter({ hasText: 'Some steps were only partly recorded: capture was turned off.' }),
    ).toBeVisible();
    await expect(main(page).getByRole('heading', { name: 'Steps', level: 3 })).toBeVisible();
    await expect(main(page).getByText('5.00 s', { exact: true }).first()).toBeVisible();
    const stages = page.getByRole('list', { name: 'Steps of this run' });
    for (const label of STAGE_LABELS) {
      await expect(stages.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(stages.getByLabel(/^Longest operation \d+ milliseconds$/).first()).toBeVisible();

    const kept = page.getByRole('region', { name: 'What Aura kept from this run' });
    await expect(kept).toBeVisible();
    for (const label of [
      'Request',
      'File passages and context',
      'Prompt text',
      'The answer',
      'Thinking shown',
      'Tool input and output',
    ]) {
      await expect(kept.getByRole('listitem').filter({ hasText: label })).toContainText('Not kept (capture rules)');
    }

    await openRunTab(page, 'Details');
    await expect(main(page).locator('time[datetime]').first()).toHaveAttribute('datetime', run.startedAt);
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    await expect(advanced.getByText('capture_disabled', { exact: true })).toBeVisible();
    const phases = await openDisclosure(advanced, 'Recorded phases');
    await expect(phases.getByRole('list', { name: 'Recorded phases' })).toBeVisible();
    const recordedPhase = await openDisclosure(phases, /\d+ records?\s*$/);
    await expect(recordedPhase.locator('time[datetime]').first()).toHaveAttribute('datetime');
    await expect(recordedPhase.getByLabel(/^\d+ (milliseconds|count)$/).first()).toBeVisible();
    await openDisclosure(advanced, 'Raw step tree (spans)');
    await expect(page.getByRole('list', { name: 'Raw step tree' })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('AURA-0115 bounds late correlated metadata to a collapsed background-work summary', async ({
    page,
  }) => {
    await openAllRuns(page);
    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      const detail = runDetail();
      const terminalAt = '2026-10-15T09:00:00.000Z';
      detail.startedAt = '2026-10-15T08:59:55.000Z';
      detail.finishedAt = terminalAt;
      detail.partial = true;
      detail.observations = [
        { ...detail.observations[0], observedAt: detail.startedAt, measurement: { name: 'run_started', value: 1, unit: 'count' } },
        { ...detail.observations[1], observedAt: terminalAt, measurement: { name: 'run_status', value: 1, unit: 'count' } },
        { ...detail.observations[2], observedAt: new Date(Date.parse(terminalAt) + 100).toISOString(), measurement: { name: 'run_duration_ms', value: 5000, unit: 'milliseconds' } },
        ...Array.from({ length: 40 }, (_, index) => ({
          ...detail.observations[0],
          observationId: `a3fdc06f-88ad-4a05-970d-f8b7c8cf${String(index + 20).padStart(4, '0')}`,
          observedAt: new Date(Date.parse(terminalAt) + (index + 1) * 60_000).toISOString(),
          measurement: { name: 'memory_retry_count', value: index + 1, unit: 'count' },
          outcome: 'failed' as const,
          serviceRole: 'worker' as const,
        })),
      ];
      await route.fulfill({ json: detail });
    });
    await openRun(page);
    await openRunTab(page, 'Details');
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    const background = await openDisclosure(advanced, 'Background work after the answer');
    await expect(disclosureSummary(advanced, 'Background work after the answer')).toContainText('40+ loaded records');
    await expect(background.getByText(/Loaded window:/)).toBeVisible();
    const previewSummary = disclosureSummary(background, /^\s*Show the first 20 of/);
    const preview = previewSummary.locator('..');
    await expect(preview).not.toHaveAttribute('open', '');
    await previewSummary.click();
    await expect(
      preview.getByRole('list', { name: 'Background work after the answer' }).getByRole('listitem'),
    ).toHaveCount(20);
    await expect(preview.getByText(/Showing at most the first 20 records from this page\./)).toBeVisible();
    await expect(preview.getByText(/More may exist beyond this page\./)).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('AURA-0115 discloses an incomplete page when no background-work rows are loaded', async ({
    page,
  }) => {
    await openAllRuns(page);
    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      const detail = runDetail();
      const terminalAt = '2026-10-15T09:00:00.000Z';
      detail.startedAt = '2026-10-15T08:59:55.000Z';
      detail.finishedAt = terminalAt;
      detail.partial = true;
      detail.nextCursor = 'next-page';
      detail.observations = [
        { ...detail.observations[0], observedAt: detail.startedAt, measurement: { name: 'run_started', value: 1, unit: 'count' } },
        { ...detail.observations[1], observedAt: terminalAt, measurement: { name: 'run_status', value: 1, unit: 'count' } },
        { ...detail.observations[2], observedAt: new Date(Date.parse(terminalAt) + 100).toISOString(), measurement: { name: 'run_duration_ms', value: 5000, unit: 'milliseconds' } },
      ];
      await route.fulfill({ json: detail });
    });
    await page.route(`**/api/v1/traces/${traceId}`, async (route) => {
      const trace = traceDetail();
      trace.spans[0].startedAt = '2026-10-15T09:00:00.200Z';
      await route.fulfill({ json: trace });
    });

    await openRun(page);
    await openRunTab(page, 'Details');
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    const background = await openDisclosure(advanced, 'Background work after the answer');
    await expect(disclosureSummary(advanced, 'Background work after the answer')).toContainText('Page incomplete');
    await expect(
      background.getByText('Page incomplete: more records were not loaded, so no count or time range is known.', { exact: true }),
    ).toBeVisible();
    await expect(disclosureSummary(background, /^\s*Show the first/)).toHaveCount(0);
    await openDisclosure(advanced, 'Raw step tree (spans)');
    await expect(page.getByRole('list', { name: 'Raw step tree' }).getByText('request', { exact: true })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 uses the authoritative inspection snapshot and keeps evidence lazy and inert', async ({
    page,
  }) => {
    const fixture = await openAllRuns(page, { runInspection: 'full' });
    await openRun(page);
    await openRunTab(page, 'Steps');
    const stages = page.getByRole('list', { name: 'Steps of this run' });
    for (const label of STAGE_LABELS) {
      await expect(stages.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(main(page).getByText('5.00 s', { exact: true }).first()).toBeVisible();

    // The manifest is present in the authoritative snapshot, but bytes must not
    // be requested until the owner explicitly opens one captured item.
    await expect.poll(() => page.getByText('Captured fixture evidence', { exact: true }).count()).toBe(0);
    await expect.poll(() => page.getByText('window.__evidence_executed', { exact: false }).count()).toBe(0);
    await openAllSteps(page);
    expect(fixture.evidenceRequests).toHaveLength(0);
    const disclosure = firstEvidenceSummary(page);
    await expect(disclosure).toBeVisible();
    await disclosure.click();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(1);
    const preview = evidencePreview(page).first();
    await expect(preview).toContainText('Captured fixture evidence');
    await expect(preview).toContainText('<script>window.__evidence_executed = true</script>');
    expect(await preview.locator('script').count()).toBe(0);
    expect(await evidenceExecuted(page)).toBeUndefined();
    expect(page.url()).not.toMatch(/evidence|secret|token/i);

    const storage = await page.evaluate(async () => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      caches: 'caches' in window ? await caches.keys() : [],
      url: location.href,
    }));
    expect(JSON.stringify(storage)).not.toMatch(/safeFixtureText|hostileMarkup|evidenceId/i);
    await disclosure.click();
    await expect(preview).toHaveCount(0);
    expect(await evidencePreview(page).count()).toBe(0);
    expect(await evidenceExecuted(page)).toBeUndefined();
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 preserves expanded state on run invalidation without refetching evidence', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openAllRuns(page, { runInspection: 'full' });
    let inspectionResponses = 0;
    await page.route(`**/api/v1/runs/${runId}/inspection`, async (route) => {
      inspectionResponses += 1;
      await route.fulfill({ json: runInspection('full', inspectionResponses === 2 ? 2 : 1) });
    });
    await openRun(page);
    await openRunTab(page, 'Steps');
    const allSteps = await openAllSteps(page);
    const disclosure = firstEvidenceSummary(page);
    await disclosure.click();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(1);
    await waitForInvalidationBridge(page);

    await emitRunInvalidation(page);
    await expect.poll(() => inspectionResponses).toBeGreaterThanOrEqual(2);
    await expect.poll(() => fixture.evidenceRequests.length).toBe(1);
    await expect(allSteps).toHaveAttribute('open', '');
    await expect(firstEvidenceSummary(page).locator('..')).toHaveAttribute('open', '');
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 bounds a large inspection and keeps deletion behind confirmation', async ({
    page,
  }) => {
    const fixture = await openAllRuns(page, { runInspection: 'large' });
    await openRun(page);
    await openRunTab(page, 'Steps');
    const stages = page.getByRole('list', { name: 'Steps of this run' });
    await expect(stages).toBeVisible();
    expect(await stages.getByRole('listitem').count()).toBeLessThanOrEqual(12);
    await expect(page.getByRole('list', { name: 'Raw step tree' })).toHaveCount(0);
    await expect(disclosureSummary(main(page), 'Show all steps')).toContainText('220 records');
    const allSteps = await openAllSteps(page);
    const deleteButton = allSteps.getByRole('button', { name: 'Delete captured content', exact: true });
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();
    const dialog = deleteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("You can't undo this.");
    await expect(dialog).toContainText('the steps, timings and status of the run');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(fixture.evidenceDeletionRequests).toHaveLength(0);
    await expectNoA11yViolations(page);
  });

  test('AURA-0122 opens an owner-first run page with bounded stage disclosure and raw-record paging', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const compact = (page.viewportSize()?.width ?? 1280) <= 832;
    await page.setViewportSize(compact ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    const fixture = await openAllRuns(page, { runInspection: 'large', largeTrace: true });
    await openRun(page);

    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect(main(page).getByText('Succeeded', { exact: true }).first()).toBeVisible();
    await expect(main(page).getByText('Nothing went wrong. It took 5.00 s.', { exact: true })).toBeVisible();
    await expect(main(page).getByText('Total time', { exact: true })).toBeVisible();

    await openRunTab(page, 'Steps');
    await expect(main(page).getByText('Total time', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'What Aura kept from this run' })).toBeVisible();
    const stages = page.getByRole('list', { name: 'Steps of this run' });
    await expect.poll(() => stages.getByRole('listitem').count()).toBeLessThanOrEqual(12);
    for (const label of ['Writing the answer', 'Found context', 'Used tools']) {
      await expect(stages.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('list', { name: 'Raw step tree' })).toHaveCount(0);
    const documentSize = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, viewport: window.innerHeight }));
    expect(documentSize.height).toBeLessThanOrEqual(documentSize.viewport * (compact ? 3 : 2) + 2);
    expect(fixture.evidenceRequests).toHaveLength(0);

    const allSteps = await openAllSteps(page);
    const steps = allStepsList(page).getByRole('listitem');
    await expect(steps).toHaveCount(20);
    const measurements = steps.first().getByRole('group', { name: /^Measurements of / });
    const measurementNames = measurements.getByText(/^admission\.(duration|measurement_\d+)$/);
    await expect(measurementNames).toHaveCount(20);
    const measurementPager = measurements.getByRole('button', { name: 'Show next 4 measurements', exact: true });
    await expect(measurementPager).toBeVisible();
    await measurementPager.click();
    await expect(measurementNames).toHaveCount(24);

    const stepPager = allSteps.getByRole('button', { name: /^Show next \d+ steps$/ });
    let stepPages = 0;
    for (; stepPages < 40 && (await stepPager.isVisible()); stepPages += 1) {
      const before = await steps.count();
      await stepPager.click();
      await expect.poll(() => steps.count()).toBeGreaterThan(before);
    }
    expect(stepPages).toBeGreaterThan(1);
    await expect(steps).toHaveCount(220);
    await expect(steps.last()).toContainText('final-large-step');
    await expect(allSteps.getByText(/The Observatory has more steps for this run than this page loaded/)).toBeVisible();

    await openRunTab(page, 'Details');
    const advanced = await openDisclosure(main(page), /^\s*Advanced/);
    const spanTree = await openDisclosure(advanced, 'Raw step tree (spans)');
    const spans = spanTree.getByRole('list', { name: 'Raw step tree' }).getByRole('listitem');
    await expect(spans).toHaveCount(20);
    await expect(spanTree.getByRole('img', { name: /^Bar: / }).first()).toBeVisible();
    const spanPager = spanTree.getByRole('button', { name: /^Show next \d+ spans$/ });
    await expect(spanPager).toBeVisible();
    let spanPages = 0;
    for (; spanPages < 20 && (await spanPager.isVisible()); spanPages += 1) {
      const before = await spans.count();
      await spanPager.click();
      await expect.poll(() => spans.count()).toBeGreaterThan(before);
    }
    expect(spanPages).toBeGreaterThan(1);
    await expect(spans).toHaveCount(220);
    await expect(spans.last()).toContainText('final-large-span');
    await expectNoA11yViolations(page);

    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      url: location.href,
    }));
    expect(storage.local).toEqual([]);
    expect(storage.session).toEqual([]);
    expect(storage.url).not.toMatch(/evidence|secret|token|spanId/i);
  });

  test('AURA-0122 preserves an open stage and closed evidence across run invalidation', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    const fixture = await openAllRuns(page, { runInspection: 'full', largeTrace: true });
    let inspectionResponses = 0;
    await page.route(`**/api/v1/runs/${runId}/inspection`, async (route) => {
      inspectionResponses += 1;
      await route.fulfill({ json: runInspection('full', inspectionResponses > 1 ? 2 : 1) });
    });
    await openRun(page);
    await openRunTab(page, 'Steps');
    const stageSummary = page.getByRole('list', { name: 'Steps of this run' }).locator('summary').first();
    await expect(stageSummary).toBeVisible();
    const stage = stageSummary.locator('..');
    await stageSummary.click();
    await expect(stage).toHaveAttribute('open', '');
    await expect.poll(() => fixture.evidenceRequests.length).toBe(0);
    await waitForInvalidationBridge(page);
    await emitRunInvalidation(page);
    await expect.poll(() => inspectionResponses).toBeGreaterThanOrEqual(2);
    await expect(stage).toHaveAttribute('open', '');
    await expect.poll(() => fixture.evidenceRequests.length).toBe(0);
    await expect(main(page).getByText('5.00 s', { exact: true }).first()).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('AURA-0122 aborts disclosed and pending evidence when Show all steps collapses', async ({
    page,
  }) => {
    const fixture = await openAllRuns(page, { runInspection: 'full', deferEvidence: true });
    await openRun(page);
    await openRunTab(page, 'Steps');
    const allSteps = await openAllSteps(page);
    const allStepsSummary = disclosureSummary(main(page), 'Show all steps');
    await firstEvidenceSummary(page).click();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(1);
    fixture.releaseEvidence();
    await expect(evidencePreview(page)).toContainText('Captured fixture evidence');

    // Collapsing the owning Show all steps disclosure must dispose of an
    // already loaded payload, rather than leaving bytes hidden in the DOM.
    await allStepsSummary.click();
    await expect(allSteps).not.toHaveAttribute('open', '');
    await expect(evidencePreview(page)).toHaveCount(0);
    await expect(page.getByText('Captured fixture evidence', { exact: true })).toHaveCount(0);
    expect(await evidenceExecuted(page)).toBeUndefined();

    // A second request is intentionally left pending and then cancelled by
    // the same parent collapse before the fixture releases its response.
    await allStepsSummary.click();
    await firstEvidenceSummary(page).click();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(2);
    await allStepsSummary.click();
    fixture.releaseEvidence();
    await expect(evidencePreview(page)).toHaveCount(0);
    await expect(page.getByText('Captured fixture evidence', { exact: true })).toHaveCount(0);
    expect(fixture.evidenceRequests).toHaveLength(2);
    expect(await evidenceExecuted(page)).toBeUndefined();
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 completes confirmed evidence deletion exactly once and keeps metadata visible', async ({
    page,
  }) => {
    const fixture = await openAllRuns(page, { runInspection: 'full' });
    await openRun(page);
    await openRunTab(page, 'Steps');
    const allSteps = await openAllSteps(page);
    await allSteps.getByRole('button', { name: 'Delete captured content', exact: true }).click();
    const dialog = deleteDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("You can't undo this.");
    await dialog.getByRole('button', { name: 'Delete captured content', exact: true }).click();
    await expect.poll(() => fixture.evidenceDeletionRequests.length).toBe(1);
    await expect(dialog).toBeHidden();
    await expect(main(page).getByRole('status').filter({ hasText: DELETED_NOTICE })).toBeVisible();
    await expect(main(page).getByText('Steps and timings remain. Nothing more will be loaded for this run.', { exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Steps of this run' }).getByText('Got the request', { exact: true })).toBeVisible();
    await expect(main(page).getByText('Deleted by you', { exact: true }).first()).toBeVisible();
    await expect(evidencePreview(page)).toHaveCount(0);
    expect(fixture.evidenceDeletionRequests).toHaveLength(1);
    await expectNoA11yViolations(page);
  });

  test('AURA-0123 pauses open-run reads after accepted deletion and resumes reconciliation on returning to the run page', async ({
    page,
  }) => {
    const fixture = await openAllRuns(page, { runInspection: 'full', evidenceDeletionStatus: 'accepted' });
    const selectedRunReads = (): number =>
      fixture.apiRequests.filter(
        ({ method, path }) =>
          method === 'GET' &&
          (path.endsWith(`/runs/${runId}`) || path.endsWith(`/runs/${runId}/inspection`)),
      ).length;
    const deleting = main(page).getByRole('status').filter({ hasText: 'Deleting captured content…' });

    await openRun(page);
    await openRunTab(page, 'Steps');
    const allSteps = await openAllSteps(page);
    await allSteps.getByRole('button', { name: 'Delete captured content', exact: true }).click();
    await deleteDialog(page).getByRole('button', { name: 'Delete captured content', exact: true }).click();
    await expect.poll(() => fixture.evidenceDeletionRequests.length).toBe(1);
    await expect(deleting).toBeVisible();
    await expect.poll(selectedRunReads).toBeGreaterThan(2);

    await openDestination(page, 'Overview');
    const readsOnLeave = selectedRunReads();
    await page.waitForTimeout(1_000);
    expect(selectedRunReads()).toBe(readsOnLeave);

    // The accepted command and idempotency key remain in the store while the
    // run page is unmounted. Returning to the run page must resume its durable
    // status reconciliation rather than losing the in-progress state.
    await page.goBack();
    await expectPath(page, `/problems/${runId}/steps`);
    await expect(pageHeading(page)).toHaveText(RUN_DONE);
    await expect.poll(selectedRunReads, { timeout: 2_000 }).toBeGreaterThan(readsOnLeave);
    await expect(deleting).toBeVisible();
    await openDestination(page, 'Overview');
  });

  test('AURA-0121 discards delayed evidence after collapse and run change without refetching', async ({
    page,
  }) => {
    const fixture = await openAllRuns(page, { runInspection: 'full', deferEvidence: true, multipleRuns: true });
    await openRun(page, runId);
    await openRunTab(page, 'Steps');
    await openAllSteps(page);

    const firstDisclosure = firstEvidenceSummary(page);
    await firstDisclosure.click();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(1);
    await firstDisclosure.click();
    fixture.releaseEvidence();
    await expect(evidencePreview(page)).toHaveCount(0);
    expect(await evidenceExecuted(page)).toBeUndefined();

    await openRun(page, runId);
    await openRunTab(page, 'Steps');
    await openAllSteps(page);
    await firstEvidenceSummary(page).click();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(2);
    await openRun(page, comparisonRunId);
    await expect(pageHeading(page)).toHaveText(OTHER_RUN_FAILED);
    fixture.releaseEvidence();
    await expect.poll(() => fixture.evidenceRequests.length).toBe(2);
    await expect(evidencePreview(page)).toHaveCount(0);
    await expect(page.getByText('Captured fixture evidence', { exact: true })).toHaveCount(0);
    expect(await evidenceExecuted(page)).toBeUndefined();
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 clears disclosed bytes after live captured-to-deleted invalidation without refetching', async ({
    page,
  }) => {
    await installRunInvalidationBridge(page);
    await page.addInitScript(() => {
      Object.defineProperty(window, '__evidence_object_url_revocations', { configurable: true, writable: true, value: 0 });
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = (url: string): void => {
        (window as unknown as { __evidence_object_url_revocations: number }).__evidence_object_url_revocations += 1;
        revoke(url);
      };
    });
    const fixture = await openAllRuns(page, { runInspection: 'full', evidenceMedia: 'image' });
    await openRun(page);
    await openRunTab(page, 'Steps');
    await openAllSteps(page);
    await firstEvidenceSummary(page).click();
    const image = main(page).getByRole('img', { name: /, captured image$/ });
    await expect(image).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => fixture.evidenceRequests.length).toBe(1);

    // Model deletion from another owner tab: only the metadata invalidation is
    // delivered to this run page; it must clear the already-disclosed bytes.
    fixture.markEvidenceDeleted();
    await emitRunInvalidation(page);
    await expect.poll(() => fixture.inspectionRequests.length).toBeGreaterThanOrEqual(2);
    await expect(main(page).getByRole('status').filter({ hasText: DELETED_NOTICE })).toBeVisible();
    await expect(main(page).getByText('Deleted by you', { exact: true }).first()).toBeVisible();
    await expect(evidencePreview(page)).toHaveCount(0);
    await expect(image).toHaveCount(0);
    await expect(page.getByText('Captured fixture evidence', { exact: true })).toHaveCount(0);
    expect(fixture.evidenceRequests).toHaveLength(1);
    expect(await page.evaluate(() => (window as unknown as { __evidence_object_url_revocations: number }).__evidence_object_url_revocations)).toBeGreaterThanOrEqual(1);
    expect(await evidenceExecuted(page)).toBeUndefined();
    await expectNoA11yViolations(page);
  });
});
