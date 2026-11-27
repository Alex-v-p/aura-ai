import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** UI5 Memory › Options (/memory/settings): MEM-24, MEM-25, MEM-26, MEM-27. */

const model = (id: string, capability: 'structured_output' | 'embedding', extra: Record<string, unknown> = {}) => ({
  id, displayName: id, provider: 'ollama', modelRevision: `${id}-r1`, modelDigest: `sha256:${id}`, capabilities: [capability],
  dimension: capability === 'embedding' ? 2560 : null, available: true, disabledReason: null, ...extra,
});
const inventory = {
  observedAt: '2026-11-26T10:40:00Z',
  models: [model('qwen3:8b', 'structured_output'), model('llama3.1:8b', 'structured_output'), model('qwen3-embedding:4b', 'embedding'), model('nomic-embed-text', 'embedding', { dimension: 768 }), model('phi3:mini', 'structured_output', { disabledReason: 'No structured output' })],
};
const selection = (id: string) => ({ modelId: id, modelRevision: `${id}-r1`, modelDigest: `sha256:${id}` });
const configuration = (version: number, embedding = 'qwen3-embedding:4b') => ({
  version, extraction: selection('qwen3:8b'), embedding: selection(embedding), activeGeneration: null, buildingGeneration: null, updatedAt: '2026-11-26T10:00:00Z',
});
const generation = { id: 'generation-2', generation: 2, model: selection('nomic-embed-text'), dimension: 768, status: 'building', createdAt: '2026-11-26T10:42:00Z', activatedAt: null };
const idle = { phase: 'idle', activeGeneration: null, replacementGeneration: null, processedRevisionCount: 0, totalRevisionCount: 0, startedAt: null, updatedAt: null, completedAt: null, retryable: false };

interface Fake { configuration: ReturnType<typeof configuration> | null; reindex: Record<string, unknown>; inventory: typeof inventory; saves: unknown[]; resumes: unknown[] }

async function installFake(page: Page, fake: Fake): Promise<void> {
  const now = new Date().toISOString();
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/api/v1/auth/session') return route.fulfill({ json: { principal: { issuer: 'https://auth.test', subject: 'owner', displayName: 'Owner' }, csrfToken: 'csrf', idleExpiresAt: '2099-01-01T00:00:00Z', absoluteExpiresAt: '2099-01-02T00:00:00Z' } });
    if (path === '/api/v1/models') return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: now } });
    if (path === '/api/v1/conversations') return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v1/agents') return route.fulfill({ json: { items: [] } });
    if (path === '/api/v1/memory-candidates') return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v1/memory-model-inventory') return route.fulfill({ json: fake.inventory });
    if (path === '/api/v1/memory-model-configuration') {
      if (request.method() === 'GET') return fake.configuration ? route.fulfill({ json: fake.configuration }) : route.fulfill({ status: 404, json: { detail: 'Memory model configuration has not been created.' } });
      const body = request.postDataJSON() as { extractionModelId: string; embeddingModelId: string; expectedVersion: number };
      fake.saves.push(body);
      const changed = fake.configuration && body.embeddingModelId !== fake.configuration.embedding.modelId;
      fake.configuration = configuration(body.expectedVersion + (fake.configuration ? 1 : 0), body.embeddingModelId);
      if (changed) fake.reindex = { ...idle, phase: 'running', processedRevisionCount: 16, totalRevisionCount: 40, startedAt: '2026-11-26T10:42:00Z', replacementGeneration: generation, activeGeneration: { ...generation, id: 'generation-1', generation: 1, model: selection('qwen3-embedding:4b'), status: 'active' } };
      return route.fulfill({ json: fake.configuration });
    }
    if (path === '/api/v1/memory-reindex/resume') {
      fake.resumes.push(request.postDataJSON());
      fake.reindex = { ...fake.reindex, phase: 'running', retryable: false };
      return route.fulfill({ json: fake.reindex });
    }
    if (path === '/api/v1/memory-reindex') return route.fulfill({ json: fake.reindex });
    if (path.endsWith('/events')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: '' });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
}

test('first-time setup turns memory on with the recommended models', async ({ page }) => {
  const fake: Fake = { configuration: null, reindex: idle, inventory, saves: [], resumes: [] };
  await installFake(page, fake);
  await page.goto('/memory/settings');

  await expect(page.getByRole('heading', { name: 'Assistants', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Options' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Turn on memory' })).toBeVisible();
  await expect(page.getByText('Aura will use the recommended models')).toBeVisible();
  const save = page.getByRole('button', { name: 'Save and turn on' });
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: /I understand Aura will read my future finished chats/ }).check();
  await save.click();

  await expect.poll(() => fake.saves).toEqual([{ extractionModelId: 'qwen3:8b', embeddingModelId: 'qwen3-embedding:4b', expectedVersion: 1 }]);
  await expect(page.getByText('Memory is on.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Memory from chats' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Let Aura remember things from chats' })).toBeDisabled();
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze()).violations).toEqual([]);
});

test('asks to install models first when none are installed', async ({ page }) => {
  const fake: Fake = { configuration: null, reindex: idle, inventory: { observedAt: inventory.observedAt, models: [] }, saves: [], resumes: [] };
  await installFake(page, fake);
  await page.goto('/memory/settings');
  await expect(page.getByRole('heading', { name: 'Install a model first' })).toBeVisible();
  await page.getByText('Show the install commands').click();
  await expect(page.getByText('ollama pull qwen3:8b')).toBeVisible();
  fake.inventory = inventory;
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByRole('heading', { name: 'Turn on memory' })).toBeVisible();
});

test('changing the search model warns, saves and shows the rebuild progress; a stopped rebuild resumes', async ({ page }) => {
  const fake: Fake = { configuration: configuration(3), reindex: idle, inventory, saves: [], resumes: [] };
  await installFake(page, fake);
  await page.goto('/memory/settings');

  await expect(page.getByText('Up to date')).toBeVisible();
  await page.getByText('Advanced: models').click();
  await expect(page.getByText('Not compatible')).toBeVisible();
  await page.getByLabel('Model for memory search').selectOption('nomic-embed-text');
  await expect(page.getByText('Changing the search model rebuilds memory search')).toBeVisible();
  await page.getByRole('button', { name: 'Save models' }).click();
  await expect.poll(() => fake.saves).toEqual([{ extractionModelId: 'qwen3:8b', embeddingModelId: 'nomic-embed-text', expectedVersion: 3 }]);
  await expect(page.getByText('Saved. Memory search is updating.')).toBeVisible();
  await expect(page.getByText('16 of 40')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Memory search update progress' })).toHaveAttribute('aria-valuenow', '16');

  fake.reindex = { ...fake.reindex, phase: 'failed', retryable: true };
  await page.reload();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => fake.resumes).toEqual([{ generationId: 'generation-2' }]);
  await expect(page.getByText('Updating', { exact: true })).toBeVisible();
});

test('works at phone width without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await installFake(page, { configuration: configuration(1), reindex: idle, inventory, saves: [], resumes: [] });
  await page.goto('/memory/settings');
  await expect(page.getByRole('heading', { name: 'Memory search' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
