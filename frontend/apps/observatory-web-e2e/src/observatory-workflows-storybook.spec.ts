import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// More › Automations (successor of the old Workflow monitoring dashboard), rendered in Storybook
// from `apps/storybook/src/observatory-workflows.stories.ts`.
const storyUrl = (storyId: string) => `/iframe.html?id=observatory-automations--${storyId}&viewMode=story`;

const stories: ReadonlyArray<readonly [string, (page: Page) => Locator]> = [
  ['healthy', (page) => page.getByText('Up to date').first()],
  ['partial-and-stale', (page) => page.getByText('Some numbers are incomplete').first()],
  ['loading', (page) => page.getByRole('status', { name: 'Loading automations' })],
  ['empty', (page) => page.getByText('No workflow runs in this period').first()],
  ['unavailable', (page) => page.getByText("We couldn't load automations").first()],
];

// The story renders the page without the app shell, so there is no <main> landmark.
const axe = (page: Page) => new AxeBuilder({ page }).disableRules(['landmark-one-main']).analyze();

for (const [storyId, stateLocator] of stories) {
  test(`automations Storybook ${storyId} renders and is accessible`, async ({ page }) => {
    await page.goto(storyUrl(storyId));
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
    await expect(stateLocator(page)).toBeVisible();
    const results = await axe(page);
    expect(results.violations).toEqual([]);
  });
}

test('automations Storybook partial story says the source is behind', async ({ page }) => {
  await page.goto(storyUrl('partial-and-stale'));
  await expect(page.getByText('Source is behind').first()).toBeVisible();
});

test('automations Storybook remains usable with reduced motion and forced colors', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
  await page.goto(storyUrl('healthy'));
  await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
  const lastWeek = page.getByRole('button', { name: 'Last 7 days' });
  await expect(lastWeek).toBeVisible();
  await lastWeek.focus();
  await expect(lastWeek).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const results = await axe(page);
  expect(results.violations).toEqual([]);
});

test('automations Storybook renders a readable dark theme', async ({ page }) => {
  await page.goto(storyUrl('dark'));
  await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
  // The dark story sets data-theme="dark", so the shared dark tokens apply: --canvas #121012, --text #f7f0f3.
  const colors = await page.evaluate(() => ({
    theme: document.documentElement.dataset['theme'],
    background: getComputedStyle(document.body).backgroundColor,
    heading: getComputedStyle(document.querySelector('h1') as HTMLElement).color,
  }));
  expect(colors.theme).toBe('dark');
  expect(colors.background).toBe('rgb(18, 16, 18)');
  expect(colors.heading).toBe('rgb(247, 240, 243)');
  const results = await axe(page);
  expect(results.violations).toEqual([]);
});
