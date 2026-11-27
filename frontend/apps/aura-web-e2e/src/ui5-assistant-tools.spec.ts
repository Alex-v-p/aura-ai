import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

type Grant = { toolId: string; toolVersion: number };
type Policy = { id: string; agentProfileId: string; revision: number; grants: Grant[]; maxCallsPerRun: number; timeoutMs: number; retryLimit: number; createdAt: string };

const AGENT_ID = 'agent-helper';
const MEMORY: Grant = { toolId: 'memory.search', toolVersion: 1 };

const tool = (id: string, displayName: string, description: string): Record<string, unknown> => ({
  id, version: 1, displayName, description, classification: 'read', permissionScope: `${id.split('.')[0]}:read`, confirmation: 'never',
  timeoutMs: 30000, retryLimit: 0, idempotency: 'read_only', sensitivity: 'private', observableComponent: 'aura.runtime.tool_execution',
});

interface FakeOptions { failNextSave?: boolean; forbidSave?: boolean; versions?: number }

async function installToolsFake(page: Page, options: FakeOptions = {}): Promise<{ saves: () => number }> {
  const now = (): string => new Date().toISOString();
  const count = options.versions ?? 2;
  const policies: Policy[] = Array.from({ length: count }, (_, i) => ({
    id: `tp-${i + 1}`, agentProfileId: AGENT_ID, revision: i + 1, grants: i === count - 1 ? [MEMORY] : [], maxCallsPerRun: 1, timeoutMs: 30000, retryLimit: 0,
    createdAt: new Date(Date.UTC(2026, 9, 1 + (i % 28))).toISOString(),
  }));
  let attached = policies.at(-1)?.id ?? '';
  let agentVersion = 3;
  let failNextSave = options.failNextSave ?? false;
  let saves = 0;
  const revision = { id: 'agent-helper-r1', profileId: AGENT_ID, revision: 1, displayName: 'Home helper', purpose: 'Keeps track of the house.', description: '', instructions: 'Help with the house.', personaRevisionId: null, promptBundleRevisionId: 'pb-1', modelPolicyRevisionId: 'mp-1', memoryPolicyRevisionId: 'mem-1', toolPolicyRevisionId: attached, createdAt: now() };
  const profile = (): Record<string, unknown> => ({ id: AGENT_ID, status: 'active', version: agentVersion, currentRevision: revision, createdAt: now(), updatedAt: now(), revisions: [revision] });

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === '/api/v1/auth/session') return route.fulfill({ json: { principal: { issuer: 'https://id.test', subject: 'owner', displayName: 'Owner' }, csrfToken: 'csrf', idleExpiresAt: now(), absoluteExpiresAt: now() } });
    if (url.pathname === '/api/v1/models') return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: now() } });
    if (url.pathname === '/api/v1/tools' && method === 'GET') return route.fulfill({ json: { items: [tool('memory.search', 'Memory search', 'Search authorized memory.'), tool('document.search', 'Document search', 'Search ready private documents.')] } });
    if (url.pathname === '/api/v1/agents' && method === 'GET') return route.fulfill({ json: { items: [profile()] } });
    if (url.pathname === `/api/v1/agents/${AGENT_ID}` && method === 'GET') return route.fulfill({ json: profile() });
    if (url.pathname === '/api/v1/personas' && method === 'GET') return route.fulfill({ json: { items: [] } });
    if (url.pathname === `/api/v1/agents/${AGENT_ID}/tool-policies` && method === 'GET') return route.fulfill({ json: { items: policies, attachedPolicyRevisionId: attached, agentVersion } });
    if (url.pathname === `/api/v1/agents/${AGENT_ID}/tool-policies` && method === 'POST') {
      if (options.forbidSave) return route.fulfill({ status: 403, json: { detail: 'Forbidden' } });
      if (failNextSave) { failNextSave = false; return route.fulfill({ status: 500, json: { detail: 'Temporary failure' } }); }
      const body = JSON.parse(request.postData() ?? '{}') as { grants?: Grant[] };
      const created: Policy = { id: `tp-${policies.length + 1}`, agentProfileId: AGENT_ID, revision: policies.length + 1, grants: body.grants ?? [], maxCallsPerRun: 1, timeoutMs: 30000, retryLimit: 0, createdAt: now() };
      policies.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    const attach = url.pathname.match(new RegExp(`^/api/v1/agents/${AGENT_ID}/tool-policies/([^/]+)/attach$`));
    if (attach && method === 'POST') {
      attached = decodeURIComponent(attach[1]);
      agentVersion += 1;
      saves += 1;
      return route.fulfill({ status: 201, json: profile() });
    }
    if (url.pathname === '/api/v1/conversations' && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: '' });
    if (method === 'GET') return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: { detail: 'Not in this fixture' } });
  });
  return { saves: () => saves };
}

test('turns on file search, saves a new version and shows it under Earlier versions', async ({ page }) => {
  const fake = await installToolsFake(page);
  await page.goto(`/agents/${AGENT_ID}/tools`);

  await expect(page.getByRole('heading', { level: 1, name: 'Assistants' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Home helper' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What it can use' })).toBeVisible();
  const memory = page.getByRole('switch', { name: 'Search your memory' });
  const files = page.getByRole('switch', { name: 'Search your files' });
  await expect(memory).toHaveAttribute('aria-checked', 'true');
  await expect(files).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('Private by design')).toBeVisible();
  await expect(page.getByText('memory.search')).toHaveCount(0);

  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await files.focus();
  await page.keyboard.press('Space');
  await expect(files).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText("You have changes that aren't saved yet.")).toBeVisible();
  await save.click();

  await expect(page.getByText('Saved. Home helper can search your memory and files.')).toBeVisible();
  await expect.poll(fake.saves).toBe(1);
  const versions = page.getByRole('region', { name: 'Earlier versions' });
  await expect(versions.getByText('Version 3')).toBeVisible();
  await expect(versions.getByText('Current')).toBeVisible();
  await expect(versions.getByText(/Memory and files/)).toBeVisible();

  await page.getByText('Advanced', { exact: true }).click();
  await expect(page.getByText('30 seconds per search')).toBeVisible();

  const results = await new AxeBuilder({ page }).include('main').analyze();
  expect(results.violations).toEqual([]);
});

test('keeps the choices when saving fails and recovers after Refresh', async ({ page }) => {
  await installToolsFake(page, { failNextSave: true });
  await page.goto(`/agents/${AGENT_ID}/tools`);
  const files = page.getByRole('switch', { name: 'Search your files' });
  await files.click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText("Couldn't save. Refresh and try again; your choices are kept.")).toBeVisible();
  await expect(files).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(files).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved. Home helper can search your memory and files.')).toBeVisible();
});

test('turns read-only when the owner check refuses a save', async ({ page }) => {
  await installToolsFake(page, { forbidSave: true });
  await page.goto(`/agents/${AGENT_ID}/tools`);
  await page.getByRole('switch', { name: 'Search your files' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Only the owner can change what assistants can use.')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Search your memory' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
});

test('pages earlier versions 50 at a time and expands a row on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await installToolsFake(page, { versions: 63 });
  await page.goto(`/agents/${AGENT_ID}/tools`);
  const versions = page.getByRole('region', { name: 'Earlier versions' });
  await expect(versions.getByRole('listitem')).toHaveCount(50);
  await expect(versions.getByText('Showing 50 of 63 versions')).toBeVisible();
  await versions.getByRole('button', { name: 'Load more' }).click();
  await expect(versions.getByRole('listitem')).toHaveCount(63);
  await versions.getByText('Version 62').click();
  await expect(versions.getByText('Search your files').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
