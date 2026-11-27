import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Navigation helpers for the four-tab Observatory (design summary section 5, OBS-H-01/03,
 * OBS-M-01). Desktop shows the tabs in the header; at 760px and below they move to the
 * bottom bar. Both are a navigation landmark holding the same four links, so the helpers find
 * whichever one is visible instead of depending on its exact label.
 */
export type ObsTab = 'Health' | 'Problems' | 'Quality' | 'More';

export const OBS_TAB_PATHS: Readonly<Record<ObsTab, string>> = {
  Health: '/health',
  Problems: '/problems',
  Quality: '/quality',
  More: '/more',
};

/** The eight More cards (OBS-M-01), in the hub's order (more-hub-cards.ts), and where each one opens. */
export const MORE_CARDS = [
  { title: 'Activity charts', path: '/more/charts', heading: /Activity charts/ },
  { title: 'Compare two runs', path: '/more/compare', heading: /Compare two runs/ },
  { title: 'Replay a chat', path: '/more/replay', heading: /Replay a chat/ },
  { title: 'Experiments and baselines', path: '/more/experiments', heading: /Experiments and baselines/ },
  { title: 'Alerts and dashboards', path: '/more/alerts', heading: /Alerts and dashboards/ },
  { title: 'Parts of Aura', path: '/more/parts', heading: /Parts of Aura/ },
  { title: 'Automations', path: '/more/automations', heading: /Automations/ },
  { title: 'Storage and cleanup', path: '/more/storage', heading: /Storage and cleanup/ },
] as const;

/** Old addresses (OBS-H-12, OBS-M-21) and the new home each one opens by itself. */
export const OLD_LINK_REDIRECTS = [
  { from: '/overview', to: '/health' },
  { from: '/runs', to: '/problems/all' },
  { from: '/trace', to: '/problems' },
  { from: '/evaluation', to: '/quality' },
  { from: '/evaluations', to: '/quality' },
  { from: '/experiments', to: '/more/experiments' },
  { from: '/components', to: '/more/parts' },
  { from: '/workflows', to: '/more/automations' },
  { from: '/analytics', to: '/more/charts' },
  { from: '/compare', to: '/more/compare' },
  { from: '/comparison', to: '/more/compare' },
  // Live alerts moved to Problems; the setup part is More › Alerts and dashboards.
  { from: '/operations', to: '/problems/alerts' },
  { from: '/retention', to: '/more/storage' },
] as const;

/**
 * Old sidebar destinations used by the pre-redesign specs, mapped to where that page lives
 * now: a top tab, optionally followed by a link on that tab's page.
 */
const DESTINATIONS: Readonly<Record<string, { tab: ObsTab; link?: string; path: string }>> = {
  Overview: { tab: 'Health', path: '/health' },
  Health: { tab: 'Health', path: '/health' },
  Problems: { tab: 'Problems', path: '/problems' },
  Trace: { tab: 'Problems', path: '/problems' },
  Runs: { tab: 'Problems', link: 'See all runs', path: '/problems/all' },
  'All runs': { tab: 'Problems', link: 'See all runs', path: '/problems/all' },
  Quality: { tab: 'Quality', path: '/quality' },
  Evaluations: { tab: 'Quality', path: '/quality' },
  More: { tab: 'More', path: '/more' },
  Analytics: { tab: 'More', link: 'Activity charts', path: '/more/charts' },
  'Activity charts': { tab: 'More', link: 'Activity charts', path: '/more/charts' },
  Compare: { tab: 'More', link: 'Compare two runs', path: '/more/compare' },
  'Compare two runs': { tab: 'More', link: 'Compare two runs', path: '/more/compare' },
  'Replay a chat': { tab: 'More', link: 'Replay a chat', path: '/more/replay' },
  Experiments: { tab: 'More', link: 'Experiments and baselines', path: '/more/experiments' },
  'Experiments and baselines': { tab: 'More', link: 'Experiments and baselines', path: '/more/experiments' },
  Operations: { tab: 'More', link: 'Alerts and dashboards', path: '/more/alerts' },
  'Alerts and dashboards': { tab: 'More', link: 'Alerts and dashboards', path: '/more/alerts' },
  Components: { tab: 'More', link: 'Parts of Aura', path: '/more/parts' },
  'Parts of Aura': { tab: 'More', link: 'Parts of Aura', path: '/more/parts' },
  Workflows: { tab: 'More', link: 'Automations', path: '/more/automations' },
  Automations: { tab: 'More', link: 'Automations', path: '/more/automations' },
  Retention: { tab: 'More', link: 'Storage and cleanup', path: '/more/storage' },
  'Storage and cleanup': { tab: 'More', link: 'Storage and cleanup', path: '/more/storage' },
};

export function isPhoneLayout(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) <= 760;
}

/** The visible set of section tabs: header tabs on desktop, the bottom bar on phones. */
export function sectionTabs(page: Page): Locator {
  return page
    .getByRole('navigation')
    .filter({ visible: true })
    .filter({ has: page.getByRole('link', { name: 'Health', exact: true }) })
    .filter({ has: page.getByRole('link', { name: 'More', exact: true }) })
    .first();
}

/** One tab link. The Problems link's name carries its count ("Problems, 3 failed today"). */
export function sectionTab(page: Page, tab: ObsTab): Locator {
  return sectionTabs(page).getByRole('link', { name: new RegExp(`^${tab}\\b`) });
}

/** The page's only h1 (aura-page-header). */
export function pageHeading(page: Page): Locator {
  return page.getByRole('main').getByRole('heading', { level: 1 });
}

export async function expectPath(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === path);
}

export async function openTab(page: Page, tab: ObsTab, keyboard = false): Promise<void> {
  const link = sectionTab(page, tab);
  if (keyboard) {
    await link.focus();
    await link.press('Enter');
  } else {
    await link.click();
  }
  await expectPath(page, OBS_TAB_PATHS[tab]);
}

/** A link inside the page content (not the header or bottom bar). */
export function contentLink(page: Page, name: string | RegExp): Locator {
  const pattern = typeof name === 'string' ? new RegExp(`^${escapeRegExp(name)}`) : name;
  return page.getByRole('main').getByRole('link', { name: pattern }).first();
}

/**
 * Opens a page the way the owner would: its top tab, then the link on that tab's page.
 * Accepts the new page names and the old sidebar labels the pre-redesign specs used.
 */
export async function openDestination(page: Page, label: string, keyboard = false): Promise<void> {
  const destination = DESTINATIONS[label];
  if (!destination) throw new Error(`Unknown Observatory destination: ${label}`);
  await openTab(page, destination.tab, keyboard);
  if (destination.link) {
    const link = contentLink(page, destination.link);
    if (keyboard) {
      await link.focus();
      await link.press('Enter');
    } else {
      await link.click();
    }
  }
  await expectPath(page, destination.path);
  await expect(pageHeading(page)).toBeVisible();
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
