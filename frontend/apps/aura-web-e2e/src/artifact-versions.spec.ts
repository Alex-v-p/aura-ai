import { createHash } from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';
import type {
  ActiveGeneratedArtifactDetail,
  ActiveGeneratedArtifactSummary,
  GeneratedArtifactMediaType,
  GeneratedArtifactPage,
  GeneratedArtifactPreview,
  GeneratedArtifactRevision,
  VersionedCommand,
} from '@aura/aura-api-client';

/** Library › Made by Aura › Versions: list, compare and restore (MADE-10). Fictional content only. */
const OWNER = 'artifact-versions-fixture-owner';
const CSRF = 'artifact-versions-fixture-csrf-token-0123456789';
const ARTIFACT_ID = '61616161-6161-4161-8161-616161616161';
const TASK_ID = '62626262-6262-4262-8262-626262626262';
const TITLE = 'Weekly garden plan';
const MARKDOWN: GeneratedArtifactMediaType = 'text/markdown; charset=utf-8';
const NO_STORE = { 'cache-control': 'no-store' };
const BODY_V1 = 'Water the tomatoes every evening. Sow lettuce in row 3.\n';
const BODY_V2 = 'Water the tomatoes every morning. Sow lettuce in row 3. Mulch the strawberries.\n';
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

const now = Date.now();
const iso = (hoursAgo: number): string => new Date(now - hoursAgo * 3_600_000).toISOString();
const LINEAGE = { taskId: TASK_ID, runId: null, conversationId: null, workspaceId: null };
const CAPABILITIES = { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false };

function revision(number: number, body: string, creatorComponent: string, hoursAgo: number): GeneratedArtifactRevision {
  return { revision: number, mediaType: MARKDOWN, sha256: sha(body), byteCount: bytes(body), creatorComponent, previousRevision: number > 1 ? number - 1 : null, createdAt: iso(hoursAgo) };
}

interface Fixture {
  readonly restores: Array<{ pathname: string; headers: Record<string, string>; body: VersionedCommand }>;
  state: { restored: boolean };
}

async function installFixture(page: Page): Promise<Fixture> {
  const fixture: Fixture = { restores: [], state: { restored: false } };
  const json = (route: Route, body: unknown, status = 200): Promise<void> => route.fulfill({ status, headers: NO_STORE, json: body });
  const revisions = (): GeneratedArtifactRevision[] => [
    revision(1, BODY_V1, 'aura.research.synthesis@1', 30),
    revision(2, BODY_V2, 'aura.research.synthesis@1', 2),
    ...(fixture.state.restored ? [revision(3, BODY_V1, 'aura.artifacts.restore@1', 0)] : []),
  ];
  const detail = (): ActiveGeneratedArtifactDetail => {
    const list = revisions();
    const current = list[list.length - 1];
    return {
      id: ARTIFACT_ID, kind: 'research_report', title: TITLE, mediaType: MARKDOWN, contentState: 'active',
      currentRevision: current.revision, version: fixture.state.restored ? 3 : 2, capabilities: CAPABILITIES,
      createdAt: iso(30), updatedAt: current.createdAt, lineage: LINEAGE, revision: current,
    };
  };
  const summary = (): ActiveGeneratedArtifactSummary => {
    const item = detail();
    return { id: item.id, kind: item.kind, title: item.title, mediaType: item.mediaType, contentState: 'active', currentRevision: item.currentRevision, version: item.version, capabilities: item.capabilities, createdAt: item.createdAt, updatedAt: item.updatedAt };
  };
  const bodyFor = (number: number): string => (number === 2 ? BODY_V2 : BODY_V1);

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (path === '/api/v1/auth/session') {
      return json(route, {
        principal: { issuer: 'https://authentik.test', subject: OWNER, displayName: 'Versions Fixture Owner' },
        csrfToken: CSRF,
        idleExpiresAt: '2099-10-30T10:00:00Z',
        absoluteExpiresAt: '2099-10-31T10:00:00Z',
      });
    }
    if (path === '/api/v1/models') return json(route, { models: [], defaultModelId: null, observedAt: iso(0) });
    if (path === '/api/v1/agents') return json(route, { items: [] });
    if (path === '/api/v1/conversations') return json(route, { items: [], nextCursor: null });

    if (path === '/api/v1/artifacts' && request.method() === 'GET') {
      return json(route, { items: [summary()], nextCursor: null } satisfies GeneratedArtifactPage);
    }
    if (path === `/api/v1/artifacts/${ARTIFACT_ID}` && request.method() === 'GET') return json(route, detail());
    if (path === `/api/v1/artifacts/${ARTIFACT_ID}/revisions` && request.method() === 'GET') return json(route, revisions());
    if (path === `/api/v1/artifacts/${ARTIFACT_ID}/preview`) {
      const current = detail().currentRevision;
      const number = Number(url.searchParams.get('revision') ?? String(current));
      return json(route, { artifactId: ARTIFACT_ID, revision: number, mediaType: MARKDOWN, text: bodyFor(number), truncated: false } satisfies GeneratedArtifactPreview);
    }
    if (path === `/api/v1/artifacts/${ARTIFACT_ID}/revisions/1/restorations` && request.method() === 'POST') {
      fixture.restores.push({ pathname: path, headers: request.headers(), body: request.postDataJSON() as VersionedCommand });
      fixture.state.restored = true;
      return json(route, detail(), 201);
    }
    return json(route, { detail: 'Fixture endpoint not implemented.' }, 404);
  });
  return fixture;
}

test.describe('Library › Made by Aura › Versions', () => {
  test('list versions, compare two and restore an earlier one', async ({ page }) => {
    const fixture = await installFixture(page);
    await page.goto(`/artifacts/${ARTIFACT_ID}`);

    const drawer = page.getByRole('dialog', { name: TITLE });
    await expect(drawer).toBeVisible();

    // Versions tab: newest first, the latest is Current, what made each one.
    await drawer.getByRole('tab', { name: /Versions/ }).click();
    await expect(drawer.getByRole('tab', { name: /Versions/ })).toHaveAttribute('aria-selected', 'true');
    const panel = drawer.getByRole('tabpanel');
    await expect(panel).toHaveAttribute('id', 'made-detail-versions');
    const rows = panel.locator('ol.list > li');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Version 2');
    await expect(rows.nth(0)).toContainText('Current');
    await expect(rows.nth(0)).toContainText('Made by research');
    await expect(rows.nth(1)).toContainText('Version 1');
    await expect(rows.nth(0).getByRole('button', { name: /Restore/ })).toHaveCount(0);
    await expect(rows.nth(1).getByRole('button', { name: 'Restore this version (version 1)' })).toBeVisible();
    await expect(rows.nth(1).getByRole('button', { name: 'View version 1' })).toBeVisible();

    // Compare: previous vs current by default, with added and removed marks.
    await panel.getByRole('button', { name: 'Compare versions' }).click();
    const compare = page.getByRole('dialog', { name: 'Compare versions' });
    await expect(compare).toBeVisible();
    await expect(compare.locator('del', { hasText: 'evening' })).toBeVisible();
    await expect(compare.locator('ins', { hasText: 'morning' })).toBeVisible();
    await expect(compare.locator('ins', { hasText: 'Mulch the strawberries' })).toBeVisible();
    await expect(compare.getByText('was added', { exact: false })).toBeVisible();
    await compare.getByRole('button', { name: 'Close' }).last().click();
    await expect(compare).toBeHidden();

    // Restore version 1: confirm, then a new latest version 3 with that content.
    await rows.nth(1).getByRole('button', { name: 'Restore this version (version 1)' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Restore version 1?' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Aura saves a copy of version 1 as a new version 3. Nothing is lost');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Restore version 1', exact: true }).click();
    await expect(confirm).toBeHidden();

    await expect(page.getByText("Restored version 1. It's now version 3.").first()).toBeVisible();
    expect(fixture.restores).toHaveLength(1);
    expect(fixture.restores[0].body).toEqual({ expectedVersion: 2 });
    expect(fixture.restores[0].headers['idempotency-key']).toMatch(/^[0-9a-f-]{32,36}$/i);
    expect(fixture.restores[0].headers['x-csrf-token']).toBe(CSRF);

    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Version 3');
    await expect(rows.nth(0)).toContainText('Current');
    await expect(rows.nth(0)).toContainText('Restored from version 1');
    await expect(rows.nth(2)).toContainText('Version 1');
  });
});
