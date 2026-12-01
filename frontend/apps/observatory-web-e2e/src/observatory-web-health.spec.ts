import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  runId,
  traceId,
  openFixture,
  openDestination,
  expectNoA11yViolations,
} from './support/observatory-web-fixture';
import { isPhoneLayout, pageHeading } from './support/observatory-nav';

/**
 * Health (OBS-H-13..H-22, boards ObsHealth, W2ObsHTech, W2ObsHStatesHealth*, W2ObsHCantCheck).
 * The Observatory's own self-monitoring numbers (intake, backlog, rejection reasons, health
 * history) moved from the old Overview into "Show technical details" on the Health page.
 */

function main(page: Page): Locator {
  return page.getByRole('main');
}

/** The "Show technical details" disclosure (its summary flips to "Hide technical details"). */
function technicalDetails(page: Page): Locator {
  return main(page)
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^(Show|Hide) technical details$/ }) })
    .first();
}

async function openTechnicalDetails(page: Page): Promise<Locator> {
  const tech = technicalDetails(page);
  await main(page).getByText('Show technical details', { exact: true }).click();
  await expect(tech).toHaveAttribute('open', '');
  await expect(main(page).getByText('Hide technical details', { exact: true })).toBeVisible();
  return tech;
}

async function openHealthHistory(tech: Locator): Promise<Locator> {
  const history = tech
    .locator('details')
    .filter({ has: tech.page().locator('summary', { hasText: 'Health history, recent snapshots' }) })
    .first();
  await history.getByText('Health history, recent snapshots', { exact: true }).click();
  await expect(history).toHaveAttribute('open', '');
  return history;
}

function historyTable(page: Page): Locator {
  return page.getByRole('table', { name: 'Observatory health snapshots, newest first' });
}

/** The header connection badge ("Working", "Numbers are old", "Disconnected", ...). */
function connectionBadge(page: Page, label: string): Locator {
  return page.getByRole('banner').getByText(label, { exact: true });
}

test.describe('Observatory Web mocked browser acceptance: health', () => {
  test('shows ingest health, counts, stale, and unavailable states', async ({ page }) => {
    await openFixture(page, { stale: true });
    // Old self-monitoring numbers: the header says so and technical details keep the last snapshot.
    await expect(connectionBadge(page, 'Numbers are old')).toBeVisible();
    const tech = await openTechnicalDetails(page);
    await expect(
      tech.getByRole('status').filter({ hasText: 'Showing the last known snapshot.' }),
    ).toBeVisible();
    const ingest = tech.getByRole('region', { name: 'Saving incoming data', exact: true });
    await expect(ingest.getByText('Accepted, all time', { exact: true })).toBeVisible();
    await expect(ingest.getByText('Rejected, all time', { exact: true })).toBeVisible();
    await expect(ingest.getByText('Duplicates, all time', { exact: true })).toBeVisible();
    await expect(ingest.getByText('Malformed, all time', { exact: true })).toBeVisible();
    await expect(ingest.getByText('Storage failures, all time', { exact: true })).toBeVisible();

    // The Observatory stops answering: Health says it can't tell, technical details say why.
    const unavailable = {
      status: 503,
      json: {
        code: 'service_unavailable',
        message: 'temporarily unavailable',
        retryable: true,
        traceId,
      },
    };
    await page.route(
      (url) => url.pathname.endsWith('/overview'),
      async (route) => route.fulfill(unavailable),
    );
    await page.route(
      (url) => url.pathname.endsWith('/insights/health'),
      async (route) => route.fulfill(unavailable),
    );
    await page.reload();
    await expect(pageHeading(page)).toHaveText("The Observatory isn't answering");
    await expect(main(page).getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    const techAfterFailure = await openTechnicalDetails(page);
    await expect(
      techAfterFailure.getByRole('status').filter({ hasText: 'Self-monitoring is unavailable' }),
    ).toContainText('The Observatory did not send its health snapshot.');
  });

  test('shows bounded self-monitoring health, finite rejection reasons, and an accessible history table', async ({
    page,
  }) => {
    await openFixture(page);
    const tech = await openTechnicalDetails(page);
    const freshness = tech.getByRole('region', { name: 'Freshness', exact: true });
    await expect(freshness.getByText('Intake lag', { exact: true })).toBeVisible();
    await expect(freshness.getByText('Visibility watermark', { exact: true })).toBeVisible();
    await expect(tech.getByRole('region', { name: 'Backlog', exact: true })).toBeVisible();
    await expect(
      tech.getByRole('region', { name: 'Storage and query speed', exact: true }),
    ).toBeVisible();

    // Finite reason codes only, with a plain label; never the refused message itself.
    await tech.getByText(/^Rejection reasons \d+$/).click();
    const reasons = tech.getByRole('region', { name: 'Refused messages by reason', exact: true });
    await expect(reasons).toBeVisible();
    const schemaRow = reasons.getByRole('row').filter({ hasText: 'schema_validation' });
    await expect(schemaRow).toContainText("Didn't match the expected format");
    await expect(schemaRow.getByRole('cell').last()).toHaveText('1');

    await openHealthHistory(tech);
    await expect(
      tech.getByRole('region', { name: 'Recent health snapshots', exact: true }),
    ).toBeVisible();
    await expect(historyTable(page)).toBeVisible();
    await expect(historyTable(page).getByRole('columnheader', { name: 'Intake lag' })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('offers a keyboard retry when bounded health history is unavailable', async ({ page }) => {
    await openFixture(page, { healthUnavailable: true });
    const tech = await openTechnicalDetails(page);
    const history = await openHealthHistory(tech);
    const retry = history.getByRole('button', { name: 'Retry history', exact: true });
    await expect(retry).toBeVisible();
    await retry.focus();
    await expect(retry).toBeFocused();
    await expect(history.getByRole('alert')).toContainText('Health history is unavailable');
  });

  test('keeps an empty health history empty while the live stream is disconnected', async ({
    page,
  }) => {
    await openFixture(page, { sseDisconnected: true, emptyHealthHistory: true });
    await expect(connectionBadge(page, 'Disconnected')).toBeVisible();
    const tech = await openTechnicalDetails(page);
    await expect(
      tech.getByRole('button', { name: 'Reconnect live updates', exact: true }),
    ).toBeVisible();
    const history = await openHealthHistory(tech);
    await expect(
      history.getByRole('status').filter({ hasText: 'No health snapshots have been recorded yet.' }),
    ).toBeVisible();
    await expect(history.getByText(/last known health history/i)).toHaveCount(0);
    await expect(historyTable(page)).toHaveCount(0);
  });

  test('refreshes overview and bounded history after a health.changed notification', async ({
    page,
  }) => {
    await openFixture(page, { healthChanged: true });
    const tech = await openTechnicalDetails(page);
    await expect(
      tech.getByText('Data is arriving, but it is running late or piling up.', { exact: true }),
    ).toBeVisible();
    await expect(
      tech
        .getByRole('region', { name: 'Freshness', exact: true })
        .getByText('7.2 s', { exact: true }),
    ).toBeVisible();
    await openHealthHistory(tech);
    // The newest snapshot (first body row) is the one the notification announced.
    const newest = historyTable(page).getByRole('row').nth(1);
    await expect(newest).toContainText('Delayed');
    await expect(newest.getByText('7.2 s', { exact: true }).first()).toBeVisible();
  });

  test('distinguishes delayed health with explicit copy', async ({ page }) => {
    await openFixture(page, { healthState: 'delayed' });
    const tech = await openTechnicalDetails(page);
    await expect(tech.getByText('Delayed', { exact: true }).first()).toBeVisible();
    await expect(
      tech.getByText('Data is arriving, but it is running late or piling up.', { exact: true }),
    ).toBeVisible();
  });

  test('distinguishes partial health with explicit copy', async ({ page }) => {
    await openFixture(page, { healthState: 'partial' });
    const tech = await openTechnicalDetails(page);
    await expect(tech.getByText('Partial', { exact: true }).first()).toBeVisible();
    await expect(
      tech.getByText(
        'Some health measurements are missing; the numbers below show what we have.',
        { exact: true },
      ),
    ).toBeVisible();
  });

  test('reconciles REST snapshot with SSE and marks a disconnected stream', async ({ page }) => {
    await openFixture(page, { sseDisconnected: true });
    await expect(connectionBadge(page, 'Disconnected')).toBeVisible();
    if (!isPhoneLayout(page)) {
      // Desktop offers Reconnect next to the badge; phones use the page banners.
      await expect(
        page.getByRole('banner').getByRole('button', { name: 'Reconnect', exact: true }),
      ).toBeVisible();
    }
    await openDestination(page, 'Runs');
    await expect(
      main(page).getByRole('status').filter({ hasText: /Live updates are paused\. Reconnecting/ }),
    ).toBeVisible();
    // The REST snapshot still lists the run while live updates are down.
    await expect(
      page
        .getByRole('table', { name: /All runs/ })
        .getByRole('link')
        .and(page.locator(`[href$="/problems/${runId}"]`)),
    ).toBeVisible();
  });
});
