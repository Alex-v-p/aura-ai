import { expect, test } from '@playwright/test';
import { installFixture, openFixture, runId } from './support/observatory-web-fixture';
import {
  MORE_CARDS,
  OBS_TAB_PATHS,
  OLD_LINK_REDIRECTS,
  contentLink,
  expectPath,
  openTab,
  pageHeading,
  sectionTab,
  sectionTabs,
  type ObsTab,
} from './support/observatory-nav';

/**
 * The four-tab Observatory shell (OBS-H-01, H-03, H-05, H-06, H-08, H-12, M-01, M-21):
 * sign-in pages, header tabs and the phone bottom bar, old links, Page not found, the More hub
 * and the skip link. Wording follows the boards (W2ObsHSignIn, W2ObsHStatesApp, W2ObsHNotFound,
 * ObsMore, ObsPhone).
 */
const TABS: readonly ObsTab[] = ['Health', 'Problems', 'Quality', 'More'];

test.describe('Observatory shell and navigation', () => {
  test('a signed-out visitor gets the owner sign-in page that returns to the page they asked for', async ({
    page,
  }) => {
    await installFixture(page, { anonymous: true });
    await page.goto('/problems/all');

    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to the Observatory' })).toBeVisible();
    await expect(page.getByText("This page is only for Aura's owner.", { exact: false })).toBeVisible();
    const signIn = page.getByRole('link', { name: 'Sign in as owner', exact: true });
    await expect(signIn).toBeVisible();
    const href = (await signIn.getAttribute('href')) ?? '';
    expect(href).toContain('/api/v1/auth/login');
    expect(decodeURIComponent(href)).toContain('return_to=/problems/all');
    await expect(page.getByText(/Not the owner\? Use Aura itself instead/)).toBeVisible();

    // No tabs, account menu or private numbers before the owner signs in.
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /account/i })).toHaveCount(0);
    await expect(page.getByRole('banner').getByText('Aura Observatory', { exact: true })).toBeVisible();
  });

  test('an account that is not the owner gets a clear dead end with Sign out and Use the owner account (OBS-H-08)', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { anonymous: true });
    await page.goto('/health?auth_recovery=provider_denied&code=never-rendered&state=never-rendered');

    const heading = page.getByRole('heading', { level: 1, name: "This account can't open the Observatory" });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page.getByText(/no session was created/i)).toBeVisible();
    await expect(page).not.toHaveURL(/auth_recovery|never-rendered/);
    await expect(page.locator('body')).not.toContainText(/provider_denied|token|credential|exception/i);

    const ownerSignIn = page.getByRole('link', { name: 'Use the owner account', exact: true });
    await expect(ownerSignIn).toHaveAttribute('href', /\/api\/v1\/auth\/login/);
    // No retry loop: the page waits for the owner instead of re-checking the session.
    const sessionChecks = fixture.apiRequests.filter(({ path }) => path.endsWith('/auth/me')).length;
    expect(sessionChecks).toBeLessThanOrEqual(1);

    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: "You're signed out of the Observatory" })).toBeVisible();
    expect(fixture.logoutRequests).toHaveLength(1);
    await expect(page.getByRole('link', { name: 'Sign in as owner', exact: true })).toBeVisible();
  });

  test('header tabs open the four sections, mark the current one and move focus to its heading', async ({
    page,
  }) => {
    test.skip((page.viewportSize()?.width ?? 1280) <= 760, 'Phones use the bottom bar (separate test).');
    await openFixture(page, { insights: { problems: true } });
    const header = page.getByRole('banner');
    await expect(header.getByRole('navigation', { name: 'Observatory sections' })).toBeVisible();
    await expect(sectionTab(page, 'Health')).toHaveAttribute('aria-current', 'page');
    // The Problems tab says its count in words, not as a bare number.
    await expect(sectionTab(page, 'Problems')).toHaveAccessibleName('Problems, 1 failed today');

    for (const tab of TABS) {
      await openTab(page, tab);
      await expect(sectionTab(page, tab)).toHaveAttribute('aria-current', 'page');
      for (const other of TABS.filter((item) => item !== tab)) {
        await expect(sectionTab(page, other)).not.toHaveAttribute('aria-current', 'page');
      }
      await expect(pageHeading(page)).toBeFocused();
    }

    // Keyboard only: Tab to a section link, Enter opens it.
    await openTab(page, 'Quality', true);
    await expect(pageHeading(page)).toHaveText(/Quality/);
    await expect(header.getByRole('button', { name: /^Refresh/ })).toBeVisible();
  });

  test('the skip link is the first stop for the keyboard and jumps to the page content', async ({ page }) => {
    await openFixture(page);
    await page.locator('body').focus();
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content', exact: true });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    await expect(page).toHaveURL(/\/health$/);
    // The next Tab continues inside the page, not back in the header.
    await page.keyboard.press('Tab');
    const insideMain = await page.evaluate(
      () => document.getElementById('main-content')?.contains(document.activeElement) ?? false,
    );
    expect(insideMain).toBe(true);
  });

  test('on a 375px phone the tabs move to a bottom bar with large targets and no sideways scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openFixture(page, { insights: { problems: true } });

    const header = page.getByRole('banner');
    await expect(header.getByRole('navigation', { name: 'Observatory sections' })).toBeHidden();
    const bar = sectionTabs(page);
    await expect(bar).toBeVisible();
    const barBox = await bar.boundingBox();
    expect(barBox).not.toBeNull();
    // The bar sits at the bottom of the screen.
    expect((barBox?.y ?? 0) + (barBox?.height ?? 0)).toBeGreaterThan(812 - 2);

    for (const tab of TABS) {
      const link = sectionTab(page, tab);
      const box = await link.boundingBox();
      expect(box?.height ?? 0, `${tab} target height`).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, `${tab} target width`).toBeGreaterThanOrEqual(44);
    }

    for (const tab of TABS) {
      await sectionTab(page, tab).click();
      await expectPath(page, OBS_TAB_PATHS[tab]);
      await expect(sectionTab(page, tab)).toHaveAttribute('aria-current', 'page');
      await expect(pageHeading(page)).toBeFocused();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${tab} scrolls sideways at 375px`).toBeLessThanOrEqual(1);
      // Scrolled to the end, the last bit of page content sits above the bar, not under it.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const barTop = await bar.evaluate((nav) => nav.getBoundingClientRect().top);
      const contentBottom = await page.getByRole('main').evaluate((main) => {
        const page = main.firstElementChild ?? main;
        const last = page.lastElementChild ?? page;
        return last.getBoundingClientRect().bottom;
      });
      expect(contentBottom, `${tab} content runs under the bottom bar`).toBeLessThanOrEqual(barTop + 1);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  });

  test('every old Observatory link opens its new home by itself', async ({ page }) => {
    await openFixture(page);
    for (const { from, to } of OLD_LINK_REDIRECTS) {
      await page.goto(from);
      await expectPath(page, to);
      await expect(pageHeading(page), `${from} -> ${to}`).toBeVisible();
      await expect(page.getByRole('heading', { name: "We can't find that page" })).toHaveCount(0);
    }
    // An old Trace link to one run opens that run's steps.
    await page.goto(`/trace/${runId}`);
    await expectPath(page, `/problems/${runId}/steps`);
    await page.goto(`/trace?run=${runId}`);
    await expectPath(page, `/problems/${runId}/steps`);
    await page.goto('/');
    await expectPath(page, '/health');
  });

  test('an unknown address shows Page not found with ways back and no tab marked current', async ({ page }) => {
    await openFixture(page);
    await page.goto('/observatory/timeline');

    await expect(pageHeading(page)).toHaveText("We can't find that page");
    await expect(page).toHaveTitle(/Page not found/);
    await expect(page.getByText('/observatory/timeline', { exact: true })).toBeVisible();
    for (const tab of TABS) {
      await expect(sectionTab(page, tab)).not.toHaveAttribute('aria-current', 'page');
    }
    await expect(contentLink(page, 'See all runs')).toHaveAttribute('href', /\/problems\/all$/);
    await expect(page.getByRole('heading', { name: /Looking for an old page\?/ })).toBeVisible();

    await contentLink(page, 'Go to Health').click();
    await expectPath(page, '/health');
    await expect(sectionTab(page, 'Health')).toHaveAttribute('aria-current', 'page');
  });

  test('the More hub lists seven tools and each card opens its page', async ({ page }) => {
    await openFixture(page);
    await openTab(page, 'More');
    await expect(pageHeading(page)).toHaveText('More');
    const cards = page.getByRole('list', { name: 'More tools' }).getByRole('link');
    await expect(cards).toHaveCount(MORE_CARDS.length);
    await expect(page.getByText(/Old links still work/)).toBeVisible();

    for (const card of MORE_CARDS) {
      const link = page.getByRole('main').getByRole('link', { name: card.title, exact: true });
      // Each card says what it was called before the redesign.
      await expect(link).toHaveAccessibleDescription(/Was: /);
      await link.click();
      await expectPath(page, card.path);
      await expect(pageHeading(page)).toHaveText(card.heading);
      await expect(sectionTab(page, 'More')).toHaveAttribute('aria-current', 'page');
      await openTab(page, 'More');
    }
  });
});
