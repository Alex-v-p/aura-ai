import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** UI5 New assistant (/agents/new): one-page form, personality picker, Advanced, discard confirm. */

const now = '2026-11-20T09:00:00Z';
const personaRevision = { id: '6d4b7f6c-0000-4000-8000-000000000001', profileId: 'persona-calm', revision: 1, displayName: 'Calm and practical', description: 'Short, clear, no fuss. Leads with the answer.', instructions: 'Be brief and practical.', createdAt: now };
const persona = { id: 'persona-calm', status: 'active', version: 1, currentRevision: personaRevision, assignedAgentCount: 0, createdAt: now, updatedAt: now };
const offRevision = { ...personaRevision, id: '6d4b7f6c-0000-4000-8000-000000000002', profileId: 'persona-old', displayName: 'Old formal voice' };
const offPersona = { id: 'persona-old', status: 'disabled', version: 1, currentRevision: offRevision, assignedAgentCount: 0, createdAt: now, updatedAt: now };
const tool = (id: string, displayName: string) => ({ id, version: 1, displayName, description: `${displayName} for the assistant.`, classification: 'read', permissionScope: `${id}:read`, confirmation: 'never', timeoutMs: 30000, retryLimit: 0, idempotency: 'read_only', sensitivity: 'private', observableComponent: 'aura.runtime.tool_execution' });

interface Fixture { createBodies: Array<Record<string, unknown>>; failCreate: boolean; }

async function mockApi(page: Page, options: { failCreate?: boolean } = {}): Promise<Fixture> {
  const fixture: Fixture = { createBodies: [], failCreate: !!options.failCreate };
  const agentDetail = (body: Record<string, unknown>) => {
    const revision = { id: 'agent-new-r1', profileId: 'agent-new', revision: 1, displayName: body['displayName'], purpose: body['purpose'], instructions: body['instructions'], personaRevisionId: body['personaRevisionId'], promptBundleRevisionId: 'bundle-1', modelPolicyRevisionId: 'model-1', memoryPolicyRevisionId: 'memory-1', toolPolicyRevisionId: 'tool-1', createdAt: now };
    return { id: 'agent-new', status: 'active', version: 1, currentRevision: revision, revisions: [revision], createdAt: now, updatedAt: now };
  };
  const personas: Array<Record<string, unknown>> = [persona, offPersona];
  const personaDetails: Record<string, Record<string, unknown>> = {
    'persona-calm': { ...persona, revisions: [personaRevision], assignedAgents: [], assignedAgentsTruncated: false },
    'persona-old': { ...offPersona, revisions: [offRevision], assignedAgents: [], assignedAgentsTruncated: false },
  };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model' } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v1/tools') return route.fulfill({ json: { items: [tool('memory.search', 'Memory search'), tool('document.search', 'Document search')] } });
    if (path === '/api/v1/personas' && request.method() === 'GET') return route.fulfill({ json: { items: personas } });
    if (path === '/api/v1/personas' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { displayName: string; description: string; instructions: string };
      const revision = { id: '6d4b7f6c-0000-4000-8000-000000000003', profileId: 'persona-brief', revision: 1, displayName: body.displayName, description: body.description, instructions: body.instructions, createdAt: now };
      const created = { id: 'persona-brief', status: 'active', version: 1, currentRevision: revision, assignedAgentCount: 0, createdAt: now, updatedAt: now };
      personas.push(created);
      personaDetails['persona-brief'] = { ...created, revisions: [revision], assignedAgents: [], assignedAgentsTruncated: false };
      return route.fulfill({ status: 201, json: personaDetails['persona-brief'] });
    }
    const personaId = /^\/api\/v1\/personas\/([^/]+)$/.exec(path)?.[1];
    if (personaId && personaDetails[personaId]) return route.fulfill({ json: personaDetails[personaId] });
    if (path === '/api/v1/agents' && request.method() === 'GET') return route.fulfill({ json: { items: [] } });
    if (path === '/api/v1/agents' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      fixture.createBodies.push(body);
      if (fixture.failCreate) return route.fulfill({ status: 503, json: { detail: 'Temporarily unavailable.' } });
      return route.fulfill({ status: 201, json: agentDetail(body) });
    }
    if (path === '/api/v1/agents/agent-new') return route.fulfill({ json: agentDetail(fixture.createBodies.at(-1) ?? {}) });
    if (path.startsWith('/api/v1/agents/agent-new/tool-policies')) return route.fulfill({ json: { items: [], attachedPolicyRevisionId: '', agentVersion: 1 } });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return fixture;
}

async function fillEssentials(page: Page): Promise<void> {
  await page.getByLabel('Name', { exact: true }).fill('Move-out helper');
  await page.getByLabel("What it's for").fill('Plans the move to the new flat.');
  await page.getByRole('button', { name: /Personality/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitemradio', { name: /Calm and practical/ })).toBeVisible();
  await expect(menu.getByText('Old formal voice')).toHaveCount(0);
  await menu.getByRole('menuitemradio', { name: /Calm and practical/ }).click();
  await page.getByLabel('Instructions').fill('Keep a box list by room. Never send anything without asking me first.');
}

test.describe('UI5 New assistant', () => {
  test('creates an assistant with a personality and a tool, then lands on it', async ({ page }) => {
    const fixture = await mockApi(page);
    await page.goto('/agents/new');
    await expect(page.getByRole('heading', { name: 'New assistant' })).toBeVisible();
    await fillEssentials(page);
    await page.getByText('Advanced: what it can use and remember').click();
    await page.getByRole('switch', { name: 'Search your memory' }).click();
    await page.getByRole('button', { name: 'Create assistant' }).click();
    await expect(page).toHaveURL(/\/agents\/agent-new$/);
    await expect(page.getByText('Move-out helper is ready')).toBeVisible();
    expect(fixture.createBodies).toHaveLength(1);
    expect(fixture.createBodies[0]).toMatchObject({ displayName: 'Move-out helper', personaRevisionId: personaRevision.id, initialToolGrants: [{ toolId: 'memory.search', toolVersion: 1 }] });
    expect(fixture.createBodies[0]['initialMemoryPolicy']).toBeUndefined();
  });

  test('shows inline errors and moves focus to the first problem', async ({ page }) => {
    const fixture = await mockApi(page);
    await page.goto('/agents/new');
    await page.getByRole('button', { name: 'Create assistant' }).click();
    await expect(page.getByText('Give your assistant a name.')).toBeVisible();
    await expect(page.getByText("Say in one sentence what it's for.")).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
    expect(fixture.createBodies).toHaveLength(0);
  });

  test('keeps everything typed when create fails', async ({ page }) => {
    await mockApi(page, { failCreate: true });
    await page.goto('/agents/new');
    await fillEssentials(page);
    await page.getByRole('button', { name: 'Create assistant' }).click();
    await expect(page.getByText("We couldn't create Move-out helper")).toBeVisible();
    await expect(page.getByText('Everything you typed is kept.')).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Move-out helper');
    await expect(page).toHaveURL(/\/agents\/new$/);
  });

  test('asks before discarding and can keep editing', async ({ page }) => {
    await mockApi(page);
    await page.goto('/agents/new');
    await page.getByLabel('Name', { exact: true }).fill('Move-out helper');
    await page.getByRole('button', { name: 'Cancel' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Discard this new assistant?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Move-out helper');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(page).toHaveURL(/\/agents$/);
    await expect(page.getByText('Discarded the new assistant.')).toBeVisible();
  });

  test('keeps the draft through New personality and comes back with it picked', async ({ page }) => {
    await mockApi(page);
    await page.goto('/agents/new');
    await page.getByLabel('Name', { exact: true }).fill('Move-out helper');
    await page.getByRole('button', { name: /Personality/ }).click();
    await page.getByRole('menuitem', { name: /New personality/ }).click();
    await expect(page).toHaveURL(/\/personas\/new\?returnTo=%2Fagents%2Fnew/);
    await page.getByLabel('Name', { exact: true }).fill('Warm but brief');
    await page.getByLabel('Description').fill('Friendly, never more than a few sentences.');
    await page.getByLabel('How it talks').fill('Be friendly and keep it short.');
    const returned = page.waitForURL(/\/agents\/new\?personality=6d4b7f6c-0000-4000-8000-000000000003/);
    await page.getByRole('button', { name: 'Save personality' }).click();
    await returned;
    await expect(page.getByText('Saved Warm but brief and picked it.')).toBeVisible();
    await expect(page).toHaveURL(/\/agents\/new$/);
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Move-out helper');
    await expect(page.getByRole('button', { name: /Personality/ })).toContainText('Warm but brief');
  });

  test('fits a phone screen and has no obvious accessibility problems', async ({ page }) => {
    await mockApi(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/agents/new');
    await expect(page.getByRole('button', { name: 'Create assistant' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
  });
});
