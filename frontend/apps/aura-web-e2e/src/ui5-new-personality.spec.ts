import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** UI5 New personality (/personas/new): one-page form, Try it, Save, the New assistant round trip and Discard. */

type Revision = { id: string; profileId: string; revision: number; displayName: string; description: string; instructions: string; createdAt: string };
type Persona = { id: string; status: 'active' | 'disabled'; version: number; revisions: Revision[] };

interface Fake {
  previews: Array<Record<string, unknown>>;
  creates: Array<Record<string, unknown>>;
  failNextCreate: boolean;
  failNextPreview: boolean;
}

async function installFake(page: Page): Promise<Fake> {
  const now = (): string => new Date().toISOString();
  const fake: Fake = { previews: [], creates: [], failNextCreate: false, failNextPreview: false };
  const personas: Persona[] = [{
    id: '6d4b7f6c-7b25-4866-a1f0-3be2d0b4c7ab', status: 'active', version: 1,
    revisions: [{ id: '0f0a7c3e-1d1b-4a39-9a6e-1c1f7b0a0001', profileId: '6d4b7f6c-7b25-4866-a1f0-3be2d0b4c7ab', revision: 1, displayName: 'Calm and practical', description: 'Short, clear answers.', instructions: 'Be calm and plain-spoken.', createdAt: now() }],
  }];
  const summary = (p: Persona) => ({ id: p.id, status: p.status, version: p.version, currentRevision: p.revisions.at(-1), assignedAgentCount: 0, createdAt: now(), updatedAt: now() });
  const detail = (p: Persona) => ({ ...summary(p), revisions: p.revisions, assignedAgents: [], assignedAgentsTruncated: false });

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === '/api/v1/auth/session') return route.fulfill({ json: { principal: { issuer: 'https://auth.test', subject: 'owner', displayName: 'Owner' }, csrfToken: 'csrf', idleExpiresAt: now(), absoluteExpiresAt: now() } });
    if (url.pathname === '/api/v1/models') return route.fulfill({ json: { models: [
      { id: 'fixture-fast', displayName: 'Fast, shorter replies', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null },
      { id: 'fixture-large', displayName: 'Most capable', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null },
    ], defaultModelId: 'fixture-fast', observedAt: now() } });
    if (url.pathname === '/api/v1/personas' && method === 'GET') return route.fulfill({ json: { items: personas.map(summary) } });
    if (url.pathname === '/api/v1/personas' && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { displayName: string; description: string; instructions: string };
      fake.creates.push(body);
      if (fake.failNextCreate) { fake.failNextCreate = false; return route.fulfill({ status: 503, json: { detail: 'Unavailable' } }); }
      const id = `7e5c8f7d-8c36-4977-b2a1-${String(personas.length).padStart(12, '0')}`;
      const persona: Persona = { id, status: 'active', version: 1, revisions: [{ id: `1a1b7c3e-1d1b-4a39-9a6e-${String(personas.length).padStart(12, '0')}`, profileId: id, revision: 1, displayName: body.displayName, description: body.description, instructions: body.instructions, createdAt: now() }] };
      personas.push(persona);
      return route.fulfill({ status: 201, json: detail(persona) });
    }
    if (url.pathname === '/api/v1/personas/preview' && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      fake.previews.push(body);
      if (fake.failNextPreview) { fake.failNextPreview = false; return route.fulfill({ status: 503, json: { detail: 'Unavailable' } }); }
      return route.fulfill({ json: { modelId: body['modelId'], content: 'Three things left: tell the bank, tell your insurer and book the van.' } });
    }
    const personaMatch = /^\/api\/v1\/personas\/([^/]+)$/.exec(url.pathname);
    if (personaMatch && method === 'GET') {
      const persona = personas.find((p) => p.id === personaMatch[1]);
      return persona ? route.fulfill({ json: detail(persona) }) : route.fulfill({ status: 404, json: { detail: 'Not found' } });
    }
    if (url.pathname === '/api/v1/agents' && method === 'GET') return route.fulfill({ json: { items: [] } });
    if (url.pathname === '/api/v1/tools' && method === 'GET') return route.fulfill({ json: { items: [] } });
    if (url.pathname === '/api/v1/conversations' && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    if (method === 'GET') return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: { detail: 'Not mocked' } });
  });
  return fake;
}

async function fillForm(page: Page): Promise<void> {
  await page.getByLabel('Name', { exact: true }).fill('Warm but brief');
  await page.getByLabel('Description', { exact: true }).fill('Friendly, never more than a few sentences.');
  await page.getByLabel('How it talks', { exact: true }).fill('Be friendly and keep it short: three sentences at most.');
}

test('creates a personality on one page, tries it first, and opens it', async ({ page }) => {
  const fake = await installFake(page);
  await page.goto('/personas/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Assistants' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'New personality' })).toBeVisible();

  await page.getByRole('button', { name: 'Save personality' }).click();
  await expect(page.getByText('Add a name.')).toBeVisible();
  await expect(page.getByText('Say how it should talk.')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();

  await fillForm(page);
  const tryIt = page.locator('[data-persona-try-it]');
  await tryIt.getByLabel('Test message').fill('Can you remind me what I still need to do for the move?');
  await tryIt.getByRole('button', { name: 'Try', exact: true }).click();
  await expect(tryIt.locator('[data-try-it-reply]')).toContainText('Three things left');
  await expect(tryIt.getByText('Sample only. Not saved and not added to your chats.')).toBeVisible();
  expect(fake.previews[0]).toMatchObject({ modelId: 'fixture-fast', draft: { displayName: 'Warm but brief' } });

  await tryIt.getByText('Advanced').click();
  await tryIt.getByLabel('Model for this preview').selectOption('fixture-large');
  fake.failNextPreview = true;
  await tryIt.getByRole('button', { name: 'Try', exact: true }).click();
  await expect(tryIt.getByText("Couldn't write a sample right now. Try again in a moment.")).toBeVisible();
  expect(fake.previews[1]).toMatchObject({ modelId: 'fixture-large' });

  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations).toEqual([]);

  fake.failNextCreate = true;
  await page.getByRole('button', { name: 'Save personality' }).click();
  await expect(page.getByText("Couldn't save")).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Warm but brief');
  await page.getByRole('button', { name: 'Try again' }).click();

  await expect(page).toHaveURL(/\/personas\/7e5c8f7d-8c36-4977-b2a1-\d{12}$/);
  await expect(page.getByRole('status').filter({ hasText: 'Saved Warm but brief.' })).toBeVisible();
  expect(fake.creates.at(-1)).toMatchObject({ displayName: 'Warm but brief', instructions: 'Be friendly and keep it short: three sentences at most.' });
});

test('returns to New assistant with the new personality picked', async ({ page }) => {
  await installFake(page);
  await page.goto('/personas/new?returnTo=%2Fagents%2Fnew');
  await expect(page.getByText("After saving, you'll go back to New assistant with this personality picked.")).toBeVisible();
  await fillForm(page);
  await page.getByRole('button', { name: 'Save personality' }).click();
  await expect(page).toHaveURL(/\/agents\/new(\?|$)/);
});

test('asks before discarding a filled-in personality', async ({ page }) => {
  await installFake(page);
  await page.goto('/personas/new');
  await page.getByLabel('Name', { exact: true }).fill('Warm but brief');
  await page.getByRole('button', { name: 'Cancel' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Discard this new personality?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('"Warm but brief"');
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Warm but brief');

  // Leaving through the sidebar asks too (canDeactivate guard); Keep editing stays on the page.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page).toHaveURL(/\/personas\/new$/);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Warm but brief');

  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(/\/personas$/);
  await expect(page.getByText('Discarded the new personality.')).toBeVisible();
});

test('fits a phone screen without sideways scrolling', async ({ page }) => {
  await installFake(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/personas/new');
  await expect(page.getByRole('heading', { name: 'New personality' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
