import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** UI5 All assistants (/agents): ASST-01, ASST-02, ASST-03, ASST-23 (list part). */

type Agent = { id: string; name: string; purpose: string; status: 'active' | 'disabled' };

const AURA_ID = '7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540';
const AGENTS: Agent[] = [
  { id: AURA_ID, name: 'Aura', purpose: 'Your everyday assistant for chats, questions and research.', status: 'active' },
  { id: 'agent-home', name: 'Home helper', purpose: 'Keeps track of the house: bills, repairs and the garden.', status: 'active' },
  { id: 'agent-garden', name: 'Garden planner', purpose: 'Plans planting and the garden shed build. Paused for the winter.', status: 'disabled' },
];

async function installFake(page: Page, agents: Agent[] = AGENTS): Promise<void> {
  const now = new Date().toISOString();
  const personaRevision = { id: 'persona-calm-r1', profileId: 'persona-calm', revision: 1, displayName: 'Calm and practical', description: 'Short and clear.', instructions: 'Be calm.', createdAt: now };
  const persona = { id: 'persona-calm', status: 'active', version: 1, currentRevision: personaRevision, assignedAgentCount: agents.length, createdAt: now, updatedAt: now };
  const revision = (agent: Agent) => ({ id: `${agent.id}-r1`, profileId: agent.id, revision: 1, displayName: agent.name, purpose: agent.purpose, description: '', instructions: 'Be helpful.', personaRevisionId: personaRevision.id, promptBundleRevisionId: 'bundle-1', modelPolicyRevisionId: 'policy-1', memoryPolicyRevisionId: 'memory-policy-1', toolPolicyRevisionId: 'tool-policy-1', createdAt: now });
  const summary = (agent: Agent) => ({ id: agent.id, status: agent.status, version: 1, currentRevision: revision(agent), createdAt: now, updatedAt: now });

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET') return route.continue();
    if (url.pathname === '/api/v1/auth/session') return route.fulfill({ json: { principal: { issuer: 'https://auth.test', subject: 'owner', displayName: 'Owner' }, csrfToken: 'csrf', idleExpiresAt: now, absoluteExpiresAt: now } });
    if (url.pathname === '/api/v1/models') return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: now } });
    if (url.pathname === '/api/v1/conversations') return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname === '/api/v1/agents') return route.fulfill({ json: { items: agents.map(summary) } });
    const agent = agents.find((item) => url.pathname === `/api/v1/agents/${item.id}`);
    if (agent) return route.fulfill({ json: { ...summary(agent), revisions: [revision(agent)] } });
    if (url.pathname === '/api/v1/personas') return route.fulfill({ json: { items: [persona] } });
    if (url.pathname === '/api/v1/personas/persona-calm') return route.fulfill({ json: { ...persona, revisions: [personaRevision], assignedAgents: [], assignedAgentsTruncated: false } });
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: '' });
    return route.continue();
  });
}

test('lists assistants with personality and status, filters in place and opens one', async ({ page }) => {
  await installFake(page);
  await page.goto('/agents');

  await expect(page.getByRole('heading', { name: 'Assistants', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'All assistants' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'New assistant' }).first()).toHaveAttribute('href', '/agents/new');

  const cards = page.locator('aura-agent-list-card');
  await expect(cards).toHaveCount(3);
  const home = cards.filter({ hasText: 'Home helper' });
  await expect(home.getByText('Personality: Calm and practical')).toBeVisible();
  await expect(home.getByText('Turned on')).toBeVisible();
  await expect(cards.filter({ hasText: 'Garden planner' }).getByText('Turned off')).toBeVisible();
  await expect(page.getByText(/workflow/i)).toHaveCount(0);

  const chips = page.getByRole('group', { name: 'Show assistants' });
  await expect(chips.getByRole('button')).toHaveText([/All\s*3/, /Turned on\s*2/, /Turned off\s*1/]);
  await chips.getByRole('button', { name: /Turned off/ }).click();
  await expect(chips.getByRole('button', { name: /Turned off/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(1);
  await chips.getByRole('button', { name: /^All/ }).click();
  await expect(cards).toHaveCount(3);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  await home.getByRole('link').click();
  await expect(page).toHaveURL(/\/agents\/agent-home$/);
});

test('shows Clear filter when a filter has no matches', async ({ page }) => {
  await installFake(page, AGENTS.filter((agent) => agent.status === 'active'));
  await page.goto('/agents');
  await page.getByRole('button', { name: /Turned off/ }).click();
  await expect(page.getByRole('heading', { name: 'No turned-off assistants' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filter' }).click();
  await expect(page.locator('aura-agent-list-card')).toHaveCount(2);
});

test('shows the first-run hint when only Aura exists', async ({ page }) => {
  await installFake(page, AGENTS.slice(0, 1));
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Make one for a job' })).toBeVisible();
  await expect(page.locator('aura-agent-list-card')).toHaveCount(1);
});

test('shows the load error banner with Try again and hides New assistant', async ({ page }) => {
  await installFake(page);
  let fail = true;
  await page.route('**/api/v1/agents', async (route) => fail && route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'Unavailable.' } })
    : route.fallback());
  await page.goto('/agents');
  await expect(page.getByText("Assistants couldn't load")).toBeVisible();
  await expect(page.getByRole('link', { name: 'New assistant' })).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('aura-agent-list-card')).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'New assistant' }).first()).toBeVisible();
});

test('asks to sign in again on 401', async ({ page }) => {
  await installFake(page);
  await page.route('**/api/v1/agents', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 401, json: { detail: 'Sign in.' } })
    : route.fallback());
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New assistant' })).toHaveCount(0);
});

test('names the action on 403 with no retry', async ({ page }) => {
  await installFake(page);
  await page.route('**/api/v1/agents', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 403, json: { detail: 'Forbidden.' } })
    : route.fallback());
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: "You can't view assistants" })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to Today' })).toHaveAttribute('href', '/today');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New assistant' })).toHaveCount(0);
});

test('fits a 375px phone without sideways scroll', async ({ page }) => {
  await installFake(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/agents');
  await expect(page.locator('aura-agent-list-card')).toHaveCount(3);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
