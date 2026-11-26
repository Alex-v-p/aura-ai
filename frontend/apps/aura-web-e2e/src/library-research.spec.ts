import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Library › Research main flow against a synthetic API: start a research, watch it run in the
 * report drawer, see the finished report (findings, sources, saved report), then delete it.
 * Every /api/v1 call is answered here; no real research services are needed.
 */

const NOW = '2026-11-26T10:00:00.000Z';
const RESEARCH_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const ARTIFACT_ID = '33333333-3333-4333-8333-333333333333';
const QUESTION = 'Best e-bikes under €2,000 for a 15 km commute';

const presets = {
  quick: { wallTimeSeconds: 120, fetchedSources: 5, searchRequests: 6, browserPages: 1, modelCalls: 2 },
  auto: { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 2, modelCalls: 4 },
  deep: { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 6, modelCalls: 8 },
  agent_led: { wallTimeSeconds: 1800, fetchedSources: 40, searchRequests: 60, browserPages: 10, modelCalls: 12 },
} as const;

type Phase = 'idle' | 'running' | 'finished' | 'deleted';
type Fixture = { phase: Phase; createBodies: unknown[]; deleteBodies: unknown[]; finish: () => void };

const capabilities = (phase: Phase) => ({
  canCancel: phase === 'running',
  canExtend: false,
  canDelete: phase === 'running' || phase === 'finished',
  canRetryCleanup: false,
  canReconcileCleanup: false,
});

const consumed = (phase: Phase) => (phase === 'running'
  ? { wallTimeSeconds: 180, fetchedSources: 6, searchRequests: 9, browserPages: 0, modelCalls: 1 }
  : { wallTimeSeconds: 240, fetchedSources: 2, searchRequests: 9, browserPages: 0, modelCalls: 3 });

function summary(phase: Phase): Record<string, unknown> {
  return {
    id: RESEARCH_ID,
    taskRef: { taskId: TASK_ID },
    mode: 'auto',
    stage: phase === 'running' ? 'fetching' : 'terminal',
    outcome: phase === 'running' ? null : 'completed',
    contentState: phase === 'deleted' ? 'deleted' : 'active',
    version: phase === 'running' ? 1 : phase === 'finished' ? 2 : 3,
    capabilities: capabilities(phase),
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: phase === 'running' ? null : NOW,
  };
}

function detail(phase: Phase): Record<string, unknown> {
  if (phase === 'deleted') return { ...summary(phase), tombstoneLabel: 'Research source deleted' };
  return {
    ...summary(phase),
    question: QUESTION,
    admittedBudget: presets.auto,
    consumedBudget: consumed(phase),
    extensionAccepted: false,
    sourceCount: phase === 'running' ? 1 : 2,
    failureClass: null,
    artifactRefs: phase === 'finished' ? [{ artifactId: ARTIFACT_ID }] : [],
    citations: phase === 'finished'
      ? [
          { kind: 'web', sourceId: 'source-1', label: 'Best commuter e-bikes under €2,000', url: 'https://cyclists.example/commuter-e-bikes', retrievedAt: NOW, locator: null },
          { kind: 'web', sourceId: 'source-2', label: 'Battery range in winter: what to expect', url: 'https://consumertest.example/winter-range', retrievedAt: NOW, locator: null },
        ]
      : [],
  };
}

function evidence(phase: Phase): Record<string, unknown> {
  const item = (sourceId: string, label: string, url: string) => ({
    sourceId, label, url, publisher: null, retrievedAt: NOW, mediaType: 'text/html', extractionMethod: 'static', freshnessAt: null, locators: [],
  });
  const items = [item('source-1', 'Best commuter e-bikes under €2,000', 'https://cyclists.example/commuter-e-bikes')];
  if (phase === 'finished') items.push(item('source-2', 'Battery range in winter: what to expect', 'https://consumertest.example/winter-range'));
  return { items, nextCursor: null };
}

const artifact = {
  id: ARTIFACT_ID,
  kind: 'research_report',
  title: 'Best e-bikes under €2,000 · Report',
  mediaType: 'text/markdown; charset=utf-8',
  contentState: 'active',
  currentRevision: 1,
  version: 1,
  capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
  createdAt: NOW,
  updatedAt: NOW,
  lineage: { taskId: TASK_ID, runId: null, conversationId: null, workspaceId: null },
  revision: { revision: 1, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount: 160, creatorComponent: 'aura.research.coordinator@1', previousRevision: null, createdAt: NOW },
};

// The backend report format: a heading, the question, then one bullet per finding with source tags.
const REPORT = `# Research report\n\n${QUESTION}\n\n- Mid-drive motors handle hills better on a daily commute [source:source-1]\n- Expect about 20% less battery range in winter [source:source-2]\n`;

async function installFixture(page: Page): Promise<Fixture> {
  let release: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => { release = resolve; });
  const fixture: Fixture = {
    phase: 'idle',
    createBodies: [],
    deleteBodies: [],
    finish: () => { fixture.phase = 'finished'; release(); },
  };

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (body: unknown, status = 200): Promise<void> => route.fulfill({ status, headers: { 'cache-control': 'no-store' }, json: body });

    if (url.pathname === '/api/v1/auth/session') {
      return json({
        principal: { issuer: 'synthetic', subject: 'library-owner', displayName: 'Library Owner' },
        csrfToken: 'library-csrf',
        idleExpiresAt: '2099-11-26T10:00:00Z',
        absoluteExpiresAt: '2099-11-27T10:00:00Z',
      });
    }
    if (url.pathname === '/api/v1/models') {
      return json({
        models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }],
        defaultModelId: 'fixture-model',
        observedAt: NOW,
      });
    }
    if (url.pathname === '/api/v1/agents') return json({ items: [] });
    if (url.pathname === '/api/v1/conversations' && method === 'GET') return json({ items: [], nextCursor: null });
    if (url.pathname === '/api/v1/notifications') return json({ items: [], nextCursor: null, unacknowledgedCount: 0 });
    if (url.pathname === '/api/v1/tasks' && method === 'GET') return json({ items: [], nextCursor: null });

    if (url.pathname === '/api/v1/research/settings') {
      return json({ version: 1, presets: Object.entries(presets).map(([mode, budget]) => ({ mode, maximum: budget, defaults: budget })), updatedAt: NOW });
    }
    if (url.pathname === '/api/v1/research' && method === 'GET') {
      return json({ items: fixture.phase === 'idle' ? [] : [summary(fixture.phase)], nextCursor: null });
    }
    if (url.pathname === '/api/v1/research' && method === 'POST') {
      fixture.createBodies.push(JSON.parse(request.postData() ?? '{}'));
      fixture.phase = 'running';
      return json({ researchId: RESEARCH_ID, taskRef: { taskId: TASK_ID }, mode: 'auto', admissionState: 'admitted', admittedBudget: presets.auto, version: 1, createdAt: NOW }, 202);
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}` && method === 'GET') return json(detail(fixture.phase));
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/evidence`) {
      return fixture.phase === 'deleted' ? json({ detail: 'gone' }, 404) : json(evidence(fixture.phase));
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/deletions` && method === 'POST') {
      fixture.deleteBodies.push(JSON.parse(request.postData() ?? '{}'));
      fixture.phase = 'deleted';
      return json(detail('deleted'), 202);
    }
    if (url.pathname === `/api/v1/tasks/${TASK_ID}/events`) {
      // Hold the stream open while the research runs; one event tells the page it changed.
      if (fixture.phase === 'running') await finished;
      const event = { eventId: 'event-1', taskId: TASK_ID, sourceKind: 'research', sourceId: RESEARCH_ID, sourceVersion: 2, occurredAt: NOW };
      return route.fulfill({
        status: 200,
        headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' },
        body: `id: ${event.eventId}\ndata: ${JSON.stringify(event)}\n\n`,
      });
    }
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}`) return json(artifact);
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}/preview`) {
      return json({ artifactId: ARTIFACT_ID, revision: 1, mediaType: 'text/markdown; charset=utf-8', text: REPORT, truncated: false });
    }
    return json({ detail: 'synthetic endpoint not implemented' }, 404);
  });
  return fixture;
}

test.describe('Library › Research', () => {
  test('start a research, watch it run, read the report and delete it', async ({ page }) => {
    const fixture = await installFixture(page);
    await page.goto('/research');

    // Library header with the hub tabs, Research current.
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'Library sections' });
    await expect(tabs.getByRole('link', { name: 'Files' })).toHaveAttribute('href', '/documents');
    await expect(tabs.getByRole('link', { name: 'Made by Aura' })).toHaveAttribute('href', '/artifacts');
    await expect(tabs.getByRole('link', { name: 'Research' })).toHaveAttribute('aria-current', 'page');

    // Start box: nothing to start until a question is typed.
    await expect(page.getByRole('heading', { name: 'Start research' })).toBeVisible();
    const start = page.getByRole('button', { name: 'Start research' });
    await expect(start).toBeDisabled();
    await expect(page.getByText('No research yet')).toBeVisible();

    await page.getByLabel('What do you want to know?').fill(QUESTION);
    await page.getByRole('radio', { name: /Standard/ }).check();
    await expect(page.getByText('About 5 min · 12 sources · recommended')).toBeVisible();
    await expect(start).toBeEnabled();
    await start.click();

    // Admitted: the report drawer opens on /research/:id while it runs.
    await expect(page).toHaveURL(new RegExp(`/research/${RESEARCH_ID}$`));
    expect(fixture.createBodies).toEqual([expect.objectContaining({ question: QUESTION, mode: 'auto' })]);
    await expect(page.getByRole('status').filter({ hasText: 'Research started.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'See in Tasks' }).or(page.getByRole('button', { name: 'See in Tasks' })).first()).toBeVisible();

    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('heading', { name: QUESTION })).toBeVisible();
    await expect(drawer.getByText('Running', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Reading sources · 6 of 12')).toBeVisible();
    const steps = drawer.getByRole('list', { name: 'Progress' });
    for (const step of ['Planning', 'Searching the web', 'Reading sources', 'Checking facts', 'Writing the report']) {
      await expect(steps.getByText(step, { exact: true })).toBeVisible();
    }
    await expect(steps.locator('[aria-current="step"]')).toContainText('Reading sources');
    await expect(drawer.getByText('9 searches so far')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Stop research' })).toBeVisible();

    // The research finishes: the task stream reports a change and the page re-reads it.
    fixture.finish();
    await expect(drawer.getByText('Research finished')).toBeVisible();
    await expect(drawer.getByText('Finished', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Saved to Made by Aura' })).toHaveAttribute('href', new RegExp(`/artifacts/${ARTIFACT_ID}$`));
    await expect(drawer.getByRole('heading', { name: /key findings/i })).toBeVisible();
    await expect(drawer.getByText('Mid-drive motors handle hills better on a daily commute')).toBeVisible();
    await expect(drawer.getByText('Expect about 20% less battery range in winter')).toBeVisible();
    // The question paragraph of the report is not repeated as a summary.
    await expect(drawer.getByText(QUESTION, { exact: true })).toHaveCount(1);
    await expect(drawer.getByRole('heading', { name: /sources \(2\)/i })).toBeVisible();
    const firstSource = drawer.getByRole('link', { name: 'Best commuter e-bikes under €2,000' });
    await expect(firstSource).toHaveAttribute('href', 'https://cyclists.example/commuter-e-bikes');
    await expect(firstSource).toHaveAttribute('rel', /noopener/);
    await expect(drawer.getByText('consumertest.example')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Stop research' })).toHaveCount(0);

    // Delete: confirm in the dialog, then the deleted state and toast.
    await drawer.getByRole('button', { name: 'Delete research' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete this research?' });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByText("The question, sources and excerpts are removed from Aura. You can't undo this.")).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Keep research' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Delete research' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Research deleted.' })).toBeVisible();
    expect(fixture.deleteBodies).toEqual([{ expectedVersion: 2, deleteLinkedArtifacts: false }]);
    await expect(confirm).toBeHidden();
    await expect(page.getByText('Mid-drive motors handle hills better on a daily commute')).toHaveCount(0);
  });
});
