import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const inventory = {
  observedAt: '2026-10-08T09:00:00Z',
  models: [
    { id: 'qwen3:8b', displayName: 'Qwen 3 · 8B', provider: 'ollama', modelRevision: 'qwen3-8b-r1', modelDigest: 'sha256:qwen-extraction', capabilities: ['structured_output'], dimension: null, available: true, disabledReason: null },
    { id: 'qwen3-embedding:4b', displayName: 'Qwen 3 Embedding · 4B', provider: 'ollama', modelRevision: 'qwen3-embedding-4b-r1', modelDigest: 'sha256:qwen-embedding', capabilities: ['embedding'], dimension: 2560, available: true, disabledReason: null },
  ],
};

const idleReindex = {
  phase: 'idle', activeGeneration: null, replacementGeneration: null,
  processedRevisionCount: 0, totalRevisionCount: 0, startedAt: null, updatedAt: null,
  completedAt: null, retryable: false,
};

const configured = (version = 1) => ({
  version,
  extraction: { modelId: 'qwen3:8b', modelRevision: 'qwen3-8b-r1', modelDigest: 'sha256:qwen-extraction' },
  embedding: { modelId: 'qwen3-embedding:4b', modelRevision: 'qwen3-embedding-4b-r1', modelDigest: 'sha256:qwen-embedding' },
  activeGeneration: null, buildingGeneration: null, updatedAt: '2026-10-08T09:00:00Z',
});

async function mockShellApi(page: Page, feature: (route: Route, url: URL) => Promise<void>): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: {
      principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' },
      csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z',
    } });
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model' } });
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
    return feature(route, url);
  });
}

const fixtureTime = '2026-10-08T09:00:00Z';

const memoryFixture = (id: string, content: string, patch: Record<string, unknown> = {}) => ({
  id, scope: { type: 'user' } as Record<string, unknown>, status: 'active', pinned: false, version: 1,
  currentRevision: { id: `${id}-revision`, memoryId: id, revision: 1, kind: 'semantic', content, correctionReason: null, confidence: .9, importance: .5, halfLifeDays: 30, observedAt: fixtureTime, validFrom: null, validTo: null, createdAt: fixtureTime },
  reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: fixtureTime, updatedAt: fixtureTime, ...patch,
});

type MemoryFixture = ReturnType<typeof memoryFixture>;

const memoryDetail = (memory: MemoryFixture) => ({ ...memory, revisions: [memory.currentRevision], provenance: [], embeddingGenerations: [], embeddings: [], relations: [] });

const candidateFixture = (id: string, content: string | null, patch: Record<string, unknown> = {}) => ({
  id, jobId: `job-${id}`, runId: `run-${id}`, version: 1, action: 'create', state: 'review', content,
  kind: 'preference', scope: { type: 'user' }, confidence: .8, importance: .5, halfLifeDays: 30,
  validTo: null, sensitivity: 'ordinary', relatedMemoryId: null, memoryId: null, decisionReason: null,
  createdAt: fixtureTime, decidedAt: null, ...patch,
});

/** Client-side route change (no reload), so in-flight responses can still arrive late. */
async function routeTo(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

const memoryDrawer = (page: Page) => page.getByRole('dialog', { name: 'Memory' });
const memoryNav = (page: Page) => page.getByRole('navigation', { name: 'Memory' });

test.describe('memory product', () => {
  test.describe.configure({ mode: 'serial' });

  test('browses owner memory with search kept out of API URLs and inert content', async ({ page }) => {
    const memory = memoryFixture('memory-family', '<not-an-instruction>');
    memory.currentRevision.kind = 'preference';
    const apiUrls: string[] = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) apiUrls.push(request.url()); });
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories') || url.pathname.endsWith('/memories/search')) return route.fulfill({ json: { items: [memory], nextCursor: null } });
      if (url.pathname.endsWith('/memories/memory-family')) return route.fulfill({ json: memoryDetail(memory) });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory');
    await expect(page.getByRole('heading', { name: 'Assistants', level: 1 })).toBeVisible();
    await expect(memoryNav(page).getByRole('link', { name: 'Saved' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: '<not-an-instruction>', exact: true })).toBeVisible();
    // The application bundles scripts; the user-authored memory must never
    // become executable markup or inline script content.
    expect(await page.locator('script').filter({ hasText: '<not-an-instruction>' }).count()).toBe(0);
    const searchRequest = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/memories/search'));
    const search = page.getByRole('searchbox', { name: 'Search memory' });
    await search.fill('family');
    await expect(search).toHaveValue('family');
    // The page URL keeps ?q= by design (ui5-memory-saved.spec.ts); the search text travels
    // to Core in the request body only, never in an API URL.
    expect((await searchRequest).postDataJSON()).toMatchObject({ query: 'family' });
    expect(apiUrls.filter((value) => value.includes('family'))).toEqual([]);

    await page.goto('/memory/memory-family');
    await expect(memoryDrawer(page).getByRole('heading', { name: '<not-an-instruction>', exact: true })).toBeVisible();
    await expect(memoryNav(page).getByRole('link', { name: /To review/ })).toBeVisible();
  });

  test('preserves an agent scope when opening a stable detail link directly', async ({ page }) => {
    const memory = memoryFixture('memory-agent', 'Private project context', { scope: { type: 'agent', agentProfileId: 'agent-research' } });
    let detailScope = '';
    let statusCalls = 0;
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
      if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: [{ id: 'agent-research', status: 'active', version: 1, currentRevision: { id: 'agent-revision', profileId: 'agent-research', revision: 1, displayName: 'Researcher', purpose: 'Private research', instructions: 'Fixture', personaRevisionId: 'persona-1', promptBundleRevisionId: 'prompt-1', modelPolicyRevisionId: 'model-1', createdAt: fixtureTime }, createdAt: fixtureTime, updatedAt: fixtureTime }] } });
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [memory], nextCursor: null } });
      if (url.pathname.includes('/memories/memory-agent')) {
        if (route.request().method() !== 'GET') statusCalls += 1;
        else detailScope = url.search;
        return route.fulfill({ json: memoryDetail(memory) });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory/memory-agent?scopeType=agent&agentProfileId=agent-research');
    const drawer = memoryDrawer(page);
    await expect(drawer.getByRole('heading', { name: 'Private project context', exact: true })).toBeVisible();
    expect(detailScope).toContain('scopeType=agent');
    expect(detailScope).toContain('agentProfileId=agent-research');
    await expect(drawer.getByText('Only Researcher', { exact: true })).toBeVisible();
    await page.goto('/memory/memory-agent?scopeType=agent&agentProfileId=agent-research&action=disable');
    await expect(page.getByRole('dialog', { name: 'Turn off this memory?' })).toBeVisible();
    expect(statusCalls).toBe(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Turn off this memory?' })).toHaveCount(0);
    expect(statusCalls).toBe(0);
  });

  test('exposes independent indicators and exact popup actions accessibly', async ({ page }) => {
    const now = '2026-10-08T09:00:00Z';
    const run = { id: 'run-memory-popup', conversationId: 'conversation-memory-popup', userMessageId: 'user-memory-popup', assistantMessageId: 'assistant-memory-popup', status: 'completed', agentRevisionId: 'agent-revision', modelPolicyRevisionId: 'model-policy', provider: 'fixture', modelId: 'fixture-model', retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
    const summary = { id: 'conversation-memory-popup', title: 'Memory popup', agentProfileId: 'agent-profile', agentRevisionId: 'agent-revision', modelId: 'fixture-model', version: 1, createdAt: now, updatedAt: now, currentRun: null };
    const detail = { ...summary, messages: [{ id: 'user-memory-popup', conversationId: summary.id, role: 'user', content: 'Remember this', state: 'complete', runId: run.id, createdAt: now, updatedAt: now }, { id: 'assistant-memory-popup', conversationId: summary.id, role: 'assistant', content: 'I will use that context.', state: 'complete', runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null };
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
      if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model', observedAt: now } });
      if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
      if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: [summary], nextCursor: null } });
      if (url.pathname.endsWith('/conversations/conversation-memory-popup')) return route.fulfill({ json: detail });
      if (url.pathname.endsWith('/runs/run-memory-popup/memory-activity')) return route.fulfill({ json: { runId: run.id, processingStatus: 'settled', lastEventId: null, reconciledAt: now, items: [{ id: 'activity-recalled', action: 'recalled', status: 'completed', scope: { type: 'user' }, candidateId: null, memoryId: 'memory-popup', memoryRevisionId: 'revision-popup', policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'authoritative', occurredAt: now }, { id: 'activity-candidate', action: 'queued_for_review', status: 'completed', scope: { type: 'user' }, candidateId: 'candidate-popup', memoryId: null, memoryRevisionId: null, policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'authoritative', occurredAt: now }, { id: 'activity-processing', action: 'queued_for_review', status: 'queued', scope: { type: 'user' }, candidateId: 'candidate-processing', memoryId: null, memoryRevisionId: null, policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'pending', occurredAt: now }] } });
      if (url.pathname.endsWith('/memories/memory-popup')) return route.fulfill({ json: { id: 'memory-popup', scope: { type: 'user' }, status: 'active', pinned: false, version: 1, currentRevision: { id: 'revision-popup', memoryId: 'memory-popup', revision: 1, kind: 'semantic', content: 'Bounded popup record', correctionReason: null, confidence: .9, importance: .8, halfLifeDays: 30, observedAt: now, validFrom: null, validTo: null, createdAt: now }, reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: now, updatedAt: now, provenance: [{ id: 'provenance-popup', memoryRevisionId: 'revision-popup', type: 'run', sourceId: run.id, sourceContentDigest: 'digest', evidence: null, observedAt: now, createdAt: now }], revisions: [], embeddingGenerations: [], embeddings: [], relations: [] } });
      if (url.pathname.endsWith('/memory-candidates/candidate-popup')) return route.fulfill({ json: { id: 'candidate-popup', jobId: 'job-popup', runId: run.id, version: 1, action: 'create', state: 'review', content: 'Candidate context', kind: 'semantic', scope: { type: 'user' }, confidence: .7, importance: .5, halfLifeDays: 7, validTo: null, sensitivity: 'ordinary', relatedMemoryId: null, memoryId: null, decisionReason: null, createdAt: now, decidedAt: null, groundedMessageIds: ['user-memory-popup'] } });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/conversation/conversation-memory-popup');
    await expect(page.getByText('I will use that context.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Memory recalled for this answer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Memory created or updated from this turn' })).toBeVisible();
    const recall = page.getByRole('button', { name: 'Memory recalled for this answer' });
    await recall.click();
    const popup = page.getByRole('dialog', { name: 'Memory activity' });
    await expect(popup).toBeVisible();
    await expect(popup).toHaveAttribute('aria-modal', 'false');
    await expect(popup).toHaveAttribute('aria-labelledby', /memory-popup-title-/);
    await expect(popup.getByText('run', { exact: true })).toBeVisible();
    await expect(popup.getByText('Queued for review', { exact: true })).toBeVisible();
    await expect(popup.getByText(/Candidate run run-memory-popup · 1 grounded message\(s\)/)).toBeVisible();
    await expect(popup.getByText('Processing memory', { exact: true })).toBeVisible();
    await expect(popup.getByText('Memory processing is still in progress', { exact: true })).toBeVisible();
    await expect(popup.getByRole('link', { name: 'Inspect record' })).toHaveAttribute('href', /\/memory\/memory-popup/);
    await expect(popup.getByRole('link', { name: 'Correct' })).toHaveAttribute('href', /action=correct/);
    await expect(popup.getByRole('link', { name: 'Disable' })).toHaveAttribute('href', /action=disable/);
    await expect(popup.locator('a[href*="candidateId=candidate-popup"]', { hasText: 'Review candidate' })).toHaveCount(1);
    await page.setViewportSize({ width: 375, height: 800 });
    const box = await popup.boundingBox();
    expect(box?.width ?? 999).toBeLessThanOrEqual(375);
    await popup.getByRole('button', { name: 'Close memory activity' }).click();
    await expect.poll(async () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Memory recalled for this answer');
    await recall.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Memory activity' })).toBeVisible();
  });

  test('guides first-run setup and saves only after explicit owner confirmation', async ({ page }) => {
    let configurationGets = 0;
    let savedBody: Record<string, unknown> | null = null;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-model-inventory')) return route.fulfill({ json: inventory });
      if (url.pathname.endsWith('/memory-model-configuration')) {
        if (route.request().method() === 'GET') {
          configurationGets += 1;
          return savedBody ? route.fulfill({ json: configured(1) }) : route.fulfill({ status: 404, json: { detail: 'Memory model configuration has not been created.' } });
        }
        savedBody = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill({ json: configured(1) });
      }
      if (url.pathname.endsWith('/memory-reindex')) return route.fulfill({ json: idleReindex });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/settings');
    await expect(memoryNav(page).getByRole('link', { name: 'Options' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'Turn on memory' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    const firstRunA11y = await new AxeBuilder({ page }).include('main').analyze();
    expect(firstRunA11y.violations).toEqual([]);

    await page.getByText('Choose different models').click();
    const extraction = page.getByRole('combobox', { name: 'Model for understanding chats' });
    const embedding = page.getByRole('combobox', { name: 'Model for memory search' });
    await expect(extraction).toHaveValue('qwen3:8b');
    await expect(embedding).toHaveValue('qwen3-embedding:4b');
    await expect(extraction.locator('option:checked')).toHaveText(/Recommended/);
    await expect(embedding.locator('option:checked')).toHaveText(/Recommended/);
    expect(configurationGets).toBeGreaterThan(0);
    expect(savedBody).toBeNull();

    // A forged submit must remain side-effect free until the owner confirms
    // that completed turns may be processed for durable memories.
    const save = page.getByRole('button', { name: 'Save and turn on' });
    await expect(save).toBeDisabled();
    await page.locator('aura-memory-settings-setup form').evaluate((form) => (form as HTMLFormElement).requestSubmit());
    await expect.poll(() => savedBody).toBeNull();

    await page.getByRole('checkbox', { name: /I understand Aura will read my future finished chats/ }).check();
    await save.click();
    await expect.poll(() => savedBody).toMatchObject({ extractionModelId: 'qwen3:8b', embeddingModelId: 'qwen3-embedding:4b', expectedVersion: 1 });
    await expect(page.getByText('Memory is on.', { exact: true })).toBeVisible();
  });

  test('clears first-use model selections and confirmation after an authorized session reset during settings recovery', async ({ page }) => {
    let reindexReads = 0;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-model-inventory')) return route.fulfill({ json: inventory });
      if (url.pathname.endsWith('/memory-model-configuration')) {
        if (route.request().method() === 'GET') return route.fulfill({ status: 404, json: { detail: 'Memory model configuration has not been created.' } });
        return route.fulfill({ json: configured(1) });
      }
      if (url.pathname.endsWith('/memory-reindex')) {
        reindexReads += 1;
        return reindexReads === 1 ? route.fulfill({ json: idleReindex }) : route.fulfill({ status: 401, json: { detail: '<private reindex body>' } });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/settings');
    await expect(page.getByRole('heading', { name: 'Turn on memory' })).toBeVisible();
    await page.getByText('Choose different models').click();
    const extraction = page.getByRole('combobox', { name: 'Model for understanding chats' });
    const embedding = page.getByRole('combobox', { name: 'Model for memory search' });
    await extraction.selectOption('qwen3:8b');
    await embedding.selectOption('qwen3-embedding:4b');
    const confirmation = page.getByRole('checkbox', { name: /I understand Aura will read my future finished chats/ });
    await confirmation.check();
    await expect(extraction).toHaveValue('qwen3:8b');
    await expect(embedding).toHaveValue('qwen3-embedding:4b');
    await expect(confirmation).toBeChecked();

    await page.getByRole('button', { name: 'Save and turn on' }).click();
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Turn on memory' })).toHaveCount(0);
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /I understand Aura will read/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Sign in again' })).toBeVisible();
    await expect(page.getByText('Memory is on.', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/private reindex body/i)).toHaveCount(0);
  });

  test('hydrates configured selections and retries an independent reindex failure', async ({ page }) => {
    let reindexAttempts = 0;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-model-inventory')) return route.fulfill({ json: inventory });
      if (url.pathname.endsWith('/memory-model-configuration')) return route.fulfill({ json: configured(3) });
      if (!url.pathname.endsWith('/memory-reindex')) return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
      reindexAttempts += 1;
      return reindexAttempts === 1
        ? route.fulfill({ status: 503, json: { detail: 'Reindex status temporarily unavailable.' } })
        : route.fulfill({ json: idleReindex });
    });

    await page.goto('/memory/settings');
    await page.getByText('Advanced: models').click();
    await expect(page.getByRole('combobox', { name: 'Model for understanding chats' })).toHaveValue('qwen3:8b');
    await expect(page.getByRole('combobox', { name: 'Model for memory search' })).toHaveValue('qwen3-embedding:4b');
    await expect(page.getByText("Memory search status isn't available right now.").first()).toBeVisible();
    const banner = page.getByRole('alert').filter({ hasText: "Some options couldn't load" });
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Up to date', { exact: true })).toBeVisible();
    expect(reindexAttempts).toBe(2);
  });

  test('resets private memory state and loading controls on record, queue, and settings auth failures', async ({ page }) => {
    const memory = memoryFixture('memory-auth', 'Private auth fixture');
    const candidate = candidateFixture('candidate-auth', 'Private candidate fixture', { kind: 'semantic' });
    let releaseRecords!: () => void;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) {
        if (!url.searchParams.has('cursor')) return route.fulfill({ json: { items: [memory], nextCursor: 'record-next' } });
        return new Promise<void>((resolve) => { releaseRecords = () => { void route.fulfill({ status: 401, json: { detail: 'secret record error' } }); resolve(); }; });
      }
      if (url.pathname.endsWith('/memory-candidates')) return url.searchParams.has('cursor') ? route.fulfill({ status: 403, json: { detail: '<secret queue error>' } }) : route.fulfill({ json: { items: [candidate], nextCursor: 'candidate-next' } });
      if (url.pathname.endsWith('/memory-model-inventory')) return route.fulfill({ status: 401, json: { detail: 'secret settings error' } });
      if (url.pathname.endsWith('/memory-model-configuration') || url.pathname.endsWith('/memory-reindex')) return route.fulfill({ status: 404, json: { detail: 'not configured' } });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory');
    await expect(page.getByRole('link', { name: 'Private auth fixture', exact: true })).toBeVisible();
    // Hold the next page, write a draft in Add memory, then let the session end.
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect.poll(() => typeof releaseRecords).toBe('function');
    await page.getByRole('button', { name: 'Add memory' }).first().click();
    const addDialog = page.getByRole('dialog', { name: 'Add memory' });
    await addDialog.getByLabel('What should Aura remember?').fill('Draft must not cross a session reset.');
    await expect(addDialog.getByLabel('What should Aura remember?')).toHaveValue('Draft must not cross a session reset.');
    releaseRecords();
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Add memory' })).toHaveCount(0);
    await expect(page.getByLabel('What should Aura remember?')).toHaveCount(0);
    await expect(page.getByText('Private auth fixture', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add memory' })).toHaveCount(0);
    await expect(page.getByText(/secret record error/)).toHaveCount(0);

    await page.goto('/memory/candidates');
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect(page.getByRole('heading', { name: "You can't review memory suggestions" })).toBeVisible();
    await expect(page.getByText('Private candidate fixture', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
    await expect(page.getByText(/secret queue error/)).toHaveCount(0);

    await page.goto('/memory/settings');
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(page.getByText(/secret settings error/)).toHaveCount(0);
  });

  test('clears an in-flight candidate pagination request after a delayed permission failure', async ({ page }) => {
    const candidate = candidateFixture('candidate-delayed-auth', 'Delayed auth candidate');
    let release!: () => void;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-candidates')) {
        if (!url.searchParams.has('cursor')) return route.fulfill({ json: { items: [candidate], nextCursor: 'candidate-delayed-next' } });
        return new Promise<void>((resolve) => {
          release = () => { void route.fulfill({ status: 403, json: { detail: '<private queue body>' } }); resolve(); };
        });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/candidates');
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect.poll(() => typeof release).toBe('function');
    await expect(page.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    release();
    await expect(page.getByRole('heading', { name: "You can't review memory suggestions" })).toBeVisible();
    await expect(page.getByText('Delayed auth candidate', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Load more|Loading…)$/ })).toHaveCount(0);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(page.getByText(/private queue body/i)).toHaveCount(0);
  });

  test('resets settings controls when configuration status loses authorization', async ({ page }) => {
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-model-inventory')) return route.fulfill({ json: inventory });
      if (url.pathname.endsWith('/memory-model-configuration')) return route.fulfill({ status: 403, json: { detail: '<private configuration body>' } });
      if (url.pathname.endsWith('/memory-reindex')) return route.fulfill({ json: idleReindex });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory/settings');
    await expect(page.getByRole('heading', { name: "You can't change memory options" })).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save and turn on' })).toHaveCount(0);
    await expect(page.getByText(/private configuration body/i)).toHaveCount(0);
  });

  test('uses disclosed filters and a contained detail drawer on narrow screens and in dark mode', async ({ page }) => {
    const memory = memoryFixture('memory-responsive', 'AURA-0044 responsive fixture');
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [memory], nextCursor: null } });
      if (url.pathname.endsWith('/memories/memory-responsive')) return route.fulfill({ json: memoryDetail(memory) });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory');
    const more = page.getByRole('button', { name: /More filters/ });
    await expect(more).toBeVisible();
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByLabel('Where it came from')).toBeVisible();
    await page.evaluate(() => { document.documentElement.dataset['theme'] = 'dark'; });
    const darkRecordsA11y = await new AxeBuilder({ page }).include('main').analyze();
    expect(darkRecordsA11y.violations).toEqual([]);
    await page.getByLabel('Where it came from').press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more).toBeFocused();

    for (const width of [768, 375]) {
      await page.setViewportSize({ width, height: width === 375 ? 800 : 1024 });
      await page.getByRole('link', { name: 'AURA-0044 responsive fixture', exact: true }).click();
      const drawer = memoryDrawer(page);
      await expect(drawer.getByRole('heading', { name: 'AURA-0044 responsive fixture', exact: true })).toBeVisible();
      const box = await drawer.boundingBox();
      expect(box?.width ?? 9999).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      if (width === 375) {
        const mobileRecordsA11y = await new AxeBuilder({ page }).analyze();
        expect(mobileRecordsA11y.violations).toEqual([]);
      }
      await drawer.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page).toHaveURL(/\/memory$/);
    }
  });

  test('does not publish an out-of-order detail response under a newer route', async ({ page }) => {
    const memoryA = memoryFixture('memory-a', 'Older route response');
    const memoryB = memoryFixture('memory-b', 'Current route response');
    let releaseA = (): void => undefined;
    let releaseB = (): void => undefined;
    let aStartedResolve = (): void => undefined;
    let bStartedResolve = (): void => undefined;
    const aStarted = new Promise<void>((resolve) => { aStartedResolve = resolve; });
    const bStarted = new Promise<void>((resolve) => { bStartedResolve = resolve; });
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [memoryA, memoryB], nextCursor: null } });
      if (url.pathname.endsWith('/memories/memory-a')) { aStartedResolve(); await new Promise<void>((resolve) => { releaseA = resolve; }); return route.fulfill({ json: memoryDetail(memoryA) }); }
      if (url.pathname.endsWith('/memories/memory-b')) { bStartedResolve(); await new Promise<void>((resolve) => { releaseB = resolve; }); return route.fulfill({ json: memoryDetail(memoryB) }); }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory');
    await page.getByRole('link', { name: 'Older route response', exact: true }).click();
    await aStarted;
    await routeTo(page, '/memory/memory-b');
    await bStarted;
    releaseB();
    const drawer = memoryDrawer(page);
    await expect(drawer.getByRole('heading', { name: 'Current route response', exact: true })).toBeVisible();
    releaseA();
    await expect(drawer.getByRole('heading', { name: 'Current route response', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Older route response', exact: true })).toHaveCount(0);
  });

  test('shows delayed direct memory detail failure and retries the same route', async ({ page }) => {
    const memory = memoryFixture('memory-direct-retry', 'Recovered direct memory');
    let detailAttempts = 0;
    let releaseFirst!: () => void;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/memories/memory-direct-retry')) {
        detailAttempts += 1;
        if (detailAttempts === 1) {
          await new Promise<void>((resolve) => { releaseFirst = resolve; });
          return route.fulfill({ status: 503, json: { detail: '<private direct detail body>' } });
        }
        return route.fulfill({ json: memoryDetail(memory) });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/memory-direct-retry');
    await expect.poll(() => detailAttempts).toBe(1);
    await expect(page.getByRole('heading', { name: 'Recovered direct memory', exact: true })).toHaveCount(0);
    releaseFirst();
    const detailAlert = page.getByRole('alert').filter({ hasText: 'Memory details are unavailable' });
    await expect(detailAlert).toBeVisible();
    await detailAlert.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Recovered direct memory', exact: true })).toBeVisible();
    expect(detailAttempts).toBe(2);
    await expect(page.getByText(/private direct detail body/i)).toHaveCount(0);
  });

  test('shows delayed direct candidate failure and retries the same route', async ({ page }) => {
    const candidate = candidateFixture('candidate-direct-retry', 'Recovered direct candidate', { groundedMessageIds: [] });
    let detailAttempts = 0;
    let releaseFirst!: () => void;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-candidates') && route.request().method() === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/memory-candidates/candidate-direct-retry')) {
        detailAttempts += 1;
        if (detailAttempts === 1) {
          await new Promise<void>((resolve) => { releaseFirst = resolve; });
          return route.fulfill({ status: 503, json: { detail: '<private direct candidate body>' } });
        }
        return route.fulfill({ json: candidate });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/candidates?candidateId=candidate-direct-retry');
    await expect.poll(() => detailAttempts).toBe(1);
    await expect(page.getByRole('heading', { name: 'Recovered direct candidate', exact: true })).toHaveCount(0);
    releaseFirst();
    const candidateDetailAlert = page.getByRole('alert').filter({ hasText: 'Suggestion details are unavailable' });
    await expect(candidateDetailAlert).toBeVisible();
    await candidateDetailAlert.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Recovered direct candidate', exact: true, level: 2 })).toBeVisible();
    expect(detailAttempts).toBe(2);
    await expect(page.getByText(/private direct candidate body/i)).toHaveCount(0);
  });

  test('clears route detail on Close and ignores a late response after returning to the list', async ({ page }) => {
    const memory = memoryFixture('memory-back', 'Back navigation fixture');
    let detailRequests = 0;
    let releaseLate!: () => void;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [memory], nextCursor: null } });
      if (url.pathname.endsWith('/memories/memory-back')) {
        detailRequests += 1;
        if (detailRequests === 2) {
          await new Promise<void>((resolve) => { releaseLate = resolve; });
        }
        return route.fulfill({ json: memoryDetail(memory) });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/memory-back');
    const drawer = memoryDrawer(page);
    await expect(drawer.getByRole('heading', { name: 'Back navigation fixture', exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(/\/memory$/);
    await expect(page.getByRole('heading', { name: 'Back navigation fixture', exact: true })).toHaveCount(0);

    await page.getByRole('link', { name: 'Back navigation fixture', exact: true }).click();
    await expect.poll(() => detailRequests).toBe(2);
    await memoryDrawer(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(/\/memory$/);
    releaseLate();
    await expect(page.getByRole('link', { name: 'Back navigation fixture', exact: true })).toBeVisible();
    await expect(memoryDrawer(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Back navigation fixture', exact: true })).toHaveCount(0);
  });

  test('does not publish a late lifecycle mutation under a newer route', async ({ page }) => {
    const memoryA = memoryFixture('memory-mutation-a', 'Mutation started on A');
    const memoryB = memoryFixture('memory-mutation-b', 'Current route B');
    let mutationStarted = false;
    let mutationMethod = '';
    let releaseMutation!: () => void;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [memoryA, memoryB], nextCursor: null } });
      if (url.pathname === '/api/v1/memories/memory-mutation-a/status') {
        mutationStarted = true;
        mutationMethod = route.request().method();
        await new Promise<void>((resolve) => { releaseMutation = resolve; });
        return route.fulfill({ json: { ...memoryDetail(memoryA), status: 'disabled', version: 2 } });
      }
      if (url.pathname === '/api/v1/memories/memory-mutation-a') return route.fulfill({ json: memoryDetail(memoryA) });
      if (url.pathname.endsWith('/memories/memory-mutation-b')) return route.fulfill({ json: memoryDetail(memoryB) });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/memory-mutation-a');
    const drawer = memoryDrawer(page);
    await expect(drawer.getByRole('heading', { name: 'Mutation started on A', exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'More actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Turn off', exact: true }).click();
    await page.getByRole('dialog', { name: 'Turn off this memory?' }).getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect.poll(() => mutationStarted).toBe(true);
    expect(mutationMethod).toBe('PATCH');
    await routeTo(page, '/memory/memory-mutation-b');
    await expect(drawer.getByRole('heading', { name: 'Current route B', exact: true })).toBeVisible();
    releaseMutation();
    await expect(drawer.getByRole('heading', { name: 'Current route B', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mutation started on A', exact: true })).toHaveCount(0);
  });

  test('closes permanent delete with Escape and restores focus to its opener', async ({ page }) => {
    const memory = memoryFixture('memory-purge-focus', 'Purge focus fixture');
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) return route.fulfill({ json: { items: [memory], nextCursor: null } });
      if (url.pathname.endsWith('/memories/memory-purge-focus')) return route.fulfill({ json: memoryDetail(memory) });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/memory-purge-focus');
    const drawer = memoryDrawer(page);
    await expect(drawer.getByRole('heading', { name: 'Purge focus fixture', exact: true })).toBeVisible();
    const opener = drawer.getByRole('button', { name: 'More actions', exact: true });
    await opener.click();
    await page.getByRole('menuitem', { name: 'Delete permanently…' }).click();
    await expect(page.getByRole('alertdialog', { name: 'Delete this memory permanently?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog', { name: 'Delete this memory permanently?' })).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(opener).toBeFocused();
  });

  test('keeps suggestion, related-memory, and grounded message IDs under the Advanced disclosure', async ({ page }) => {
    const candidate = candidateFixture('candidate-technical-private', 'Technical disclosure candidate', { relatedMemoryId: 'memory-related-private', groundedMessageIds: ['message-grounded-private'] });
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-candidates') && route.request().method() === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/memory-candidates/candidate-technical-private')) return route.fulfill({ json: candidate });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/candidates?candidateId=candidate-technical-private');
    const details = page.getByRole('region', { name: 'Suggestion details' });
    await expect(details.getByRole('heading', { name: 'Technical disclosure candidate', exact: true, level: 2 })).toBeVisible();
    await expect(page.getByText('candidate-technical-private', { exact: true })).not.toBeVisible();
    await expect(page.getByText('memory-related-private', { exact: true })).not.toBeVisible();
    await expect(page.getByText('message-grounded-private', { exact: true })).not.toBeVisible();
    await details.getByText('Advanced', { exact: true }).click();
    await expect(page.getByText('candidate-technical-private', { exact: true })).toBeVisible();
    await expect(page.getByText('memory-related-private', { exact: true })).toBeVisible();
    await expect(page.getByText('message-grounded-private', { exact: true })).toBeVisible();
  });

  test('keeps suggestion list and detail generations independent while rejecting stale detail', async ({ page }) => {
    let resolveList!: (response: unknown) => void;
    let resolveA!: (response: unknown) => void;
    let resolveB!: (response: unknown) => void;
    const first = candidateFixture('candidate-a', 'Older candidate response', { importance: .6, groundedMessageIds: ['message-candidate-a'] });
    const second = candidateFixture('candidate-b', 'Current candidate response', { importance: .6, groundedMessageIds: ['message-candidate-b'] });
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
      if (url.pathname.endsWith('/memory-candidates') && route.request().method() === 'GET') return new Promise<void>((resolve) => { resolveList = (response) => { void route.fulfill({ json: response }); resolve(); }; });
      if (url.pathname.endsWith('/memory-candidates/candidate-a')) return new Promise<void>((resolve) => { resolveA = (response) => { void route.fulfill({ json: response }); resolve(); }; });
      if (url.pathname.endsWith('/memory-candidates/candidate-b')) return new Promise<void>((resolve) => { resolveB = (response) => { void route.fulfill({ json: response }); resolve(); }; });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory/candidates?candidateId=candidate-a');
    await expect.poll(() => typeof resolveA).toBe('function');
    await routeTo(page, '/memory/candidates?candidateId=candidate-b');
    await expect.poll(() => typeof resolveB).toBe('function');
    resolveA(first);
    await expect(page.getByRole('heading', { name: 'Older candidate response', exact: true })).toHaveCount(0);
    resolveB(second);
    await expect(page.getByRole('heading', { name: 'Current candidate response', exact: true, level: 2 })).toBeVisible();
    resolveList({ items: [first, second], nextCursor: null });
    await expect(page.getByText(/^2 suggestions from your chats\./)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Older candidate response', exact: true })).toHaveCount(0);
  });

  test('clears previously loaded queue rows and actions after a failed refresh', async ({ page }) => {
    const candidate = candidateFixture('candidate-refresh-stale', 'Stale queue row');
    let loads = 0;
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-candidates') && route.request().method() === 'GET') {
        loads += 1;
        return loads === 1
          ? route.fulfill({ json: { items: [candidate], nextCursor: null } })
          : route.fulfill({ status: 503, json: { detail: '<private refresh body>' } });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });

    await page.goto('/memory/candidates');
    await expect(page.getByRole('link', { name: 'Stale queue row', exact: true })).toBeVisible();
    await memoryNav(page).getByRole('link', { name: 'Saved' }).click();
    await expect(page).toHaveURL(/\/memory(\?.*)?$/);
    await memoryNav(page).getByRole('link', { name: /^To review/ }).click();
    await expect.poll(() => loads).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole('alert').filter({ hasText: 'Your review queue is unavailable' })).toBeVisible();
    await expect(page.getByText('Stale queue row', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: "Don't keep", exact: true })).toHaveCount(0);
    // The To review link shows no count while the queue is unavailable.
    await expect(memoryNav(page).getByRole('link', { name: 'To review', exact: true })).toBeVisible();
    await expect(page.getByText(/private refresh body/i)).toHaveCount(0);
  });

  test('keeps review decisions keyboard-accessible and drops the detail on route reuse', async ({ page }) => {
    const candidate = candidateFixture('candidate-keyboard', 'Keyboard review fixture', { confidence: .7 });
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-candidates/candidate-keyboard')) return route.fulfill({ json: { ...candidate, groundedMessageIds: ['message-keyboard'] } });
      if (url.pathname.endsWith('/memory-candidates')) return route.fulfill({ json: { items: [candidate], nextCursor: null } });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory/candidates');
    await expect(memoryNav(page).getByRole('link', { name: /^To review/ })).toHaveAttribute('aria-current', 'page');
    const candidateLink = page.getByRole('link', { name: 'Keyboard review fixture', exact: true });
    await candidateLink.focus();
    await candidateLink.press('Enter');
    await expect(page.getByRole('heading', { name: 'Keyboard review fixture', exact: true, level: 2 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keep', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Edit and keep' })).toBeEnabled();
    const reviewA11y = await new AxeBuilder({ page }).include('aura-memory-candidates-page').analyze();
    expect(reviewA11y.violations).toEqual([]);
    // Route reuse without a selected suggestion must invalidate the prior detail.
    await memoryNav(page).getByRole('link', { name: 'Saved' }).click();
    await memoryNav(page).getByRole('link', { name: /^To review/ }).click();
    await expect(memoryNav(page).getByRole('link', { name: /^To review/ })).toHaveAttribute('aria-current', 'page');
    await expect(page).not.toHaveURL(/selected=/);
    await expect(page.getByRole('heading', { name: 'Keyboard review fixture', exact: true, level: 2 })).toHaveCount(0);
  });

  // "Keeps an incomplete provider diagnostic out of the actionable review queue" is covered by
  // ui5-memory-review.spec.ts ("offers only Don't keep and Skip for an incomplete suggestion").

  test('does not present zero as the pending count when the review queue fails', async ({ page }) => {
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memory-candidates')) return route.fulfill({ status: 503, json: { detail: '<script>private-provider-detail</script>' } });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory/candidates');
    await expect(page.getByRole('alert').filter({ hasText: 'Your review queue is unavailable' })).toBeVisible();
    await expect(memoryNav(page).getByRole('link', { name: 'To review', exact: true })).toBeVisible();
    await expect(page.getByText(/^0 suggestions/)).toHaveCount(0);
    await expect(page.getByText('Nothing to review')).toHaveCount(0);
    await expect(page.getByText(/private-provider-detail|<script>/)).toHaveCount(0);
  });

  test('labels a lost manual-create response as unconfirmed, keeps the draft and retries idempotently', async ({ page }) => {
    const createKeys: Array<string | undefined> = [];
    await mockShellApi(page, async (route, url) => {
      if (url.pathname.endsWith('/memories')) {
        if (route.request().method() === 'POST') {
          createKeys.push(route.request().headers()['idempotency-key']);
          return route.abort('failed');
        }
        return route.fulfill({ json: { items: [], nextCursor: null } });
      }
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/memory');
    await page.getByRole('button', { name: 'Add memory' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add memory' });
    const content = dialog.getByLabel('What should Aura remember?');
    await content.fill('A retained draft after an uncertain save.');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByText("We're not sure this was saved")).toBeVisible();
    await expect(content).toHaveValue('A retained draft after an uncertain save.');
    await dialog.getByRole('button', { name: 'Save again' }).click();
    await expect.poll(() => createKeys.length).toBe(2);
    // Saving the same text again reuses the key, so Core cannot create a duplicate.
    expect(createKeys[0]).toBeTruthy();
    expect(createKeys[1]).toBe(createKeys[0]);
    await expect(content).toHaveValue('A retained draft after an uncertain save.');
  });

  // "Hydrates and attaches an explicit off recall policy accessibly" is covered by
  // ui5-assistant-memory.spec.ts ("changes memory settings in plain words ...": Off, save, attach, axe).

  test('does not publish an older agent memory policy after route reuse', async ({ page }) => {
    const now = '2026-10-08T09:00:00Z';
    const agent = (id: string, name: string) => ({ id, status: 'active', version: 1, currentRevision: { id: `${id}-revision`, profileId: id, revision: 1, displayName: name, purpose: 'Fixture purpose', instructions: 'Fixture instructions', personaRevisionId: 'persona', promptBundleRevisionId: 'prompt', modelPolicyRevisionId: 'model', createdAt: now }, revisions: [{ id: `${id}-revision`, profileId: id, revision: 1, displayName: name, purpose: 'Fixture purpose', instructions: 'Fixture instructions', personaRevisionId: 'persona', promptBundleRevisionId: 'prompt', modelPolicyRevisionId: 'model', createdAt: now }], createdAt: now, updatedAt: now });
    const policy = (agentProfileId: string, id: string, maxMemories: number) => ({ id, agentProfileId, revision: 1, sharedUserRead: true, currentAgentRead: true, sharedUserPromotion: false, fallbackRelevanceThreshold: .7, maxMemories, contextBudgetFraction: .05, fallbackAgentProfileIds: [], recallMode: 'automatic', automaticRecallThreshold: .7, createdAt: now });
    const agentA = agent('agent-policy-a', 'Policy A');
    const agentB = agent('agent-policy-b', 'Policy B');
    const policyA = policy(agentA.id, 'policy-a', 1);
    const policyB = policy(agentB.id, 'policy-b', 7);
    let resolveA!: (response: unknown) => Promise<void>;
    let resolveB!: (response: unknown) => Promise<void>;
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
      if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model' } });
      if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: [agentA, agentB] } });
      if (url.pathname.endsWith('/agents/agent-policy-a')) return route.fulfill({ json: agentA });
      if (url.pathname.endsWith('/agents/agent-policy-b')) return route.fulfill({ json: agentB });
      if (url.pathname.endsWith('/agents/agent-policy-a/memory-policies')) return new Promise<void>((resolve) => { resolveA = async (response) => { await route.fulfill({ json: response }); resolve(); }; });
      if (url.pathname.endsWith('/agents/agent-policy-b/memory-policies')) return new Promise<void>((resolve) => { resolveB = async (response) => { await route.fulfill({ json: response }); resolve(); }; });
      return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    });
    await page.goto('/agents/agent-policy-a/memory');
    await expect.poll(() => typeof resolveA).toBe('function');
    await page.getByRole('link', { name: 'All assistants' }).first().click();
    await page.locator('aura-agent-list-card').filter({ hasText: 'Policy B' }).getByRole('link').click();
    await page.getByRole('tab', { name: 'What it remembers' }).click();
    await expect.poll(() => typeof resolveB).toBe('function');
    await expect(page.getByRole('heading', { name: 'Policy B', level: 2 })).toBeVisible();
    const max = page.getByRole('spinbutton', { name: 'Most memories per answer' });
    await resolveA({ items: [policyA], attachedPolicyRevisionId: policyA.id, agentVersion: 1 });
    // Policy A's answer arrived after leaving its page: Policy B must not show A's value.
    await expect.poll(async () => (await max.count()) === 0 || (await max.inputValue()) !== '1').toBe(true);
    await resolveB({ items: [policyB], attachedPolicyRevisionId: policyB.id, agentVersion: 1 });
    await page.getByText('More memory options', { exact: true }).click();
    await expect(max).toHaveValue('7');
    await expect(page.locator('aura-agent-memory-policy-versions').getByText('Version 1').first()).toBeVisible();
  });
});
