import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type Route } from '@playwright/test';
import type {
  ActiveGeneratedArtifactDetail,
  ActiveGeneratedArtifactSummary,
  DeletedGeneratedArtifactTombstone,
  GeneratedArtifactKind,
  GeneratedArtifactMediaType,
  GeneratedArtifactPage,
  GeneratedArtifactPreview,
  GeneratedArtifactRevision,
} from '@aura/aura-api-client';

const OWNER = 'made-by-aura-fixture-owner';
const CSRF = 'made-by-aura-fixture-csrf';
const REPORT_ID = '51515151-5151-4151-8151-515151515151';
const NOTES_ID = '52525252-5252-4252-8252-525252525252';
const DATA_ID = '53535353-5353-4353-8353-535353535353';
const TASK_ID = '54545454-5454-4454-8454-545454545454';
const REPORT_TITLE = 'Heat pumps vs gas boilers for a 1970s house';
const REPORT_FILE = `${REPORT_TITLE}.md`;
const REPORT_BODY = '# Heat pumps vs gas boilers\n\n## Short answer\n\nFor a 1970s terraced house with original radiators, a hybrid heat pump is the lower-risk choice.\n';
const REPORT_SHA = createHash('sha256').update(REPORT_BODY, 'utf8').digest('hex');
const REPORT_BYTES = Buffer.byteLength(REPORT_BODY, 'utf8');
const MARKDOWN: GeneratedArtifactMediaType = 'text/markdown; charset=utf-8';
const NO_STORE = { 'cache-control': 'no-store' };

const now = Date.now();
const iso = (hoursAgo: number): string => new Date(now - hoursAgo * 3_600_000).toISOString();
const LINEAGE = { taskId: null, runId: null, conversationId: null, workspaceId: null };
const CAPABILITIES = { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false };

function revision(number: number, sha256: string, byteCount: number, mediaType: GeneratedArtifactMediaType = MARKDOWN): GeneratedArtifactRevision {
  return { revision: number, mediaType, sha256, byteCount, creatorComponent: 'research', previousRevision: number > 1 ? number - 1 : null, createdAt: iso(number === 2 ? 1 : 2) };
}

function summary(id: string, kind: GeneratedArtifactKind, title: string, mediaType: GeneratedArtifactMediaType, hoursAgo: number): ActiveGeneratedArtifactSummary {
  return { id, kind, title, mediaType, contentState: 'active', currentRevision: 1, version: 1, capabilities: CAPABILITIES, createdAt: iso(hoursAgo), updatedAt: iso(hoursAgo) };
}

function reportDetail(): ActiveGeneratedArtifactDetail {
  return {
    id: REPORT_ID, kind: 'research_report', title: REPORT_TITLE, mediaType: MARKDOWN, contentState: 'active', currentRevision: 2, version: 4,
    capabilities: CAPABILITIES, createdAt: iso(2), updatedAt: iso(1),
    lineage: { ...LINEAGE, taskId: TASK_ID }, revision: revision(2, REPORT_SHA, REPORT_BYTES),
  };
}

function reportTombstone(): DeletedGeneratedArtifactTombstone {
  return {
    id: REPORT_ID, kind: 'research_report', title: null, mediaType: null, contentState: 'deletion_pending', currentRevision: 2, version: 5,
    capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: iso(2), updatedAt: iso(0), lineage: { ...LINEAGE, taskId: TASK_ID },
    integrity: { revision: 2, sha256: REPORT_SHA, byteCount: REPORT_BYTES, createdAt: iso(1) }, deletionAuditId: 'made-audit-1',
  };
}

interface Fixture {
  readonly requests: Array<{ method: string; pathname: string; search: string; headers: Record<string, string> }>;
  state: { deleted: boolean; deleteCalls: number };
}

interface FixtureOptions {
  listStatus?: 200 | 401;
}

async function installFixture(page: Page, options: FixtureOptions = {}): Promise<Fixture> {
  const fixture: Fixture = { requests: [], state: { deleted: false, deleteCalls: 0 } };
  const json = (route: Route, body: unknown, status = 200): Promise<void> => route.fulfill({ status, headers: NO_STORE, json: body });
  const listItems = (): GeneratedArtifactPage['items'] => [
    fixture.state.deleted ? reportTombstone() : { ...summary(REPORT_ID, 'research_report', REPORT_TITLE, MARKDOWN, 1), currentRevision: 2, version: 4 },
    summary(NOTES_ID, 'generated_text', 'Board minutes, October: decisions and actions', MARKDOWN, 30),
    summary(DATA_ID, 'generated_data', 'Monthly electricity use 2026', 'application/json', 24 * 12),
  ];

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    fixture.requests.push({ method: request.method(), pathname: url.pathname, search: url.search, headers: request.headers() });
    const path = url.pathname;

    if (path === '/api/v1/auth/session') {
      return json(route, {
        principal: { issuer: 'https://authentik.test', subject: OWNER, displayName: 'Made Fixture Owner' },
        csrfToken: CSRF,
        idleExpiresAt: '2099-10-30T10:00:00Z',
        absoluteExpiresAt: '2099-10-31T10:00:00Z',
      });
    }
    if (path === '/api/v1/models') return json(route, { models: [], defaultModelId: null, observedAt: iso(0) });
    if (path === '/api/v1/agents') return json(route, { items: [] });
    if (path === '/api/v1/conversations') return json(route, { items: [], nextCursor: null });

    if (path === '/api/v1/artifacts' && request.method() === 'GET') {
      if (options.listStatus === 401) return json(route, { detail: 'session expired' }, 401);
      return json(route, { items: listItems(), nextCursor: null } satisfies GeneratedArtifactPage);
    }
    if (path === `/api/v1/artifacts/${REPORT_ID}` && request.method() === 'GET') {
      return json(route, fixture.state.deleted ? reportTombstone() : reportDetail());
    }
    if (path === `/api/v1/artifacts/${REPORT_ID}/revisions`) {
      return json(route, [revision(2, REPORT_SHA, REPORT_BYTES), revision(1, 'b'.repeat(64), 96)]);
    }
    if (path === `/api/v1/artifacts/${REPORT_ID}/preview`) {
      const rev = Number(url.searchParams.get('revision') ?? '2');
      return json(route, { artifactId: REPORT_ID, revision: rev, mediaType: MARKDOWN, text: REPORT_BODY, truncated: false } satisfies GeneratedArtifactPreview);
    }
    if (path === `/api/v1/artifacts/${REPORT_ID}/content`) {
      return route.fulfill({
        status: 200,
        headers: {
          ...NO_STORE,
          'content-type': MARKDOWN,
          'content-length': String(REPORT_BYTES),
          'content-disposition': 'attachment; filename="report.md"',
          'x-content-type-options': 'nosniff',
        },
        body: REPORT_BODY,
      });
    }
    if (path === `/api/v1/artifacts/${REPORT_ID}/deletions` && request.method() === 'POST') {
      fixture.state.deleteCalls += 1;
      fixture.state.deleted = true;
      return json(route, reportTombstone(), 202);
    }
    return json(route, { detail: 'Fixture endpoint not implemented.' }, 404);
  });
  return fixture;
}

test.describe('Library › Made by Aura', () => {
  test('browse, filter, open, download and delete a report', async ({ page }) => {
    const fixture = await installFixture(page);
    await page.goto('/artifacts');

    // List
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    const sections = page.getByRole('navigation', { name: 'Library sections' });
    await expect(sections.getByRole('link', { name: 'Made by Aura' })).toHaveAttribute('aria-current', 'page');
    await expect(sections.getByRole('link', { name: 'Files' })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Reports and files Aura creates for you. Each one shows where it came from.')).toBeVisible();
    const cards = page.getByRole('region', { name: 'Things Aura made' }).getByRole('link');
    await expect(cards).toHaveCount(3);
    const reportCard = cards.filter({ hasText: REPORT_TITLE });
    await expect(reportCard).toContainText('Report');
    await expect(reportCard).toContainText('Made from research');
    await expect(cards.filter({ hasText: 'Board minutes, October: decisions and actions' })).toContainText('Notes');
    await expect(cards.filter({ hasText: 'Monthly electricity use 2026' })).toContainText('Data');

    // Type filter
    const typeFilters = page.getByRole('group', { name: 'Type' });
    await typeFilters.getByRole('button', { name: 'Reports' }).click();
    await expect(typeFilters.getByRole('button', { name: 'Reports' })).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText(REPORT_TITLE);
    await typeFilters.getByRole('button', { name: 'All' }).click();
    await expect(cards).toHaveCount(3);

    // Open the drawer
    await reportCard.click();
    await expect(page).toHaveURL(new RegExp(`/artifacts/${REPORT_ID}$`));
    const drawer = page.getByRole('dialog', { name: REPORT_TITLE });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('heading', { name: 'Preview' })).toBeVisible();
    await expect(drawer.getByText('Complete', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Showing the start')).toHaveCount(0);
    await expect(drawer.getByRole('heading', { name: 'Short answer' })).toBeVisible();
    await expect(drawer.getByText('Downloads as a Markdown file', { exact: false })).toBeVisible();

    // Versions tab
    await drawer.getByRole('tab', { name: /Versions/ }).click();
    const versionsPanel = drawer.getByRole('tabpanel');
    await expect(versionsPanel.getByText('Version 2', { exact: true })).toBeVisible();
    await expect(versionsPanel.getByRole('button', { name: 'View version 1' })).toBeVisible();
    await drawer.getByRole('tab', { name: 'Details' }).click();

    // Advanced
    await drawer.locator('summary', { hasText: 'Advanced' }).click();

    // Download: the saved bytes are exactly the revision Aura recorded.
    const downloadEvent = page.waitForEvent('download');
    await drawer.getByRole('button', { name: 'Download', exact: true }).click();
    const download = await downloadEvent;
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toBe(REPORT_FILE);
    const savedPath = await download.path();
    const saved = await readFile(savedPath);
    expect(createHash('sha256').update(saved).digest('hex')).toBe(REPORT_SHA);
    await expect(page.getByText(`Saved "${REPORT_FILE}" to your downloads.`).first()).toBeVisible();
    await expect(drawer.getByText('The file is exactly what Aura saved.')).toBeVisible();
    expect(fixture.requests.filter((request) => request.pathname === `/api/v1/artifacts/${REPORT_ID}/content`).map((request) => request.search)).toEqual(['?revision=2']);

    // Delete: Keep it leaves everything as it was.
    await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: `Delete "${REPORT_TITLE}"?` });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Keep it' })).toBeVisible();
    await confirm.getByRole('button', { name: 'Keep it' }).click();
    await expect(confirm).toBeHidden();
    expect(fixture.state.deleteCalls).toBe(0);

    await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => fixture.state.deleteCalls).toBe(1);
    const deletion = fixture.requests.find((request) => request.pathname === `/api/v1/artifacts/${REPORT_ID}/deletions`);
    expect(deletion?.method).toBe('POST');
    expect(deletion?.headers['x-csrf-token']).toBe(CSRF);
    expect(deletion?.headers['idempotency-key']).toMatch(/^[0-9a-f]{32}$/);
    await expect(confirm).toBeHidden();
    await expect(page.getByText('Deleting the report…').first()).toBeVisible();

    const deletedDrawer = page.getByRole('dialog', { name: 'Deleted item' });
    await expect(deletedDrawer.getByText('Deleting this item')).toBeVisible();
    await expect(deletedDrawer.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
    await expect(deletedDrawer.getByRole('heading', { name: 'Preview' })).toHaveCount(0);

    // The card behind the drawer turned into the deleted placeholder.
    await expect(cards.filter({ hasText: REPORT_TITLE })).toHaveCount(0);

    // Close the drawer
    await deletedDrawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(/\/artifacts$/);
    await expect(page.getByRole('dialog', { name: 'Deleted item' })).toHaveCount(0);
    await expect(cards).toHaveCount(3);
  });

  test('a lost session shows "Your session ended"', async ({ page }) => {
    await installFixture(page, { listStatus: 401 });
    await page.goto('/artifacts');
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.getByText('Sign in again to see what Aura made for you. Nothing was changed.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Things Aura made' })).toHaveCount(0);
  });
});
