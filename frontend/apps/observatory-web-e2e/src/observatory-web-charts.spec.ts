import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openFixture,
  openDestination,
  expectNoA11yViolations,
} from './support/observatory-web-fixture';

/**
 * More › Activity charts (OBS-M-08), chart options sheet (OBS-M-09). Was: Analytics / Metric explorer.
 * Focus views are the "Area" chips; aggregation and grouping live in the "Chart options" sheet
 * ("Value per point" under Advanced, "Split into lines by"). Every line is a card with a decorative
 * chart and a "Show as table" disclosure holding the exact values.
 */

const FOCUS_CHIPS = [
  'Everything',
  'Models',
  'Waiting in line',
  'Finding documents',
  'Tools',
  'Memory',
  'Automations',
] as const;

/** The fixture snapshot always measures operation_duration_ms ("How long each task took"). */
function chartLines(page: Page): Locator {
  return page.getByRole('region', { name: 'How long each task took', exact: true });
}

function lineCards(page: Page): Locator {
  return chartLines(page).getByRole('article');
}

/** The decorative bar chart of one card: hidden from assistive tech, never focusable. */
function decorativeChart(scope: Locator): Locator {
  return scope.locator('.chart[aria-hidden="true"]');
}

function areaChip(page: Page, name: string): Locator {
  return page.getByRole('group', { name: 'Area' }).getByRole('button', { name, exact: true });
}

async function openChartOptions(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Change chart options', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Chart options' });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function openAdvanced(sheet: Locator): Promise<void> {
  const summary = sheet.getByText('Advanced', { exact: true });
  const aggregation = sheet.getByRole('combobox', { name: 'Value per point' });
  if (!(await aggregation.isVisible())) await summary.click();
  await expect(aggregation).toBeVisible();
}

async function closeChartOptions(page: Page, sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toBeHidden();
}

async function showAsTable(card: Locator): Promise<Locator> {
  await card.getByText('Show as table', { exact: true }).click();
  const table = card.getByRole('table', { name: /every point in this period/ });
  await expect(table).toBeVisible();
  return table;
}

function chartsAlert(page: Page): Locator {
  return page.getByRole('main').getByRole('alert');
}

/** A notice on the charts page itself (the header can carry its own live-status messages). */
function chartsNotice(page: Page, title: string): Locator {
  return page.getByRole('main').getByRole('status').filter({ hasText: title });
}

test.describe('Observatory Web mocked browser acceptance: charts', () => {
  test('renders bounded activity charts with focus views and a semantic table beside the chart', async ({
    page,
  }) => {
    await openFixture(page);
    await openDestination(page, 'Activity charts');
    await expect(page.getByRole('heading', { level: 1, name: 'Activity charts' })).toBeVisible();
    await expect(areaChip(page, 'Models')).toBeVisible();
    await expect(areaChip(page, 'Everything')).toHaveAttribute('aria-pressed', 'true');

    const card = lineCards(page).first();
    await expect(card).toBeVisible();
    const chart = decorativeChart(card);
    await expect(chart).toHaveCount(1);
    await expect(chart.locator('button, a, [tabindex]')).toHaveCount(0);
    const table = await showAsTable(card);
    await expect(table.getByRole('columnheader', { name: 'Uses' })).toBeVisible();
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await expect(table.getByRole('cell', { name: '58 ms' })).toBeVisible();

    // Only aggregations the catalogue supports for this measurement are offered.
    let sheet = await openChartOptions(page);
    await openAdvanced(sheet);
    const aggregation = sheet.getByRole('combobox', { name: 'Value per point' });
    await expect(aggregation.getByRole('option', { name: 'Slow end (P90)', exact: true })).toHaveCount(0);
    await expect(aggregation.getByRole('option', { name: 'Slow end (P95)', exact: true })).toHaveCount(1);
    await closeChartOptions(page, sheet);

    await areaChip(page, 'Models').click();
    await expect(areaChip(page, 'Models')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/^Models: how long the model services took/)).toBeVisible();
    sheet = await openChartOptions(page);
    await openAdvanced(sheet);
    await expect(sheet.getByRole('combobox', { name: 'Value per point' }).locator('option')).toHaveCount(2);
    await closeChartOptions(page, sheet);

    // Bounded labels are permitted Observatory metadata; content-bearing values and
    // credential/tool payload terms must never reach the rendered page.
    const renderedCharts = (await page.getByRole('main').textContent()) ?? '';
    expect(renderedCharts).not.toContain('PRIVATE CONTENT VALUE');
    expect(renderedCharts).not.toContain('PRIVATE_PROMPT_MARKER');
  });

  test('renders all declared focus views and resets controls to catalogue-supported options', async ({
    page,
  }) => {
    await openFixture(page);
    await openDestination(page, 'Activity charts');
    for (const focus of FOCUS_CHIPS) {
      await areaChip(page, focus).click();
      await expect(areaChip(page, focus)).toHaveAttribute('aria-pressed', 'true');
      const sheet = await openChartOptions(page);
      await expect(
        sheet.getByRole('combobox', { name: 'Split into lines by' }).locator('option'),
      ).not.toHaveCount(0);
      await openAdvanced(sheet);
      const aggregations = sheet.getByRole('combobox', { name: 'Value per point' }).locator('option');
      await expect(aggregations).not.toHaveCount(0);
      if (focus !== 'Everything') {
        // Every non-"all" measurement in the catalogue supports exactly average and P95.
        await expect(aggregations).toHaveCount(2);
      }
      await closeChartOptions(page, sheet);
    }
    await expect(areaChip(page, 'Automations')).toHaveAttribute('aria-pressed', 'true');
    await expect(areaChip(page, 'Everything')).toHaveAttribute('aria-pressed', 'false');
  });

  test('keeps multi-series charts bounded and associates exact values with each semantic table', async ({
    page,
  }) => {
    await openFixture(page, { analyticsFailure: 'multi-series' });
    await openDestination(page, 'Activity charts');
    const cards = lineCards(page);
    await expect(cards).toHaveCount(2);
    await expect(decorativeChart(chartLines(page))).toHaveCount(2);
    await expect(decorativeChart(chartLines(page)).locator('button, a, [tabindex]')).toHaveCount(0);
    // Exact values are in tables, not live regions that would chatter on every refresh.
    await expect(chartLines(page).locator('[aria-live]')).toHaveCount(0);
    for (const card of await cards.all()) await showAsTable(card);
    await expect(chartLines(page).getByRole('table')).toHaveCount(2);
    await expect(chartLines(page).locator('table caption')).toHaveCount(2);
    const longLine = cards.filter({
      has: page.getByRole('heading', { name: `aura.observatory.long_${'y'.repeat(64)}`, exact: true }),
    });
    await expect(longLine).toHaveCount(1);
    await expect(longLine.getByRole('table').locator('tbody tr')).toHaveCount(2);
    await expect(longLine.getByRole('table').getByRole('cell', { name: '41 ms' })).toBeVisible();
  });

  test('keeps a 200-point chart out of the keyboard tab sequence', async ({ page }) => {
    await openFixture(page, { analyticsFailure: 'many-points' });
    await openDestination(page, 'Activity charts');
    const card = lineCards(page).first();
    const chart = decorativeChart(card);
    await expect(chart).toHaveCount(1);
    await expect(chart.locator('.bar')).toHaveCount(200);
    await expect(chart.locator('button, a, [tabindex]')).toHaveCount(0);
    const table = await showAsTable(card);
    await expect(table.locator('tbody tr')).toHaveCount(200);
  });

  test('keeps activity charts readable and accessible at 200 and 400 percent with dark reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await openFixture(page, { analyticsFailure: 'multi-series' });
    await openDestination(page, 'Activity charts');
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const zoom of [2, 4]) {
      await page.evaluate((value) => {
        document.documentElement.style.zoom = String(value);
      }, zoom);
      await expect(page.getByRole('heading', { level: 1, name: 'Activity charts' })).toBeVisible();
      const layout = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      }));
      expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    }
    await expect(lineCards(page)).toHaveCount(2);
    await expectNoA11yViolations(page);
  });

  test('keeps malformed, rejected, sparse, partial, and stale charts recoverable', async ({
    page,
  }) => {
    const fixture = await openFixture(page, { analyticsFailure: 'malformed' });
    await openDestination(page, 'Activity charts');
    const failure = chartsAlert(page);
    await expect(failure).toContainText("We couldn't load the charts");
    await expect(failure).toContainText('The answer could not be read');
    await failure.getByText('Details', { exact: true }).click();
    await expect(failure).toContainText('malformed');
    const retry = failure.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible();
    const queriesBeforeRetry = fixture.analyticsQueryUrls.length;
    await retry.click();
    await expect.poll(() => fixture.analyticsQueryUrls.length).toBeGreaterThan(queriesBeforeRetry);
  });

  test('rejects private chart markers without rendering them', async ({ page }) => {
    await openFixture(page, { analyticsFailure: 'private-marker' });
    await openDestination(page, 'Activity charts');
    const failure = chartsAlert(page);
    await expect(failure).toContainText("We couldn't load the charts");
    await failure.getByText('Details', { exact: true }).click();
    await expect(failure).toContainText('malformed');
    await expect(page.getByRole('main')).not.toContainText('PRIVATE CONTENT VALUE');
  });

  test.describe('custom period in the owner time zone', () => {
    // UTC+9 without daylight saving, so local 09:00 is exactly 00:00 UTC.
    test.use({ timezoneId: 'Asia/Tokyo' });

    test('validates ordering and the maximum window, sends UTC bounds, and replaces old bounds', async ({
      page,
    }) => {
      const fixture = await openFixture(page);
      await openDestination(page, 'Activity charts');
      const sheet = await openChartOptions(page);
      await sheet.getByRole('radio', { name: 'Pick dates', exact: true }).check();
      const from = sheet.getByLabel('From', { exact: true });
      const to = sheet.getByLabel('To', { exact: true });
      await expect(sheet.getByText('Your time (Asia/Tokyo). Up to 31 days.')).toBeVisible();
      const show = sheet.getByRole('button', { name: 'Show', exact: true });

      await from.fill('2026-10-01T09:00');
      await to.fill('2026-11-02T09:00');
      const queriesBeforeInvalid = fixture.analyticsQueryUrls.length;
      await show.click();
      await expect(sheet.getByRole('alert')).toHaveText("That's 32 days. Pick 31 days or less.");
      await expect(from).toHaveAttribute('aria-invalid', 'true');
      await expect(sheet).toBeVisible();

      await from.fill('2026-10-02T09:00');
      await to.fill('2026-10-01T09:00');
      await show.click();
      await expect(sheet.getByRole('alert')).toHaveText('The start must be before the end.');
      expect(fixture.analyticsQueryUrls.length).toBe(queriesBeforeInvalid);

      await from.fill('2026-10-01T09:00');
      await to.fill('2026-11-01T09:00');
      await expect(sheet.getByRole('alert')).toHaveCount(0);
      const queriesBeforeBounded = fixture.analyticsQueryUrls.length;
      await show.click();
      await expect(sheet).toBeHidden();
      await expect
        .poll(() => fixture.analyticsQueryUrls.length)
        .toBeGreaterThan(queriesBeforeBounded);
      expect(fixture.analyticsQueryUrls.at(-1)).toMatch(/from=2026-10-01T00%3A00%3A00.000Z/);
      expect(fixture.analyticsQueryUrls.at(-1)).toMatch(/to=2026-11-01T00%3A00%3A00.000Z/);
      await expect(page.getByRole('group', { name: 'Applied chart options' })).toContainText(
        '1 Oct 2026, 09:00 to 1 Nov 2026, 09:00',
      );

      // Switching back to a preset drops the picked bounds instead of reusing them.
      const presetSheet = await openChartOptions(page);
      await expect(presetSheet.getByLabel('From', { exact: true })).toHaveValue('2026-10-01T09:00');
      await presetSheet.getByRole('radio', { name: 'Last 24 hours', exact: true }).check();
      await expect(presetSheet.getByLabel('From', { exact: true })).toHaveCount(0);
      const queriesBeforePreset = fixture.analyticsQueryUrls.length;
      await presetSheet.getByRole('button', { name: 'Show', exact: true }).click();
      await expect(presetSheet).toBeHidden();
      await expect
        .poll(() => fixture.analyticsQueryUrls.length)
        .toBeGreaterThan(queriesBeforePreset);
      const presetQuery = new URL(fixture.analyticsQueryUrls.at(-1) ?? '').searchParams;
      expect(presetQuery.get('from')).not.toBe('2026-10-01T00:00:00.000Z');
      expect(presetQuery.get('to')).not.toBe('2026-11-01T00:00:00.000Z');
      expect(
        Date.parse(presetQuery.get('to') ?? '') - Date.parse(presetQuery.get('from') ?? ''),
      ).toBe(24 * 3_600_000);
      await expect(page.getByRole('group', { name: 'Applied chart options' })).toContainText(
        'Last 24 hours',
      );
    });
  });

  test('announces partial charts and keeps the cached lines when the next refresh fails', async ({
    page,
  }) => {
    const fixture = await openFixture(page, { analyticsFailure: 'partial' });
    await openDestination(page, 'Activity charts');
    const notice = chartsNotice(page, 'Some data is missing');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(
      'Not everything is shown, because there were too many records to read them all.',
    );
    const card = lineCards(page).first();
    await expect(card).toContainText('Partial');
    const table = await showAsTable(card);
    await expect(table.getByRole('cell', { name: 'Partial', exact: true })).toBeVisible();
    // The next chart query fails: the lines already shown must stay, still marked partial.
    const queriesBefore = fixture.analyticsQueryUrls.length;
    await page.route('**/api/v1/analytics/query**', (route) => route.abort('failed'));
    const failedQuery = page.waitForEvent('requestfailed', (request) =>
      request.url().includes('/api/v1/analytics/query'),
    );
    await page.getByRole('banner').getByRole('button', { name: /^Refresh/ }).click();
    await failedQuery;
    // The failing query never reached the fixture (the override answered it).
    expect(fixture.analyticsQueryUrls.length).toBe(queriesBefore);
    await expect(page.getByRole('heading', { level: 1, name: 'Activity charts' })).toBeVisible();
    await expect(lineCards(page).first()).toContainText('Partial');
    await expect(decorativeChart(lineCards(page).first())).toHaveCount(1);
    await expect(chartsNotice(page, 'Some data is missing')).toBeVisible();
  });

  test('renders sparse charts as an honest empty state with unavailable freshness', async ({
    page,
  }) => {
    await openFixture(page, { analyticsFailure: 'sparse' });
    await openDestination(page, 'Activity charts');
    await expect(
      page.getByRole('heading', { name: 'No measurements in this period', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/That isn't zero, there's just no data yet\./)).toBeVisible();
    const notice = chartsNotice(page, 'Some data is missing');
    await expect(notice).toContainText("We can't tell how up to date these records are.");
    await expect(notice).toContainText('Not reported: the measurement itself.');
    await expect(lineCards(page)).toHaveCount(0);
  });

  test('renders stale charts with a lag notice and explicit UTC freshness details', async ({
    page,
  }) => {
    await openFixture(page, { analyticsFailure: 'stale' });
    await openDestination(page, 'Activity charts');
    await expect(chartsNotice(page, 'Some data is missing')).toContainText(
      'Recent records are still arriving (about 168 hours behind).',
    );
    await expect(lineCards(page)).toHaveCount(1);
    // The raw query and freshness stay behind the "Show technical details" disclosure (a <details> group).
    const technical = page
      .getByRole('main')
      .getByRole('group')
      .filter({ hasText: 'Show technical details' });
    await technical.getByText('Show technical details', { exact: true }).click();
    await expect(technical.getByText(/ UTC · \d+ records looked at/)).toBeVisible();
    await expect(technical.getByText(/snapshot .* UTC$/)).toBeVisible();
  });

  test('renders a rejected chart request with a bounded recovery action', async ({ page }) => {
    await openFixture(page, { analyticsFailure: 'rejected' });
    await openDestination(page, 'Activity charts');
    const failure = chartsAlert(page);
    await expect(failure).toContainText("We couldn't show this chart");
    await expect(failure).toContainText('Change the chart options and try again.');
    await failure.getByText('Details', { exact: true }).click();
    await expect(failure).toContainText('422');
    await expect(failure.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  });

  test('marks cached charts disconnected when the metadata stream fails', async ({ page }) => {
    await openFixture(page, { sseDisconnected: true });
    await openDestination(page, 'Activity charts');
    const paused = chartsNotice(page, 'Live updates are paused');
    await expect(paused).toBeVisible({ timeout: 10_000 });
    await expect(paused.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
    await expect(decorativeChart(lineCards(page).first())).toHaveCount(1);
  });

  test('keeps metric snapshots memory-only and exposes recovery when charts are unavailable', async ({
    page,
  }) => {
    await openFixture(page, { unavailable: true });
    await openDestination(page, 'Activity charts');
    const failure = chartsAlert(page);
    await expect(failure).toContainText("We couldn't load the charts");
    await expect(failure).toContainText("The Observatory isn't answering right now.");
    await expect(failure.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      url: location.href,
    }));
    expect(storage.local).toEqual([]);
    expect(storage.session).toEqual([]);
    expect(storage.url).not.toMatch(/metric|series|deployment|component/);
  });
});
