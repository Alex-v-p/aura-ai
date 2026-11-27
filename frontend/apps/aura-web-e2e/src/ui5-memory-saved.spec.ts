import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** Assistants › Memory › Saved: list, search, Status menu, More filters, row menu, states (MEM-01/02/03/04/10/30). */

const now = new Date().toISOString();
const revision = (id: string, content: string) => ({ id: `${id}-r1`, memoryId: id, revision: 1, kind: 'preference', content, correctionReason: null, confidence: 0.9, importance: 0.6, halfLifeDays: 90, observedAt: now, validFrom: null, validTo: null, createdAt: now });
const memory = (id: string, content: string, extra: Record<string, unknown> = {}) => ({
  id, scope: { type: 'user' }, status: 'active', pinned: false, version: 1, currentRevision: revision(id, content),
  reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: now, updatedAt: now, ...extra,
});
const detail = (item: ReturnType<typeof memory>) => ({ ...item, revisions: [item.currentRevision], provenance: [], embeddingGenerations: [], embeddings: [], relations: [] });

const trains = memory('memory-trains', 'Prefers trains over short flights when travelling in Europe', { pinned: true });
const rental = memory('memory-rental', 'Rental contract ends 31 August 2027; the notice period is 3 months', { scope: { type: 'agent', agentProfileId: 'agent-home' } });
const bike = memory('memory-bike', 'Budget for a new bike is about 2,500', { status: 'disabled' });

const homeAgent = {
  id: 'agent-home', status: 'active', version: 1, createdAt: now, updatedAt: now,
  currentRevision: { id: 'agent-home-r1', profileId: 'agent-home', revision: 1, displayName: 'Home helper', purpose: 'Keeps track of the house.', description: '', instructions: 'Be practical.', personaRevisionId: null, promptBundleRevisionId: 'bundle-1', modelPolicyRevisionId: 'model-1', memoryPolicyRevisionId: 'memory-1', toolPolicyRevisionId: 'tool-1', createdAt: now },
};

const configuration = {
  version: 1,
  extraction: { modelId: 'qwen3:8b', modelRevision: 'r1', modelDigest: 'sha256:extraction' },
  embedding: { modelId: 'qwen3-embedding:4b', modelRevision: 'r1', modelDigest: 'sha256:embedding' },
  activeGeneration: null, buildingGeneration: null, updatedAt: now,
};

interface MemoryFixture {
  readonly list?: (url: URL, body: Record<string, unknown> | null) => { status?: number; json: unknown };
  readonly configured?: boolean;
  readonly onPin?: (body: Record<string, unknown>) => void;
  /** POST /memories (Add memory): return a response, or 'abort' to drop the connection. */
  readonly create?: (body: Record<string, unknown>) => { status?: number; json: unknown } | 'abort';
}

async function mockApi(page: Page, fixture: MemoryFixture = {}): Promise<{ listCalls: Array<Record<string, unknown>> }> {
  const listCalls: Array<Record<string, unknown>> = [];
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://id.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [], defaultModelId: null } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith('/agents')) return route.fulfill({ json: { items: [homeAgent] } });
    if (path.endsWith('/agents/agent-home')) return route.fulfill({ json: { ...homeAgent, revisions: [homeAgent.currentRevision] } });
    if (path.endsWith('/memory-model-configuration')) return fixture.configured === false ? route.fulfill({ status: 404, json: { detail: 'not configured' } }) : route.fulfill({ json: configuration });
    if (path.endsWith('/memory-candidates')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith('/memories') && request.method() === 'POST') {
      const result = fixture.create?.(request.postDataJSON() as Record<string, unknown>) ?? { status: 404, json: { detail: 'not mocked' } };
      return result === 'abort' ? route.abort('connectionreset') : route.fulfill({ status: result.status ?? 201, json: result.json });
    }
    if (path.endsWith('/memories') || path.endsWith('/memories/search')) {
      const body = request.method() === 'POST' ? (request.postDataJSON() as Record<string, unknown>) : null;
      listCalls.push(body ?? Object.fromEntries(url.searchParams));
      const result = fixture.list?.(url, body) ?? { json: { items: [trains, rental], nextCursor: null } };
      return route.fulfill({ status: result.status ?? 200, json: result.json });
    }
    if (path.endsWith('/memories/memory-trains/pin')) {
      const body = request.postDataJSON() as Record<string, unknown>;
      fixture.onPin?.(body);
      return route.fulfill({ json: detail({ ...trains, pinned: Boolean(body['pinned']), version: 2 }) });
    }
    const id = path.split('/memories/')[1];
    const found = [trains, rental, bike].find((item) => item.id === id);
    if (found) return route.fulfill({ json: detail(found) });
    return route.fulfill({ status: 404, json: { detail: 'not mocked' } });
  });
  return { listCalls };
}

test.describe('memory saved list', () => {
  test('opens on Active with rows, pills and the hub frame', async ({ page }) => {
    const { listCalls } = await mockApi(page);
    await page.goto('/memory');
    await expect(page.getByRole('heading', { level: 1, name: 'Assistants' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Memory' }).getByRole('link', { name: 'Saved' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Prefers trains over short flights when travelling in Europe' })).toBeVisible();
    await expect(page.getByText('Pinned', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Home helper' })).toHaveAttribute('href', '/agents/agent-home/memory');
    await expect(page.getByRole('button', { name: 'Status: Active' })).toBeVisible();
    await expect(page.getByText('2 memories')).toBeVisible();
    expect(listCalls[0]?.['status']).toBe('active');
    const scan = await new AxeBuilder({ page }).include('main').analyze();
    expect(scan.violations).toEqual([]);
  });

  test('searches after typing stops and keeps the search in the URL', async ({ page }) => {
    const { listCalls } = await mockApi(page, { list: (_url, body) => ({ json: { items: body?.['query'] === 'train' ? [trains] : [trains, rental], nextCursor: null } }) });
    await page.goto('/memory');
    await page.getByRole('searchbox', { name: 'Search memory' }).fill('train');
    await expect(page.getByText('1 memory matches "train"')).toBeVisible();
    await expect(page).toHaveURL(/q=train/);
    expect(listCalls.some((call) => call['query'] === 'train')).toBe(true);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByText('2 memories')).toBeVisible();
  });

  test('switches status and shows the filtered empty state', async ({ page }) => {
    await mockApi(page, { list: (url) => ({ json: { items: url.searchParams.get('status') === 'archived' ? [] : url.searchParams.get('status') === 'disabled' ? [bike] : [trains, rental], nextCursor: null } }) });
    await page.goto('/memory');
    await page.getByRole('button', { name: 'Status: Active' }).click();
    await page.getByRole('menuitem', { name: 'Turned off' }).click();
    await expect(page.getByText('Budget for a new bike is about 2,500')).toBeVisible();
    await expect(page).toHaveURL(/status=disabled/);
    await page.getByRole('button', { name: 'Status: Turned off' }).click();
    await page.getByRole('menuitem', { name: 'Archived' }).click();
    await expect(page.getByRole('heading', { name: 'No memories match these filters' })).toBeVisible();
  });

  test('More filters shows a count and folds with Escape', async ({ page }) => {
    const { listCalls } = await mockApi(page);
    await page.goto('/memory');
    const toggle = page.getByRole('button', { name: /More filters/ });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.getByLabel('Where it came from').selectOption({ label: 'Chat' });
    await expect.poll(() => listCalls.at(-1)?.['provenanceType']).toBe('conversation_message');
    await expect(page.getByText('1 filter on')).toBeVisible();
    await page.getByLabel('Where it came from').press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await expect(page.getByText('From chats')).toBeVisible();
  });

  test('row menu pins with Undo and opens the detail with an action', async ({ page }) => {
    const pins: boolean[] = [];
    await mockApi(page, { onPin: (body) => pins.push(Boolean(body['pinned'])) });
    await page.goto('/memory');
    await page.getByRole('button', { name: 'More actions for "Prefers trains over short flights when…"' }).click();
    await page.getByRole('menuitem', { name: 'Unpin' }).click();
    await expect(page.getByText(/Unpinned "Prefers trains/)).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => pins).toEqual([false, true]);

    await page.getByRole('button', { name: /More actions for "Rental contract/ }).click();
    await page.getByRole('menuitem', { name: 'Correct…' }).click();
    await expect(page).toHaveURL(/\/memory\/memory-rental\?.*scopeType=agent/);
    // The action is handed to the detail once and then dropped from the URL.
    await expect(page).not.toHaveURL(/action=/);
    const drawer = page.getByRole('dialog', { name: 'Memory' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close' }).first().click();
    await expect(page).toHaveURL(/\/memory$/);
  });

  test('closing a memory keeps the search and status in the URL', async ({ page }) => {
    await mockApi(page, { list: () => ({ json: { items: [bike], nextCursor: null } }) });
    await page.goto('/memory?q=bike&status=disabled');
    await expect(page.getByRole('button', { name: 'Status: Turned off' })).toBeVisible();
    await page.getByRole('link', { name: 'Budget for a new bike is about 2,500' }).click();
    await expect(page).toHaveURL(/\/memory\/memory-bike\?.*q=bike.*status=disabled/);
    await page.getByRole('dialog', { name: 'Memory' }).getByRole('button', { name: 'Close' }).first().click();
    await expect(page).toHaveURL(/\/memory\?q=bike&status=disabled$/);
    await expect(page.getByRole('searchbox', { name: 'Search memory' })).toHaveValue('bike');
  });

  test('fits a 375px phone without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockApi(page, { list: () => ({ json: { items: [trains, rental, memory('memory-long', 'A very long memory '.repeat(30))], nextCursor: 'next' } }) });
    await page.goto('/memory');
    await expect(page.getByRole('link', { name: 'Prefers trains over short flights when travelling in Europe' })).toBeVisible();
    await page.getByRole('button', { name: /More filters/ }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('adds a memory for one assistant, saving again after an unconfirmed save', async ({ page }) => {
    let attempts = 0;
    const created = memory('memory-new', 'Waters the garden on Sundays', { scope: { type: 'agent', agentProfileId: 'agent-home' } });
    const bodies: Array<Record<string, unknown>> = [];
    await mockApi(page, { create: (body) => { attempts += 1; bodies.push(body); return attempts === 1 ? 'abort' : { status: 201, json: detail(created) }; } });
    await page.goto('/memory');
    await page.getByRole('button', { name: 'Add memory' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add memory' });
    await dialog.getByLabel('What should Aura remember?').fill('Waters the garden on Sundays');
    await dialog.getByText('Only one assistant').click();
    await dialog.getByLabel('Assistant').selectOption({ label: 'Home helper' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText("We're not sure this was saved")).toBeVisible();
    await expect(dialog.getByLabel('What should Aura remember?')).toHaveValue('Waters the garden on Sundays');
    await dialog.getByRole('button', { name: 'Save again' }).click();
    await expect(page).toHaveURL(/\/memory\/memory-new\?.*scopeType=agent.*agentProfileId=agent-home/);
    expect(bodies.at(-1)).toMatchObject({ content: 'Waters the garden on Sundays', scope: { type: 'agent', agentProfileId: 'agent-home' } });
  });

  test('first use shows the setup banner and the empty list', async ({ page }) => {
    await mockApi(page, { configured: false, list: () => ({ json: { items: [], nextCursor: null } }) });
    await page.goto('/memory');
    await expect(page.getByRole('heading', { name: 'Let Aura remember what matters' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Turn on memory' })).toHaveAttribute('href', '/memory/settings');
    await expect(page.getByRole('heading', { name: "Aura hasn't saved anything yet" })).toBeVisible();
  });

  test('a failed load keeps the search and offers Try again', async ({ page }) => {
    let fail = true;
    await mockApi(page, { list: () => (fail ? { status: 500, json: { detail: 'boom' } } : { json: { items: [trains], nextCursor: null } }) });
    await page.goto('/memory');
    await expect(page.getByRole('heading', { name: "We couldn't load your memories" })).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Prefers trains over short flights when travelling in Europe')).toBeVisible();
  });

  test('an ended session shows Sign in again', async ({ page }) => {
    await mockApi(page, { list: () => ({ status: 401, json: { detail: 'expired' } }) });
    await page.goto('/memory');
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', /^\/api\/v1\/auth\/login\?return_to=/);
    await expect(page.getByRole('button', { name: 'Add memory' })).toHaveCount(0);
  });
});
