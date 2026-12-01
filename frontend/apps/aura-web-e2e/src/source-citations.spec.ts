import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

/**
 * Source citations view (CHAT-33, CHAT-34): the numbered source chips and inline markers of a chat
 * answer open the "Sources" panel on that source, with the supporting passage highlighted.
 * Every /api/v1 call is answered here, the same way aura0153-governed-product-ux.spec.ts does it.
 */

const NOW = '2026-11-26T10:00:00.000Z';
const READ_AT = '2026-11-23T09:30:00.000Z';
const CONVERSATION_ID = '0c17a710-0000-4000-8000-000000000001';
const USER_MESSAGE_ID = '0c17a710-0000-4000-8000-000000000002';
const ANSWER_ID = '0c17a710-0000-4000-8000-000000000003';
const DOCUMENT_ID = '0c17a710-0000-4000-8000-000000000004';
const TASK_ID = '0c17a710-0000-4000-8000-000000000005';
const RESEARCH_ID = '0c17a710-0000-4000-8000-000000000006';
const DEPTH_SOURCE_ID = '0c17a710-0000-4000-8000-000000000007';
const FROST_SOURCE_ID = '0c17a710-0000-4000-8000-000000000008';
const LOCATOR = 'section:2';

const DEPTH_URL = 'https://example.org/guides/raised-bed-depth';
const DEPTH_LABEL = 'How deep should a raised bed be?';

const FILE_PASSAGE = {
  documentId: DOCUMENT_ID,
  filename: 'Garden plan 2026.pdf',
  locator: LOCATOR,
  before: 'The back of the garden gets sun from late morning until evening, so the beds go along the south fence.',
  text: 'Build the four raised beds 30 cm deep and fill them with two parts topsoil to one part compost.',
  after: 'Leave paths of at least 45 cm between the beds so the wheelbarrow fits.',
};

// The answer's claim for the depth source is "Carrots and parsnips need a bed at least 40 cm deep";
// the second sentence of the first excerpt matches it best, so that sentence is highlighted.
const DEPTH_BEST_SENTENCE = 'Carrots, parsnips and other long roots need a bed at least 40 cm deep.';
const DEPTH_EVIDENCE = {
  sourceId: DEPTH_SOURCE_ID,
  label: DEPTH_LABEL,
  url: DEPTH_URL,
  publisher: 'Example Gardening',
  retrievedAt: READ_AT,
  locator: null,
  excerpts: [
    `Most salad crops and herbs root in the top 20 to 30 cm. ${DEPTH_BEST_SENTENCE} Deeper beds also dry out more slowly in summer.`,
    'Line the bottom with cardboard to stop weeds coming up.',
    'Peas and broad beans can be sown a few weeks before the last frost.',
  ],
  truncated: false,
};

const ANSWER = [
  'Build the raised beds 30 cm deep, as your garden plan says.',
  '',
  `- Carrots and parsnips need a bed at least 40 cm deep [source:${DEPTH_SOURCE_ID}]`,
  `- In mild coastal areas the last frost is usually in early April [source:${FROST_SOURCE_ID}]`,
  '',
].join('\n');

function session() {
  return { principal: { issuer: 'synthetic', subject: 'citations-owner', displayName: 'Fixture Owner' }, csrfToken: 'citations-csrf', idleExpiresAt: '2099-11-26T10:00:00Z', absoluteExpiresAt: '2099-11-27T10:00:00Z' };
}

function conversationSummary() {
  return { id: CONVERSATION_ID, title: 'Raised beds for the garden', agentProfileId: 'aura', agentRevisionId: 'aura-1', modelId: 'fixture-model', version: 1, createdAt: NOW, updatedAt: NOW, archivedAt: null, currentRun: null };
}

function conversationDetail() {
  return {
    ...conversationSummary(),
    recentRuns: [],
    messages: [
      { id: USER_MESSAGE_ID, conversationId: CONVERSATION_ID, role: 'user', content: 'How deep should the raised beds in my garden plan be?', state: 'complete', runId: null, createdAt: NOW, updatedAt: NOW },
      {
        id: ANSWER_ID,
        conversationId: CONVERSATION_ID,
        role: 'assistant',
        content: ANSWER,
        state: 'complete',
        runId: null,
        // File sources are numbered first (1), then web sources in this order (2, 3).
        citations: [{ documentId: DOCUMENT_ID, displayLabel: 'Garden plan', locator: LOCATOR }],
        webCitations: [
          { kind: 'web', sourceId: DEPTH_SOURCE_ID, label: DEPTH_LABEL, url: DEPTH_URL, retrievedAt: READ_AT, locator: null },
          { kind: 'web', sourceId: FROST_SOURCE_ID, label: 'Last frost dates by region', url: 'https://frost-dates.example.net/coastal', retrievedAt: READ_AT, locator: null },
        ],
        taskRefs: [{ taskId: TASK_ID }],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
  };
}

function researchTask() {
  return { id: TASK_ID, sourceKind: 'research', sourceId: RESEARCH_ID, sourceVersion: 2, status: 'completed', sourceStatus: 'completed', sourceOutcome: 'completed', stage: 'persisting', progress: 1, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: true }, routeKey: 'research_detail', createdAt: NOW, updatedAt: NOW, displayLabel: 'Raised bed research', failureClass: null, recoveryAction: null, artifactRefs: [] };
}

type RecordedRequest = { readonly method: string; readonly path: string; readonly search: string };
type Fixture = { readonly requests: RecordedRequest[]; failNextPassage: boolean };

async function installFixture(page: Page, options: { readonly failFirstPassage?: boolean } = {}): Promise<Fixture> {
  const fixture: Fixture = { requests: [], failNextPassage: options.failFirstPassage ?? false };
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    fixture.requests.push({ method, path: url.pathname, search: url.search });
    const json = (body: unknown, status = 200): Promise<void> => route.fulfill({ status, headers: { 'cache-control': 'no-store' }, json: body });

    if (url.pathname === '/api/v1/auth/session') return json(session());
    if (url.pathname === '/api/v1/models') return json({ models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model', observedAt: NOW });
    if (url.pathname === '/api/v1/agents' || url.pathname === '/api/v1/personas') return json({ items: [] });
    if (url.pathname === '/api/v1/approvals/stream' || url.pathname === '/api/v1/notifications/stream') {
      // Keep live streams open so the shell doesn't show a reconnecting state.
      await new Promise<void>(() => undefined);
      return route.abort();
    }
    if (url.pathname === '/api/v1/notifications') return json({ items: [], nextCursor: null, unacknowledgedCount: 0 });
    if (url.pathname === '/api/v1/conversations' && method === 'GET') return json({ items: [conversationSummary()], nextCursor: null });
    if (url.pathname === `/api/v1/conversations/${CONVERSATION_ID}` && method === 'GET') return json(conversationDetail());

    // The three reads behind the passages (contracts/openapi/aura-v1.yaml).
    if (url.pathname === `/api/v1/documents/${DOCUMENT_ID}/passages` && method === 'GET') {
      if (url.searchParams.get('locator') !== LOCATOR) return json({ detail: 'unexpected locator' }, 422);
      if (fixture.failNextPassage) {
        fixture.failNextPassage = false;
        return json({ title: 'Service unavailable' }, 503);
      }
      return json(FILE_PASSAGE);
    }
    if (url.pathname === `/api/v1/tasks/${TASK_ID}` && method === 'GET') return json(researchTask());
    if (url.pathname === `/api/v1/tasks/${TASK_ID}/events`) return route.fulfill({ status: 200, headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' }, body: '' });
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/evidence/${DEPTH_SOURCE_ID}` && method === 'GET') return json(DEPTH_EVIDENCE);
    if (url.pathname.startsWith(`/api/v1/research/${RESEARCH_ID}/evidence/`)) return json({ title: 'Not found' }, 404);

    if (url.pathname.startsWith('/api/v1/integrations/calendar/')) return json({ detail: 'fixture endpoint not implemented' }, 404);
    // Every other read loads as empty, so the rest of the page renders calmly.
    if (method === 'GET') return json({ items: [], nextCursor: null });
    return json({ detail: 'fixture endpoint not implemented' }, 404);
  });
  return fixture;
}

const sourcesPanel = (page: Page): Locator => page.getByRole('dialog', { name: 'Sources' });
/** The numbered source chip of the file under the answer ("Source 1: Garden plan, section 2. Show the passage"). */
const fileSourceButton = (page: Page): Locator => page.getByRole('button', { name: /^Source 1\b/ });
/** The inline marker after the first finding ("Source 2, show where this came from"). */
const depthMarker = (page: Page): Locator => page.getByRole('button', { name: /^Source 2, show where this came from/ });

async function openChat(page: Page): Promise<void> {
  await page.goto(`/conversation/${CONVERSATION_ID}`);
  await expect(page.getByText('Build the raised beds 30 cm deep, as your garden plan says.')).toBeVisible();
}

test.describe('Source citations', () => {
  // Playwright needs a destructured fixtures object here; `page` is the cheapest one every test uses anyway.
  test.beforeEach(async ({ page }, testInfo) => {
    void page;
    test.skip(testInfo.project.name !== 'desktop', 'Runs once in desktop; the phone test sets its own size.');
  });

  test('a source chip opens the file passage, Escape closes and focus goes back', async ({ page }) => {
    const fixture = await installFixture(page);
    await openChat(page);

    // Markers sit inline in the answer: the file is source 1, the two web pages are 2 and 3.
    await expect(depthMarker(page)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Source 3, show where this came from/ })).toBeVisible();

    const chip = fileSourceButton(page);
    await expect(chip).toHaveCount(1);
    await chip.click();

    const panel = sourcesPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Sources', level: 2 })).toBeVisible();
    await expect(panel.getByText('File in your Library · section 2')).toBeVisible();
    // The file name comes back with the passage and replaces the server label.
    await expect(panel.getByText('Garden plan 2026.pdf')).toBeVisible();
    // The passage is highlighted; the text around it is shown too.
    await expect(panel.locator('mark')).toHaveText(FILE_PASSAGE.text);
    await expect(panel.getByText(FILE_PASSAGE.before)).toBeVisible();
    await expect(panel.getByText(FILE_PASSAGE.after)).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Open in Library' })).toHaveAttribute('href', `/documents/${DOCUMENT_ID}`);
    expect(fixture.requests.filter((request) => request.path === `/api/v1/documents/${DOCUMENT_ID}/passages`).map((request) => new URLSearchParams(request.search).get('locator'))).toEqual([LOCATOR]);

    const axe = await new AxeBuilder({ page }).include('aura-citations-panel').analyze();
    expect(axe.violations, 'Sources panel has accessibility violations').toEqual([]);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(chip).toBeFocused();
  });

  test('a marker opens the web passage, and Open web page asks before leaving Aura', async ({ page }) => {
    const fixture = await installFixture(page);
    const popups: Page[] = [];
    page.on('popup', (popup) => popups.push(popup));
    await openChat(page);

    const marker = depthMarker(page);
    await marker.click();
    const panel = sourcesPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByText(DEPTH_LABEL)).toBeVisible();
    await expect(panel.getByText(/^Web page · example\.org · read /)).toBeVisible();

    // The chat answer only knows the task; the task names the research, which holds the excerpts.
    await expect(panel.locator('mark')).toHaveText(DEPTH_BEST_SENTENCE);
    expect(fixture.requests.some((request) => request.path === `/api/v1/tasks/${TASK_ID}`)).toBe(true);
    expect(fixture.requests.filter((request) => request.path === `/api/v1/research/${RESEARCH_ID}/evidence/${DEPTH_SOURCE_ID}`)).toHaveLength(1);
    await expect(panel.getByText('More from this page (2)')).toBeVisible();

    const openWebPage = panel.getByRole('button', { name: 'Open web page' });
    await openWebPage.click();
    await expect(openWebPage).toHaveAttribute('aria-expanded', 'true');
    const warning = panel.getByRole('group', { name: "You're leaving Aura" });
    await expect(warning).toBeVisible();
    await expect(warning.getByText(DEPTH_URL, { exact: true })).toBeVisible();
    await expect(warning.getByText('example.org', { exact: true })).toBeVisible();
    await expect(warning.getByText("Web pages aren't checked by Aura. Only continue if you trust this site.")).toBeVisible();
    const openPage = warning.getByRole('link', { name: /^Open page/ });
    await expect(openPage).toHaveAttribute('href', DEPTH_URL);
    await expect(openPage).toHaveAttribute('target', '_blank');
    await expect(openPage).toHaveAttribute('rel', /noopener/);

    await warning.getByRole('button', { name: 'Cancel' }).click();
    await expect(warning).toBeHidden();
    await expect(openWebPage).toHaveAttribute('aria-expanded', 'false');
    await expect(openWebPage).toBeFocused();
    expect(popups).toHaveLength(0);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(marker).toBeFocused();
  });

  test("a passage that couldn't load says so and loads again with Try again", async ({ page }) => {
    const fixture = await installFixture(page, { failFirstPassage: true });
    await openChat(page);

    await fileSourceButton(page).click();
    const panel = sourcesPanel(page);
    await expect(panel.getByText("Couldn't load this passage. The answer itself isn't affected.")).toBeVisible();
    // The answer is untouched.
    await expect(page.getByText('Build the raised beds 30 cm deep, as your garden plan says.')).toBeVisible();

    await panel.getByRole('button', { name: 'Try again' }).click();
    await expect(panel.locator('mark')).toHaveText(FILE_PASSAGE.text);
    expect(fixture.requests.filter((request) => request.path === `/api/v1/documents/${DOCUMENT_ID}/passages`)).toHaveLength(2);

    await panel.getByRole('button', { name: 'Close sources' }).click();
    await expect(panel).toBeHidden();
    await expect(fileSourceButton(page)).toBeFocused();
  });

  test('opens as a bottom sheet inside a 375px phone screen', async ({ page }) => {
    await installFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openChat(page);

    await depthMarker(page).click();
    const panel = sourcesPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.locator('mark')).toHaveText(DEPTH_BEST_SENTENCE);
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();
        return Boolean(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= 376 && box.y + box.height <= 813 && box.width >= 374);
      })
      .toBe(true);
    // A sheet, not a full screen: it is anchored to the bottom edge.
    const box = await panel.boundingBox();
    expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBeGreaterThanOrEqual(811);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // The close button stays big enough to tap.
    const close = panel.getByRole('button', { name: 'Close sources' });
    expect((await close.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    await close.click();
    await expect(panel).toBeHidden();
  });
});
