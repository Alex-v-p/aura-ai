import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Global search and command bar (design-summary 6a). Every API call is mocked, the same way
// today.spec.ts does it: one catch-all route that answers the shell, Today and the four search sources.

const NOW = new Date().toISOString();

const session = {
  principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' },
  csrfToken: 'fixture-csrf',
  idleExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  absoluteExpiresAt: new Date(Date.now() + 7_200_000).toISOString(),
};

const conversation = (id: string, title: string) => ({
  id, title, agentProfileId: 'general', agentRevisionId: 'agent-rev-1', modelId: 'fixture-chat', version: 1,
  createdAt: NOW, updatedAt: NOW, archivedAt: null, currentRun: null,
});

const memory = (id: string, content: string) => ({
  id, scope: { type: 'user' }, status: 'active', pinned: false, version: 1,
  currentRevision: {
    id: `${id}-revision`, memoryId: id, revision: 1, kind: 'semantic', content, correctionReason: null, confidence: 0.9,
    importance: 0.5, halfLifeDays: 30, observedAt: NOW, validFrom: null, validTo: null, createdAt: NOW,
  },
  reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: NOW, updatedAt: NOW,
});

const CHATS = [conversation('chat-boil', 'How long to boil an egg'), conversation('chat-weekend', 'Plan the weekend')];
const FILE_HIT = {
  evidenceId: '44444444-4444-4444-8444-444444444444', documentId: 'doc-boiler', displayName: 'boiler-manual.pdf',
  excerpt: 'Bleed the boiler radiators once a year.', locator: { kind: 'section', sectionOrdinal: 1, heading: 'Care' }, score: 0.9,
};
const ARTIFACTS = [
  { id: 'made-boiler', kind: 'generated_text', title: 'Boiler service checklist', mediaType: 'text/plain', contentState: 'active', currentRevision: 1, version: 1, createdAt: NOW, updatedAt: NOW },
  { id: 'made-other', kind: 'generated_text', title: 'Packing list', mediaType: 'text/plain', contentState: 'active', currentRevision: 1, version: 1, createdAt: NOW, updatedAt: NOW },
];
const MEMORIES = [memory('memory-boiler', 'The boiler is serviced every October')];

type Fixture = { filesStatus?: number; searchCalls: Record<string, number> };

async function installFixture(page: Page, overrides: Partial<Fixture> = {}): Promise<Fixture> {
  const fixture: Fixture = { searchCalls: {}, ...overrides };
  const count = (key: string) => { fixture.searchCalls[key] = (fixture.searchCalls[key] ?? 0) + 1; };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const q = (url.searchParams.get('q') ?? '').toLowerCase();

    if (path === '/api/v1/auth/session') return route.fulfill({ json: session });
    if (path === '/api/v1/models') return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: NOW } });
    if (path === '/api/v1/agents' || path === '/api/v1/personas') return route.fulfill({ json: { items: [] } });
    if (path === '/api/v1/approvals/stream' || path === '/api/v1/notifications/stream') {
      // Keep live streams open so the shell doesn't show a reconnecting state.
      await new Promise<void>(() => undefined);
      return route.abort();
    }
    if (path === '/api/v1/notifications') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
    if (path === '/api/v1/conversations') {
      if (q) count('chats');
      const items = q ? CHATS.filter((chat) => chat.title.toLowerCase().includes(q)) : CHATS;
      return route.fulfill({ json: { items, nextCursor: null } });
    }
    if (path === '/api/v1/documents/search' && request.method() === 'POST') {
      count('files');
      if (fixture.filesStatus) return route.fulfill({ status: fixture.filesStatus, json: { detail: 'search unavailable' } });
      const body = (request.postData() ?? '').toLowerCase();
      return route.fulfill({ json: { items: body.includes('boil') ? [FILE_HIT, { ...FILE_HIT, evidenceId: '55555555-5555-4555-8555-555555555555' }] : [], nextCursor: null } });
    }
    if (path === '/api/v1/artifacts' && request.method() === 'GET') return route.fulfill({ json: { items: ARTIFACTS, nextCursor: null } });
    // A memory search with text is POST /memories/search (searchMemories); the plain GET lists without a query.
    if (path === '/api/v1/memories/search' && request.method() === 'POST') {
      count('memories');
      const query = String((request.postDataJSON() as { query?: unknown } | null)?.query ?? '').toLowerCase();
      const items = MEMORIES.filter((entry) => entry.currentRevision.content.toLowerCase().includes(query));
      return route.fulfill({ json: { items, nextCursor: null } });
    }
    if (path === '/api/v1/memories' && request.method() === 'GET') return route.fulfill({ json: { items: MEMORIES, nextCursor: null } });
    if (path.startsWith('/api/v1/integrations/calendar/')) return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    // Every other read loads as empty, so the pages behind the dialog render calmly.
    if (request.method() === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return fixture;
}

const commandDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Search Aura' });
const searchBox = (page: Page): Locator => page.getByRole('combobox', { name: 'Search chats, files and pages' });
const group = (page: Page, name: string): Locator => commandDialog(page).getByRole('group', { name, exact: true });
const activeOption = (page: Page): Locator => commandDialog(page).locator('[role="option"][aria-selected="true"]');

async function openWithShortcut(page: Page): Promise<void> {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await expect(commandDialog(page)).toBeVisible();
  await expect(searchBox(page)).toBeFocused();
}

test.describe('Command bar', () => {
  // Playwright needs a destructured fixtures object here; `page` is the cheapest one every test uses anyway.
  test.beforeEach(async ({ page }, testInfo) => {
    void page;
    test.skip(testInfo.project.name !== 'desktop', 'Keyboard-first flows run once in desktop; the phone test sets its own size.');
  });

  test('opens with Ctrl+K and shows Go to and Actions before anything is typed', async ({ page }) => {
    await installFixture(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await openWithShortcut(page);
    await expect(searchBox(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(group(page, 'Go to')).toBeVisible();
    await expect(group(page, 'Actions')).toBeVisible();
    await expect(group(page, 'Go to').getByRole('option', { name: 'Today' })).toBeVisible();
    await expect(group(page, 'Actions').getByRole('option', { name: 'New chat' })).toBeVisible();
    // The search box points at the highlighted option; focus never leaves the box.
    const activeId = await activeOption(page).getAttribute('id');
    await expect(searchBox(page)).toHaveAttribute('aria-activedescendant', activeId ?? 'missing');
  });

  test('filters Go to while typing and opens the option picked with the arrow keys', async ({ page }) => {
    await installFixture(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await openWithShortcut(page);

    await searchBox(page).fill('remind');
    await expect(group(page, 'Go to').getByRole('option')).toHaveText(['Reminders']);
    await expect(group(page, 'Actions').getByRole('option', { name: 'New reminder' })).toBeVisible();
    await expect(activeOption(page)).toContainText('Reminders');

    await searchBox(page).press('ArrowDown');
    await expect(activeOption(page)).toContainText('New reminder');
    await searchBox(page).press('Enter');

    await expect(commandDialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/reminders(\?|$)/);
  });

  test('wraps the arrow keys and jumps with Home and End', async ({ page }) => {
    await installFixture(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await openWithShortcut(page);

    const options = commandDialog(page).getByRole('option');
    const firstName = (await options.first().innerText()).trim();
    const lastName = (await options.last().innerText()).trim();
    await searchBox(page).press('ArrowUp');
    await expect(activeOption(page)).toContainText(lastName);
    await searchBox(page).press('ArrowDown');
    await expect(activeOption(page)).toContainText(firstName);
    await searchBox(page).press('End');
    await expect(activeOption(page)).toContainText(lastName);
    await searchBox(page).press('Home');
    await expect(activeOption(page)).toContainText(firstName);
  });

  test('shows search results grouped by source, each file once, and opens a chat', async ({ page }) => {
    const fixture = await installFixture(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await openWithShortcut(page);

    await searchBox(page).pressSequentially('boil');
    await expect(group(page, 'Chats').getByRole('option')).toHaveText([/How long to boil an egg/]);
    // Two passages from the same file show as one result.
    await expect(group(page, 'Files').getByRole('option')).toHaveCount(1);
    await expect(group(page, 'Files').getByRole('option')).toContainText('boiler-manual.pdf');
    await expect(group(page, 'Made by Aura').getByRole('option')).toHaveText([/Boiler service checklist/]);
    await expect(group(page, 'Memories').getByRole('option')).toHaveText([/The boiler is serviced every October/]);
    expect(fixture.searchCalls['memories']).toBe(1);
    await expect(commandDialog(page).getByText('Packing list')).toHaveCount(0);
    await expect(commandDialog(page).locator('[aria-live="polite"]')).toHaveText(/^\d+ results?\./);
    // Typing four letters inside the debounce window searches once, not once per key.
    expect(fixture.searchCalls['chats']).toBe(1);

    await group(page, 'Chats').getByRole('option', { name: /How long to boil an egg/ }).click();
    await expect(commandDialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/conversation\/chat-boil$/);
  });

  test('keeps other results when one source fails and retries only that source', async ({ page }) => {
    const fixture = await installFixture(page, { filesStatus: 503 });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await openWithShortcut(page);

    await searchBox(page).fill('boil');
    const files = group(page, 'Files');
    await expect(files.getByRole('option')).toContainText('Try again');
    await expect(group(page, 'Chats').getByRole('option')).toHaveText([/How long to boil an egg/]);

    const filesBefore = fixture.searchCalls['files'] ?? 0;
    const chatsBefore = fixture.searchCalls['chats'] ?? 0;
    await files.getByRole('option').click();
    await expect.poll(() => fixture.searchCalls['files'] ?? 0).toBe(filesBefore + 1);
    expect(fixture.searchCalls['chats'] ?? 0).toBe(chatsBefore);
    await expect(commandDialog(page)).toBeVisible();
  });

  test('says so plainly when nothing matches', async ({ page }) => {
    await installFixture(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await openWithShortcut(page);

    await searchBox(page).fill('zzqx');
    await expect(commandDialog(page).getByRole('heading', { name: 'No results for “zzqx”' })).toBeVisible();
    await expect(commandDialog(page).getByRole('option')).toHaveCount(0);
    await expect(searchBox(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('closes with Escape and gives focus back to what opened it', async ({ page }) => {
    await installFixture(page);
    await page.goto('/today');
    const sidebarSearch = page.locator('button.search-button');
    await expect(sidebarSearch).toBeVisible();

    await sidebarSearch.focus();
    await openWithShortcut(page);
    await page.keyboard.press('Escape');
    await expect(commandDialog(page)).toBeHidden();
    await expect(sidebarSearch).toBeFocused();
  });

  test('opens from the sidebar Search button and passes an accessibility check', async ({ page }) => {
    await installFixture(page);
    await page.goto('/today');
    const sidebarSearch = page.locator('button.search-button');
    await expect(sidebarSearch).toBeVisible();
    await expect(sidebarSearch).toHaveAccessibleName('Search');
    await expect(sidebarSearch).toHaveAttribute('aria-haspopup', 'dialog');

    await sidebarSearch.click();
    await expect(commandDialog(page)).toBeVisible();
    await expect(searchBox(page)).toBeFocused();
    await searchBox(page).fill('boil');
    await expect(group(page, 'Chats')).toBeVisible();
    await expect(group(page, 'Memories')).toBeVisible();

    const results = await new AxeBuilder({ page }).include('aura-command-bar').analyze();
    expect(results.violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(commandDialog(page)).toBeHidden();
    await expect(sidebarSearch).toBeFocused();
  });

  test('fills the screen on a 375px phone and still opens results', async ({ page }) => {
    await installFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/today');

    const topBarSearch = page.locator('button.search-icon-button');
    await expect(topBarSearch).toBeVisible();
    await topBarSearch.click();
    const dialog = commandDialog(page);
    await expect(dialog).toBeVisible();
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox();
        return Boolean(box && box.x <= 1 && box.width >= 374);
      })
      .toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    await searchBox(page).fill('boil');
    const chat = group(page, 'Chats').getByRole('option', { name: /How long to boil an egg/ });
    await expect(chat).toBeVisible();
    // Options stay big enough to tap.
    expect((await chat.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const results = await new AxeBuilder({ page }).include('aura-command-bar').analyze();
    expect(results.violations).toEqual([]);

    await chat.click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/conversation\/chat-boil$/);
  });
});
