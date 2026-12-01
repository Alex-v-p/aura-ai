import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

/**
 * Library › Files › collections, the main flow as a non-technical user would walk it (FILE-13..19):
 * create a collection, add two files with the picker, see the filter and its count, remove one,
 * rename it, ask about it in a new chat, then delete it and find the files still in All files.
 * Every /api/v1 call is answered by the in-memory fixture below (the HTTP API of the
 * document-collections contract); no backend runs.
 */

const NOW = '2026-11-27T09:00:00.000Z';
const COLLECTION_ID = 'c011ec70-0000-4000-8000-000000000001';
const KITCHEN_ID = 'c011ec70-0000-4000-8000-0000000000a1';
const TILES_ID = 'c011ec70-0000-4000-8000-0000000000a2';
const FLIGHTS_ID = 'c011ec70-0000-4000-8000-0000000000a3';
const PAINT_ID = 'c011ec70-0000-4000-8000-0000000000a4';

type FixtureDocument = {
  readonly id: string;
  readonly filename: string;
  readonly mediaType: string;
  readonly byteCount: number;
  readonly status: 'ready';
  readonly failure: null;
  readonly version: number;
  readonly extractedTextLength: number;
  readonly chunkCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

type FixtureCollection = { id: string; name: string; createdAt: string; updatedAt: string; members: string[] };
type RecordedRequest = { readonly method: string; readonly path: string; readonly search: string; readonly body: unknown };
type Fixture = { readonly requests: RecordedRequest[]; collections: FixtureCollection[] };

const doc = (id: string, filename: string, mediaType = 'application/pdf'): FixtureDocument => ({
  id,
  filename,
  mediaType,
  byteCount: 48_200,
  status: 'ready',
  failure: null,
  version: 1,
  extractedTextLength: 1_024,
  chunkCount: 3,
  createdAt: NOW,
  updatedAt: NOW,
});

const DOCUMENTS: ReadonlyArray<FixtureDocument> = [
  doc(KITCHEN_ID, 'kitchen-quote.pdf'),
  doc(TILES_ID, 'bathroom-tiles.pdf'),
  doc(FLIGHTS_ID, 'lisbon-flights.pdf'),
  doc(PAINT_ID, 'paint-colours.md', 'text/markdown'),
];

/** DocumentCollection as the API returns it (all files here are ready, so both counts match). */
function collectionJson(collection: FixtureCollection) {
  const members = DOCUMENTS.filter((item) => collection.members.includes(item.id));
  return {
    id: collection.id,
    name: collection.name,
    documentCount: members.length,
    readyDocumentCount: members.filter((item) => item.status === 'ready').length,
    createdAt: collection.createdAt,
    updatedAt: collection.updatedAt,
  };
}

function session() {
  return {
    principal: { issuer: 'synthetic', subject: 'collections-owner', displayName: 'Fixture Owner' },
    csrfToken: 'collections-csrf',
    idleExpiresAt: '2099-11-27T10:00:00Z',
    absoluteExpiresAt: '2099-11-28T10:00:00Z',
  };
}

function requestBody(route: Route): unknown {
  const raw = route.request().postData();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function installFixture(page: Page): Promise<Fixture> {
  const fixture: Fixture = { requests: [], collections: [] };
  const byId = (id: string): FixtureCollection | undefined => fixture.collections.find((item) => item.id === id);

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const body = method === 'GET' ? null : requestBody(route);
    fixture.requests.push({ method, path: url.pathname, search: url.search, body });
    const json = (payload: unknown, status = 200): Promise<void> =>
      route.fulfill({ status, headers: { 'cache-control': 'no-store' }, json: payload });

    if (url.pathname === '/api/v1/auth/session') return json(session());
    if (url.pathname === '/api/v1/models') return json({ models: [], defaultModelId: null, observedAt: NOW });
    if (url.pathname === '/api/v1/agents' || url.pathname === '/api/v1/personas') return json({ items: [] });
    if (url.pathname === '/api/v1/approvals/stream' || url.pathname === '/api/v1/notifications/stream') {
      // Keep live streams open so the shell doesn't show a reconnecting state.
      await new Promise<void>(() => undefined);
      return route.abort();
    }
    if (url.pathname === '/api/v1/notifications') return json({ items: [], nextCursor: null, unacknowledgedCount: 0 });
    if (url.pathname === '/api/v1/conversations' && method === 'GET') return json({ items: [], nextCursor: null });

    // Collections (owner-scoped; anything unknown answers 404 "collection not found").
    if (url.pathname === '/api/v1/document-collections') {
      if (method === 'GET') {
        const items = [...fixture.collections].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
        return json({ items: items.map(collectionJson) });
      }
      if (method === 'POST') {
        const name = String((body as { name?: unknown } | null)?.name ?? '').trim();
        if (!name) return json({ detail: 'validation error' }, 422);
        if (fixture.collections.some((item) => item.name.toLowerCase() === name.toLowerCase())) return json({ detail: 'collection name already used' }, 409);
        const created: FixtureCollection = { id: COLLECTION_ID, name, createdAt: NOW, updatedAt: NOW, members: [] };
        fixture.collections = [...fixture.collections, created];
        return json(collectionJson(created), 201);
      }
    }
    const members = url.pathname.match(/^\/api\/v1\/document-collections\/([^/]+)\/documents(?:\/([^/]+))?$/);
    if (members) {
      const current = byId(members[1]);
      if (!current) return json({ detail: 'collection not found' }, 404);
      if (method === 'POST' && !members[2]) {
        const ids = (body as { documentIds?: string[] } | null)?.documentIds ?? [];
        if (ids.some((id) => !DOCUMENTS.some((item) => item.id === id))) return json({ detail: 'document not found' }, 404);
        current.members = [...new Set([...current.members, ...ids])];
        return json(collectionJson(current));
      }
      if (method === 'DELETE' && members[2]) {
        current.members = current.members.filter((id) => id !== members[2]);
        return json(collectionJson(current));
      }
    }
    const one = url.pathname.match(/^\/api\/v1\/document-collections\/([^/]+)$/);
    if (one) {
      const current = byId(one[1]);
      if (!current) return json({ detail: 'collection not found' }, 404);
      if (method === 'PATCH') {
        current.name = String((body as { name?: unknown } | null)?.name ?? '').trim();
        return json(collectionJson(current));
      }
      if (method === 'DELETE') {
        fixture.collections = fixture.collections.filter((item) => item.id !== current.id);
        return route.fulfill({ status: 204, headers: { 'cache-control': 'no-store' }, body: '' });
      }
    }

    // Files, optionally filtered to one collection (GET /documents?collectionId=&status=).
    if (url.pathname === '/api/v1/documents' && method === 'GET') {
      const collectionId = url.searchParams.get('collectionId');
      const status = url.searchParams.get('status');
      let items = [...DOCUMENTS];
      if (collectionId) {
        const current = byId(collectionId);
        if (!current) return json({ detail: 'collection not found' }, 404);
        items = items.filter((item) => current.members.includes(item.id));
      }
      if (status) items = items.filter((item) => item.status === status);
      return json({ items, nextCursor: null });
    }
    const document = url.pathname.match(/^\/api\/v1\/documents\/([^/]+)$/);
    if (document && method === 'GET') {
      const found = DOCUMENTS.find((item) => item.id === document[1]);
      return found ? json(found) : json({ detail: 'document not found' }, 404);
    }

    if (url.pathname.startsWith('/api/v1/integrations/calendar/')) return json({ detail: 'fixture endpoint not implemented' }, 404);
    // Every other read loads as empty, so the rest of the page renders calmly.
    if (method === 'GET') return json({ items: [], nextCursor: null });
    return json({ detail: 'fixture endpoint not implemented' }, 404);
  });
  return fixture;
}

const collectionsRow = (page: Page): Locator => page.getByRole('group', { name: 'Collections' });
// A chip's accessible name is the collection name followed by its file count ("Home renovation, 2 files").
const collectionChip = (page: Page, name: string): Locator =>
  collectionsRow(page).getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
const fileRow = (page: Page, filename: string): Locator => page.getByRole('row').filter({ hasText: filename });
const sent = (fixture: Fixture, method: string, path: string): RecordedRequest[] =>
  fixture.requests.filter((request) => request.method === method && request.path === path);

test.describe('Library › Files › collections', () => {
  test('groups files in a collection, asks about it in a chat, and deletes it without losing the files', async ({ page }) => {
    const fixture = await installFixture(page);
    await page.goto('/documents');
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    await expect(fileRow(page, 'kitchen-quote.pdf')).toBeVisible();

    // 1. Create a collection: it opens straight away, empty.
    await collectionsRow(page).getByRole('button', { name: 'New collection' }).click();
    const create = page.getByRole('dialog', { name: 'New collection' });
    await create.getByRole('textbox', { name: 'Name' }).fill('Home renovation');
    await create.getByRole('button', { name: 'Create collection' }).click();
    await expect(create).toBeHidden();
    expect(sent(fixture, 'POST', '/api/v1/document-collections').map((request) => request.body)).toEqual([{ name: 'Home renovation' }]);
    await expect(page).toHaveURL(new RegExp(`[?&]collection=${COLLECTION_ID}`));
    await expect(collectionChip(page, 'Home renovation')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'This collection is empty' })).toBeVisible();

    // 2. Add two files with the picker.
    await page.getByRole('button', { name: 'Add files', exact: true }).first().click();
    const picker = page.getByRole('dialog', { name: 'Add files' });
    await expect(picker).toBeVisible();
    await picker.getByRole('checkbox', { name: /kitchen-quote\.pdf/ }).check();
    await picker.getByRole('checkbox', { name: /bathroom-tiles\.pdf/ }).check();
    await picker.getByRole('button', { name: 'Add 2 files' }).click();
    await expect(picker).toBeHidden();
    const added = sent(fixture, 'POST', `/api/v1/document-collections/${COLLECTION_ID}/documents`);
    expect(added).toHaveLength(1);
    expect([...((added[0].body as { documentIds: string[] }).documentIds)].sort()).toEqual([KITCHEN_ID, TILES_ID].sort());

    // 3. The filter shows just those two, and the chip shows the count.
    await expect(fileRow(page, 'kitchen-quote.pdf')).toBeVisible();
    await expect(fileRow(page, 'bathroom-tiles.pdf')).toBeVisible();
    await expect(fileRow(page, 'lisbon-flights.pdf')).toHaveCount(0);
    await expect(fileRow(page, 'paint-colours.md')).toHaveCount(0);
    await expect(collectionChip(page, 'Home renovation')).toContainText('2');
    expect(fixture.requests.some((request) => request.path === '/api/v1/documents' && request.search.includes(`collectionId=${COLLECTION_ID}`))).toBe(true);

    // 4. Remove one file from the collection (the file itself stays in the library).
    await fileRow(page, 'kitchen-quote.pdf').getByRole('button', { name: /remove.*kitchen-quote\.pdf/i }).click();
    await expect(fileRow(page, 'kitchen-quote.pdf')).toHaveCount(0);
    await expect(fileRow(page, 'bathroom-tiles.pdf')).toBeVisible();
    await expect(collectionChip(page, 'Home renovation')).toContainText('1');
    expect(sent(fixture, 'DELETE', `/api/v1/document-collections/${COLLECTION_ID}/documents/${KITCHEN_ID}`)).toHaveLength(1);

    // 5. Rename it.
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    const rename = page.getByRole('dialog', { name: 'Rename collection' });
    const nameField = rename.getByRole('textbox', { name: 'Name' });
    await expect(nameField).toHaveValue('Home renovation');
    await nameField.fill('Kitchen renovation');
    await rename.getByRole('button', { name: 'Save name' }).click();
    await expect(rename).toBeHidden();
    expect(sent(fixture, 'PATCH', `/api/v1/document-collections/${COLLECTION_ID}`).map((request) => request.body)).toEqual([{ name: 'Kitchen renovation' }]);
    await expect(page.getByRole('heading', { level: 3, name: 'Kitchen renovation' })).toBeVisible();
    await expect(collectionChip(page, 'Kitchen renovation')).toHaveAttribute('aria-pressed', 'true');

    // 6. Ask about it: a new chat opens with the ready file attached; nothing is sent yet.
    await page.getByRole('button', { name: 'Ask about this collection' }).click();
    await expect(page).toHaveURL(/\/conversation$/);
    const attached = page.getByRole('list', { name: 'Files for this message' });
    await expect(attached).toContainText('bathroom-tiles.pdf');
    await expect(attached).not.toContainText('kitchen-quote.pdf');
    expect(fixture.requests.some((request) => request.path === '/api/v1/documents' && request.search.includes(`collectionId=${COLLECTION_ID}`) && request.search.includes('status=ready'))).toBe(true);
    expect(fixture.requests.some((request) => request.method === 'POST' && request.path.startsWith('/api/v1/conversations'))).toBe(false);

    // 7. Delete the collection: the files are all still in All files.
    await page.goto(`/documents?collection=${COLLECTION_ID}`);
    await expect(page.getByRole('heading', { level: 3, name: 'Kitchen renovation' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete collection' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Delete "Kitchen renovation"?' });
    await expect(confirm).toContainText('The files stay in your library. Only the collection goes away.');
    await confirm.getByRole('button', { name: 'Delete collection' }).click();
    await expect(confirm).toBeHidden();
    expect(sent(fixture, 'DELETE', `/api/v1/document-collections/${COLLECTION_ID}`)).toHaveLength(1);
    await expect(page).not.toHaveURL(/[?&]collection=/);
    await expect(collectionChip(page, 'Kitchen renovation')).toHaveCount(0);
    await expect(collectionsRow(page).getByRole('button', { name: 'All files' })).toHaveAttribute('aria-pressed', 'true');
    for (const filename of ['kitchen-quote.pdf', 'bathroom-tiles.pdf', 'lisbon-flights.pdf', 'paint-colours.md']) {
      await expect(fileRow(page, filename)).toBeVisible();
    }
  });
});
