import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const session = { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T09:00:00Z' };
const now = new Date().toISOString();
const heartbeat = 'event: heartbeat\ndata: {"schemaVersion":1,"eventType":"heartbeat","occurredAt":"2099-10-08T09:00:00.000Z"}\n\n';

type Handler = (route: Route, url: URL, method: string) => Promise<unknown> | unknown;

/** Routes the shell's own calls and lets each test answer the notification and reminder calls. */
async function fixture(page: Page, handler: Handler, options: { stream?: Handler } = {}): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: session });
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: now } });
    if (url.pathname.endsWith('/agents') || url.pathname.endsWith('/personas')) return route.fulfill({ json: { items: [] } });
    if (url.pathname.endsWith('/conversations') || url.pathname.endsWith('/approvals')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/notifications/stream')) return options.stream ? options.stream(route, url, method) : route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: heartbeat });
    const handled = await handler(route, url, method);
    if (handled !== undefined) return handled;
    if (url.pathname.endsWith('/reminders') && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
}

const reminderUpdate = (id: string, reminderId: string, extra: Record<string, unknown> = {}) => ({ id, reminderId, status: 'delivered', version: 1, createdAt: now, updatedAt: now, deliveredAt: now, acknowledgedAt: null, ...extra });
const reminder = (id: string, content: string, extra: Record<string, unknown> = {}) => ({ id, content, dueAt: now, status: 'fired', version: 1, createdAt: now, updatedAt: now, firedAt: now, completedAt: null, canceledAt: null, ...extra });
const listOf = (items: ReadonlyArray<{ readonly status: string }>, status: string | null) => ({ items: items.filter((item) => !status || item.status === status), nextCursor: null, unacknowledgedCount: items.filter((item) => item.status === 'delivered').length });

test.describe('Inbox › Updates', () => {
  test('marks every unread update as read, shows the toast and the caught-up state, and the tab count drops', async ({ page }) => {
    const updates = [reminderUpdate('n-1', 'r-1'), reminderUpdate('n-2', 'r-2'), reminderUpdate('n-3', 'r-3')];
    const acknowledged = new Set<string>();
    const bulkBodies: Array<{ deliveredUpTo?: string | null }> = [];
    const bulkKeys: string[] = [];
    const current = () => updates.map((item) => acknowledged.has(item.id) ? { ...item, status: 'acknowledged', version: 2, acknowledgedAt: now } : item);
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf(current(), url.searchParams.get('status')) });
      if (url.pathname === '/api/v1/notifications/acknowledge-all' && method === 'POST') {
        // Core's bulk call: at most 2 per call here, so the page has to repeat while hasMore.
        const body = route.request().postDataJSON() as { deliveredUpTo?: string | null };
        bulkBodies.push(body); bulkKeys.push(route.request().headers()['idempotency-key'] ?? '');
        const batch = current().filter((item) => item.status === 'delivered' && (!body.deliveredUpTo || item.deliveredAt <= body.deliveredUpTo)).slice(0, 2);
        for (const item of batch) acknowledged.add(item.id);
        const left = current().filter((item) => item.status === 'delivered').length;
        return route.fulfill({ json: { acknowledgedCount: batch.length, unacknowledgedCount: left, hasMore: left > 0 } });
      }
      return undefined;
    });

    await page.goto('/notifications');
    const tabs = page.getByRole('navigation', { name: 'Inbox sections' });
    await expect(tabs.getByRole('link', { name: /Updates/ })).toContainText('3');
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
    const markAll = page.getByRole('button', { name: /Mark all as read/ });
    await expect(markAll).toBeEnabled();
    await markAll.click();

    await expect(page.getByRole('status').filter({ hasText: 'All caught up. 3 updates marked as read.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: "You're all caught up" })).toBeVisible();
    expect(acknowledged.size).toBe(3);
    expect(bulkBodies).toHaveLength(2);
    // The cutoff is the newest delivered time the page loaded, sent exactly as Core gave it.
    expect(bulkBodies[0].deliveredUpTo).toBe(now);
    expect(new Set(bulkKeys).size).toBe(2);
    await expect(tabs.getByRole('link', { name: /Updates/ })).not.toContainText('3');
    await expect(markAll).toBeDisabled();
    // aria-disabled keeps keyboard focus on the button after the run.
    await expect(markAll).toBeFocused();
    const results = await new AxeBuilder({ page }).include('.notifications-page').analyze();
    expect(results.violations).toEqual([]);
  });

  test('reports a partial failure and Try again retries only the ones still unread', async ({ page }) => {
    const updates = [reminderUpdate('p-1', 'r-1'), reminderUpdate('p-2', 'r-2')];
    const acknowledged = new Set<string>();
    const attempts: string[] = [];
    const current = () => updates.map((item) => acknowledged.has(item.id) ? { ...item, status: 'acknowledged', version: 2, acknowledgedAt: now } : item);
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf(current(), url.searchParams.get('status')) });
      const ack = /\/notifications\/([^/]+)\/acknowledge$/.exec(url.pathname);
      if (ack && method === 'POST') {
        attempts.push(ack[1]);
        if (ack[1] === 'p-2' && attempts.filter((id) => id === 'p-2').length === 1) return route.fulfill({ status: 503, json: { detail: 'busy' } });
        acknowledged.add(ack[1]); return route.fulfill({ json: current().find((item) => item.id === ack[1]) });
      }
      return undefined;
    });

    await page.goto('/notifications');
    await page.getByRole('button', { name: /Mark all as read/ }).click();
    const partial = page.getByRole('alert').filter({ hasText: "Some updates couldn't be marked as read" });
    await expect(partial).toContainText('1 of 2 are still unread. The rest are done.');
    attempts.length = 0;
    await partial.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'All caught up. 1 update marked as read.' })).toBeVisible();
    expect(attempts).toEqual(['p-2']);
  });

  test('opens a reminder update in the side panel, marks it read, completes the reminder and resumes SSE', async ({ page }) => {
    let acknowledged = false;
    let completed = false;
    let streamRequests = 0;
    const streamHeaders: string[] = [];
    const source = reminder('reminder-notification', 'Water the plants');
    const update = () => reminderUpdate('notification-e2e', source.id, acknowledged ? { status: 'acknowledged', version: 2, acknowledgedAt: now } : {});
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([update()], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-e2e') && method === 'GET') return route.fulfill({ json: update() });
      if (url.pathname.endsWith('/notifications/notification-e2e/acknowledge') && method === 'POST') { acknowledged = true; return route.fulfill({ json: update() }); }
      if (url.pathname.endsWith('/reminders/reminder-notification') && method === 'GET') return route.fulfill({ json: completed ? { ...source, status: 'completed', version: 2, completedAt: now } : source });
      if (url.pathname.endsWith('/reminders/reminder-notification/complete') && method === 'POST') { completed = true; return route.fulfill({ json: { ...source, status: 'completed', version: 2, completedAt: now } }); }
      return undefined;
    }, {
      stream: (route) => {
        streamRequests += 1;
        streamHeaders.push(route.request().headers()['last-event-id'] ?? '');
        const event = { schemaVersion: 1, eventId: '11111111-1111-4111-8111-111111111111', eventType: 'notification.delivered', notificationId: 'notification-e2e', reminderId: source.id, status: 'delivered', notificationVersion: 1, occurredAt: now };
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: streamRequests === 1 ? `id: ${event.eventId}\nevent: notification.delivered\ndata: ${JSON.stringify(event)}\n\n` : heartbeat });
      },
    });

    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
    await page.locator('#notification-notification-e2e').click();
    const panel = page.getByRole('dialog', { name: 'Water the plants' });
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/notifications\/notification-e2e$/);
    await expect.poll(() => acknowledged).toBe(true);
    await expect(panel).toContainText('Marked as read when you opened it');
    // The opened row stays in Unread, shown as Read, until the panel closes.
    await expect(page.locator('.row.is-selected')).toHaveClass(/is-read/);

    await panel.getByRole('button', { name: 'Mark reminder done' }).click();
    await expect.poll(() => completed).toBe(true);
    await expect(page.getByRole('status').filter({ hasText: 'Reminder done.' })).toBeVisible();
    await expect(panel).toContainText('Done');

    await expect.poll(() => streamRequests).toBeGreaterThanOrEqual(2);
    expect(streamHeaders[1]).toBe('11111111-1111-4111-8111-111111111111');
    const results = await new AxeBuilder({ page }).include('aura-drawer').analyze();
    expect(results.violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.getByRole('heading', { name: "You're all caught up" })).toBeVisible();
    await expect(page.locator('#notifications-heading')).toBeFocused();
  });

  test('opens a briefing update with a safe Open briefing link', async ({ page }) => {
    let acknowledged = false;
    let briefingResultRequests = 0;
    const briefing = () => ({ id: 'notification-briefing', briefingScheduleId: 'briefing-schedule-private', briefingOccurrenceId: 'briefing-occurrence-private', briefingResultId: 'briefing-result-private', status: acknowledged ? 'acknowledged' : 'delivered', version: acknowledged ? 2 : 1, createdAt: now, updatedAt: now, deliveredAt: now, acknowledgedAt: acknowledged ? now : null });
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([briefing()], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-briefing') && method === 'GET') return route.fulfill({ json: briefing() });
      if (url.pathname.endsWith('/notifications/notification-briefing/acknowledge') && method === 'POST') { acknowledged = true; return route.fulfill({ json: briefing() }); }
      if (url.pathname.includes('/briefing-results/')) { briefingResultRequests += 1; return route.fulfill({ status: 404, json: { detail: 'not in this slice' } }); }
      return undefined;
    });

    await page.goto('/notifications');
    await page.getByRole('link', { name: /Your morning briefing is ready/ }).click();
    const panel = page.getByRole('dialog', { name: 'Your morning briefing is ready' });
    await expect(panel).toBeVisible();
    await expect.poll(() => acknowledged).toBe(true);
    const open = panel.getByRole('link', { name: 'Open briefing', exact: true });
    await expect(open).toHaveAttribute('href', /briefings\/briefing-schedule-private\/occurrences\/briefing-occurrence-private$/);
    expect(page.url()).not.toContain('briefing-result-private');
    // The owner's name never ends up in a URL.
    expect(page.url()).not.toContain('Fixture Owner');
    expect(page.url()).not.toContain('Fixture%20Owner');
    expect(briefingResultRequests).toBe(0);
    await expect(panel).not.toContainText('briefing-result-private');
    await open.click();
    await expect(page).toHaveURL(/\/briefings\/briefing-schedule-private\/occurrences\/briefing-occurrence-private$/);
  });

  test('keeps workflow updates content-free and links to the run', async ({ page }) => {
    const workflow = { id: 'notification-workflow', workflowId: 'workflow-private', workflowRevisionId: 'revision-private', workflowInstanceId: 'instance-private', workflowStepOrdinal: 3, workflowStepExecutionId: 'execution-private', workflowResultId: 'result-private', status: 'delivered', version: 1, createdAt: now, updatedAt: now, deliveredAt: now, acknowledgedAt: null };
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([workflow], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-workflow') && method === 'GET') return route.fulfill({ json: workflow });
      if (url.pathname.endsWith('/notifications/notification-workflow/acknowledge') && method === 'POST') return route.fulfill({ json: { ...workflow, status: 'acknowledged', version: 2, acknowledgedAt: now } });
      return undefined;
    });
    await page.goto('/notifications');
    await expect(page.getByText('Workflow · step 3 finished')).toBeVisible();
    await page.locator('#notification-notification-workflow').click();
    const panel = page.getByRole('dialog', { name: 'A workflow has an update' });
    await expect(panel).toContainText("To keep things private, this update doesn't show what the workflow read or wrote.");
    const run = panel.getByRole('link', { name: 'View run', exact: true });
    await expect(run).toHaveAttribute('href', `/workflows/${workflow.workflowId}/instances/${workflow.workflowInstanceId}`);
    // Technical ids only appear with Settings › Advanced › Show technical details.
    await expect(panel).not.toContainText('result-private');
    await expect(panel).not.toContainText('execution-private');
  });

  test('switches between Unread and All, shows a source failure, and returns focus to the row in All', async ({ page }) => {
    const unread = reminderUpdate('notification-unread', 'reminder-source');
    const history = reminderUpdate('notification-history', 'reminder-source', { status: 'acknowledged', version: 2, acknowledgedAt: now });
    const source = reminder('reminder-source', 'Check the source reminder');
    let sourceAttempts = 0;
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([unread, history], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-history') && method === 'GET') return route.fulfill({ json: history });
      if (url.pathname.endsWith('/reminders/reminder-source') && method === 'GET') { sourceAttempts += 1; return sourceAttempts === 1 ? route.fulfill({ status: 503, json: { detail: 'unavailable' } }) : route.fulfill({ json: source }); }
      return undefined;
    });

    await page.goto('/notifications');
    await expect(page.locator('.row')).toHaveCount(1);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(page.locator('.row')).toHaveCount(2);
    await expect(page.locator('.row.is-read')).toHaveCount(1);

    const opener = page.locator('#notification-notification-history');
    await opener.click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('alert').filter({ hasText: "We couldn't load the reminder." })).toBeVisible();
    await panel.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(panel.getByText(source.content, { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await opener.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Open reminder', exact: true }).click();
    await expect(page).toHaveURL(/\/reminders\/reminder-source$/);
  });

  test('marks a single row as read from the row and from the … menu', async ({ page }) => {
    const updates = [reminderUpdate('row-a', 'r-a'), reminderUpdate('row-b', 'r-b')];
    const acknowledged = new Set<string>();
    const current = () => updates.map((item) => acknowledged.has(item.id) ? { ...item, status: 'acknowledged', version: 2, acknowledgedAt: now } : item);
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf(current(), url.searchParams.get('status')) });
      const ack = /\/notifications\/([^/]+)\/acknowledge$/.exec(url.pathname);
      if (ack && method === 'POST') { acknowledged.add(ack[1]); return route.fulfill({ json: current().find((item) => item.id === ack[1]) }); }
      return undefined;
    });

    await page.goto('/notifications');
    await expect(page.locator('.row')).toHaveCount(2);
    const rowMark = page.locator('.row').first().getByRole('button', { name: 'Mark as read', exact: true });
    if (await rowMark.isVisible()) await rowMark.click();
    else { await page.locator('.row').first().getByRole('button', { name: /More actions for/ }).click(); await page.getByRole('menuitem', { name: 'Mark as read' }).click(); }
    await expect(page.getByRole('status').filter({ hasText: 'Marked as read.' })).toBeVisible();
    await expect(page.locator('.row')).toHaveCount(1);

    await page.locator('.row').first().getByRole('button', { name: /More actions for/ }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Open' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Mark reminder done' })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect(page.getByRole('heading', { name: "You're all caught up" })).toBeVisible();
  });

  test('shows an inline row error when Mark as read fails and keeps the row', async ({ page }) => {
    const update = reminderUpdate('notification-conflict', 'reminder-conflict', { version: 3 });
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([update], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-conflict/acknowledge') && method === 'POST') return route.fulfill({ status: 503, json: { detail: 'busy' } });
      return undefined;
    });
    await page.goto('/notifications');
    await page.locator('.row').first().getByRole('button', { name: /More actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't mark this as read." })).toBeVisible();
    await expect(page.locator('.row')).toHaveCount(1);
  });

  test('surfaces a conflict (409) by reloading the real state instead of retrying a stale version', async ({ page }) => {
    const stale = reminderUpdate('notification-409', 'reminder-409', { version: 3 });
    let changedElsewhere = false;
    let acknowledgeAttempts = 0;
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf(changedElsewhere ? [{ ...stale, status: 'acknowledged', version: 4, acknowledgedAt: now }] : [stale], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-409/acknowledge') && method === 'POST') { acknowledgeAttempts += 1; changedElsewhere = true; return route.fulfill({ status: 409, json: { detail: 'changed elsewhere' } }); }
      return undefined;
    });
    await page.goto('/notifications');
    await page.locator('.row').first().getByRole('button', { name: /More actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'This update changed somewhere else. The list is up to date now.' })).toBeVisible();
    // It was already read elsewhere: Unread is empty, and there is no inline Try again.
    await expect(page.getByRole('heading', { name: "You're all caught up" })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't mark this as read." })).toHaveCount(0);
    expect(acknowledgeAttempts).toBe(1);
  });

  test('keeps Mark reminder done visible while saving and reports a recoverable reminder failure', async ({ page }) => {
    const update = reminderUpdate('notification-complete-fail', 'reminder-complete-fail');
    const source = reminder('reminder-complete-fail', 'Complete me carefully');
    let releaseComplete: (() => void) | undefined;
    const completeReady = new Promise<void>((resolve) => { releaseComplete = resolve; });
    await fixture(page, async (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([update], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-complete-fail') && method === 'GET') return route.fulfill({ json: update });
      if (url.pathname.endsWith('/notifications/notification-complete-fail/acknowledge') && method === 'POST') return route.fulfill({ json: { ...update, status: 'acknowledged', version: 2, acknowledgedAt: now } });
      if (url.pathname.endsWith('/reminders/reminder-complete-fail') && method === 'GET') return route.fulfill({ json: source });
      if (url.pathname.endsWith('/reminders/reminder-complete-fail/complete') && method === 'POST') { await completeReady; return route.fulfill({ status: 503, json: { detail: 'completion unavailable' } }); }
      return undefined;
    });
    await page.goto('/notifications');
    await page.locator('#notification-notification-complete-fail').click();
    const panel = page.getByRole('dialog', { name: source.content });
    await expect(panel.locator('.what').getByText(source.content, { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Mark reminder done', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
    releaseComplete?.();
    await expect(panel.locator('.what').getByRole('alert').filter({ hasText: 'temporarily unavailable' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Mark reminder done', exact: true })).toBeEnabled();
  });

  test('reports an unknown mark-as-read outcome without removing the update', async ({ page }) => {
    const update = reminderUpdate('notification-unknown', 'reminder-unknown');
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([update], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-unknown/acknowledge') && method === 'POST') return route.abort('failed');
      return undefined;
    });
    await page.goto('/notifications');
    await page.locator('.row').first().getByRole('button', { name: /More actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect(page.getByRole('alert').filter({ hasText: "We're not sure this update was marked as read" })).toBeVisible();
    await expect(page.locator('.row')).toHaveCount(1);
  });

  test('shows "We can\'t find this update" for a bad or removed id', async ({ page }) => {
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
      if (url.pathname.endsWith('/notifications/missing') && method === 'GET') return route.fulfill({ status: 404, json: { detail: 'not found' } });
      return undefined;
    });
    await page.goto('/notifications/missing');
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: "We can't find this update" })).toBeVisible();
    await panel.getByRole('button', { name: 'Back to Updates', exact: true }).click();
    await expect(page).toHaveURL(/\/notifications$/);
  });

  test('keeps the newest update panel when an older route response arrives late', async ({ page }) => {
    const first = reminderUpdate('notification-a', 'reminder-a');
    const second = reminderUpdate('notification-b', 'reminder-b');
    let resolveFirst: (() => void) | undefined;
    let resolveSecond: (() => void) | undefined;
    const firstReady = new Promise<void>((resolve) => { resolveFirst = resolve; });
    const secondReady = new Promise<void>((resolve) => { resolveSecond = resolve; });
    await fixture(page, async (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
      if (url.pathname.endsWith('/notifications/notification-a') && method === 'GET') { await firstReady; return route.fulfill({ json: first }); }
      if (url.pathname.endsWith('/notifications/notification-b') && method === 'GET') { await secondReady; return route.fulfill({ json: second }); }
      if (/\/notifications\/notification-[ab]\/acknowledge$/.test(url.pathname) && method === 'POST') return route.fulfill({ json: { ...second, status: 'acknowledged', version: 2 } });
      if (url.pathname.endsWith('/reminders/reminder-a') && method === 'GET') return route.fulfill({ json: reminder('reminder-a', 'First source reminder') });
      if (url.pathname.endsWith('/reminders/reminder-b') && method === 'GET') return route.fulfill({ json: reminder('reminder-b', 'Second source reminder') });
      return undefined;
    });

    await page.goto('/notifications/notification-a');
    await expect(page.getByRole('status').filter({ hasText: 'Loading update…' })).toBeAttached();
    await page.goto('/notifications/notification-b');
    resolveSecond?.();
    await expect(page.getByRole('dialog', { name: 'Second source reminder' })).toBeVisible();
    resolveFirst?.();
    await page.waitForTimeout(50);
    await expect(page.getByRole('dialog', { name: 'Second source reminder' })).toBeVisible();
  });

  test('does not apply a delayed mark-as-read failure after moving to another update', async ({ page }) => {
    const first = reminderUpdate('notification-ack-a', 'reminder-ack-a');
    const second = reminderUpdate('notification-ack-b', 'reminder-ack-b');
    let acknowledgeStarted = false;
    let releaseAcknowledge: (() => void) | undefined;
    const acknowledgeReady = new Promise<void>((resolve) => { releaseAcknowledge = resolve; });
    await fixture(page, async (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: listOf([first, second], url.searchParams.get('status')) });
      if (url.pathname.endsWith('/notifications/notification-ack-a') && method === 'GET') return route.fulfill({ json: first });
      if (url.pathname.endsWith('/notifications/notification-ack-b') && method === 'GET') return route.fulfill({ json: second });
      if (url.pathname.endsWith('/notifications/notification-ack-a/acknowledge') && method === 'POST') { acknowledgeStarted = true; await acknowledgeReady; return route.fulfill({ status: 503, json: { detail: 'acknowledgement unavailable' } }); }
      if (url.pathname.endsWith('/notifications/notification-ack-b/acknowledge') && method === 'POST') return route.fulfill({ status: 503, json: { detail: 'acknowledgement unavailable' } });
      if (url.pathname.endsWith('/reminders/reminder-ack-a') && method === 'GET') return route.fulfill({ json: reminder('reminder-ack-a', 'First acknowledgement reminder') });
      if (url.pathname.endsWith('/reminders/reminder-ack-b') && method === 'GET') return route.fulfill({ json: reminder('reminder-ack-b', 'Second acknowledgement reminder') });
      return undefined;
    });

    await page.goto('/notifications');
    await page.locator('#notification-notification-ack-a').click();
    await expect(page.getByRole('dialog', { name: 'First acknowledgement reminder' })).toBeVisible();
    await expect.poll(() => acknowledgeStarted).toBe(true);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('#notification-notification-ack-b').click();
    const secondPanel = page.getByRole('dialog', { name: 'Second acknowledgement reminder' });
    await expect(secondPanel).toBeVisible();
    // Opening could not mark it read, so the panel offers Mark as read itself.
    await expect(secondPanel.getByRole('button', { name: 'Mark as read', exact: true })).toBeVisible();

    releaseAcknowledge?.();
    await page.waitForTimeout(50);
    await expect(secondPanel).toBeVisible();
    await expect(secondPanel.getByRole('button', { name: 'Marking…', exact: true })).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: "couldn't be marked as read" })).toHaveCount(0);
  });

  test('keeps the authoritative unread count when a refresh arrives before the mark-as-read response', async ({ page }) => {
    const delivered = reminderUpdate('notification-stream-ack', 'reminder-stream-ack');
    const acknowledged = { ...delivered, status: 'acknowledged', version: 2, acknowledgedAt: now };
    let listRequests = 0;
    let acknowledgeStarted = false;
    let releaseAcknowledge: (() => void) | undefined;
    let releaseStream: (() => void) | undefined;
    const acknowledgeReady = new Promise<void>((resolve) => { releaseAcknowledge = resolve; });
    const streamReady = new Promise<void>((resolve) => { releaseStream = resolve; });
    await fixture(page, async (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') { listRequests += 1; return route.fulfill({ json: listRequests === 1 ? { items: [delivered], nextCursor: null, unacknowledgedCount: 1 } : { items: [], nextCursor: null, unacknowledgedCount: 0 } }); }
      if (url.pathname.endsWith('/notifications/notification-stream-ack/acknowledge') && method === 'POST') { acknowledgeStarted = true; releaseStream?.(); await acknowledgeReady; return route.fulfill({ json: acknowledged }); }
      return undefined;
    }, {
      stream: async (route) => {
        await streamReady;
        const eventId = '22222222-2222-4222-8222-222222222222';
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `id: ${eventId}\nevent: notification.acknowledged\ndata: ${JSON.stringify({ schemaVersion: 1, eventId, eventType: 'notification.acknowledged', notificationId: delivered.id, reminderId: delivered.reminderId, status: 'acknowledged', notificationVersion: 2, occurredAt: now })}\n\n` });
      },
    });

    await page.goto('/notifications');
    await page.locator('.row').first().getByRole('button', { name: /More actions for/ }).click();
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect.poll(() => acknowledgeStarted).toBe(true);
    await expect(page.locator('.row')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Mark all as read/ })).toBeDisabled();
    releaseAcknowledge?.();
    await expect(page.locator('.row')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Inbox sections' }).getByRole('link', { name: /Updates/ })).not.toContainText('1');
  });

  test('does not show stale rows when a view refresh fails and offers Try again nearby', async ({ page }) => {
    const unread = reminderUpdate('notification-current', 'reminder-current');
    let unreadRequests = 0;
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') {
        if (url.searchParams.get('status') !== 'delivered') return route.fulfill({ json: listOf([unread], null) });
        unreadRequests += 1;
        return unreadRequests === 2 ? route.fulfill({ status: 503, json: { detail: 'refresh unavailable' } }) : route.fulfill({ json: listOf([unread], 'delivered') });
      }
      return undefined;
    });
    await page.goto('/notifications');
    await expect(page.locator('.row')).toHaveCount(1);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: /^Unread/ }).click();
    const unavailable = page.getByRole('alert').filter({ hasText: 'Unread updates are unavailable' });
    await expect(unavailable).toBeVisible();
    await expect(page.locator('.row')).toHaveCount(0);
    await unavailable.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.locator('.row')).toHaveCount(1);
  });

  test('clears stale updates after an authorization reset and starts clean on reload', async ({ page }) => {
    const update = reminderUpdate('notification-reset', 'reminder-reset');
    let listAttempts = 0;
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') { listAttempts += 1; return listAttempts === 1 ? route.fulfill({ status: 401, json: { detail: 'expired session' } }) : route.fulfill({ json: listOf([update], url.searchParams.get('status')) }); }
      return undefined;
    });
    await page.goto('/notifications');
    await expect(page.getByRole('alert').filter({ hasText: 'session has expired' })).toBeVisible();
    await expect(page.locator('.row')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#notification-notification-reset')).toBeVisible();
  });

  test('requires successful 410 reconciliation before reconnecting without the expired cursor', async ({ page }) => {
    let streamRequests = 0;
    const streamHeaders: string[] = [];
    let listRequests = 0;
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') { listRequests += 1; return listRequests === 2 ? route.fulfill({ status: 503, json: { detail: 'reconciliation unavailable' } }) : route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } }); }
      return undefined;
    }, {
      stream: (route) => {
        streamRequests += 1;
        streamHeaders.push(route.request().headers()['last-event-id'] ?? '');
        return streamRequests === 1 ? route.fulfill({ status: 410, json: { detail: 'cursor expired' } }) : route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: heartbeat });
      },
    });
    await page.goto('/notifications');
    await expect(page.getByRole('button', { name: 'Retry live updates', exact: true })).toBeVisible();
    await expect.poll(() => streamRequests).toBe(1);
    await expect.poll(() => listRequests).toBe(2);
    await page.getByRole('button', { name: 'Retry live updates', exact: true }).click();
    await expect.poll(() => listRequests).toBe(3);
    await expect.poll(() => streamRequests).toBe(2);
    expect(streamHeaders).toEqual(['', '']);
  });

  test('caps repeated stream retries and exposes manual reconnect', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Timer-heavy stream cap coverage runs once in the desktop project.');
    await page.clock.install();
    await fixture(page, (route, url, method) => {
      if (url.pathname === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
      return undefined;
    }, { stream: (route) => route.fulfill({ status: 503, json: { detail: 'stream unavailable' } }) });
    await page.goto('/notifications');
    for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 15_000]) {
      await page.clock.fastForward(delay);
      await page.evaluate(() => undefined);
    }
    await expect(page.getByRole('alert').filter({ hasText: 'Live updates stopped after several attempts' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry live updates', exact: true })).toBeVisible();
  });
});
