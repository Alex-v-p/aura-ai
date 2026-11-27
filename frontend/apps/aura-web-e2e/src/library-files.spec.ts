import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Library › Files main flow as a non-technical user would walk it (FILE-00..12).
 * Every API call is answered by the route-fulfilled fixture below; no backend runs.
 */

const OWNER = 'owner-library-files-fixture';
const CSRF = 'library-files-fixture-csrf';
const READY_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const NOTES_ID = 'bbbbbbbb-2222-4222-8222-222222222222';
const FAILED_ID = 'cccccccc-3333-4333-8333-333333333333';
const NEW_ID = 'dddddddd-4444-4444-8444-444444444444';
const UPLOAD_ID = 'eeeeeeee-5555-4555-8555-555555555555';
const now = '2026-11-20T10:00:00.000Z';

type Status = 'uploading' | 'queued' | 'processing' | 'ready' | 'failed' | 'deleting';
type FixtureDocument = {
  id: string;
  filename: string;
  mediaType: string;
  byteCount: number;
  status: Status;
  failure: { code: string; retryable: boolean } | null;
  version: number;
  extractedTextLength: number;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
};

const doc = (overrides: Partial<FixtureDocument>): FixtureDocument => ({
  id: READY_ID,
  filename: 'deposit-agreement.pdf',
  mediaType: 'application/pdf',
  byteCount: 48_200,
  status: 'ready',
  failure: null,
  version: 2,
  extractedTextLength: 1_024,
  chunkCount: 3,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

const seedDocuments = (): FixtureDocument[] => [
  doc({}),
  doc({ id: NOTES_ID, filename: 'house-notes.md', mediaType: 'text/markdown', byteCount: 2_048 }),
  doc({
    id: FAILED_ID,
    filename: 'scanned-lease.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    status: 'failed',
    failure: { code: 'timeout', retryable: true },
    version: 3,
    extractedTextLength: 0,
    chunkCount: 0,
  }),
];

type FixtureOptions = { listStatus?: number };
type Fixture = { documents: FixtureDocument[]; deletedReads: Map<string, number>; requests: string[] };

async function installFixture(page: Page, options: FixtureOptions = {}): Promise<Fixture> {
  const fixture: Fixture = { documents: seedDocuments(), deletedReads: new Map(), requests: [] };
  const headers = { 'cache-control': 'no-store' };
  const find = (id: string): FixtureDocument | undefined => fixture.documents.find((item) => item.id === id);
  const replace = (next: FixtureDocument): void => {
    fixture.documents = fixture.documents.map((item) => (item.id === next.id ? next : item));
  };

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    fixture.requests.push(`${method} ${url.pathname}`);

    if (url.pathname === '/api/v1/auth/session')
      return route.fulfill({
        headers,
        json: {
          principal: { issuer: 'https://authentik.test', subject: OWNER, displayName: 'Library Owner' },
          csrfToken: CSRF,
          idleExpiresAt: '2099-10-13T10:00:00Z',
          absoluteExpiresAt: '2099-10-14T10:00:00Z',
        },
      });
    if (url.pathname === '/api/v1/models')
      return route.fulfill({ headers, json: { models: [], defaultModelId: null, observedAt: now } });
    if (url.pathname === '/api/v1/agents') return route.fulfill({ headers, json: { items: [] } });
    if (url.pathname === '/api/v1/conversations')
      return route.fulfill({ headers, json: { items: [], nextCursor: null } });

    if (url.pathname === '/api/v1/documents' && method === 'GET') {
      if (options.listStatus)
        return route.fulfill({ status: options.listStatus, headers, json: { detail: 'session ended' } });
      return route.fulfill({ headers, json: { items: fixture.documents, nextCursor: null } });
    }

    if (url.pathname === '/api/v1/documents/search' && method === 'POST') {
      const ready = find(READY_ID);
      return route.fulfill({
        headers,
        json: {
          items: ready
            ? [
                {
                  evidenceId: '99999999-0001-4001-8001-000000000001',
                  documentId: READY_ID,
                  displayName: ready.filename,
                  excerpt: 'The deposit is returned within 30 days of the end of the lease.',
                  locator: { kind: 'page', pageNumber: 2 },
                  score: 0.93,
                },
                {
                  evidenceId: '99999999-0002-4002-8002-000000000002',
                  documentId: READY_ID,
                  displayName: ready.filename,
                  excerpt: 'Deductions from the deposit are listed in writing.',
                  locator: { kind: 'page', pageNumber: 4 },
                  score: 0.81,
                },
              ]
            : [],
          nextCursor: null,
        },
      });
    }

    if (url.pathname === '/api/v1/documents/uploads' && method === 'POST')
      return route.fulfill({
        status: 201,
        headers,
        json: {
          id: UPLOAD_ID,
          documentId: NEW_ID,
          filename: 'new-note.md',
          mediaType: 'text/markdown',
          byteCount: 11,
          status: 'uploading',
          version: 1,
          createdAt: now,
          expiresAt: '2099-10-13T10:05:00Z',
        },
      });

    if (url.pathname === `/api/v1/documents/uploads/${UPLOAD_ID}/content` && method === 'PUT') {
      const added = doc({ id: NEW_ID, filename: 'new-note.md', mediaType: 'text/markdown', byteCount: 11, version: 1 });
      fixture.documents = [added, ...fixture.documents.filter((item) => item.id !== NEW_ID)];
      return route.fulfill({ status: 202, headers, json: { document: added, duplicate: false } });
    }

    const retry = url.pathname.match(/^\/api\/v1\/documents\/([^/]+)\/retry$/);
    if (retry && method === 'POST') {
      const current = find(retry[1]);
      if (!current) return route.fulfill({ status: 404, headers, json: { detail: 'Document not found.' } });
      const reading = { ...current, status: 'processing' as const, failure: null, version: current.version + 1, updatedAt: now };
      replace(reading);
      return route.fulfill({ status: 202, headers, json: reading });
    }

    const preview = url.pathname.match(/^\/api\/v1\/documents\/([^/]+)\/preview$/);
    if (preview && method === 'GET')
      return route.fulfill({
        headers: { ...headers, 'content-type': 'application/json' },
        json: { documentId: preview[1], text: 'Tenancy deposit agreement. The deposit is held in a protected scheme.', truncated: false, totalCharacters: 70 },
      });

    const byId = url.pathname.match(/^\/api\/v1\/documents\/([^/]+)$/);
    if (byId && method === 'GET') {
      const current = find(byId[1]);
      if (current && current.status === 'deleting') {
        // First read after Delete still answers "deleting"; the next one is gone (404).
        const reads = (fixture.deletedReads.get(current.id) ?? 0) + 1;
        fixture.deletedReads.set(current.id, reads);
        if (reads > 1) {
          fixture.documents = fixture.documents.filter((item) => item.id !== current.id);
          return route.fulfill({ status: 404, headers, json: { detail: 'Document not found.' } });
        }
      }
      if (!current) return route.fulfill({ status: 404, headers, json: { detail: 'Document not found.' } });
      return route.fulfill({ headers, json: current });
    }
    if (byId && method === 'DELETE') {
      const current = find(byId[1]);
      if (!current) return route.fulfill({ status: 404, headers, json: { detail: 'Document not found.' } });
      replace({ ...current, status: 'deleting', version: current.version + 1 });
      fixture.deletedReads.set(current.id, 0);
      return route.fulfill({
        status: 202,
        headers,
        json: { documentId: current.id, status: 'deleting', version: current.version + 1, acceptedAt: now },
      });
    }

    return route.fulfill({ status: 404, headers, json: { detail: 'Fixture endpoint not implemented.' } });
  });
  return fixture;
}

async function openLibrary(page: Page, path = '/documents', options: FixtureOptions = {}): Promise<Fixture> {
  const fixture = await installFixture(page, options);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  return fixture;
}

const fileRow = (page: Page, filename: string) => page.getByRole('row').filter({ hasText: filename });
const libraryTabs = (page: Page) => page.getByRole('navigation', { name: 'Library sections' });

test.describe('Library › Files', () => {
  test('shows your files with the Library tabs, and passes an accessibility check', async ({ page }) => {
    await openLibrary(page);
    await expect(libraryTabs(page).getByRole('link', { name: 'Files' })).toHaveAttribute('aria-current', 'page');
    await expect(libraryTabs(page).getByRole('link', { name: 'Research' })).toHaveAttribute('href', '/research');
    await expect(libraryTabs(page).getByRole('link', { name: 'Made by Aura' })).toHaveAttribute('href', '/artifacts');
    await expect(page.getByRole('heading', { name: /Your files/ })).toBeVisible();
    await expect(fileRow(page, 'deposit-agreement.pdf')).toContainText('Ready');
    await expect(fileRow(page, 'scanned-lease.docx')).toContainText("Couldn't read this file");

    const a11y = await new AxeBuilder({ page }).include('aura-documents-page').analyze();
    expect(a11y.violations).toEqual([]);
  });

  test('searches inside files, clears the search and filters by type', async ({ page }) => {
    await openLibrary(page);
    const search = page.getByRole('searchbox', { name: 'Search your files' });
    await search.fill('deposit');
    await search.press('Enter');
    await expect(page.getByText('2 matches for "deposit" in 1 file')).toBeVisible();
    const results = page.getByRole('list', { name: 'Search results' });
    await expect(results.getByRole('link', { name: /deposit-agreement\.pdf/ }).first()).toBeVisible();
    await expect(results).toContainText('Page 2');

    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(page.getByRole('list', { name: 'Search results' })).toHaveCount(0);
    await expect(fileRow(page, 'house-notes.md')).toBeVisible();

    await page.getByRole('group', { name: 'File type' }).getByRole('button', { name: 'PDF', exact: true }).click();
    await expect(fileRow(page, 'deposit-agreement.pdf')).toBeVisible();
    await expect(fileRow(page, 'house-notes.md')).toHaveCount(0);
    await expect(fileRow(page, 'scanned-lease.docx')).toHaveCount(0);
    await page.getByRole('group', { name: 'File type' }).getByRole('button', { name: 'All', exact: true }).click();
    await expect(fileRow(page, 'house-notes.md')).toBeVisible();
  });

  test('adds a Markdown file and refuses a video', async ({ page }) => {
    await openLibrary(page);
    const picker = page.locator('input[type="file"][accept]');
    await expect(picker).toHaveAttribute('accept', /markdown/);

    await picker.setInputFiles({ name: 'new-note.md', mimeType: 'text/markdown', buffer: Buffer.from('# New note\n') });
    const uploadRow = page.getByTestId('upload-row').filter({ hasText: 'new-note.md' });
    await expect(uploadRow).toContainText('Ready');
    await expect(page.getByText('1 file added.')).toBeVisible();
    await expect(uploadRow.getByRole('link', { name: 'Open new-note.md' })).toHaveAttribute('href', `/documents/${NEW_ID}`);

    await picker.setInputFiles({ name: 'holiday.mov', mimeType: 'video/quicktime', buffer: Buffer.from('not a document') });
    await expect(page.getByRole('heading', { name: "Couldn't add 1 file" })).toBeVisible();
    const rejected = page.getByTestId('rejected-row').filter({ hasText: 'holiday.mov' });
    await expect(rejected).toContainText("Can't add");
    await expect(rejected).toContainText('Aura can read PDF, Word (DOCX), Markdown and plain text files.');
    await rejected.getByRole('button', { name: 'Remove holiday.mov' }).click();
    await expect(page.getByTestId('rejected-row')).toHaveCount(0);
  });

  test('opens a file, then deletes it permanently', async ({ page }) => {
    await openLibrary(page);
    await fileRow(page, 'deposit-agreement.pdf').getByRole('link', { name: 'deposit-agreement.pdf' }).click();
    await expect(page).toHaveURL(new RegExp(`/documents/${READY_ID}$`));
    const drawer = page.getByRole('dialog', { name: 'deposit-agreement.pdf' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('heading', { name: 'Text Aura read' })).toBeVisible();
    await expect(drawer).toContainText('Tenancy deposit agreement.');

    await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Delete "deposit-agreement.pdf"?' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByText('Deleting this file')).toBeVisible();
    await expect(page.getByText('File deleted.')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/documents$/);
    await expect(fileRow(page, 'deposit-agreement.pdf')).toHaveCount(0);
  });

  test('tries reading a failed file again', async ({ page }) => {
    await openLibrary(page, `/documents/${FAILED_ID}`);
    const drawer = page.getByRole('dialog', { name: 'scanned-lease.docx' });
    await expect(drawer).toContainText('Aura stopped reading this file before it finished');
    await drawer.getByRole('button', { name: 'Try reading again' }).click();
    await expect(drawer.getByText('Reading…').first()).toBeVisible();
    await expect(fileRow(page, 'scanned-lease.docx')).toContainText('Reading…');
  });

  test("says when a file can't be found", async ({ page }) => {
    await openLibrary(page, '/documents/ffffffff-0000-4000-8000-000000000000');
    await expect(page.getByRole('heading', { name: "We can't find this file" })).toBeVisible();
  });

  test('asks to sign in again when the session has ended', async ({ page }) => {
    await openLibrary(page, '/documents', { listStatus: 401 });
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload files' })).toHaveCount(0);
  });
});
