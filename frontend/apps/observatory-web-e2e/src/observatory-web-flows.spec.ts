import { expect, test, type Page } from '@playwright/test';
import { afterResultId, failedRunId, goodRunId, missingRunId } from './support/observatory-insights-fixture';
import { openFixture } from './support/observatory-web-fixture';
import { contentLink, expectPath, openTab, pageHeading, sectionTab } from './support/observatory-nav';

/**
 * Main owner flows of the four-tab Observatory, on the mocked API:
 * Health verdict -> Needs a look -> Problems (OBS-H-13..16), Problems Failed -> run page ->
 * Steps -> Details -> Compare with a good run (OBS-P-03, P-12, P-13, P-18, P-23, P-25),
 * Run not found (OBS-P-22), All runs with filters (OBS-P-10, P-11) and
 * Quality -> Got worse -> before/after -> example question -> run (OBS-Q-01, Q-02).
 * `insights: { problems: true }` serves one failed run and one good run of the same model and
 * part of Aura (support/observatory-insights-fixture.ts).
 */
const problems = { insights: { problems: true } } as const;

function runSections(page: Page) {
  return page.getByRole('navigation', { name: 'Run sections' });
}

test.describe('Observatory main flows', () => {
  test('Health says everything is working when nothing failed', async ({ page }) => {
    await openFixture(page, { insights: { verdict: 'ok' } });
    await expect(pageHeading(page)).toHaveText('Everything is working');
    await expect(page.getByText(/Aura is answering normally and nothing is stuck/)).toBeVisible();
    await expect(page.getByText('Nothing needs a look.')).toBeVisible();
    await expect(sectionTab(page, 'Problems')).toHaveAccessibleName('Problems');
  });

  test('Health shows the verdict, its checks, today tiles, and Needs a look leads to Problems', async ({ page }) => {
    await openFixture(page, problems);

    await expect(pageHeading(page)).toHaveText('Something needs a look');

    // "Based on 4 checks" explains the verdict in place and closes with Escape (OBS-H-14).
    const explainer = page.getByRole('main').locator('summary', { hasText: /Based on \d+ checks/ });
    await explainer.click();
    await expect(page.getByText(/"Everything is working" needs all \d+ checks/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/"Everything is working" needs all \d+ checks/)).toBeHidden();

    // Today tiles (OBS-H-15).
    const tiles = page.getByRole('region', { name: 'Right now' });
    await expect(tiles).toBeVisible();
    for (const label of ['Speed', 'Waiting in the queue', 'Background work']) {
      await expect(tiles.getByText(label, { exact: true })).toBeVisible();
    }

    // Needs a look (OBS-H-16): the failed answer links to Problems › Failed.
    const needsLook = page.getByRole('region', { name: 'Needs a look' });
    await expect(needsLook).toBeVisible();
    await needsLook.getByRole('link', { name: /1 answer failed today/ }).click();
    await expectPath(page, '/problems');
    await expect(pageHeading(page)).toHaveText('Problems');
    await expect(sectionTab(page, 'Problems')).toHaveAttribute('aria-current', 'page');
  });

  test("Health says it can't check instead of showing green when the numbers are old", async ({ page }) => {
    await openFixture(page, { insights: { verdict: 'cannot_check' } });
    await expect(pageHeading(page)).toHaveText("Can't check right now");
    await expect(page.getByRole('main').getByRole('button', { name: 'Try again' }).first()).toBeVisible();
    await expect(page.getByText('Everything is working', { exact: true })).toHaveCount(0);
  });

  test('a failed run opens from Problems, shows its steps and details, and compares with a good run', async ({
    page,
  }) => {
    const fixture = await openFixture(page, problems, '/problems');
    await expect(pageHeading(page)).toHaveText('Problems');

    const kinds = page.getByRole('navigation', { name: 'Kind of problem' });
    for (const name of ['Failed', 'Slow', 'Alerts', 'Incidents']) {
      await expect(kinds.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await expect(kinds.getByRole('link', { name: /^Failed/ })).toHaveAttribute('aria-current', 'page');

    // Failed answers are grouped by kind of error (OBS-P-03).
    const failed = page.getByRole('region', { name: 'Failed answers' });
    await expect(failed.getByRole('heading', { name: 'The model did not reply in time.' })).toBeVisible();
    await failed.getByRole('link').first().click();

    // Run page › What happened (OBS-P-12).
    await expectPath(page, `/problems/${failedRunId}`);
    await expect(pageHeading(page)).toBeVisible();
    await expect(runSections(page).getByRole('link', { name: 'What happened' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'What happened' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Where it went wrong' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: /Problems/ }).first()).toHaveAttribute(
      'href',
      /\/problems$/,
    );

    // Steps (OBS-P-13).
    await runSections(page).getByRole('link', { name: 'Steps' }).click();
    await expectPath(page, `/problems/${failedRunId}/steps`);
    await expect(page.getByRole('heading', { name: 'Steps', level: 3 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What Aura kept from this run' })).toBeVisible();

    // Details with logs and Advanced (OBS-P-18).
    await runSections(page).getByRole('link', { name: 'Details' }).click();
    await expectPath(page, `/problems/${failedRunId}/details`);
    await expect(page.getByRole('heading', { name: 'Logs' })).toBeVisible();
    const advanced = page.getByRole('main').locator('details', { hasText: 'Advanced' }).first();
    await expect(advanced.getByText('model_timeout')).toBeHidden();
    await advanced.locator('summary').click();
    await expect(advanced.getByText('Error kind')).toBeVisible();
    await expect(advanced.getByText('model_timeout')).toBeVisible();

    // Compare with a good run (OBS-P-23 -> P-25): same model and part of Aura, prefilled.
    await runSections(page).getByRole('link', { name: 'What happened' }).click();
    await page.getByRole('link', { name: 'Compare with a good run' }).click();
    await expectPath(page, '/more/compare');
    await expect(pageHeading(page)).toHaveText('Compare two runs');
    await expect(page.getByText(/A versus B/)).toBeVisible();
    await expect.poll(() => fixture.comparisonRequests.at(-1)).toEqual({
      leftRunId: failedRunId,
      rightRunId: goodRunId,
    });
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible();
    // Picks stay on the page; no run ids are kept in the address.
    await expect(page).not.toHaveURL(new RegExp(goodRunId));
  });

  test('a run that no longer exists says so and offers a way back', async ({ page }) => {
    await openFixture(page, problems, `/problems/${missingRunId}`);
    await expect(pageHeading(page)).toHaveText("We can't find this run");
    await expect(page.getByText(/Old runs are removed by Storage and cleanup/)).toBeVisible();
    const technical = page.getByRole('main').locator('details', { hasText: 'Technical details' });
    await technical.locator('summary').click();
    await expect(technical.getByText(new RegExp(missingRunId))).toBeVisible();
    await expect(contentLink(page, 'See all runs')).toHaveAttribute('href', /\/problems\/all$/);
    await contentLink(page, 'Back to Problems').click();
    await expectPath(page, '/problems');
  });

  test('See all runs lists every run and filters them by status', async ({ page }) => {
    const fixture = await openFixture(page, problems, '/problems');
    await contentLink(page, 'See all runs').click();
    await expectPath(page, '/problems/all');
    await expect(pageHeading(page)).toHaveText('All runs');

    const table = page.getByRole('table', { name: /All runs/ });
    const runLinks = table.locator('tbody').getByRole('link').filter({ hasNotText: 'Steps' });
    await expect(runLinks).toHaveCount(3);

    // Filters (OBS-P-11): status chip, Apply, active summary, Clear.
    await page.getByRole('button', { name: /^Filters/ }).click();
    const filters = page.getByRole('dialog', { name: 'Filter runs' });
    await expect(filters).toBeVisible();
    await expect(filters.getByRole('group', { name: 'Status' })).toBeVisible();
    await expect(filters.getByLabel('Part of Aura')).toBeVisible();
    await filters.getByText('More filters').click();
    for (const label of ['Model', 'Deployment', 'From', 'To']) {
      await expect(filters.getByLabel(label, { exact: true })).toBeVisible();
    }
    await filters.getByRole('button', { name: 'Failed', exact: true }).click();
    await filters.getByRole('button', { name: 'Apply filters' }).click();
    await expect(filters).toBeHidden();

    await expect.poll(() => fixture.insights.runListQueries.at(-1)?.get('status')).toBe('failed');
    await expect(runLinks).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1');
    await runLinks.first().click();
    await expectPath(page, `/problems/${failedRunId}`);

    await page.goBack();
    await expectPath(page, '/problems/all');
    await page.getByRole('main').getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(runLinks).toHaveCount(3);
    expect(fixture.insights.runListQueries.at(-1)?.get('status')).toBeNull();
  });

  test('Quality shows what got worse, before and after, an example question and the run behind it', async ({
    page,
  }) => {
    await openFixture(page, { insights: { problems: true, qualityRegressed: true } });
    await openTab(page, 'Quality');
    await expect(pageHeading(page)).toHaveText('Quality');
    await expect(page.getByText(/81%/).first()).toBeVisible();

    // Got worse (OBS-Q-01) -> what changed panel (OBS-Q-02).
    const gotWorse = page.getByRole('region', { name: 'Got worse' });
    await expect(gotWorse).toBeVisible();
    const row = gotWorse.getByRole('button', { name: /from 88% to 81%/ });
    await row.click();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByRole('region', { name: /: what changed$/ });
    await expect(panel).toBeVisible();
    const beforeAndNow = panel.getByRole('group', { name: /before and now/ });
    await expect(beforeAndNow.getByText('Before', { exact: true })).toBeVisible();
    await expect(beforeAndNow.getByText(/88%/)).toBeVisible();
    await expect(beforeAndNow.getByText('Now', { exact: true })).toBeVisible();
    await expect(beforeAndNow.getByText(/81%/)).toBeVisible();
    await expect(panel.getByText(/The AI model used for these questions changed\./)).toBeVisible();

    // One example question: it passed before and fails now, with its check run.
    await expect(panel.getByRole('heading', { name: 'Example questions' })).toBeVisible();
    const example = panel.getByRole('listitem').filter({ hasText: /Question/ }).first();
    await expect(example.getByText(/Before: passed/i)).toBeVisible();
    await expect(example.getByText(/Now: failed/i)).toBeVisible();
    await expect(example.getByRole('link', { name: 'Open the check run' })).toHaveAttribute(
      'href',
      new RegExp(`/quality/runs/${afterResultId}$`),
    );

    // ...and the run behind the change opens in Problems.
    await panel.getByRole('link', { name: 'Open a run behind it in Problems' }).click();
    await expectPath(page, `/problems/${failedRunId}`);
    await expect(pageHeading(page)).toBeVisible();
    await expect(sectionTab(page, 'Problems')).toHaveAttribute('aria-current', 'page');
  });
});
