import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  runId,
  fixtureCsrfToken,
  installFixture,
  openFixture,
  openDestination,
  expectNoA11yViolations,
} from './support/observatory-web-fixture';
import {
  MORE_CARDS,
  expectPath,
  isPhoneLayout,
  openTab,
  pageHeading,
  sectionTab,
  sectionTabs,
  type ObsTab,
} from './support/observatory-nav';

/**
 * The Observatory shell (OBS-H-01..H-12; boards W2ObsHStatesShell, W2ObsHStatesApp,
 * W2ObsHAccountMenu, W2ObsHAccountMenuPhone, W2ObsHSignIn, ObsPhone): page frame and
 * containment, whole-page sign-in states, the header tabs and phone bottom bar, the account
 * menu (Sign out, theme), dark / reduced motion / forced colors, and what the browser keeps.
 * Sign-in, not-owner, header tabs, skip link, 375px bar, old links, Page not found and the More
 * hub live in observatory-web-navigation.spec.ts.
 */

const TABS: readonly ObsTab[] = ['Health', 'Problems', 'Quality', 'More'];

/** The new home of each old sidebar section (and the four tabs), with the tab it sits under. */
const DESTINATIONS: ReadonlyArray<{ label: string; tab: ObsTab }> = [
  { label: 'Health', tab: 'Health' },
  { label: 'Problems', tab: 'Problems' },
  { label: 'All runs', tab: 'Problems' },
  { label: 'Quality', tab: 'Quality' },
  { label: 'More', tab: 'More' },
  { label: 'Parts of Aura', tab: 'More' },
  { label: 'Activity charts', tab: 'More' },
  { label: 'Compare two runs', tab: 'More' },
  { label: 'Experiments and baselines', tab: 'More' },
  { label: 'Alerts and dashboards', tab: 'More' },
  { label: 'Automations', tab: 'More' },
  { label: 'Storage and cleanup', tab: 'More' },
];

const BADGE_WORDS = /^(Working|Connecting…|Numbers are old|Disconnected|Can't check right now)$/;

function header(page: Page): Locator {
  return page.getByRole('banner');
}

function headerTabs(page: Page): Locator {
  return header(page).getByRole('navigation', { name: 'Observatory sections' });
}

function accountButton(page: Page): Locator {
  return header(page).getByRole('button', { name: /^Account menu/ });
}

function accountMenu(page: Page): Locator {
  return page.getByRole('menu', { name: 'Account' });
}

/** Sign out lives in the account menu behind the "O" avatar button (OBS-H-11). */
async function signOutFromAccountMenu(page: Page): Promise<void> {
  await accountButton(page).click();
  await expect(accountMenu(page)).toBeVisible();
  await accountMenu(page).getByRole('menuitem', { name: 'Sign out', exact: true }).click();
}

function authStatus(page: Page): Locator {
  return page.getByRole('main').getByRole('status').first();
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/**
 * The routed page's frame inside <main>: the outermost element between the page's h1 and main
 * that has a bounded max-width (the page container), measured against main and the viewport.
 */
async function measurePageFrame(page: Page) {
  return page.getByRole('main').evaluate((main) => {
    const heading = main.querySelector('h1');
    let frame: HTMLElement | null = null;
    for (let node = heading?.parentElement ?? null; node && node !== main; node = node.parentElement) {
      if (getComputedStyle(node).maxWidth !== 'none') frame = node;
    }
    const target = frame ?? (main.firstElementChild as HTMLElement | null);
    if (!target) throw new Error('No visible page inside main');
    const mainRect = main.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const style = getComputedStyle(target);
    return {
      bounded: frame !== null,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
      mainLeft: mainRect.left,
      mainRight: mainRect.right,
      frameLeft: rect.left,
      frameRight: rect.right,
      frameWidth: rect.width,
      frameHeight: rect.height,
      frameMaxWidth: Number.parseFloat(style.maxWidth),
      paddingStart: Number.parseFloat(style.paddingInlineStart),
      paddingEnd: Number.parseFloat(style.paddingInlineEnd),
    };
  });
}

async function expectContainedPage(page: Page, name: string): Promise<void> {
  const layout = await measurePageFrame(page);
  expect(layout.documentWidth, `${name} created horizontal overflow`).toBeLessThanOrEqual(layout.viewportWidth + 1);
  expect(layout.bounded, `${name} has no bounded page frame`).toBe(true);
  expect(layout.frameLeft, `${name} escaped the main frame`).toBeGreaterThanOrEqual(layout.mainLeft - 1);
  expect(layout.frameRight, `${name} escaped the main frame`).toBeLessThanOrEqual(layout.mainRight + 1);
  expect(layout.frameWidth, `${name} has no visible content frame`).toBeGreaterThan(0);
  expect(layout.frameHeight, `${name} has no visible page content`).toBeGreaterThan(0);
  expect(layout.frameWidth, `${name} is wider than its frame`).toBeLessThanOrEqual(layout.frameMaxWidth + 1);
  expect(layout.paddingStart, `${name} lost its horizontal inset`).toBeGreaterThanOrEqual(12);
  expect(layout.paddingEnd, `${name} lost its horizontal inset`).toBeGreaterThanOrEqual(12);
  if (layout.mainRight - layout.mainLeft > layout.frameMaxWidth + 2) {
    const leftGap = layout.frameLeft - layout.mainLeft;
    const rightGap = layout.mainRight - layout.frameRight;
    expect(Math.abs(leftGap - rightGap), `${name} frame is not centred`).toBeLessThanOrEqual(2);
  }
}

/** Padding and bounds of one surface, relative to main. */
async function measureSurface(surface: Locator) {
  return surface.evaluate((element) => {
    const main = element.closest('main');
    const mainRect = main?.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return {
      paddingStart: Number.parseFloat(getComputedStyle(element).paddingInlineStart),
      left: rect.left,
      right: rect.right,
      width: rect.width,
      mainLeft: mainRect?.left ?? 0,
      mainRight: mainRect?.right ?? window.innerWidth,
    };
  });
}

test.describe('Observatory Web mocked browser acceptance: shell', () => {
  test('keeps every primary page inside the bounded desktop frame and balanced Health tiles', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await openFixture(page);
    await page.setViewportSize({ width: 1600, height: 1000 });

    for (const destination of DESTINATIONS) {
      await openDestination(page, destination.label, true);
      await expectContainedPage(page, destination.label);
    }

    await openDestination(page, 'Health', true);
    const tiles = page.getByRole('region', { name: 'Right now' });
    await expect(tiles).toBeVisible();
    const tileWidths = await tiles.evaluate((section) =>
      Array.from(section.children).map((tile) => tile.getBoundingClientRect().width),
    );
    expect(tileWidths).toHaveLength(3);
    expect(tileWidths.every((width) => width > 0)).toBe(true);
    expect(Math.max(...tileWidths) - Math.min(...tileWidths)).toBeLessThanOrEqual(1);
  });

  test('keeps Health surfaces padded and contained at desktop and 320px reflow', async ({ page }) => {
    await openFixture(page);
    await expect(page.getByRole('region', { name: 'Right now' })).toBeVisible();

    for (const viewport of [
      { width: 1600, height: 1000 },
      { width: 320, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await expectContainedPage(page, `Health at ${viewport.width}px`);

      const verdict = page.getByRole('main').getByRole('region').filter({ has: page.getByRole('heading', { level: 1 }) }).first();
      const usage = page.getByRole('region', { name: 'Usage, last 7 days' });
      const tileSurfaces = await page.getByRole('region', { name: 'Right now' }).evaluate((section) =>
        Array.from(section.children).map((tile) => {
          const surface = (tile.firstElementChild as HTMLElement | null) ?? (tile as HTMLElement);
          const rect = surface.getBoundingClientRect();
          return { paddingStart: Number.parseFloat(getComputedStyle(surface).paddingInlineStart), width: rect.width };
        }),
      );
      expect(tileSurfaces).toHaveLength(3);
      for (const tile of tileSurfaces) {
        expect(tile.width).toBeGreaterThan(0);
        expect(tile.paddingStart, `Health tiles lost their inset at ${viewport.width}px`).toBeGreaterThanOrEqual(12);
      }
      for (const [name, surface] of [
        ['verdict', verdict],
        ['usage', usage],
      ] as const) {
        await expect(surface).toBeVisible();
        const box = await measureSurface(surface);
        expect(box.width, `${name} is empty at ${viewport.width}px`).toBeGreaterThan(0);
        expect(box.paddingStart, `${name} lost its inset at ${viewport.width}px`).toBeGreaterThanOrEqual(12);
        expect(box.left, `${name} escaped main at ${viewport.width}px`).toBeGreaterThanOrEqual(box.mainLeft - 1);
        expect(box.right, `${name} escaped main at ${viewport.width}px`).toBeLessThanOrEqual(box.mainRight + 1);
      }
      expect(await horizontalOverflow(page), `Health overflowed at ${viewport.width}px`).toBeLessThanOrEqual(1);
    }
  });

  test('keeps Health loading and empty history states aligned to the inset', async ({ page }) => {
    await installFixture(page, { emptyHealthHistory: true });
    // Holds the Health summary so the loading state stays on screen until released.
    let releaseSummary: () => void = () => undefined;
    let summaryReady: Promise<void> = Promise.resolve();
    await page.route('**/api/v1/insights/health', async (route) => {
      await summaryReady;
      await route.fallback();
    });

    for (const viewport of [
      { width: 1600, height: 1000 },
      { width: 320, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      summaryReady = new Promise<void>((resolve) => {
        releaseSummary = resolve;
      });
      await page.goto('/health');

      const loading = page.getByRole('region', { name: /Checking how Aura is doing/ });
      await expect(loading).toBeVisible();
      await expect(loading.getByRole('status')).toContainText(/Loading the latest numbers|Still checking/);
      const box = await measureSurface(loading);
      expect(box.paddingStart, `Health loading lost its inset at ${viewport.width}px`).toBeGreaterThanOrEqual(12);
      expect(box.left).toBeGreaterThanOrEqual(box.mainLeft - 1);
      expect(box.right).toBeLessThanOrEqual(box.mainRight + 1);
      releaseSummary();
      await expect(page.getByRole('region', { name: 'Right now' })).toBeVisible();
    }

    // Empty health history sits inside Show technical details (OBS-H-19/20).
    await page.getByRole('main').locator('summary', { hasText: 'Show technical details' }).click();
    await page.getByRole('main').locator('summary', { hasText: 'Health history, recent snapshots' }).click();
    const empty = page.getByText('No health snapshots have been recorded yet.', { exact: true });
    await expect(empty).toBeVisible();
    for (const width of [1600, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 900 : 1000 });
      const state = await measureSurface(empty);
      expect(state.paddingStart, `Empty history lost its inset at ${width}px`).toBeGreaterThanOrEqual(12);
      expect(state.left).toBeGreaterThanOrEqual(state.mainLeft + 12);
      expect(state.right).toBeLessThanOrEqual(state.mainRight - 12);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    }
  });

  test('has no axe violations in the healthy shell', async ({ page }) => {
    await openFixture(page);
    await expect(page.getByRole('region', { name: 'Right now' })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('has no axe violations in the unavailable failure state', async ({ page }) => {
    await openFixture(page, { unavailable: true, insights: { insightsUnavailable: true } });
    await expect(pageHeading(page)).toHaveText("The Observatory isn't answering");
    await expect(page.getByRole('main').getByRole('button', { name: 'Try again' }).first()).toBeVisible();
    // The header badge never shows green when nothing could be read (OBS-H-02).
    await expect(header(page).getByText(/^Can't check/).first()).toBeAttached();
    await expect(header(page).getByText('Working', { exact: true })).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('renders an initial anonymous sign-in state with a bounded return path', async ({ page }) => {
    await installFixture(page, { anonymous: true });
    await page.goto('/problems/all?status=failed&access_token=never-sent');
    const heading = page.getByRole('heading', { level: 1, name: 'Sign in to the Observatory', exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    const signIn = page.getByRole('link', { name: 'Sign in as owner', exact: true });
    const href = (await signIn.getAttribute('href')) ?? '';
    const returnTo = new URL(href, 'http://observatory.invalid').searchParams.get('return_to');
    // Only a same-site path comes back, and secret-looking parameters are dropped.
    expect(returnTo).toBe('/problems/all?status=failed');
    expect(href).not.toContain('never-sent');
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);
    await expect(authStatus(page)).toContainText('Sign in to the Observatory');
  });

  test('consumes callback recovery markers and exposes only static copy', async ({ page }) => {
    await installFixture(page, { anonymous: true });
    await page.goto('/health?auth_recovery=state_invalid&code=never-rendered&state=never-rendered');
    const heading = page.getByRole('heading', { level: 1, name: "Sign-in didn't finish", exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(page).toHaveURL((url) => !url.search.includes('auth_recovery') && !url.href.includes('never-rendered'));
    await expect(page.locator('body')).not.toContainText(/state_invalid|token|credential|exception/i);
    await expect(page.getByRole('link', { name: 'Try owner sign-in again', exact: true })).toHaveAttribute(
      'href',
      /\/api\/v1\/auth\/login/,
    );
    await expect(authStatus(page)).toContainText("Sign-in didn't finish");
    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
    }));
    expect(storage.local).toEqual([]);
    expect(storage.session).toEqual([]);
  });

  test('distinguishes identity unavailability and offers a keyboard retry', async ({ page }) => {
    await installFixture(page, { identityUnavailable: true });
    await page.goto('/health');
    await expect(
      page.getByRole('heading', { level: 1, name: "Owner sign-in isn't available right now", exact: true }),
    ).toBeVisible();
    const retry = page.getByRole('button', { name: 'Check session again', exact: true });
    await retry.focus();
    await expect(retry).toBeFocused();
    await expect(page.getByRole('link', { name: 'Sign in as owner', exact: true })).toBeVisible();
    await expect(authStatus(page)).toContainText("Owner sign-in isn't available right now");
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);
  });

  test('retries identity recovery into the signed-in shell without a redirect loop', async ({ page }) => {
    await installFixture(page, { identityFailures: 2 });
    await page.goto('/health');
    const recoveryHeading = page.getByRole('heading', {
      level: 1,
      name: "Owner sign-in isn't available right now",
      exact: true,
    });
    await expect(recoveryHeading).toBeVisible();
    const retry = page.getByRole('button', { name: 'Check session again', exact: true });
    await retry.click();
    await expect(recoveryHeading).toBeFocused();
    await retry.click();

    await expect(sectionTabs(page)).toBeVisible();
    await expect(pageHeading(page)).toBeVisible();
    await expectPath(page, '/health');
    await expect(page.locator('#main-content')).toBeFocused();
    if (!isPhoneLayout(page)) {
      await expect(header(page).getByText(BADGE_WORDS).first()).toBeVisible();
    }
    await expect(recoveryHeading).toHaveCount(0);
  });

  test('moves focus and announces an in-session expiry while clearing private navigation', async ({ page }) => {
    const fixture = await openFixture(page, { expireNextRuns: true }, '/problems/all');
    await expect(pageHeading(page)).toHaveText('All runs');
    // The next runs read (applying a filter) finds the session gone.
    await page.getByRole('button', { name: /^Filters/ }).click();
    const filters = page.getByRole('dialog', { name: 'Filter runs' });
    await expect(filters).toBeVisible();
    await filters.getByRole('button', { name: 'Failed', exact: true }).click();
    fixture.expireSession();
    await filters.getByRole('button', { name: 'Apply filters' }).click();

    const heading = page.getByRole('heading', { level: 1, name: 'Your session expired', exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(authStatus(page)).toContainText('Your session expired');
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);
    await expect(accountButton(page)).toHaveCount(0);
    await expect(page.getByRole('table', { name: /All runs/ })).toHaveCount(0);
    // Signing in again picks up on the same page.
    const href = (await page.getByRole('link', { name: 'Sign in as owner', exact: true }).getAttribute('href')) ?? '';
    expect(new URL(href, 'http://observatory.invalid').searchParams.get('return_to')).toBe('/problems/all');
  });

  test('has no axe violations while the storage cleanup confirmation is open', async ({ page }) => {
    await openFixture(page);
    await openDestination(page, 'Storage and cleanup');
    await page.getByLabel('Delete records from before', { exact: true }).fill('2026-10-01T00:00');
    await page.getByRole('button', { name: 'Delete older records…', exact: true }).click();
    await expect(page.getByRole('alertdialog', { name: /^Delete records from before / })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 the phone bottom bar marks the section of every page at iPhone and 320px widths', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await openFixture(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(headerTabs(page)).toBeHidden();
    for (const destination of DESTINATIONS) {
      await openDestination(page, destination.label);
      await expect(sectionTab(page, destination.tab)).toHaveAttribute('aria-current', 'page');
      for (const other of TABS.filter((tab) => tab !== destination.tab)) {
        await expect(sectionTab(page, other)).not.toHaveAttribute('aria-current', 'page');
      }
      expect(await horizontalOverflow(page), `${destination.label} scrolls sideways at 390px`).toBeLessThanOrEqual(1);
    }

    await page.setViewportSize({ width: 320, height: 900 });
    await expect(headerTabs(page)).toBeHidden();
    for (const tab of TABS) {
      await sectionTab(page, tab).click();
      await expect(sectionTab(page, tab)).toHaveAttribute('aria-current', 'page');
      await expect(pageHeading(page)).toBeFocused();
      expect(await horizontalOverflow(page), `${tab} scrolls sideways at 320px`).toBeLessThanOrEqual(1);
    }
    await expectNoA11yViolations(page);
  });

  test('AURA-0121 keeps shell icons decorative next to their visible labels', async ({ page }) => {
    await openFixture(page);
    const links = sectionTabs(page).getByRole('link');
    await expect(links).toHaveCount(TABS.length);
    const icons = await links.evaluateAll((elements) =>
      elements.map((link) => {
        const svgs = Array.from(link.querySelectorAll('svg'));
        return {
          text: link.textContent?.trim() ?? '',
          svgCount: svgs.length,
          allHidden: svgs.every((svg) => svg.closest('[aria-hidden="true"]') !== null && !svg.hasAttribute('aria-label')),
        };
      }),
    );
    for (const icon of icons) {
      expect(icon.svgCount, `${icon.text} tab has no icon`).toBeGreaterThan(0);
      expect(icon.allHidden, `${icon.text} icon is exposed to screen readers`).toBe(true);
      expect(icon.text).toMatch(/^(Health|Problems|Quality|More)/);
    }
    const headerSvgsHidden = await header(page).evaluate((banner) =>
      Array.from(banner.querySelectorAll('svg')).every(
        (svg) => svg.closest('[aria-hidden="true"]') !== null && !svg.hasAttribute('aria-label'),
      ),
    );
    expect(headerSvgsHidden).toBe(true);
    // The avatar letter is decorative; the button says what it is.
    await expect(accountButton(page)).toHaveAccessibleName('Account menu, Owner');
    await expectNoA11yViolations(page);
  });

  test('keeps section focus and active-section semantics keyboard accessible', async ({ page }) => {
    await openFixture(page);
    const problems = sectionTab(page, 'Problems');
    await problems.focus();
    await expect(problems).toBeFocused();
    const focusRing = await problems.evaluate((element) => {
      const style = getComputedStyle(element);
      return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
    });
    expect(focusRing.style).not.toBe('none');
    expect(focusRing.width).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expectPath(page, '/problems');
    await expect(pageHeading(page)).toBeFocused();
    await expect(sectionTab(page, 'Problems')).toHaveAttribute('aria-current', 'page');
    for (const other of TABS.filter((tab) => tab !== 'Problems')) {
      await expect(sectionTab(page, other)).not.toHaveAttribute('aria-current', 'page');
    }
  });

  test('does not overflow or overlap at a narrow responsive viewport', async ({ page }) => {
    await openFixture(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sectionTabs(page)).toBeVisible();
    const layout = await page.evaluate(() => {
      const banner = document.querySelector('header')?.getBoundingClientRect();
      const bars = Array.from(document.querySelectorAll('nav[aria-label="Observatory sections"]'))
        .map((nav) => nav.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0);
      return {
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        headerRight: banner?.right ?? 0,
        headerBottom: banner?.bottom ?? 0,
        visibleBars: bars.length,
        barTop: bars[0]?.top ?? 0,
        barBottom: bars[0]?.bottom ?? 0,
      };
    });
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(layout.headerRight).toBeLessThanOrEqual(layout.viewportWidth + 1);
    // One visible set of tabs: the bottom bar, below the header and at the bottom of the screen.
    expect(layout.visibleBars).toBe(1);
    expect(layout.barTop).toBeGreaterThanOrEqual(layout.headerBottom);
    expect(layout.barBottom).toBeGreaterThanOrEqual(layout.viewportHeight - 2);

    // The account menu opens as a sheet inside the screen; Escape closes it and returns focus.
    await accountButton(page).click();
    const menu = accountMenu(page);
    await expect(menu).toBeVisible();
    const sheet = await menu.boundingBox();
    expect(sheet?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((sheet?.x ?? 0) + (sheet?.width ?? 0)).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect((sheet?.y ?? 0) + (sheet?.height ?? 0)).toBeLessThanOrEqual(layout.viewportHeight + 1);
    await expect(menu.getByRole('menuitem', { name: 'Sign out', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(accountButton(page)).toBeFocused();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
  });

  test('keeps the four sections and the More tools discoverable at laptop and 320px reflow widths', async ({
    page,
  }) => {
    await openFixture(page);
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 320, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      expect(await horizontalOverflow(page), `horizontal overflow at ${viewport.width}px`).toBeLessThanOrEqual(1);

      if (viewport.width <= 760) await expect(headerTabs(page)).toBeHidden();
      else await expect(headerTabs(page)).toBeVisible();
      const links = sectionTabs(page).getByRole('link');
      await expect(links).toHaveCount(TABS.length);
      const boxes = await links.evaluateAll((elements) =>
        elements.map((link) => {
          const rect = link.getBoundingClientRect();
          return { left: rect.left, right: rect.right, height: rect.height };
        }),
      );
      for (const [index, box] of boxes.entries()) {
        expect(box.left, `${TABS[index]} tab is cut off at ${viewport.width}px`).toBeGreaterThanOrEqual(0);
        expect(box.right, `${TABS[index]} tab is cut off at ${viewport.width}px`).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.height, `${TABS[index]} tab target at ${viewport.width}px`).toBeGreaterThanOrEqual(viewport.width <= 760 ? 44 : 24);
        const next = boxes[index + 1];
        if (next) expect(box.right, `${TABS[index]} overlaps the next tab`).toBeLessThanOrEqual(next.left + 1);
      }

      // The tools that used to be grouped in the sidebar are cards on More.
      await openTab(page, 'More');
      const cards = page.getByRole('list', { name: 'More tools' }).getByRole('link');
      await expect(cards).toHaveCount(MORE_CARDS.length);
      for (const card of MORE_CARDS) {
        const link = page.getByRole('main').getByRole('link', { name: card.title, exact: true });
        await link.scrollIntoViewIfNeeded();
        await expect(link).toBeVisible();
        const box = await link.boundingBox();
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
      }
      expect(await horizontalOverflow(page), `More overflowed at ${viewport.width}px`).toBeLessThanOrEqual(1);
      await openTab(page, 'Health');
    }
  });

  test('uses semantic dark-theme tokens, reduced motion and the account menu theme choice', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    const fixture = await installFixture(page, { anonymous: true });
    await page.goto('/health');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to the Observatory' })).toBeVisible();
    const preferences = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const skip = document.querySelector('a[href="#main-content"]');
      return {
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        theme: document.documentElement.dataset['theme'],
        canvas: root.getPropertyValue('--canvas').trim(),
        text: root.getPropertyValue('--text').trim(),
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        skipTransition: skip ? Number.parseFloat(getComputedStyle(skip).transitionDuration) : Number.NaN,
      };
    });
    expect(preferences.dark).toBe(true);
    expect(preferences.reduced).toBe(true);
    expect(preferences.theme).toBe('dark');
    expect(preferences.canvas).toBe('#121012');
    expect(preferences.text).toBe('#f7f0f3');
    expect(preferences.bodyBackground).toBe('rgb(18, 16, 18)');
    expect(preferences.skipTransition).toBeLessThan(0.01);

    // Signed in, the account menu's Light choice wins over the dark system setting.
    fixture.restoreIdentity();
    await page.reload();
    await expect(sectionTabs(page)).toBeVisible();
    await accountButton(page).click();
    const light = accountMenu(page).getByRole('menuitemradio', { name: 'Light' });
    await expect(accountMenu(page).getByRole('menuitemradio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true');
    await light.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim()))
      .toBe('#fcf9fa');
  });

  test('keeps shell tokens and focus treatment available in forced colors', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    await openFixture(page);
    const preferences = await page.evaluate(() => ({
      forced: matchMedia('(forced-colors: active)').matches,
      canvas: getComputedStyle(document.documentElement).getPropertyValue('--obs-canvas').trim(),
      ink: getComputedStyle(document.documentElement).getPropertyValue('--obs-ink').trim(),
      focus: getComputedStyle(document.documentElement).getPropertyValue('--obs-focus').trim(),
    }));
    expect(preferences.forced).toBe(true);
    expect(preferences.canvas).toBe('Canvas');
    expect(preferences.ink).toBe('CanvasText');
    expect(preferences.focus).toBe('Highlight');

    const problems = sectionTab(page, 'Problems');
    await problems.focus();
    await expect(problems).toBeFocused();
    const outline = await problems.evaluate((element) => getComputedStyle(element).outlineWidth);
    expect(outline).not.toBe('0px');
    await problems.press('Enter');
    await expectPath(page, '/problems');
    const active = sectionTab(page, 'Problems');
    await expect(active).toHaveAttribute('aria-current', 'page');

    // The current tab keeps a system-colour marker (Highlight) and readable text.
    const phone = isPhoneLayout(page);
    const marker = await active.evaluate((element, isPhone) => {
      const probe = document.createElement('span');
      probe.style.color = 'Highlight';
      document.body.appendChild(probe);
      const highlight = getComputedStyle(probe).color;
      probe.remove();
      const style = getComputedStyle(element);
      const label = Array.from(element.querySelectorAll('span')).find((span) => span.textContent?.trim() === 'Problems');
      return {
        highlight,
        markerColor: isPhone ? style.outlineColor : style.borderBottomColor,
        markerStyle: isPhone ? style.outlineStyle : style.borderBottomStyle,
        markerWidth: Number.parseFloat(isPhone ? style.outlineWidth : style.borderBottomWidth),
        labelVisible: !!label && label.getClientRects().length > 0,
        labelColor: label ? getComputedStyle(label).color : 'transparent',
      };
    }, phone);
    expect(marker.markerColor, JSON.stringify(marker)).toBe(marker.highlight);
    expect(marker.markerStyle).toBe('solid');
    expect(marker.markerWidth).toBeGreaterThanOrEqual(2);
    expect(marker.labelVisible).toBe(true);
    expect(marker.labelColor).not.toMatch(/^transparent$|rgba\([^)]*,\s*0\)$/);
  });

  test('does not persist authenticated API or SSE data in browser storage, caches, or URLs', async ({ page }) => {
    await openFixture(page);
    await openDestination(page, 'All runs');
    await page.getByRole('table', { name: /All runs/ }).getByRole('link').and(page.locator(`[href$="/problems/${runId}"]`)).click();
    await expectPath(page, `/problems/${runId}`);
    await openDestination(page, 'Storage and cleanup');
    const storage = await page.evaluate(async () => {
      const cacheKeys = 'caches' in window ? await caches.keys() : [];
      const indexedDbDatabases =
        'indexedDB' in window && 'databases' in indexedDB ? await indexedDB.databases() : [];
      return {
        localStorage: Object.keys(localStorage),
        localValues: Object.values(localStorage),
        sessionStorage: Object.keys(sessionStorage),
        cacheKeys,
        indexedDbNames: indexedDbDatabases.map((database) => database.name ?? ''),
        url: location.href,
      };
    });
    expect(storage.localStorage.join(' ')).not.toMatch(/run|trace|component|deployment|retention|api|sse/i);
    expect(storage.localValues.join(' ')).not.toContain(runId);
    expect(storage.sessionStorage.join(' ')).not.toMatch(/run|trace|component|deployment|retention|api|sse/i);
    expect(storage.cacheKeys.join(' ')).not.toMatch(/api|observatory|sse/i);
    expect(storage.indexedDbNames.join(' ')).not.toMatch(/api|observatory|sse/i);
    expect(storage.url).not.toMatch(/token|credential|secret|access_token/i);
  });

  test('does not claim sign-out after a 403 and retries the same sign-out', async ({ page }) => {
    const fixture = await openFixture(page, { logoutStatuses: [403, 204] });
    await signOutFromAccountMenu(page);
    await expect(
      page.getByRole('heading', { level: 1, name: "We couldn't confirm you're signed out", exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Your session may still be active on this device.', { exact: false })).toBeVisible();
    const retry = page.getByRole('button', { name: 'Try sign-out again', exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in as owner', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);
    await expect.poll(() => fixture.logoutRequests.length).toBe(1);
    await retry.click();
    await expect(
      page.getByRole('heading', { level: 1, name: "You're signed out of the Observatory", exact: true }),
    ).toBeVisible();
    await expect.poll(() => fixture.logoutRequests.length).toBe(2);
  });

  test('does not claim sign-out after a 503 and keeps the retry available', async ({ page }) => {
    const fixture = await openFixture(page, { logoutStatuses: [503] });
    await signOutFromAccountMenu(page);
    await expect(
      page.getByRole('heading', { level: 1, name: "We couldn't confirm you're signed out", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try sign-out again', exact: true })).toBeEnabled();
    await expect.poll(() => fixture.logoutRequests.length).toBe(1);
  });

  test('treats a sign-out 401 as already signed out and offers no retry', async ({ page }) => {
    const fixture = await openFixture(page, {
      logoutStatuses: [401, 204],
      csrfTokens: [
        'fixture-csrf-first-0123456789-abcdefghij',
        'fixture-csrf-second-0123456789-abcdefghij',
      ],
    });
    const signedOut = page.getByRole('heading', {
      level: 1,
      name: "You're signed out of the Observatory",
      exact: true,
    });
    await signOutFromAccountMenu(page);
    await expect(signedOut).toBeVisible();
    await expect(page.getByRole('button', { name: /retry|try sign-out again/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Sign in as owner', exact: true })).toBeVisible();
    await expect.poll(() => fixture.logoutRequests.length).toBe(1);

    fixture.restoreIdentity();
    await page.reload();
    await expect(sectionTabs(page)).toBeVisible();
    await expect(pageHeading(page)).toBeVisible();
    await signOutFromAccountMenu(page);
    await expect(signedOut).toBeVisible();
    await expect.poll(() => fixture.logoutRequests.length).toBe(2);
    expect(fixture.logoutRequests[0]?.headers['x-observatory-csrf']).not.toBe(
      fixture.logoutRequests[1]?.headers['x-observatory-csrf'],
    );
  });

  test('signs out with CSRF and prevents deferred signed-in data from coming back', async ({ page }) => {
    const fixture = await openFixture(page, { deferAfterLogout: true });
    await openDestination(page, 'All runs');
    await page.getByRole('table', { name: /All runs/ }).getByRole('link').and(page.locator(`[href$="/problems/${runId}"]`)).click();
    await expectPath(page, `/problems/${runId}`);
    await expect.poll(() => fixture.deferredKinds.has('run')).toBe(true);

    await openDestination(page, 'Storage and cleanup');
    await page.getByLabel('Delete records from before', { exact: true }).fill('2026-10-01T00:00');
    await page.getByRole('button', { name: 'Delete older records…', exact: true }).click();
    const confirmation = page.getByRole('alertdialog', { name: /^Delete records from before / });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('textbox', { name: 'Type DELETE to confirm' }).fill('DELETE');
    await confirmation.getByRole('button', { name: 'Delete records', exact: true }).click();
    await expect.poll(() => fixture.retentionRequests.length).toBe(1);
    await expect.poll(() => fixture.deferredKinds.has('retention')).toBe(true);

    await signOutFromAccountMenu(page);
    await expect(
      page.getByRole('heading', { level: 1, name: "You're signed out of the Observatory", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in as owner', exact: true })).toBeVisible();
    await expect.poll(() => fixture.logoutRequests.length).toBe(1);
    expect(fixture.logoutRequests[0]?.headers['x-observatory-csrf']).toBe(fixtureCsrfToken);
    await expect(page.getByRole('navigation', { name: 'Observatory sections' })).toHaveCount(0);

    fixture.releaseDeferred();
    // Absence only counts once the held responses have actually reached the page.
    await expect.poll(() => fixture.deliveredKinds.has('run') && fixture.deliveredKinds.has('retention')).toBe(true);
    await expect(page.getByText(runId)).toHaveCount(0);
    await expect(page.getByText('aura.core.api')).toHaveCount(0);
    await expect(page.getByText(/Deleting records|Cleanup finished|Deleted \d+ records/)).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: "You're signed out of the Observatory", exact: true }),
    ).toBeVisible();
  });
});
