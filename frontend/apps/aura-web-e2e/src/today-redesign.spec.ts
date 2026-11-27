import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Redesigned Today (slice UI2, TODAY-01..08): the page loads its sections, an approval is decided
 * through the inline review step, and a reminder is ticked off with the 5 second Undo window.
 * Every API call is answered by the in-memory fixture below; no backend is needed.
 */

const isoNow = (): string => new Date().toISOString();
const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

/** A time later today (local), so the reminder lands in "Due today" and is not overdue. */
function laterToday(): string {
  const due = new Date();
  due.setHours(23, 0, 0, 0);
  if (due.getTime() - Date.now() < 10 * 60_000) return inMinutes(2);
  return due.toISOString();
}

const session = {
  principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Sam' },
  csrfToken: 'fixture-csrf',
  idleExpiresAt: inMinutes(60),
  absoluteExpiresAt: inMinutes(120),
};

interface TodayFixture {
  sessionStatus?: number;
  approvals: Array<Record<string, unknown>>;
  reminders: Array<Record<string, unknown>>;
  conversations: Array<Record<string, unknown>>;
  requests: Array<{ readonly method: string; readonly path: string }>;
}

function approval(id: string): Record<string, unknown> {
  return {
    id,
    proposalId: `proposal-${id}`,
    runId: 'run-approval',
    conversationId: 'conversation-plan',
    toolCallId: 'call-approval',
    toolId: 'reminder.create',
    toolVersion: 1,
    status: 'pending',
    executionStatus: 'not_started',
    version: 1,
    createdAt: isoNow(),
    updatedAt: isoNow(),
    expiresAt: inMinutes(60),
    decidedAt: null,
  };
}

function reminder(id: string, content: string, dueAt: string): Record<string, unknown> {
  return {
    id,
    content,
    dueAt,
    status: 'scheduled',
    version: 1,
    createdAt: inMinutes(-24 * 60),
    updatedAt: inMinutes(-24 * 60),
    firedAt: null,
    completedAt: null,
    canceledAt: null,
  };
}

function conversation(id: string, title: string, minutesAgo: number): Record<string, unknown> {
  const at = inMinutes(-minutesAgo);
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
  };
}

async function installTodayFixture(page: Page, overrides: Partial<TodayFixture> = {}): Promise<TodayFixture> {
  const fixture: TodayFixture = {
    approvals: [approval('approval-1')],
    reminders: [reminder('reminder-plants', 'Water the plants', laterToday())],
    conversations: [conversation('conversation-plan', 'Plan the garden party', 10), conversation('conversation-trip', 'Packing list for the trip', 90)],
    requests: [],
    ...overrides,
  };

  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    fixture.requests.push({ method, path });

    if (path === '/api/v1/auth/session') {
      if (fixture.sessionStatus) return route.fulfill({ status: fixture.sessionStatus, json: { detail: 'not allowed' } });
      return route.fulfill({ json: session });
    }
    if (path === '/api/v1/models') {
      return route.fulfill({ json: { models: [{ id: 'fixture-chat', displayName: 'Fixture chat', provider: 'ollama', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-chat', observedAt: isoNow() } });
    }
    if (path === '/api/v1/agents' || path === '/api/v1/personas') return route.fulfill({ json: { items: [] } });
    if (path === '/api/v1/conversations' && method === 'GET') {
      return route.fulfill({ json: { items: fixture.conversations, nextCursor: null } });
    }
    if (path.startsWith('/api/v1/conversations/') && method === 'GET') {
      const found = fixture.conversations.find((item) => path === `/api/v1/conversations/${item['id']}`);
      if (found) return route.fulfill({ json: { ...found, messages: [], recentRuns: [] } });
    }

    // Approvals: the list, the detail behind the review step, and the decision.
    if (path === '/api/v1/approvals/stream' || path === '/api/v1/notifications/stream') {
      // Keep the live streams open so Today stays "connected" during the test.
      await new Promise<void>(() => undefined);
      return route.abort();
    }
    if (path === '/api/v1/approvals' && method === 'GET') {
      return route.fulfill({ json: { items: fixture.approvals, nextCursor: null } });
    }
    const approvalMatch = /^\/api\/v1\/approvals\/([^/]+)(?:\/(approve|reject))?$/u.exec(path);
    if (approvalMatch) {
      const [, id, decision] = approvalMatch;
      const current = fixture.approvals.find((item) => item['id'] === id);
      if (!current) return route.fulfill({ status: 404, json: { detail: 'approval not found' } });
      if (!decision && method === 'GET') {
        return route.fulfill({ json: { ...current, proposal: { content: 'Water the plants', dueAt: laterToday() } } });
      }
      if (decision && method === 'POST') {
        fixture.approvals = fixture.approvals.filter((item) => item['id'] !== id);
        return route.fulfill({ json: { ...current, status: decision === 'approve' ? 'approved' : 'rejected', version: 2, decidedAt: isoNow() } });
      }
    }

    // Reminders: the list and completing one.
    if (path === '/api/v1/reminders' && method === 'GET') {
      return route.fulfill({ json: { items: url.searchParams.get('view') === 'history' ? [] : fixture.reminders, nextCursor: null } });
    }
    const completeMatch = /^\/api\/v1\/reminders\/([^/]+)\/complete$/u.exec(path);
    if (completeMatch && method === 'POST') {
      const current = fixture.reminders.find((item) => item['id'] === completeMatch[1]);
      if (!current) return route.fulfill({ status: 404, json: { detail: 'reminder not found' } });
      fixture.reminders = fixture.reminders.filter((item) => item['id'] !== completeMatch[1]);
      return route.fulfill({ json: { ...current, status: 'completed', version: 2, completedAt: isoNow() } });
    }
    const reminderMatch = /^\/api\/v1\/reminders\/([^/]+)$/u.exec(path);
    if (reminderMatch && method === 'GET') {
      const current = fixture.reminders.find((item) => item['id'] === reminderMatch[1]);
      return current ? route.fulfill({ json: current }) : route.fulfill({ status: 404, json: { detail: 'reminder not found' } });
    }

    if (path === '/api/v1/notifications') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
    if (path === '/api/v1/integrations/calendar/connection') {
      return route.fulfill({ json: { status: 'disconnected', readsEnabled: false, selectedCalendarCount: 0, connectedAt: null, updatedAt: isoNow(), lastError: null, availableActions: ['connect'] } });
    }
    // Series, memory suggestions, tasks, research and briefings: nothing to show.
    if (method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });

  return fixture;
}

const toasts = (page: Page) => page.getByRole('region', { name: 'Notifications' });

test.describe('Today (redesign)', () => {
  test('loads the greeting and every section', async ({ page }) => {
    await installTodayFixture(page);
    await page.goto('/today');

    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Ask Aura anything' })).toBeVisible();
    for (const name of ['Needs you', 'Reminders', 'Pick up where you left off']) {
      await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    }
    await expect(page.getByRole('complementary', { name: 'Your day' })).toBeVisible();

    await expect(page.getByText('Create a reminder', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Water the plants' })).toBeVisible();
    await expect(page.getByText('Plan the garden party')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open inbox' })).toHaveAttribute('href', '/approvals');
    await expect(page.getByRole('link', { name: 'All reminders' }).first()).toHaveAttribute('href', '/reminders');
  });

  test('shows the caught-up state when nothing needs you', async ({ page }) => {
    await installTodayFixture(page, { approvals: [], reminders: [] });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 2, name: "You're all caught up" })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Plan my week' })).toBeVisible();
  });

  test('approves a request through the review step', async ({ page }) => {
    const fixture = await installTodayFixture(page);
    await page.goto('/today');

    const needsYou = page.locator('section[aria-labelledby="today-needs-you-h"]');
    await needsYou.getByRole('button', { name: 'Approve', exact: true }).click();

    // Nothing is sent until the review step is confirmed.
    await expect(needsYou.getByText('If you approve, Aura will:')).toBeVisible();
    expect(fixture.requests.some((item) => item.method === 'POST' && item.path.endsWith('/approve'))).toBe(false);

    await needsYou.getByRole('button', { name: 'Yes, approve' }).click();
    await expect(toasts(page)).toContainText('Approved. "Create a reminder" will continue.');
    await expect(toasts(page).getByRole('button', { name: 'View' })).toBeVisible();
    await expect.poll(() => fixture.requests.filter((item) => item.method === 'POST' && item.path === '/api/v1/approvals/approval-1/approve').length).toBe(1);
  });

  test('cancelling the review step sends nothing', async ({ page }) => {
    const fixture = await installTodayFixture(page);
    await page.goto('/today');

    const needsYou = page.locator('section[aria-labelledby="today-needs-you-h"]');
    await needsYou.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(needsYou.getByText('If you approve, Aura will:')).toBeVisible();
    await needsYou.getByRole('button', { name: 'Cancel' }).click();
    await expect(needsYou.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
    expect(fixture.requests.some((item) => item.method === 'POST' && item.path.startsWith('/api/v1/approvals/'))).toBe(false);
  });

  test('ticks off a reminder and Undo keeps it', async ({ page }) => {
    const fixture = await installTodayFixture(page);
    await page.clock.install();
    await page.goto('/today');

    const tick = page.getByRole('checkbox', { name: 'Mark done: Water the plants' });
    await tick.check();
    await expect(tick).toBeChecked();
    await expect(toasts(page)).toContainText('Done: "Water the plants".');

    await toasts(page).getByRole('button', { name: 'Undo' }).click();
    await expect(tick).not.toBeChecked();
    // Wait past the 5 second window: Undo means nothing was saved.
    await page.clock.runFor(6_000);
    expect(fixture.requests.some((item) => item.path.endsWith('/complete'))).toBe(false);
  });

  test('ticks off a reminder and saves it when the Undo window ends', async ({ page }) => {
    const fixture = await installTodayFixture(page);
    await page.goto('/today');

    await page.getByRole('checkbox', { name: 'Mark done: Water the plants' }).check();
    await expect(toasts(page)).toContainText('Done: "Water the plants".');
    await expect
      .poll(() => fixture.requests.filter((item) => item.method === 'POST' && item.path === '/api/v1/reminders/reminder-plants/complete').length, { timeout: 10_000 })
      .toBe(1);
  });

  test('works at phone width without sideways scrolling', async ({ page }) => {
    await installTodayFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 2, name: 'Needs you' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  // The shell has an `accessDenied` input for the not-owner page, but app.component does not bind it
  // yet, so Today shows its own "Today isn't available right now" gate. Enable once it is wired.
  test.fixme('someone who is not the owner sees the not-owner page on Today', async ({ page }) => {
    await installTodayFixture(page, { sessionStatus: 403 });
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1, name: 'This Aura belongs to someone else' })).toBeVisible();
  });
});
