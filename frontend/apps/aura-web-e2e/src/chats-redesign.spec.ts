import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Redesigned Chats (slice UI2, CHAT-01..26): start a chat from a starter, send a message, save an
 * answer to Library, pin / rename / archive from All chats with Undo, open Chat details, and the
 * not-owner page. Every API call is answered by the stateful in-memory fixture below.
 */

const isoNow = (): string => new Date().toISOString();
const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

const session = {
  principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Sam' },
  csrfToken: 'fixture-csrf',
  idleExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  absoluteExpiresAt: new Date(Date.now() + 7_200_000).toISOString(),
};

const agentRevision = {
  id: 'agent-rev-1',
  profileId: 'general',
  revision: 1,
  displayName: 'Aura',
  purpose: 'General help',
  instructions: 'Help the owner.',
  personaRevisionId: null,
  promptBundleRevisionId: 'bundle-1',
  modelPolicyRevisionId: 'policy-1',
  createdAt: minutesAgo(10_000),
};

type Json = Record<string, unknown>;

interface ChatRecord {
  summary: Json;
  messages: Json[];
  runs: Json[];
}

interface ChatsFixture {
  sessionStatus?: number;
  chats: ChatRecord[];
  requests: Array<{ readonly method: string; readonly path: string; readonly body: Json | null }>;
  nextId: number;
}

function summary(id: string, title: string, updatedMinutesAgo: number, extra: Json = {}): Json {
  const at = minutesAgo(updatedMinutesAgo);
  return {
    id,
    title,
    agentProfileId: 'general',
    agentRevisionId: 'agent-rev-1',
    modelId: 'fixture-chat',
    version: 1,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    pinned: false,
    pinnedAt: null,
    currentRun: null,
    ...extra,
  };
}

function message(id: string, conversationId: string, role: 'user' | 'assistant', content: string, runId: string): Json {
  return { id, conversationId, role, content, state: 'complete', runId, createdAt: isoNow(), updatedAt: isoNow() };
}

function run(id: string, conversationId: string, userMessageId: string, assistantMessageId: string | null, status: 'running' | 'completed'): Json {
  return {
    id,
    conversationId,
    userMessageId,
    assistantMessageId,
    status,
    agentRevisionId: 'agent-rev-1',
    modelPolicyRevisionId: 'policy-1',
    provider: 'ollama',
    modelId: 'fixture-chat',
    retryOfRunId: null,
    createdAt: isoNow(),
    startedAt: isoNow(),
    finishedAt: status === 'completed' ? isoNow() : null,
    error: null,
  };
}

/** A chat with one finished question and answer. */
function chatWithAnswer(id: string, title: string, updatedMinutesAgo: number): ChatRecord {
  const runId = `run-${id}`;
  return {
    summary: summary(id, title, updatedMinutesAgo),
    messages: [
      message(`${id}-user-1`, id, 'user', 'What should I bring to a picnic?', runId),
      message(`${id}-answer-1`, id, 'assistant', 'Bring a blanket, water, sandwiches and some fruit.', runId),
    ],
    runs: [run(runId, id, `${id}-user-1`, `${id}-answer-1`, 'completed')],
  };
}

const REPLY = 'Here is a simple plan for your week.';

function sse(runId: string, conversationId: string, answer: Json): string {
  const base = { schemaVersion: 1, runId, conversationId, occurredAt: isoNow() };
  return [
    `id: 1\nevent: assistant.snapshot\ndata: ${JSON.stringify({ ...base, eventId: `${runId}-e1`, sequence: 1, eventType: 'assistant.snapshot', data: { message: answer } })}\n\n`,
    `id: 2\nevent: run.status\ndata: ${JSON.stringify({ ...base, eventId: `${runId}-e2`, sequence: 2, eventType: 'run.status', data: { status: 'completed', startedAt: isoNow(), finishedAt: isoNow() } })}\n\n`,
  ].join('');
}

async function installChatsFixture(page: Page, overrides: Partial<ChatsFixture> = {}): Promise<ChatsFixture> {
  const fixture: ChatsFixture = {
    chats: [
      chatWithAnswer('chat-picnic', 'Picnic checklist', 5),
      chatWithAnswer('chat-budget', 'Monthly budget ideas', 60 * 30),
      chatWithAnswer('chat-books', 'Books for a long flight', 60 * 24 * 20),
    ],
    requests: [],
    nextId: 1,
    ...overrides,
  };

  const find = (id: string): ChatRecord | undefined => fixture.chats.find((chat) => chat.summary['id'] === id);

  /** Records a finished run (question + answer) on a chat and returns the accepted payload. */
  const accept = (chat: ChatRecord, text: string): { accepted: Json; runId: string } => {
    const n = fixture.nextId++;
    const id = String(chat.summary['id']);
    const runId = `run-new-${n}`;
    const user = message(`${id}-user-new-${n}`, id, 'user', text, runId);
    const answer = message(`${id}-answer-new-${n}`, id, 'assistant', REPLY, runId);
    chat.messages.push(user, answer);
    chat.runs.push(run(runId, id, String(user['id']), String(answer['id']), 'completed'));
    chat.summary = { ...chat.summary, version: Number(chat.summary['version']) + 1, updatedAt: isoNow() };
    return { accepted: { conversation: chat.summary, userMessage: user, run: run(runId, id, String(user['id']), null, 'running') }, runId };
  };

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body: Json | null = null;
    try { body = request.postDataJSON() as Json | null; } catch { body = null; }
    fixture.requests.push({ method, path, body });

    if (path === '/api/v1/auth/session') {
      if (fixture.sessionStatus) return route.fulfill({ status: fixture.sessionStatus, json: { detail: 'This account cannot open this Aura.' } });
      return route.fulfill({ json: session });
    }
    if (path === '/api/v1/models') {
      return route.fulfill({ json: { models: [{ id: 'fixture-chat', displayName: 'Fixture chat', provider: 'ollama', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-chat', observedAt: isoNow() } });
    }
    if (path === '/api/v1/agents' && method === 'GET') {
      return route.fulfill({ json: { items: [{ id: 'general', status: 'active', version: 1, currentRevision: agentRevision, revisions: [] }] } });
    }
    if (path === '/api/v1/agents/general' && method === 'GET') {
      return route.fulfill({ json: { id: 'general', status: 'active', version: 1, displayName: 'Aura', createdAt: agentRevision.createdAt, updatedAt: agentRevision.createdAt, currentRevision: agentRevision, revisions: [agentRevision] } });
    }
    if (path === '/api/v1/personas') return route.fulfill({ json: { items: [] } });

    // ---- Chats list, with the All chats filters ----------------------------------------------
    if (path === '/api/v1/conversations' && method === 'GET') {
      const archiveState = url.searchParams.get('archiveState') ?? 'active';
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const items = fixture.chats
        .map((chat) => chat.summary)
        .filter((item) => (archiveState === 'all' ? true : archiveState === 'archived' ? item['archivedAt'] !== null : item['archivedAt'] === null))
        .filter((item) => !q || String(item['title']).toLowerCase().includes(q))
        .sort((left, right) => Date.parse(String(right['updatedAt'])) - Date.parse(String(left['updatedAt'])));
      return route.fulfill({ json: { items, nextCursor: null } });
    }

    // ---- Starting a chat ----------------------------------------------------------------------
    if (path === '/api/v1/conversations' && method === 'POST') {
      const id = `chat-new-${fixture.nextId}`;
      const chat: ChatRecord = { summary: summary(id, 'Plan my week', 0), messages: [], runs: [] };
      fixture.chats.unshift(chat);
      const { accepted } = accept(chat, String(body?.['message'] ?? ''));
      return route.fulfill({ status: 201, json: accepted });
    }

    const runsMatch = /^\/api\/v1\/conversations\/([^/]+)\/runs$/u.exec(path);
    if (runsMatch && method === 'POST') {
      const chat = find(runsMatch[1]);
      if (!chat) return route.fulfill({ status: 404, json: { detail: 'not found' } });
      const { accepted } = accept(chat, String(body?.['message'] ?? ''));
      return route.fulfill({ status: 202, json: accepted });
    }

    const eventsMatch = /^\/api\/v1\/runs\/([^/]+)\/events$/u.exec(path);
    if (eventsMatch) {
      const chat = fixture.chats.find((item) => item.runs.some((r) => r['id'] === eventsMatch[1]));
      const finished = chat?.runs.find((r) => r['id'] === eventsMatch[1]);
      const answer = chat?.messages.find((m) => m['id'] === finished?.['assistantMessageId']);
      if (!chat || !answer) return route.fulfill({ status: 404, json: { detail: 'not found' } });
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse(eventsMatch[1], String(chat.summary['id']), answer) });
    }

    // ---- Save an answer to Library ------------------------------------------------------------
    const saveMatch = /^\/api\/v1\/conversations\/([^/]+)\/messages\/([^/]+)\/save-to-library$/u.exec(path);
    if (saveMatch && method === 'POST') {
      return route.fulfill({ status: 201, json: { artifactId: 'artifact-saved-1', title: 'Picnic checklist answer', createdAt: isoNow() } });
    }

    // ---- Pin, rename, archive and restore -----------------------------------------------------
    const metadataMatch = /^\/api\/v1\/conversations\/([^/]+)\/metadata$/u.exec(path);
    if (metadataMatch && method === 'PATCH') {
      const chat = find(metadataMatch[1]);
      if (!chat) return route.fulfill({ status: 404, json: { detail: 'not found' } });
      const next: Json = { ...chat.summary, version: Number(chat.summary['version']) + 1 };
      if (typeof body?.['title'] === 'string') next['title'] = body['title'];
      if (typeof body?.['pinned'] === 'boolean') { next['pinned'] = body['pinned']; next['pinnedAt'] = body['pinned'] ? isoNow() : null; }
      if (typeof body?.['archived'] === 'boolean') next['archivedAt'] = body['archived'] ? isoNow() : null;
      chat.summary = next;
      return route.fulfill({ json: next });
    }

    // ---- One chat -----------------------------------------------------------------------------
    const detailMatch = /^\/api\/v1\/conversations\/([^/]+)$/u.exec(path);
    if (detailMatch && method === 'GET') {
      const chat = find(detailMatch[1]);
      if (!chat) return route.fulfill({ status: 404, json: { detail: 'not found' } });
      return route.fulfill({ json: { ...chat.summary, messages: chat.messages, recentRuns: chat.runs, agentAssignments: [] } });
    }
    if (/^\/api\/v1\/runs\/[^/]+\/memory-activity$/u.test(path)) {
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }

    if (path === '/api/v1/approvals/stream' || path === '/api/v1/notifications/stream') {
      await new Promise<void>(() => undefined);
      return route.abort();
    }
    if (path === '/api/v1/notifications') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
    if (method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });

  return fixture;
}

const toasts = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const messageBox = (page: Page) => page.getByRole('textbox', { name: 'Message Aura' });
const chatRow = (page: Page, title: string) => page.locator('li.row').filter({ has: page.getByRole('link', { name: new RegExp(title) }) });

async function openRowMenu(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
}

async function openAllChats(page: Page): Promise<void> {
  await page.goto('/conversation?view=all');
  await expect(page.getByRole('heading', { level: 1, name: 'Chats' })).toBeVisible();
}

test.describe('Chats (redesign)', () => {
  test('starts a chat from a starter prompt', async ({ page }) => {
    const fixture = await installChatsFixture(page, { chats: [] });
    await page.goto('/conversation');
    await expect(page.getByRole('heading', { level: 1, name: 'What can I help with?' })).toBeVisible();

    await page.getByRole('button', { name: /Plan my week/ }).click();
    // A starter fills the message box and focuses it; it does not send on its own.
    await expect(messageBox(page)).toHaveValue(/Help me plan my week/);
    await expect(messageBox(page)).toBeFocused();
    expect(fixture.requests.some((item) => item.method === 'POST' && item.path === '/api/v1/conversations')).toBe(false);

    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByRole('article', { name: 'Your message' })).toContainText('Help me plan my week');
    await expect(page.getByRole('article', { name: /answer$/ }).last()).toContainText(REPLY);
    expect(fixture.requests.filter((item) => item.method === 'POST' && item.path === '/api/v1/conversations')).toHaveLength(1);
  });

  test('sends a message in an existing chat', async ({ page }) => {
    const fixture = await installChatsFixture(page);
    await page.goto('/conversation/chat-picnic');
    await expect(page.getByRole('heading', { level: 1, name: 'Picnic checklist' })).toBeVisible();

    await messageBox(page).fill('Make it vegetarian, please.');
    await page.getByRole('button', { name: 'Send message' }).click();

    await expect(page.getByRole('article', { name: 'Your message' }).last()).toContainText('Make it vegetarian, please.');
    await expect(page.getByRole('article', { name: /answer$/ }).last()).toContainText(REPLY);
    await expect(messageBox(page)).toHaveValue('');
    const sent = fixture.requests.filter((item) => item.method === 'POST' && item.path === '/api/v1/conversations/chat-picnic/runs');
    expect(sent).toHaveLength(1);
    expect(sent[0].body?.['message']).toBe('Make it vegetarian, please.');
  });

  test('saves an answer to Library and opens it from the toast', async ({ page }) => {
    const fixture = await installChatsFixture(page);
    await page.goto('/conversation/chat-picnic');
    await expect(page.getByRole('heading', { level: 1, name: 'Picnic checklist' })).toBeVisible();

    await page.getByRole('button', { name: /Save to Library/ }).first().click();
    await expect(toasts(page)).toContainText('Saved to');
    expect(fixture.requests.some((item) => item.method === 'POST' && item.path === '/api/v1/conversations/chat-picnic/messages/chat-picnic-answer-1/save-to-library')).toBe(true);

    await toasts(page).getByRole('button', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/artifacts\/artifact-saved-1$/);
  });

  test('pins a chat from All chats: it shows under Pinned and first in the sidebar', async ({ page }, testInfo) => {
    const fixture = await installChatsFixture(page);
    await openAllChats(page);
    await expect(page.getByRole('heading', { level: 2, name: 'Pinned' })).toHaveCount(0);

    await openRowMenu(page, 'Books for a long flight');
    await page.getByRole('menuitem', { name: 'Pin to top' }).click();
    await expect(toasts(page)).toContainText('Pinned to the top of your chats.');

    const pinnedGroup = page.locator('section.group').filter({ has: page.getByRole('heading', { level: 2, name: 'Pinned' }) });
    await expect(pinnedGroup.getByRole('link', { name: /Books for a long flight/ })).toBeVisible();
    const pinCall = fixture.requests.find((item) => item.method === 'PATCH' && item.path === '/api/v1/conversations/chat-books/metadata');
    expect(pinCall?.body?.['pinned']).toBe(true);

    // On phones and tablets the sidebar lives in a drawer; the list order is checked on desktop.
    if (testInfo.project.name === 'desktop') {
      const recent = page.getByRole('list', { name: 'Recent chats' }).getByRole('link');
      await expect(recent.first()).toHaveText(/Books for a long flight/);
    }
  });

  test('Undo after pinning puts the chat back', async ({ page }) => {
    const fixture = await installChatsFixture(page);
    await openAllChats(page);
    await openRowMenu(page, 'Monthly budget ideas');
    await page.getByRole('menuitem', { name: 'Pin to top' }).click();
    await toasts(page).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Pinned' })).toHaveCount(0);
    const calls = fixture.requests.filter((item) => item.method === 'PATCH' && item.path === '/api/v1/conversations/chat-budget/metadata');
    expect(calls.map((call) => call.body?.['pinned'])).toEqual([true, false]);
  });

  test('renames a chat, then Undo restores the old name', async ({ page }) => {
    await installChatsFixture(page);
    await openAllChats(page);

    await openRowMenu(page, 'Monthly budget ideas');
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const dialog = page.getByRole('dialog', { name: 'Rename chat' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Chat name' }).fill('Budget for the new flat');
    await dialog.getByRole('button', { name: 'Save' }).click();

    await expect(dialog).toBeHidden();
    await expect(toasts(page)).toContainText('Renamed to “Budget for the new flat”.');
    await expect(page.getByRole('link', { name: /Budget for the new flat/ })).toBeVisible();

    await toasts(page).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('link', { name: /Monthly budget ideas/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Budget for the new flat/ })).toHaveCount(0);
  });

  test('an empty name is not saved', async ({ page }) => {
    const fixture = await installChatsFixture(page);
    await openAllChats(page);
    await openRowMenu(page, 'Monthly budget ideas');
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const dialog = page.getByRole('dialog', { name: 'Rename chat' });
    await dialog.getByRole('textbox', { name: 'Chat name' }).fill('   ');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText('Give the chat a name.')).toBeVisible();
    expect(fixture.requests.some((item) => item.method === 'PATCH')).toBe(false);
  });

  test('archives a chat, then Undo brings it back', async ({ page }) => {
    const fixture = await installChatsFixture(page);
    await openAllChats(page);

    await openRowMenu(page, 'Picnic checklist');
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await expect(toasts(page)).toContainText('Chat archived.');
    await expect(chatRow(page, 'Picnic checklist')).toHaveCount(0);

    await toasts(page).getByRole('button', { name: 'Undo' }).click();
    await expect(chatRow(page, 'Picnic checklist')).toHaveCount(1);
    const calls = fixture.requests.filter((item) => item.method === 'PATCH' && item.path === '/api/v1/conversations/chat-picnic/metadata');
    expect(calls.map((call) => call.body?.['archived'])).toEqual([true, false]);
  });

  test('opens and closes chat details', async ({ page }) => {
    await installChatsFixture(page);
    await page.goto('/conversation/chat-picnic');
    await expect(page.getByRole('heading', { level: 1, name: 'Picnic checklist' })).toBeVisible();

    const toggle = page.getByRole('button', { name: 'Chat details' });
    await toggle.click();
    const drawer = page.getByRole('dialog', { name: 'Chat details' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Assistant', { exact: true })).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('someone who is not the owner sees "This Aura belongs to someone else"', async ({ page }) => {
    const fixture = await installChatsFixture(page, { sessionStatus: 403 });
    await page.goto('/conversation');
    await expect(page.getByRole('heading', { level: 1, name: 'This Aura belongs to someone else' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    // No chat titles or messages are fetched for the wrong account.
    expect(fixture.requests.some((item) => item.path.startsWith('/api/v1/conversations'))).toBe(false);
  });

  test('All chats works at phone width without sideways scrolling', async ({ page }) => {
    await installChatsFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openAllChats(page);
    await expect(page.getByRole('button', { name: 'Actions for Picnic checklist' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
