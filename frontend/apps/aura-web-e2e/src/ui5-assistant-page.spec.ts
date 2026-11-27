import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** UI5 assistant page (/agents/:id): Basics, Save, turn off/on with Undo, History, page states. */

type Revision = { id: string; revision: number; displayName: string; purpose: string; instructions: string; personaRevisionId: string; createdAt: string };
type Agent = { id: string; status: 'active' | 'disabled'; version: number; revisions: Revision[] };

interface Fake {
  agent: Agent;
  failNextSave: boolean;
}

async function installFake(page: Page): Promise<Fake> {
  const now = (): string => new Date().toISOString();
  const fake: Fake = {
    agent: {
      id: 'home', status: 'active', version: 1,
      revisions: [{ id: 'home-r1', revision: 1, displayName: 'Home helper', purpose: 'Keeps track of the house: bills, repairs and the garden.', instructions: 'Help me run the house.', personaRevisionId: 'calm-r1', createdAt: '2026-11-20T10:00:00Z' }],
    },
    failNextSave: false,
  };
  const persona = {
    id: 'calm', status: 'active', version: 1,
    currentRevision: { id: 'calm-r1', profileId: 'calm', revision: 1, displayName: 'Calm and practical', description: 'Short, clear, no fuss', instructions: 'Be calm.', createdAt: now() },
    assignedAgentCount: 1, createdAt: now(), updatedAt: now(),
  };
  const revisionPayload = (revision: Revision): Record<string, unknown> => ({
    id: revision.id, profileId: fake.agent.id, revision: revision.revision, displayName: revision.displayName, purpose: revision.purpose, description: '',
    instructions: revision.instructions, personaRevisionId: revision.personaRevisionId, promptBundleRevisionId: 'prompt-1', modelPolicyRevisionId: 'model-1',
    memoryPolicyRevisionId: 'memory-1', toolPolicyRevisionId: 'tools-1', createdAt: revision.createdAt,
  });
  const detail = (): Record<string, unknown> => {
    const current = fake.agent.revisions.at(-1) as Revision;
    return { id: fake.agent.id, status: fake.agent.status, version: fake.agent.version, currentRevision: revisionPayload(current), revisions: fake.agent.revisions.map(revisionPayload), createdAt: now(), updatedAt: now() };
  };

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === '/api/v1/auth/session') return route.fulfill({ json: { principal: { issuer: 'https://auth.test', subject: 'owner', displayName: 'Owner' }, csrfToken: 'csrf', idleExpiresAt: now(), absoluteExpiresAt: now() } });
    if (url.pathname === '/api/v1/models') return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: now() } });
    if (url.pathname === '/api/v1/agents' && method === 'GET') return route.fulfill({ json: { items: [detail()] } });
    if (url.pathname === '/api/v1/agents/home' && method === 'GET') return route.fulfill({ json: detail() });
    if (url.pathname === '/api/v1/agents/home' && method === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as { status: 'active' | 'disabled'; expectedVersion: number };
      if (body.expectedVersion !== fake.agent.version) return route.fulfill({ status: 409, json: { detail: 'Version conflict.' } });
      fake.agent = { ...fake.agent, status: body.status, version: fake.agent.version + 1 };
      return route.fulfill({ json: detail() });
    }
    if (url.pathname === '/api/v1/agents/home/revisions' && method === 'POST') {
      if (fake.failNextSave) { fake.failNextSave = false; return route.fulfill({ status: 500, json: { detail: 'Boom.' } }); }
      const body = JSON.parse(request.postData() ?? '{}') as { displayName: string; purpose: string; instructions: string; personaRevisionId: string; expectedVersion: number };
      if (body.expectedVersion !== fake.agent.version) return route.fulfill({ status: 409, json: { detail: 'Version conflict.' } });
      const revision = fake.agent.revisions.length + 1;
      fake.agent = { ...fake.agent, version: fake.agent.version + 1, revisions: [...fake.agent.revisions, { id: `home-r${revision}`, revision, displayName: body.displayName, purpose: body.purpose, instructions: body.instructions, personaRevisionId: body.personaRevisionId, createdAt: now() }] };
      return route.fulfill({ status: 201, json: detail() });
    }
    if (url.pathname === '/api/v1/agents/missing' && method === 'GET') return route.fulfill({ status: 404, json: { detail: 'Not found.' } });
    if (url.pathname === '/api/v1/personas' && method === 'GET') return route.fulfill({ json: { items: [persona] } });
    if (url.pathname === '/api/v1/personas/calm' && method === 'GET') return route.fulfill({ json: { ...persona, revisions: [persona.currentRevision], assignedAgents: [], assignedAgentsTruncated: false } });
    if (url.pathname === '/api/v1/conversations' && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: '' });
    return route.fulfill({ json: { items: [] } });
  });
  return fake;
}

test('edits Basics, saves a new version and finds it under History', async ({ page }) => {
  const fake = await installFake(page);
  await page.goto('/agents/home');
  await expect(page.getByRole('heading', { level: 2, name: 'Home helper' })).toBeVisible();
  await expect(page.getByText('Last changed 20 Nov')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Basics' })).toHaveAttribute('aria-selected', 'true');

  const name = page.getByLabel('Name', { exact: true });
  await expect(name).toHaveValue('Home helper');
  await page.getByLabel('Instructions').fill('Help me run the house. Never book anything without asking.');

  fake.failNextSave = true;
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't save. Your changes are kept." })).toBeVisible();
  await expect(page.getByLabel('Instructions')).toHaveValue('Help me run the house. Never book anything without asking.');

  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Saved. The old version is in History.')).toBeVisible();
  await page.getByRole('button', { name: 'View History' }).click();
  await expect(page).toHaveURL(/\/agents\/home#versions$/);
  await expect(page.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');

  const results = await new AxeBuilder({ page }).include('main').analyze();
  expect(results.violations).toEqual([]);
});

test('turns the assistant off after confirming, then Undo turns it back on', async ({ page }) => {
  await installFake(page);
  await page.goto('/agents/home');
  const toggle = page.getByRole('switch', { name: 'Turned on' });
  await toggle.click();
  await expect(page.getByRole('heading', { name: 'Turn off Home helper?' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Turn off Home helper?' })).toHaveCount(0);
  await expect(toggle).toBeFocused();

  await toggle.click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Home helper is turned off')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Turned off' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Turned on again.')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Turned on' })).toHaveAttribute('aria-checked', 'true');
});

test('keeps the page usable on a phone: tabs scroll, Save stays in view, no sideways scroll', async ({ page }) => {
  await installFake(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/agents/home');
  await expect(page.getByRole('tab', { name: 'History' })).toBeAttached();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByLabel('Name', { exact: true }).fill('House helper');
  await expect(page.getByRole('button', { name: 'Save' })).toBeInViewport();
});

test('shows not found and couldn\'t load states with a way back', async ({ page }) => {
  await installFake(page);
  await page.goto('/agents/missing');
  await expect(page.getByRole('heading', { name: "We can't find this assistant" })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Assistants' }).click();
  await expect(page).toHaveURL(/\/agents$/);

  await page.route('**/api/v1/agents**', async (route) => route.request().method() === 'GET' ? route.fulfill({ status: 503, json: { detail: 'Unavailable' } }) : route.fallback());
  await page.goto('/agents/home');
  await expect(page.getByText('Assistant details are unavailable')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('names the action on 403 without a retry', async ({ page }) => {
  await installFake(page);
  await page.route('**/api/v1/agents**', async (route) => route.request().method() === 'GET' ? route.fulfill({ status: 403, json: { detail: 'Forbidden' } }) : route.fallback());
  await page.goto('/agents/home');
  await expect(page.getByRole('heading', { name: "You can't view or change assistants" })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to Today' })).toBeVisible();
});
