import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Assistants › Memory › Saved: the memory manager (MEM-40 to MEM-43, board W3MemoryManager).
 * Where a memory came from, the Pinned filter and section, bulk Pin and Forget, and Edit in place.
 */

const now = '2026-11-20T09:00:00Z';

type SourceType = 'manual' | 'conversation_message' | 'run' | 'system' | 'import';

interface Fixture {
  id: string;
  content: string;
  pinned: boolean;
  version: number;
  sourceType: SourceType;
  conversationId: string | null;
  messageId: string | null;
  revisions: Array<{ content: string; reason: string | null }>;
}

const seed = (): Fixture[] => ([
  { id: 'memory-oat', content: 'Prefers oat milk in coffee', pinned: true, version: 1, sourceType: 'manual', conversationId: null, messageId: null },
  { id: 'memory-book', content: 'Book club meets on the first Thursday', pinned: false, version: 1, sourceType: 'conversation_message', conversationId: 'conversation-book', messageId: 'message-book' },
  { id: 'memory-bike', content: "Cycles to work when it's dry", pinned: false, version: 1, sourceType: 'import', conversationId: null, messageId: null },
  { id: 'memory-plants', content: 'Waters the plants on Sundays', pinned: false, version: 1, sourceType: 'system', conversationId: null, messageId: null },
] satisfies Array<Omit<Fixture, 'revisions'>>).map((item) => ({ ...item, revisions: [{ content: item.content, reason: null }] }));

function revisionsOf(item: Fixture) {
  return item.revisions.map((entry, index) => ({
    id: `${item.id}-r${index + 1}`, memoryId: item.id, revision: index + 1, kind: 'preference', content: entry.content,
    correctionReason: entry.reason, confidence: 0.9, importance: 0.6, halfLifeDays: 90, observedAt: now,
    validFrom: null, validTo: null, createdAt: now,
  }));
}

function source(item: Fixture) {
  return { type: item.sourceType, conversationId: item.conversationId, messageId: item.messageId, runId: null, observedAt: '2026-11-12T09:00:00Z' };
}

function summary(item: Fixture) {
  const revisions = revisionsOf(item);
  return {
    id: item.id, scope: { type: 'user' }, status: 'active', pinned: item.pinned, version: item.version,
    currentRevision: revisions[revisions.length - 1], source: source(item),
    reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: now, updatedAt: now,
  };
}

function detail(item: Fixture) {
  const revisions = revisionsOf(item);
  return {
    ...summary(item), revisions, embeddingGenerations: [], embeddings: [], relations: [],
    provenance: [{
      id: `${item.id}-source`, memoryRevisionId: revisions[0]?.id ?? `${item.id}-r1`, type: item.sourceType, sourceId: item.messageId ?? item.id,
      sourceContentDigest: null, evidence: item.conversationId ? 'Our book club is on the first Thursday of the month.' : null,
      observedAt: '2026-11-12T09:00:00Z', createdAt: '2026-11-12T09:00:00Z',
      conversationId: item.conversationId, messageId: item.messageId, runId: null,
    }],
  };
}

const configuration = {
  version: 1,
  extraction: { modelId: 'qwen3:8b', modelRevision: 'r1', modelDigest: 'sha256:extraction' },
  embedding: { modelId: 'qwen3-embedding:4b', modelRevision: 'r1', modelDigest: 'sha256:embedding' },
  activeGeneration: null, buildingGeneration: null, updatedAt: now,
};

interface Calls {
  readonly list: Array<Record<string, string>>;
  readonly pin: Array<{ id: string; pinned: boolean }>;
  readonly status: Array<{ id: string; status: string }>;
  readonly purge: Array<{ id: string; body: Record<string, unknown> }>;
  readonly correct: Array<{ id: string; body: Record<string, unknown> }>;
}

async function mockApi(page: Page): Promise<Calls> {
  const memories = seed();
  const calls: Calls = { list: [], pin: [], status: [], purge: [], correct: [] };
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://id.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [], defaultModelId: null } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
    if (path.endsWith('/memory-model-configuration')) return route.fulfill({ json: configuration });
    if (path.endsWith('/memory-candidates')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith('/memories') && method === 'GET') {
      const query = Object.fromEntries(url.searchParams);
      calls.list.push(query);
      const pinned = query['pinned'];
      const items = memories.filter((item) => (pinned === 'true' ? item.pinned : pinned === 'false' ? !item.pinned : true));
      return route.fulfill({ json: { items: items.map(summary), nextCursor: null } });
    }
    const match = /\/memories\/([^/]+)(?:\/(pin|status|purge|revisions))?$/.exec(path);
    const item = match ? memories.find((entry) => entry.id === match[1]) : undefined;
    if (!match || !item) return route.fulfill({ status: 404, json: { detail: 'not found' } });
    const action = match[2];
    if (action === 'pin' && method === 'PATCH') {
      const body = request.postDataJSON() as { pinned: boolean };
      calls.pin.push({ id: item.id, pinned: body.pinned });
      item.pinned = body.pinned;
      item.version += 1;
      return route.fulfill({ json: detail(item) });
    }
    if (action === 'status' && method === 'PATCH') {
      const body = request.postDataJSON() as { status: string };
      calls.status.push({ id: item.id, status: body.status });
      item.version += 1;
      return route.fulfill({ json: { ...detail(item), status: body.status } });
    }
    if (action === 'purge' && method === 'POST') {
      calls.purge.push({ id: item.id, body: request.postDataJSON() as Record<string, unknown> });
      memories.splice(memories.indexOf(item), 1);
      return route.fulfill({ json: { memoryId: item.id, auditId: `audit-${item.id}`, purgedAt: now } });
    }
    if (action === 'revisions' && method === 'POST') {
      const body = request.postDataJSON() as { content: string; reason: string };
      calls.correct.push({ id: item.id, body });
      item.revisions.push({ content: body.content, reason: body.reason });
      item.content = body.content;
      item.version += 1;
      return route.fulfill({ json: detail(item) });
    }
    if (!action && method === 'GET') return route.fulfill({ json: detail(item) });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return calls;
}

// Row checkboxes are named 'Select "<text>"' (text shortened to 40 characters; these are all shorter).
const rowCheckbox = (page: Page, text: string) => page.getByRole('checkbox', { name: `Select "${text}"`, exact: true });
// "N selected" is also in a screen-reader live region, so read it from the bar itself.
const bulkBar = (page: Page) => page.getByRole('group', { name: 'Selected memories' });

test.describe('memory manager', () => {
  test('shows sources and the Pinned section, filters, pins and forgets in bulk, and edits in place', async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto('/memory');

    // Pinned memories sit on top; each row says where it came from.
    await expect(page.getByRole('heading', { name: /^Pinned/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Other memories/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Prefers oat milk in coffee' })).toBeVisible();
    const chatSource = page.getByRole('link', { name: /open the chat this memory came from/i });
    await expect(chatSource).toHaveCount(1);
    await expect(chatSource).toHaveAttribute('href', '/conversation/conversation-book?message=message-book');
    await expect(chatSource).toHaveText('From a chat');
    await expect(page.getByText('Added by you').first()).toBeVisible();
    await expect(page.getByText('Imported').first()).toBeVisible();
    await expect(page.getByText('Added by Aura').first()).toBeVisible();

    // The Pinned filter keeps only pinned memories and lives in the URL.
    const pinnedFilter = page.getByRole('button', { name: 'Pinned', exact: true });
    await expect(pinnedFilter).toHaveAttribute('aria-pressed', 'false');
    await pinnedFilter.click();
    await expect(pinnedFilter).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/[?&]pinned=1/);
    await expect.poll(() => calls.list.at(-1)?.['pinned']).toBe('true');
    await expect(page.getByRole('link', { name: 'Prefers oat milk in coffee' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Book club meets on the first Thursday' })).toHaveCount(0);
    await pinnedFilter.click();
    await expect(pinnedFilter).toHaveAttribute('aria-pressed', 'false');
    await expect(page).not.toHaveURL(/pinned=/);
    await expect(page.getByRole('link', { name: 'Book club meets on the first Thursday' })).toBeVisible();

    // Select two memories and pin them together.
    await rowCheckbox(page, 'Book club meets on the first Thursday').check();
    await rowCheckbox(page, "Cycles to work when it's dry").check();
    await expect(bulkBar(page)).toContainText('2 selected');
    const scan = await new AxeBuilder({ page }).include('main').analyze();
    expect(scan.violations).toEqual([]);
    await bulkBar(page).getByRole('button', { name: 'Pin', exact: true }).click();
    // Outcome copy is still being tuned: match the number, not the sentence.
    await expect(page.getByRole('status').filter({ hasText: /Pinned 2\b/ }).first()).toBeVisible();
    expect(calls.pin.map((call) => call.id).sort()).toEqual(['memory-bike', 'memory-book']);
    expect(calls.pin.every((call) => call.pinned)).toBe(true);

    // Forget one memory after the confirm dialog; it is gone from the list.
    await rowCheckbox(page, 'Waters the plants on Sundays').check();
    await expect(bulkBar(page)).toContainText('1 selected');
    await bulkBar(page).getByRole('button', { name: 'Forget…' }).click();
    const forget = page.getByRole('alertdialog', { name: 'Forget 1 memory?' });
    await expect(forget).toBeVisible();
    await expect(forget.getByText("You can't undo this.", { exact: false })).toBeVisible();
    await expect(forget.getByRole('button', { name: 'Turn off instead' })).toBeVisible();
    await forget.getByRole('button', { name: 'Forget 1 memory', exact: true }).click();
    await expect(forget).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Waters the plants on Sundays' })).toHaveCount(0);
    expect(calls.purge).toHaveLength(1);
    expect(calls.purge[0]).toMatchObject({ id: 'memory-plants', body: { confirmation: 'PURGE MEMORY' } });
    expect(calls.status).toHaveLength(0);
    await expect(page.getByRole('status').filter({ hasText: /Forgot 1\b/ }).first()).toBeVisible();

    // Open a memory, edit it in place, and see the edit in History.
    await page.getByRole('link', { name: 'Book club meets on the first Thursday' }).click();
    await expect(page).toHaveURL(/\/memory\/memory-book/);
    const drawer = page.getByRole('dialog', { name: 'Memory' });
    await expect(drawer.getByText('Where it came from', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Open the chat', exact: true }).first()).toHaveAttribute('href', '/conversation/conversation-book?message=message-book');
    await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
    const text = drawer.getByRole('textbox', { name: 'Memory', exact: true });
    await expect(text).toHaveValue('Book club meets on the first Thursday');
    await expect(drawer.getByRole('textbox', { name: /Why is this changing\?/ })).toHaveValue('');
    await text.fill('Book club meets on the first Thursday at 19:30');
    await drawer.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(drawer.getByRole('heading', { name: 'Book club meets on the first Thursday at 19:30', exact: true })).toBeVisible();
    await expect(drawer.getByText(/Edited by you/).first()).toBeVisible();
    expect(calls.correct[0]).toMatchObject({ id: 'memory-book', body: { content: 'Book club meets on the first Thursday at 19:30', reason: 'Edited by you' } });
  });

  test('Escape keeps typed text, cancels an unchanged edit, and Ctrl+Enter saves', async ({ page }) => {
    const calls = await mockApi(page);
    await page.goto('/memory/memory-oat');
    const drawer = page.getByRole('dialog', { name: 'Memory' });
    await expect(drawer.getByRole('heading', { name: 'Prefers oat milk in coffee', exact: true })).toBeVisible();

    await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
    const text = drawer.getByRole('textbox', { name: 'Memory', exact: true });
    await text.fill('Prefers soy milk in coffee');
    await text.press('Escape');
    await expect(text).toHaveValue('Prefers soy milk in coffee');
    await text.fill('Prefers oat milk in coffee');
    await text.press('Escape');
    await expect(text).toHaveCount(0);
    await expect(drawer.getByRole('heading', { name: 'Prefers oat milk in coffee', exact: true })).toBeVisible();
    await expect(drawer).toBeVisible();
    expect(calls.correct).toHaveLength(0);

    await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
    await drawer.getByRole('textbox', { name: 'Memory', exact: true }).fill('Prefers oat milk in coffee, no sugar');
    await drawer.getByRole('textbox', { name: /Why is this changing\?/ }).fill('Stopped taking sugar');
    await drawer.getByRole('textbox', { name: 'Memory', exact: true }).press('Control+Enter');
    await expect(drawer.getByRole('heading', { name: 'Prefers oat milk in coffee, no sugar', exact: true })).toBeVisible();
    expect(calls.correct[0]).toMatchObject({ id: 'memory-oat', body: { content: 'Prefers oat milk in coffee, no sugar', reason: 'Stopped taking sugar' } });
  });

  test('Select all shown fills the bulk bar and Clear empties it', async ({ page }) => {
    await mockApi(page);
    await page.goto('/memory');
    await expect(page.getByRole('link', { name: 'Prefers oat milk in coffee' })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Select all shown' }).check();
    await expect(bulkBar(page)).toContainText('4 selected');
    await expect(rowCheckbox(page, 'Waters the plants on Sundays')).toBeChecked();
    await bulkBar(page).getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(bulkBar(page)).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Select all shown' })).not.toBeChecked();
    await expect(rowCheckbox(page, 'Waters the plants on Sundays')).not.toBeChecked();
  });

  test('fits a 375px phone with two memories selected', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockApi(page);
    await page.goto('/memory');
    await rowCheckbox(page, 'Book club meets on the first Thursday').check();
    await rowCheckbox(page, "Cycles to work when it's dry").check();
    await expect(bulkBar(page)).toContainText('2 selected');
    await expect(bulkBar(page).getByRole('button', { name: 'Forget…' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
