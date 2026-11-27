import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  openFixture,
  openDestination,
  expectNoA11yViolations,
} from './support/observatory-web-fixture';
import { expectPath, isPhoneLayout, pageHeading } from './support/observatory-nav';

/**
 * More › Parts of Aura (OBS-M-02..M-05, boards W2ObsMParts*, W2ObsMPartDetail*,
 * W2ObsMStatesParts): the old Components catalogue. Parts show plain names (the exact ID is a
 * tooltip and sits under "Advanced" on the detail page); one part opens on its own address
 * /more/parts/:componentId/:componentVersion, and "How parts connect" replaces the topology panel.
 */

const queryApiId = 'aura.observatory.query_api';
const queryApiPath = `/more/parts/${queryApiId}/1.0.0`;
const longObservedName = `Observed ${'x'.repeat(70)}`;

function main(page: Page): Locator {
  return page.getByRole('main');
}

/** The catalogue list (the detail page's side list has the same name; the main one comes first). */
function partsList(page: Page): Locator {
  return main(page).getByRole('list', { name: 'Parts of Aura', exact: true }).first();
}

function partRows(page: Page): Locator {
  return partsList(page).getByRole('listitem');
}

function partRow(page: Page, name: string): Locator {
  return partRows(page).filter({ hasText: name });
}

function kpiTile(page: Page, label: string): Locator {
  return main(page)
    .getByRole('list', { name: 'Parts by health', exact: true })
    .getByRole('listitem')
    .filter({ has: page.getByText(label, { exact: true }) });
}

async function expectKpi(page: Page, label: string, value: number): Promise<void> {
  await expect(kpiTile(page, label)).toHaveText(new RegExp(`^\\s*${label}\\s*${value}\\s*$`));
}

/** The detail panel: a region named after the part (its h2). */
function detailPanel(page: Page, name = 'Query API'): Locator {
  return main(page).getByRole('region', { name, exact: true });
}

function detailHeading(page: Page, name = 'Query API'): Locator {
  return main(page).getByRole('heading', { level: 2, name, exact: true });
}

function connections(page: Page): Locator {
  return detailPanel(page).getByRole('region', { name: 'How parts connect', exact: true });
}

/** "All connections (n)" disclosure inside How parts connect. */
function allConnections(page: Page): Locator {
  return connections(page)
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^All connections \(\d+\)$/ }) });
}

async function openAllConnections(page: Page): Promise<Locator> {
  await allConnections(page).getByText(/^All connections \(\d+\)$/).click();
  await expect(allConnections(page)).toHaveAttribute('open', '');
  const table = connections(page)
    .getByRole('region', { name: 'All connections', exact: true })
    .getByRole('table');
  await expect(table).toBeVisible();
  return table;
}

/** Status column of the connection row whose "To" cell starts with `to`. */
function connectionStatus(table: Locator, to: string): Locator {
  return table
    .getByRole('row')
    .filter({ has: table.page().getByRole('cell', { name: to, exact: true }) })
    .getByRole('cell')
    .nth(4);
}

/** Opens a part from the catalogue the way the owner does: its "Open" link. */
async function openPart(page: Page, name = 'Query API', keyboard = false): Promise<void> {
  const open = partsList(page).getByRole('link', { name: `Open ${name}`, exact: true });
  if (keyboard) {
    await open.focus();
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
  } else {
    await open.click();
  }
  await expectPath(page, queryApiPath);
  await expect(detailPanel(page, name)).toBeVisible();
}

async function openPartsCatalogue(page: Page): Promise<void> {
  await openDestination(page, 'Components');
  await expect(pageHeading(page)).toHaveText('Parts of Aura');
}

test.describe('Observatory Web mocked browser acceptance: parts', () => {
  test('shows component health summaries and a bounded trend', async ({ page }) => {
    await openFixture(page, { componentTopology: 'declared' });
    await openPartsCatalogue(page);
    const queryApi = partRow(page, 'Query API');
    await expect(queryApi).toBeVisible();
    // Uses, failure share and the slow end (p95), in plain words.
    await expect(queryApi).toContainText('4 uses · 25% failed · slow end 44 ms');
    await expect(queryApi).toContainText('Having trouble');

    await openPart(page);
    const outcomes = detailPanel(page).getByRole('region', { name: 'Recent outcomes', exact: true });
    await expect(outcomes.getByText('4', { exact: true })).toBeVisible();
    await expect(outcomes.getByText('uses', { exact: true })).toBeVisible();
    await expect(outcomes.getByText('25%', { exact: true })).toBeVisible();
    await expect(outcomes.getByText('44 ms', { exact: true })).toBeVisible();
    await expect(outcomes.getByText('slow end (1 in 20)', { exact: true })).toBeVisible();
    const trend = outcomes.getByRole('img', { name: /^Uses per period: / });
    await expect(trend).toBeVisible({ timeout: 10_000 });
    // Bounded: every bar is one period ("10:12" or "26 Nov, 23:58") with its use count.
    const label = (await trend.getAttribute('aria-label')) ?? '';
    const period = String.raw`(?:\d{1,2} \w{3}, )?\d\d:\d\d · \d+ uses?`;
    expect(label).toMatch(new RegExp(`^Uses per period: ${period}(?: · ${period})*$`));
    const bars = label.match(/\d+ uses?(?= · |$)/g) ?? [];
    expect(bars.length).toBeGreaterThan(0);
    expect(bars.length).toBeLessThanOrEqual(12);
    // The same numbers are readable as text.
    await outcomes.getByText('Show as table', { exact: true }).click();
    await expect(outcomes.getByText(/\d\d:\d\d · 4 uses$/)).toBeVisible();
  });

  test('AURA-0122 opens a compact problem-first Components catalogue with one progressive detail surface', async ({
    page,
  }) => {
    const phone = isPhoneLayout(page);
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await openFixture(page, { largeComponents: true });
    await openPartsCatalogue(page);

    await expectKpi(page, 'All parts', 60);
    await expectKpi(page, 'Working well', 57);
    await expectKpi(page, 'Having trouble', 2);
    await expectKpi(page, 'No recent activity', 1);
    await expectKpi(page, 'No description', 1);
    await expectKpi(page, 'Out of date', 0);

    // Problem first, ten at a time: no description, then having trouble, then the rest.
    await expect(main(page).getByText('Showing 10 of 60', { exact: true })).toBeVisible();
    const rows = partRows(page);
    await expect(rows).toHaveCount(10);
    await expect(rows.first()).toContainText('Component 042');
    await expect(rows.first()).toContainText('No recent activity');
    await expect(rows.first()).toContainText('No details');
    await expect(rows.nth(1)).toContainText('Query API');
    await expect(rows.nth(1)).toContainText('Having trouble');
    await expect(rows.nth(2)).toContainText('Component 037');
    await expect(rows.nth(2)).toContainText('Having trouble');
    await expect(rows.nth(3)).toContainText('Working well');
    await expect(rows.first()).toContainText(/\d+ uses/);
    // Rows stay compact: no per-row charts.
    await expect(partsList(page).getByRole('img')).toHaveCount(0);
    await main(page).getByRole('button', { name: 'Load more', exact: true }).click();
    await expect(rows).toHaveCount(20);
    await expect(main(page).getByText('Showing 20 of 60', { exact: true })).toBeVisible();

    await openPart(page, 'Query API', true);
    await expect(detailHeading(page)).toBeFocused();
    const connectionsDisclosure = allConnections(page);
    await expect(connectionsDisclosure).toBeVisible();
    await expect(connectionsDisclosure).not.toHaveAttribute('open', '');
    await openAllConnections(page);
    await connectionsDisclosure.getByText(/^All connections \(\d+\)$/).click();
    await expect(connectionsDisclosure).not.toHaveAttribute('open', '');

    const sideList = main(page).getByRole('complementary', { name: 'All parts of Aura', exact: true });
    if (phone) {
      // One surface on phones: the detail fills the screen with a way back to the list.
      await expect(sideList).toBeHidden();
      await expect(main(page).getByRole('link', { name: 'Parts of Aura', exact: true })).toBeVisible();
    } else {
      await expect(sideList).toBeVisible();
      await expect(
        sideList.getByRole('link', { name: 'Open Query API', exact: true }),
      ).toHaveAttribute('aria-current', 'page');
      await expect(detailPanel(page)).toBeVisible();
    }
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      height: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
    }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport + 1);
    expect(layout.height).toBeLessThanOrEqual(layout.viewportHeight * (phone ? 3 : 4) + 2);
    await expectNoA11yViolations(page);
  });

  test('keeps the component catalogue structural loading state while its request is pending', async ({
    page,
  }) => {
    const fixture = await openFixture(page, {
      componentTopology: 'declared',
      deferCatalogue: true,
    });
    await openPartsCatalogue(page);
    const loading = main(page).getByRole('status', { name: 'Loading parts of Aura' });
    await expect(loading).toBeVisible();
    expect(fixture.deferredKinds.has('catalogue')).toBe(true);
    fixture.releaseDeferred();
    await expect(partRow(page, 'Query API')).toBeVisible();
    await expect(loading).toHaveCount(0);
  });

  test('renders declared and observed-only catalogue entries with an accessible topology table', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await openFixture(page, { componentTopology: 'declared' });
    await openPartsCatalogue(page);
    await expect(main(page).getByText('Showing 3 of 3', { exact: true })).toBeVisible();

    // Declared: it opens. Observed only: numbers but nothing more to open.
    const declared = partRow(page, 'Query API');
    await expect(declared.getByRole('link', { name: 'Open Query API', exact: true })).toBeVisible();
    await expect(declared.getByText('Query API', { exact: true })).toHaveAttribute(
      'title',
      `Query API (${queryApiId})`,
    );
    const observedOnly = partRow(page, 'Scheduler');
    await expect(observedOnly.getByText('Scheduler', { exact: true })).toHaveAttribute(
      'title',
      'Scheduler (aura.core.scheduler)',
    );
    await expect(observedOnly).toContainText('No details');
    await expect(observedOnly.getByText('No details', { exact: true })).toHaveAttribute(
      'title',
      "Aura's code has no description for this part, so there's nothing more to open.",
    );
    await expect(observedOnly).toContainText('No recent activity');
    await expect(observedOnly).not.toContainText(/Working well|Having trouble/);
    await expect(observedOnly.getByRole('link')).toHaveCount(0);
    const longObservedOnly = partRow(page, longObservedName);
    await expect(longObservedOnly).toContainText('No details');

    // The "Show" filter separates declared parts from parts only seen in use.
    const show = main(page).getByLabel('Show', { exact: true });
    await show.selectOption({ label: 'Seen in use only' });
    await expect(
      main(page).getByText('Showing 2 of 3 · Seen in use only', { exact: true }),
    ).toBeVisible();
    await expect(partRow(page, 'Scheduler')).toBeVisible();
    await expect(partRow(page, longObservedName)).toBeVisible();
    await expect(partRow(page, 'Query API')).toHaveCount(0);
    await show.selectOption({ label: 'Has a description' });
    await expect(partRows(page)).toHaveCount(1);
    await expect(partRow(page, 'Query API')).toBeVisible();
    await main(page).getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(partRows(page)).toHaveCount(3);

    await openPart(page, 'Query API', true);
    await expect(detailHeading(page)).toBeFocused();
    const panel = detailPanel(page);
    await panel.getByText('Advanced', { exact: true }).click();
    await expect(panel.getByText(queryApiId, { exact: true })).toBeVisible();
    await expect(panel.getByText('Has a description', { exact: true })).toBeVisible();

    await expect(connections(page).getByRole('heading', { name: 'Uses (2)', exact: true })).toBeVisible();
    await expect(
      connections(page).getByRole('heading', { name: 'Used by (0)', exact: true }),
    ).toBeVisible();
    const table = await openAllConnections(page);
    const provider = table.getByRole('row').filter({ hasText: 'Provider, any version' });
    await expect(provider.getByRole('cell').nth(2)).toHaveText('Service');
    await expect(provider.getByRole('cell').nth(3)).toHaveText('No description');
    await expect(provider.getByRole('cell').nth(4)).toHaveText('No data');
    await expect(connectionStatus(table, 'Telemetry storage 1.0.0')).toHaveText(
      'Having trouble · 25% failed',
    );
    await expectNoA11yViolations(page);

    await panel.getByRole('link', { name: 'Close', exact: true }).click();
    await expectPath(page, '/more/parts');
    await expect(partsList(page).getByRole('link', { name: 'Open Query API', exact: true })).toBeVisible();
  });

  test('exposes partial topology and preserves keyboard-safe responsive layout', async ({
    page,
  }) => {
    await openFixture(page, { componentTopology: 'partial' }, queryApiPath);
    await expect(detailPanel(page)).toBeVisible();
    await expect(
      connections(page).getByRole('status').filter({ hasText: 'Some health numbers are missing' }),
    ).toContainText('Some health numbers aren\'t available, so those parts say "No data".');
    const table = await openAllConnections(page);
    await expect(connectionStatus(table, 'Telemetry storage 1.0.0')).toHaveText('Not seen in use');
    await expect(connectionStatus(table, 'Provider, any version')).toHaveText('No data');

    // The wide table scrolls inside its own keyboard-reachable region, never the page.
    await page.setViewportSize({ width: 390, height: 844 });
    const scrollRegion = connections(page).getByRole('region', { name: 'All connections', exact: true });
    const beforeScroll = await scrollRegion.evaluate((element) => ({
      left: element.scrollLeft,
      overflow: element.scrollWidth > element.clientWidth,
    }));
    expect(beforeScroll.overflow).toBe(true);
    await scrollRegion.focus();
    await expect(scrollRegion).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(() => scrollRegion.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(beforeScroll.left);
    const layout = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    await expectNoA11yViolations(page);
  });

  test('matches topology availability and health to each target version', async ({ page }) => {
    await openFixture(page, { componentTopology: 'multi-version' });
    await openPartsCatalogue(page);
    await openPart(page);
    // Each target version keeps its own health, in the cards and in the table.
    const uses = connections(page);
    await expect(
      uses.getByRole('link').filter({ hasText: 'version 1.0.0' }).filter({ hasText: 'Telemetry storage' }),
    ).toContainText('Having trouble');
    await expect(
      uses.getByRole('link').filter({ hasText: 'version 2.0.0' }).filter({ hasText: 'Telemetry storage' }),
    ).toContainText('Working well');
    const table = await openAllConnections(page);
    await expect(connectionStatus(table, 'Telemetry storage 1.0.0')).toHaveText(
      'Having trouble · 25% failed',
    );
    await expect(connectionStatus(table, 'Telemetry storage 2.0.0')).toHaveText(
      'Working well · 0% failed',
    );
  });

  test('retries partial component details with Enter and announces the transition', async ({
    page,
  }) => {
    await openFixture(page, { componentTopology: 'declared', detailFailure: 'dependencies' });
    await openPartsCatalogue(page);
    await expect(partRow(page, 'Query API')).toBeVisible({ timeout: 10_000 });
    await openPart(page, 'Query API', true);
    const panel = detailPanel(page);
    const missing = panel.getByRole('status').filter({ hasText: 'Some details are missing' });
    await expect(missing).toBeVisible({ timeout: 10_000 });
    await expect(missing).toContainText("How parts connect couldn't be loaded. The rest below is current.");
    await expect(connections(page).getByRole('alert')).toContainText("We couldn't load the connections");
    // What did load stays on screen.
    const description = panel.getByRole('region', { name: 'Description', exact: true });
    await expect(description.getByText('Observatory', { exact: true })).toBeVisible();

    const retry = missing.getByRole('button', { name: 'Try again', exact: true });
    await retry.focus();
    await expect(retry).toBeFocused();
    await retry.press('Enter');
    await expect(missing).toHaveCount(0);
    await expect(connections(page).getByRole('alert')).toHaveCount(0);
    await openAllConnections(page);
    await expect(detailHeading(page)).toBeVisible();
    await expect(description.getByText('Observatory', { exact: true })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('keeps malformed definition data in a recoverable detail state', async ({ page }) => {
    await openFixture(page, { componentTopology: 'declared', detailFailure: 'malformed' });
    await openPartsCatalogue(page);
    await expect(partRow(page, 'Query API')).toBeVisible({ timeout: 10_000 });
    await openPart(page, 'Query API', true);
    const panel = detailPanel(page);
    const missing = panel.getByRole('status').filter({ hasText: 'Some details are missing' });
    await expect(missing).toBeVisible({ timeout: 10_000 });
    await expect(missing).toContainText("The description couldn't be loaded. The rest below is current.");
    await expect(detailHeading(page)).toBeFocused();
    await expect(missing.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await expect(panel.getByRole('region', { name: 'Description', exact: true })).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('treats malformed nested topology values as partial without crashing the detail view', async ({
    page,
  }) => {
    await openFixture(
      page,
      { componentTopology: 'declared', detailFailure: 'malformed-topology' },
      queryApiPath,
    );
    const panel = detailPanel(page);
    await expect(panel).toBeVisible();
    await expect(detailHeading(page)).toBeFocused();
    const failure = connections(page).getByRole('alert');
    await expect(failure).toContainText("We couldn't load the connections");
    await expect(
      panel.getByRole('region', { name: 'Description', exact: true }).getByText('Observatory', { exact: true }),
    ).toBeVisible();
    await failure.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(connections(page).getByRole('alert')).toHaveCount(0);
    await openAllConnections(page);
    await expectNoA11yViolations(page);
  });

  test('keeps catalogue empty state retryable without private persistence', async ({ page }) => {
    await openFixture(page, { componentTopology: 'empty' });
    await openPartsCatalogue(page);
    await expect(main(page).getByRole('heading', { name: 'No parts recorded yet', exact: true })).toBeVisible();
    await expect(
      main(page).getByText(
        'Parts show up here once Aura describes them or uses them. Chat with Aura for a bit, then refresh.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(main(page).getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();

    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      url: location.href,
    }));
    expect(storage.local).toEqual([]);
    expect(storage.session).toEqual([]);
    expect(storage.url).not.toMatch(/token|credential|secret|access_token/i);
  });

  test('shows an unavailable catalogue with a keyboard retry action', async ({ page }) => {
    await openFixture(page, { componentTopology: 'unavailable' });
    await openPartsCatalogue(page);
    const failure = main(page).getByRole('alert');
    await expect(failure).toContainText("We couldn't load the parts of Aura");
    const retry = failure.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible();
    await retry.focus();
    await expect(retry).toBeFocused();
  });

  test('distinguishes stale catalogue data from a disconnected live stream', async ({ page }) => {
    const fixture = await openFixture(page, {
      componentTopology: 'declared',
      componentStale: true,
      sseDisconnected: true,
    });
    await openPartsCatalogue(page);
    await expect(partRow(page, 'Query API')).toBeVisible();
    fixture.failCatalogueRefresh();
    await page.getByRole('banner').getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(
      main(page).getByRole('status').filter({ hasText: 'Showing the last list we could load' }),
    ).toContainText("Some parts couldn't be refreshed, so their numbers may be old.");
    await expectKpi(page, 'Out of date', 3);
    await expect(page.getByRole('banner').getByText('Disconnected', { exact: true })).toBeVisible();
    await expect(partRow(page, 'Query API')).toBeVisible();
  });

  test('exposes partial-data state when one or more resource panels cannot refresh', async ({
    page,
  }) => {
    await openFixture(page, { partial: true });
    // Health › technical details names what could not be refreshed.
    await main(page).getByText('Show technical details', { exact: true }).click();
    await expect(
      main(page).getByRole('status').filter({ hasText: "Some numbers couldn't be refreshed" }),
    ).toContainText(/Not refreshed: .*components/);
    // The parts catalogue that could not load says so and offers a retry.
    await openPartsCatalogue(page);
    const failure = main(page).getByRole('alert');
    await expect(failure).toContainText("We couldn't load the parts of Aura");
    await expect(failure.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  });

  test('reflows long component identifiers at a deterministic 200 percent zoom', async ({
    page,
  }) => {
    await openFixture(page, { componentTopology: 'declared' });
    await openPartsCatalogue(page);
    await page.setViewportSize({ width: 640, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    const longName = partsList(page).getByText(longObservedName, { exact: true });
    await expect(longName).toBeVisible();
    await expect(longName).toHaveAttribute(
      'title',
      `${longObservedName} (aura.observatory.observed_${'x'.repeat(70)})`,
    );
    const layout = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
  });
});
