import { expect, test, type Page } from '@playwright/test';

// UI5 memory detail (MEM-05, MEM-09, MEM-15): Correct and Delete permanently from the drawer.
const now = '2026-11-20T09:00:00Z';
const revision = (n: number, content: string, reason: string | null = null) => ({
  id: `revision-${n}`, memoryId: 'memory-trains', revision: n, kind: 'preference', content, correctionReason: reason,
  confidence: 0.92, importance: 0.8, halfLifeDays: 90, observedAt: null, validFrom: null, validTo: null, createdAt: now,
});

function memoryFixture() {
  const first = revision(1, 'Prefers trains over short flights');
  return {
    id: 'memory-trains', scope: { type: 'user' }, status: 'active', pinned: false, version: 1, currentRevision: first,
    reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: now, updatedAt: now, revisions: [first],
    provenance: [{ id: 'source-1', memoryRevisionId: 'revision-1', type: 'conversation_message', sourceId: 'message-1', sourceContentDigest: null, evidence: "I'd rather take the train than fly", observedAt: now, createdAt: now }],
    embeddingGenerations: [], embeddings: [], relations: [],
  };
}

async function mockMemory(page: Page) {
  let memory = memoryFixture();
  let purged = false;
  const calls = { correct: [] as unknown[], purge: [] as unknown[], status: [] as Array<{ status: string }> };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: {
      principal: { issuer: 'https://auth.test', subject: 'fixture-owner', displayName: 'Fixture Owner' },
      csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z',
    } });
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [], defaultModelId: null } });
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
    if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: purged ? [] : [memory], nextCursor: null } });
    if (url.pathname.endsWith('/memories/memory-trains/revisions') && method === 'POST') {
      const body = route.request().postDataJSON() as { content: string; reason: string };
      calls.correct.push(body);
      const next = revision(memory.revisions.length + 1, body.content, body.reason);
      memory = { ...memory, version: memory.version + 1, currentRevision: next, revisions: [...memory.revisions, next], updatedAt: now };
      return route.fulfill({ json: memory });
    }
    if (url.pathname.endsWith('/memories/memory-trains/status') && method === 'PATCH') {
      const body = route.request().postDataJSON() as { status: string };
      calls.status.push(body);
      memory = { ...memory, status: body.status, version: memory.version + 1 };
      return route.fulfill({ json: memory });
    }
    if (url.pathname.endsWith('/memories/memory-trains/purge') && method === 'POST') {
      calls.purge.push(route.request().postDataJSON());
      purged = true;
      return route.fulfill({ json: { memoryId: 'memory-trains', auditId: 'audit-1', purgedAt: now } });
    }
    if (url.pathname.endsWith('/memories/memory-trains') && method === 'GET') {
      return purged ? route.fulfill({ status: 404, json: { detail: 'not found' } }) : route.fulfill({ json: memory });
    }
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return calls;
}

test.describe('ui5 memory detail', () => {
  test('corrects a memory with a reason and shows the new text and history', async ({ page }) => {
    const calls = await mockMemory(page);
    await page.goto('/memory/memory-trains');
    await expect(page.getByRole('heading', { name: 'Prefers trains over short flights', exact: true })).toBeVisible();
    await expect(page.getByText('All my assistants')).toBeVisible();
    await expect(page.getByText(`"I'd rather take the train than fly"`)).toBeVisible();

    await page.getByRole('button', { name: 'Correct', exact: true }).click();
    const text = page.getByRole('textbox', { name: 'Memory', exact: true });
    await expect(text).toHaveValue('Prefers trains over short flights');
    await text.fill('Prefers trains for trips under 5 hours, also for work trips');
    await page.getByRole('button', { name: 'Save correction' }).click();
    await expect(page.getByText('Add a reason to save.')).toBeVisible();
    expect(calls.correct).toHaveLength(0);

    await page.getByRole('textbox', { name: 'Why is this changing?' }).fill('Also applies to work trips now');
    await page.getByRole('button', { name: 'Save correction' }).click();
    await expect(page.getByText('Correction saved. The old version is in History.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Prefers trains for trips under 5 hours, also for work trips', exact: true })).toBeVisible();
    await expect(page.getByText('Why: "Also applies to work trips now"')).toBeVisible();
    expect(calls.correct[0]).toMatchObject({ content: 'Prefers trains for trips under 5 hours, also for work trips', reason: 'Also applies to work trips now', expectedVersion: 1 });
  });

  test('deletes permanently after typing DELETE and returns to Memory', async ({ page }) => {
    const calls = await mockMemory(page);
    await page.goto('/memory/memory-trains');
    await expect(page.getByRole('heading', { name: 'Prefers trains over short flights', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'More actions' }).click();
    const items = page.getByRole('menuitem');
    await expect(items.last()).toHaveText('Delete permanently…');
    await items.last().click();

    const dialog = page.getByRole('alertdialog', { name: 'Delete this memory permanently?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Archive it instead.' })).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Delete permanently', exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Type DELETE to confirm' }).fill('DELETE');
    await confirm.click();

    await expect(page.getByText('Deleted permanently.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect(page).toHaveURL(/\/memory$/);
    expect(calls.purge[0]).toMatchObject({ confirmation: 'PURGE MEMORY', expectedVersion: 1 });
  });

  test('Cancel and Escape close only the dialog and keep the drawer open', async ({ page }) => {
    const calls = await mockMemory(page);
    await page.goto('/memory/memory-trains');
    const title = page.getByRole('heading', { name: 'Prefers trains over short flights', exact: true });
    await expect(title).toBeVisible();

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    const archive = page.getByRole('dialog', { name: 'Archive this memory?' });
    await expect(archive).toBeVisible();
    await archive.getByRole('button', { name: 'Cancel' }).click();
    await expect(archive).toHaveCount(0);
    await expect(title).toBeVisible();

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete permanently…' }).click();
    const remove = page.getByRole('alertdialog', { name: 'Delete this memory permanently?' });
    await expect(remove).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(remove).toHaveCount(0);
    await expect(title).toBeVisible();
    await expect(page).toHaveURL(/\/memory\/memory-trains/);

    await page.getByRole('button', { name: 'Correct', exact: true }).click();
    const text = page.getByRole('textbox', { name: 'Memory', exact: true });
    await text.fill('Changed but not saved');
    await page.keyboard.press('Escape');
    await expect(text).toHaveValue('Changed but not saved');
    await expect(title).toBeVisible();
    expect(calls.status).toHaveLength(0);
    expect(calls.purge).toHaveLength(0);
  });

  test('turns a memory off and Undo turns it back on', async ({ page }) => {
    const calls = await mockMemory(page);
    await page.goto('/memory/memory-trains');
    await expect(page.getByRole('heading', { name: 'Prefers trains over short flights', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Turn off' }).click();
    const dialog = page.getByRole('dialog', { name: 'Turn off this memory?' });
    await expect(dialog.getByText('Nothing is deleted.', { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: 'Turn off', exact: true }).click();

    await expect(page.getByText("Assistants won't use this until you turn it back on. Nothing was deleted.")).toBeVisible();
    await expect(page.getByText('Turned off.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText("Assistants won't use this until you turn it back on. Nothing was deleted.")).toHaveCount(0);
    expect(calls.status.map((call) => call.status)).toEqual(['disabled', 'active']);
  });

  test('says it cannot find a memory behind a wrong link', async ({ page }) => {
    await mockMemory(page);
    await page.goto('/memory/memory-missing');
    await expect(page.getByRole('heading', { name: "We can't find this memory" })).toBeVisible();
    await expect(page.getByText('It may have been deleted, or the link is wrong.')).toBeVisible();
    await page.getByRole('button', { name: 'Back to Memory' }).last().click();
    await expect(page).toHaveURL(/\/memory$/);
  });

  test('fits a 375px phone with a Back to Memory link', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockMemory(page);
    await page.goto('/memory/memory-trains');
    await expect(page.getByRole('heading', { name: 'Prefers trains over short flights', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to Memory' }).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Back to Memory' }).first().click();
    await expect(page).toHaveURL(/\/memory$/);
  });
});
