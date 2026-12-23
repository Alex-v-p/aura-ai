import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

type ReminderFixture = {
  id: string;
  content: string;
  dueAt: string;
  status: 'scheduled' | 'fired' | 'completed' | 'canceled';
  version: number;
  createdAt: string;
  updatedAt: string;
  firedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
};

const session = { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' };
const isoAt = (dayOffset: number, hour = 12): string => {
  const value = new Date();
  value.setHours(hour, 0, 0, 0);
  value.setDate(value.getDate() + dayOffset);
  return value.toISOString();
};
const reminder = (id: string, content: string, dueAt: string, status: ReminderFixture['status'] = 'scheduled'): ReminderFixture => ({ id, content, dueAt, status, version: 1, createdAt: isoAt(-2, 9), updatedAt: isoAt(-2, 9), firedAt: status === 'fired' ? dueAt : null, completedAt: status === 'completed' ? isoAt(-1, 13) : null, canceledAt: status === 'canceled' ? isoAt(-1, 13) : null });
const seriesFixture = (id: string, content: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, content, recurrence: { frequency: 'weekly', interval: 1, weekdays: [5], monthDay: null, localStart: '2099-10-09T07:00', timeZone: 'Europe/Brussels', count: null, endDate: null },
  readableRule: 'Every Friday', timeZone: 'Europe/Brussels', localStart: '2099-10-09T07:00', nextOccurrence: isoAt(1, 7), nextReminderId: null, status: 'active', version: 1,
  missedCount: 0, occurrenceCount: 0, count: null, endDate: null, createdAt: '2099-10-08T09:00:00Z', updatedAt: '2099-10-08T09:00:00Z', pausedAt: null, completedAt: null, canceledAt: null, ...overrides,
});
const localDate = (value: string): string => { const d = new Date(value); const pad = (n: number): string => String(n).padStart(2, '0'); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const localTime = (value: string): string => { const d = new Date(value); const pad = (n: number): string => String(n).padStart(2, '0'); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

type Handler = (route: Route, url: URL) => Promise<unknown> | unknown | undefined;

/** Shell endpoints answered once; `handle` answers the reminder endpoints and returns undefined to fall through to 404. */
async function mockApi(page: Page, handle: Handler): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: session });
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [], defaultModelId: null, observedAt: isoAt(0, 8) } });
    if (url.pathname.endsWith('/notifications/stream')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: 'event: heartbeat\ndata: {"schemaVersion":1,"eventType":"heartbeat","occurredAt":"2099-10-08T09:00:00Z"}\n\n' });
    if (url.pathname.endsWith('/notifications') && request.method() === 'GET') return route.fulfill({ json: { items: [], nextCursor: null, unacknowledgedCount: 0 } });
    const handled = await handle(route, url);
    if (handled === undefined) return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
    return handled;
  });
}

const isGet = (route: Route): boolean => route.request().method() === 'GET';
const isPost = (route: Route): boolean => route.request().method() === 'POST';
const noOverflow = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** A visible toast in the shell outlet (its sr-only live region repeats the text, so plain getByText matches twice). */
const toast = (page: Page, text: string | RegExp) => page.locator('aura-toast-outlet .toast').filter({ hasText: text });

test.describe('reminders: Upcoming and History', () => {
  test('renders the Automations hub with day groups, Due pill, paused repeats and History', async ({ page }) => {
    const due = reminder('due', 'Send the board minutes to Marie', isoAt(0, 0), 'fired');
    const tomorrow = reminder('tomorrow', 'Call the landlord about the rent', isoAt(1, 9));
    const later = reminder('later', "Order Sam's birthday gift", isoAt(12, 9));
    const done = reminder('done', 'Pick up the dry cleaning', isoAt(-1, 17), 'completed');
    const paused = seriesFixture('stretch', 'Stretch for 10 minutes', { status: 'paused', nextOccurrence: null, readableRule: 'Weekdays at 08:00' });
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [seriesFixture('bins', 'Put the bins out'), paused], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [done], nextCursor: null } : { items: [due, tomorrow, later], nextCursor: null } });
      return undefined;
    });

    await page.goto('/reminders');
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
    for (const tab of ['Reminders', 'Briefings', 'Workflows']) await expect(page.getByRole('link', { name: tab, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Today · / })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Tomorrow · / })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Later', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Paused', exact: true })).toBeVisible();
    await expect(page.getByText('Due', { exact: true })).toBeVisible();
    await expect(page.getByText('no reminders until you resume')).toBeVisible();
    await expect(page.getByRole('link', { name: /Put the bins out/ })).toHaveAttribute('href', '/reminders/series/bins');
    await expect(page.getByText(/^Times are in your timezone/)).toBeVisible();

    await page.getByRole('button', { name: 'History', exact: true }).click();
    await expect(page.getByRole('button', { name: 'History', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(done.content, { exact: true })).toBeVisible();
    await expect(page.getByText(/^Done .* · was due /)).toBeVisible();
    await expect(page.getByText(tomorrow.content, { exact: true })).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
  });

  test('marks done from the checkbox after the Undo window, and Undo sends nothing', async ({ page }) => {
    const target = reminder('target', 'Call the plumber about the boiler', isoAt(1, 16));
    let completeRequests = 0;
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [], nextCursor: null } : { items: [target], nextCursor: null } });
      if (url.pathname.endsWith('/reminders/target/complete') && isPost(route)) { completeRequests += 1; return route.fulfill({ json: { ...target, status: 'completed', version: 2, completedAt: isoAt(0, 13) } }); }
      return undefined;
    });

    await page.goto('/reminders');
    const checkbox = page.getByRole('checkbox', { name: `Mark done: ${target.content}` });
    await checkbox.check();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(checkbox).not.toBeChecked();
    await page.waitForTimeout(5500);
    expect(completeRequests).toBe(0);

    await checkbox.check();
    await expect(toast(page, 'Marked done. Moved to History.')).toBeVisible();
    await expect.poll(() => completeRequests, { timeout: 8000 }).toBe(1);
    await expect(page.getByRole('link', { name: new RegExp(target.content) })).toHaveCount(0);
  });

  test('row menus route to the drawer and series dialogs, and snooze (In 1 hour) moves the row with Undo', async ({ page }) => {
    const target = reminder('plumber', 'Call the plumber about the boiler', isoAt(1, 16));
    const updates: Array<{ expectedVersion: number; dueAt?: string; key: string }> = [];
    let current = target;
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [seriesFixture('plants', 'Water the plants')], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [], nextCursor: null } : { items: [current], nextCursor: null } });
      if (url.pathname.endsWith('/reminders/plumber') && isGet(route)) return route.fulfill({ json: current });
      if (url.pathname.endsWith('/reminders/plumber/update') && isPost(route)) {
        const body = route.request().postDataJSON() as { expectedVersion: number; dueAt?: string };
        updates.push({ ...body, key: route.request().headers()['idempotency-key'] ?? '' });
        current = { ...current, dueAt: body.dueAt ?? current.dueAt, version: current.version + 1 };
        return route.fulfill({ json: current });
      }
      return undefined;
    });

    await page.goto('/reminders');
    await page.getByRole('button', { name: `More options for ${target.content}` }).click();
    await expect(page.getByRole('menuitem')).toHaveText(['Mark done', 'Edit', 'Snooze', 'Delete reminder…']);
    await page.getByRole('menuitem', { name: 'Snooze' }).click();
    const clicked = Date.now();
    await page.getByRole('menuitem', { name: /In 1 hour/ }).click();
    await expect(toast(page, /Snoozed until .+\./)).toBeVisible();
    expect(updates).toHaveLength(1);
    expect(updates[0].expectedVersion).toBe(1);
    expect(updates[0].key).toBeTruthy();
    const snoozedTo = Date.parse(updates[0].dueAt ?? '');
    expect(Math.abs(snoozedTo - (clicked + 3_600_000))).toBeLessThan(5 * 60_000);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => updates.length).toBe(2);
    expect(updates[1]).toMatchObject({ expectedVersion: 2, dueAt: target.dueAt });

    await page.getByRole('button', { name: `More options for ${target.content}` }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await expect(page).toHaveURL(/\/reminders\/plumber\?action=edit$/);
    await page.goto('/reminders');
    await page.getByRole('button', { name: 'More options for Water the plants' }).click();
    await expect(page.getByRole('menuitem', { name: /Skip next/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Pause' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Stop repeating…' }).click();
    await expect(page).toHaveURL(/\/reminders\/series\/plants\?action=stop$/);
  });

  test('edits a reminder from its drawer and confirms the new time with a toast', async ({ page }) => {
    const target = reminder('plumber', 'Call the plumber about the boiler', isoAt(1, 16));
    let current = target;
    const updates: Array<{ body: Record<string, unknown>; key: string; csrf: string }> = [];
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [], nextCursor: null } : { items: [current], nextCursor: null } });
      if (url.pathname.endsWith('/reminders/plumber') && isGet(route)) return route.fulfill({ json: current });
      if (url.pathname.endsWith('/reminders/plumber/update') && isPost(route)) {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        updates.push({ body, key: route.request().headers()['idempotency-key'] ?? '', csrf: route.request().headers()['x-csrf-token'] ?? '' });
        current = { ...current, content: (body['content'] as string | undefined) ?? current.content, dueAt: (body['dueAt'] as string | undefined) ?? current.dueAt, version: current.version + 1 };
        return route.fulfill({ json: current });
      }
      return undefined;
    });

    await page.goto('/reminders');
    await page.getByRole('link', { name: new RegExp(target.content) }).click();
    await expect(page).toHaveURL(/\/reminders\/plumber$/);
    const drawer = page.getByRole('dialog', { name: 'Reminder' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit reminder' });
    await expect(editor.getByLabel('Message', { exact: true })).toHaveValue(target.content);
    await editor.getByLabel('Message', { exact: true }).fill('Call the plumber about the boiler and the radiator');
    await editor.getByLabel('Time', { exact: true }).fill('17:30');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => updates.length).toBe(1);
    expect(updates[0].body).toMatchObject({ expectedVersion: 1, content: 'Call the plumber about the boiler and the radiator' });
    expect(localTime(updates[0].body['dueAt'] as string)).toBe('17:30');
    expect(updates[0].key).toBeTruthy();
    expect(updates[0].csrf).toBe('fixture-csrf');
    await expect(toast(page, /Reminder updated for .+ 17:30\./)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Reminder' })).toContainText('Call the plumber about the boiler and the radiator');
  });

  test('pauses a repeating reminder from its row with Undo', async ({ page }) => {
    let series = seriesFixture('plants', 'Water the plants');
    const commands: string[] = [];
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [series], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      const command = /\/reminder-series\/plants\/(pause|resume)$/.exec(url.pathname);
      if (command && isPost(route)) {
        commands.push(command[1]);
        series = { ...series, status: command[1] === 'pause' ? 'paused' : 'active', version: (series['version'] as number) + 1 };
        return route.fulfill({ json: series });
      }
      return undefined;
    });

    await page.goto('/reminders');
    await page.getByRole('button', { name: 'More options for Water the plants' }).click();
    await page.getByRole('menuitem', { name: 'Pause' }).click();
    await expect(toast(page, 'Paused. No reminders until you resume.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Paused', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => commands).toEqual(['pause', 'resume']);
  });

  test('shows the session banner on 401 and the unavailable banner with Try again on 503', async ({ page }) => {
    let status = 401;
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return status === 200 ? route.fulfill({ json: { items: [reminder('back', 'Back again', isoAt(1, 9))], nextCursor: null } }) : route.fulfill({ status, json: { detail: 'fixture' } });
      return undefined;
    });

    await page.goto('/reminders');
    await expect(page.getByText('Your session ended')).toBeVisible();
    await expect(page.getByText('Sign in again to see your reminders. Nothing was changed.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

    status = 503;
    await page.goto('/reminders');
    await expect(page.getByText('Reminders are temporarily unavailable')).toBeVisible();
    status = 200;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Back again', { exact: true })).toBeVisible();
  });
});

test.describe('reminders: composer', () => {
  test('creates a reminder from the example chip with a toast and Undo', async ({ page }) => {
    const posts: Array<{ content?: string; dueAt?: string }> = [];
    const cancels: string[] = [];
    let items: ReminderFixture[] = [];
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [], nextCursor: null } : { items, nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isPost(route)) {
        const body = route.request().postDataJSON() as { content?: string; dueAt?: string };
        posts.push(body);
        const created = { ...reminder('created', body.content ?? '', body.dueAt ?? isoAt(1)), createdAt: new Date().toISOString() };
        items = [created];
        return route.fulfill({ json: created });
      }
      if (url.pathname.endsWith('/reminders/created/cancel') && isPost(route)) { cancels.push('created'); items = []; return route.fulfill({ json: { ...reminder('created', 'Call the landlord', isoAt(1), 'canceled'), version: 2 } }); }
      return undefined;
    });

    await page.goto('/reminders');
    await expect(page.getByRole('heading', { name: 'No reminders yet' })).toBeVisible();
    await page.getByRole('button', { name: /^Try: Call the landlord/ }).click();
    await expect(page.getByLabel('What should Aura remind you about?', { exact: true })).toHaveValue('Call the landlord');
    await expect(page.getByText('17 / 2,000')).toBeVisible();
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(toast(page, /Reminder set for .+\./)).toBeVisible();
    expect(posts[0].content).toBe('Call the landlord');
    expect(posts[0].dueAt).toMatch(/Z$/);
    await expect(page.getByRole('link', { name: /Call the landlord/ })).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => cancels).toEqual(['created']);
    await expect(toast(page, 'Removed.')).toBeVisible();
  });

  test('validates the message, past times and repeat fields, and asks before discarding typed text', async ({ page }) => {
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      return undefined;
    });

    await page.goto('/reminders');
    await page.getByRole('button', { name: 'New reminder', exact: true }).first().click();
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText('Enter what Aura should remind you about.')).toBeVisible();

    await page.getByLabel('What should Aura remind you about?', { exact: true }).fill('x'.repeat(2104));
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText("Keep it under 2,000 characters. It's 2,104 now.")).toBeVisible();

    await page.getByLabel('What should Aura remind you about?', { exact: true }).fill('Put the bins out');
    await page.getByLabel('Date', { exact: true }).fill(localDate(isoAt(-1, 9)));
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText('Pick a time in the future.')).toBeVisible();

    await page.getByLabel('Date', { exact: true }).fill(localDate(isoAt(2, 9)));
    await page.getByLabel('Repeat', { exact: true }).selectOption({ label: 'Every week' });
    await expect(page.getByRole('button', { name: /day$/, pressed: true })).toHaveCount(1);
    await page.getByRole('button', { name: /day$/, pressed: true }).click();
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText('Pick at least one day.')).toBeVisible();
    await page.getByRole('button', { name: 'Saturday' }).click();
    await page.getByLabel('Every', { exact: true }).fill('400');
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText('Use a number from 1 to 365.')).toBeVisible();
    await page.getByLabel('Every', { exact: true }).fill('2');
    await page.getByRole('radio', { name: /After/ }).check();
    await page.getByLabel('Number of times', { exact: true }).fill('0');
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText('Enter 1 or more times.')).toBeVisible();
    await page.getByLabel('Number of times', { exact: true }).fill('10');
    await expect(page.getByText(/^Every 2 weeks on Saturday at .+\. Ends after 10 times\.$/)).toBeVisible();

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByText('Discard this reminder?')).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByLabel('What should Aura remind you about?', { exact: true })).toHaveValue('Put the bins out');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(page.getByLabel('What should Aura remind you about?', { exact: true })).toHaveCount(0);
  });

  test('keeps one idempotency key for an uncertain create and does not auto-confirm an identical pre-existing reminder', async ({ page }) => {
    const existing = reminder('pre-existing-identical', 'Already on the agenda', isoAt(1, 15));
    let createAttempts = 0;
    const createKeys: string[] = [];
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [], nextCursor: null } : { items: [existing], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isPost(route)) {
        createAttempts += 1;
        createKeys.push(route.request().headers()['idempotency-key'] ?? '');
        if (createAttempts === 1) return route.abort('failed');
        const body = route.request().postDataJSON() as { content?: string; dueAt?: string };
        return route.fulfill({ json: { ...reminder('created-after-retry', body.content ?? '', body.dueAt ?? existing.dueAt), createdAt: new Date().toISOString() } });
      }
      return undefined;
    });

    await page.goto('/reminders');
    await expect(page.getByText(existing.content, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'New reminder', exact: true }).click();
    await page.getByLabel('What should Aura remind you about?', { exact: true }).fill(existing.content);
    await page.getByLabel('Date', { exact: true }).fill(localDate(existing.dueAt));
    await page.getByLabel('Time', { exact: true }).fill(localTime(existing.dueAt));
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect.poll(() => createAttempts).toBe(1);
    // The automatic check must not treat the identical reminder that was already there as this save.
    await expect(page.getByText("We're not sure your reminder saved")).toBeVisible();
    await expect(page.getByLabel('What should Aura remind you about?', { exact: true })).toHaveValue(existing.content);
    await expect(page.getByRole('button', { name: 'Save reminder', exact: true })).toBeVisible();
    await page.getByText('Advanced').click();
    await expect(page.getByRole('button', { name: 'Check if it saved' })).toBeVisible();

    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => createAttempts).toBe(2);
    await expect(toast(page, /Reminder set for .+\./)).toBeVisible();
    expect(createKeys[0]).toBeTruthy();
    expect(createKeys[0]).toBe(createKeys[1]);
  });

  test('creates a repeating reminder with day toggles, merges its next occurrence into one row, and replays validation with the same key', async ({ page }) => {
    const nextReminder = reminder('series-next', 'Water the plants', isoAt(1, 9));
    let series: Array<Record<string, unknown>> = [];
    const createKeys: string[] = [];
    const bodies: Array<{ content: string; recurrence: Record<string, unknown> }> = [];
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: series, nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: url.searchParams.get('view') === 'history' ? { items: [], nextCursor: null } : { items: series.length ? [nextReminder] : [], nextCursor: null } });
      if (url.pathname.endsWith('/reminder-series') && isPost(route)) {
        createKeys.push(route.request().headers()['idempotency-key'] ?? '');
        bodies.push(route.request().postDataJSON() as { content: string; recurrence: Record<string, unknown> });
        if (createKeys.length === 1) return route.fulfill({ status: 503, json: { detail: 'Try again shortly.' } });
        const created = seriesFixture('series-water', 'Water the plants', { nextOccurrence: nextReminder.dueAt, nextReminderId: nextReminder.id, readableRule: 'Every 2 weeks on Saturday', createdAt: new Date().toISOString() });
        series = [created];
        return route.fulfill({ json: created });
      }
      return undefined;
    });

    await page.goto('/reminders');
    await page.getByRole('button', { name: 'New reminder', exact: true }).first().click();
    await page.getByLabel('What should Aura remind you about?', { exact: true }).fill('Water the plants');
    await page.getByLabel('Date', { exact: true }).fill(localDate(isoAt(2, 10)));
    await page.getByLabel('Time', { exact: true }).fill('10:00');
    await page.getByLabel('Repeat', { exact: true }).selectOption({ label: 'Every week' });
    await page.getByLabel('Every', { exact: true }).fill('2');
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
      const toggle = page.getByRole('button', { name: day, exact: true });
      if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
    }
    await page.getByRole('button', { name: 'Saturday', exact: true }).click();
    await page.getByText('Advanced').click();
    await expect(page.getByLabel('Timezone', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save reminder', exact: true }).click();
    await expect(page.getByText("We couldn't save your reminder")).toBeVisible();
    await expect(page.getByLabel('What should Aura remind you about?', { exact: true })).toHaveValue('Water the plants');
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(toast(page, /Reminder set for .+\./)).toBeVisible();

    expect(createKeys).toHaveLength(2);
    expect(createKeys[0]).toBe(createKeys[1]);
    expect(bodies[0].recurrence).toMatchObject({ frequency: 'weekly', interval: 2, weekdays: [6], count: null, endDate: null });
    expect(bodies[0].recurrence['localStart']).toBe(`${localDate(isoAt(2, 10))}T10:00`);
    await expect(page.getByRole('link', { name: /Water the plants/ })).toHaveCount(1);
    await expect(page.getByRole('link', { name: /Water the plants/ })).toHaveAttribute('href', '/reminders/series/series-water');
  });

  test('opens as a full-width sheet on a phone without horizontal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockApi(page, (route, url) => {
      if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [seriesFixture('bins', 'Put the bins out and leave the spare key under the blue flower pot by the back door')], nextCursor: null } });
      if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: { items: [reminder('long', 'Book the heat pump installer visit before the winter price change and ask whether the outdoor unit can go on the side wall', isoAt(3, 14))], nextCursor: null } });
      return undefined;
    });

    await page.goto('/reminders');
    expect(await noOverflow(page)).toBe(true);
    await page.getByRole('button', { name: 'New reminder', exact: true }).first().click();
    const sheet = page.getByRole('dialog', { name: 'New reminder' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByLabel('What should Aura remind you about?', { exact: true })).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
  });
});

// Repeating reminder page (REM-12 to REM-17): aura-reminder-series-view at /reminders/series/:id.
// Header per the boards: h1 "Automations" + hub tabs, the "Back to Reminders" crumb, then the
// reminder text as an h2 with its status pill and actions. `?action=skip|edit|stop` opens a dialog.
type SeriesRoutes = {
  series: Record<string, unknown>;
  occurrences?: Array<Record<string, unknown>>;
  getStatus?: number;
  command?: (name: string, body: Record<string, unknown>, route: Route) => Promise<unknown> | unknown;
};
type SeriesCall = { name: string; body: Record<string, unknown>; key: string };

/** Mocks one repeating reminder: GET, its occurrences, and POST pause|resume|skip-next|cancel|update. */
async function mockSeries(page: Page, routes: SeriesRoutes): Promise<{ calls: SeriesCall[]; gets: () => number }> {
  const calls: SeriesCall[] = [];
  let gets = 0;
  const id = routes.series['id'] as string;
  await mockApi(page, async (route, url) => {
    if (url.pathname.endsWith('/reminder-series') && isGet(route)) return route.fulfill({ json: { items: [routes.series], nextCursor: null } });
    if (url.pathname.endsWith('/reminders') && isGet(route)) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith(`/reminder-series/${id}`) && isGet(route)) {
      gets += 1;
      return routes.getStatus ? route.fulfill({ status: routes.getStatus, json: { detail: 'fixture' } }) : route.fulfill({ json: routes.series });
    }
    if (url.pathname.endsWith(`/reminder-series/${id}/occurrences`)) return route.fulfill({ json: { items: routes.occurrences ?? [], nextCursor: null } });
    const command = new RegExp(`/reminder-series/${id}/(pause|resume|skip-next|cancel|update)$`).exec(url.pathname);
    if (command && isPost(route)) {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      calls.push({ name: command[1], body, key: route.request().headers()['idempotency-key'] ?? '' });
      const handled = routes.command ? await routes.command(command[1], body, route) : undefined;
      if (handled !== undefined) return handled;
      const version = (routes.series['version'] as number) + 1;
      const status = command[1] === 'pause' ? 'paused' : command[1] === 'cancel' ? 'canceled' : 'active';
      routes.series = { ...routes.series, version, status, ...(command[1] === 'update' ? { content: body['content'] } : {}), ...(status === 'paused' ? { pausedAt: isoAt(0, 9) } : {}), ...(status === 'canceled' ? { canceledAt: isoAt(0, 9), nextOccurrence: null } : {}), ...(command[1] === 'skip-next' ? { nextOccurrence: isoAt(8, 7) } : {}) };
      return route.fulfill({ json: routes.series });
    }
    return undefined;
  });
  return { calls, gets: () => gets };
}

const uuid = /^[0-9a-f-]{36}$/i;
const occurrenceFixture = (outcome: string, dayOffset: number): Record<string, unknown> => ({
  id: `occ-${outcome}`, seriesId: 'plants', reminderId: `rem-${outcome}`, sequence: 1, outcome, localDueAt: '2099-10-02T07:00', dueAt: isoAt(dayOffset, 7),
  occurredAt: isoAt(dayOffset, 7), createdAt: isoAt(dayOffset, 7), updatedAt: isoAt(dayOffset, 7), skippedAt: null, firedAt: isoAt(dayOffset, 7), completedAt: outcome === 'completed' ? isoAt(dayOffset, 8) : null,
});

test.describe('reminders: repeating reminder page', () => {
  test('opens under the Automations hub and sends a versioned pause once', async ({ page }) => {
    let releasePause: (() => void) | undefined;
    const pauseReady = new Promise<void>((resolve) => { releasePause = resolve; });
    const mocked = await mockSeries(page, {
      series: seriesFixture('plants', 'Water the plants'),
      occurrences: [occurrenceFixture('completed', -7)],
      command: async (name) => { if (name === 'pause') await pauseReady; return undefined; },
    });

    await page.goto('/reminders/series/plants');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Automations');
    await expect(page.getByRole('link', { name: 'Reminders', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Back to Reminders' })).toHaveAttribute('href', '/reminders');
    await expect(page.getByRole('heading', { level: 2, name: 'Water the plants' })).toBeVisible();
    await expect(page.getByText('Every Friday at 07:00 · next one tomorrow at 07:00')).toBeVisible();
    await expect(page.locator('.item-title').getByText('Active', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Past reminders' }).getByText('Done', { exact: true })).toBeVisible();
    await page.locator('details.advanced > summary').click();
    await expect(page.locator('details.advanced').getByText('Europe/Brussels', { exact: true })).toBeVisible();

    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    await expect(pause).toBeVisible();
    expect(await page.evaluate(() => { const root = document.documentElement; const zoom = Number.parseFloat(getComputedStyle(root).zoom || '1'); return root.scrollWidth / zoom <= root.clientWidth + 1; })).toBe(true);
    await page.evaluate(() => { document.documentElement.style.zoom = ''; });
    await page.setViewportSize({ width: 1280, height: 720 });

    await pause.click();
    await expect.poll(() => mocked.calls.length).toBe(1);
    await expect(page.getByRole('button', { name: 'Pausing…' })).toBeVisible();
    expect(mocked.calls[0]).toMatchObject({ name: 'pause', body: { expectedVersion: 1 } });
    expect(mocked.calls[0].key).toMatch(uuid);
    releasePause?.();
    await expect(toast(page, 'Paused. No reminders until you resume.')).toBeVisible();
    await expect(page.locator('.item-title').getByText('Paused', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    expect(mocked.calls).toHaveLength(1);
  });

  test('shows a conflict banner with Refresh, then pauses after reloading', async ({ page }) => {
    let conflict = true;
    const mocked = await mockSeries(page, {
      series: seriesFixture('plants', 'Water the plants'),
      command: (name, _body, route) => (name === 'pause' && conflict ? route.fulfill({ status: 409, json: { detail: 'changed elsewhere' } }) : undefined),
    });
    await page.goto('/reminders/series/plants');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const banner = page.getByRole('alert').filter({ hasText: 'This reminder changed somewhere else' });
    await expect(banner).toContainText('Refresh to see the latest version, then try again.');
    conflict = false;
    const before = mocked.gets();
    await banner.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => mocked.gets()).toBeGreaterThan(before);
    await expect(banner).toHaveCount(0);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(toast(page, 'Paused. No reminders until you resume.')).toBeVisible();
    expect(mocked.calls.map((call) => call.name)).toEqual(['pause', 'pause']);
  });

  test('keeps the edit after a validation error and saves only after an explicit correction', async ({ page }) => {
    let attempts = 0;
    const mocked = await mockSeries(page, {
      series: seriesFixture('plants', 'Water the plants'),
      command: (name, _body, route) => { if (name !== 'update') return undefined; attempts += 1; return attempts === 1 ? route.fulfill({ status: 422, json: { detail: 'invalid recurrence' } }) : undefined; },
    });
    await page.goto('/reminders/series/plants?action=edit');
    const editor = page.getByRole('dialog', { name: 'Edit repeat' });
    await expect(editor).toBeVisible();
    await editor.getByLabel('Message', { exact: true }).fill('Water the plants on the balcony');
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect.poll(() => attempts).toBe(1);
    await expect(editor.getByRole('alert').filter({ hasText: 'Some details need fixing' })).toBeVisible();
    await expect(editor.getByLabel('Message', { exact: true })).toHaveValue('Water the plants on the balcony');
    await page.waitForTimeout(100);
    expect(attempts).toBe(1);

    await editor.getByLabel('Message', { exact: true }).fill('Water the balcony plants');
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect.poll(() => attempts).toBe(2);
    const update = mocked.calls[1];
    expect(update.body['expectedVersion']).toBe(1);
    expect(update.body['content']).toBe('Water the balcony plants');
    expect(update.body['recurrence']).toMatchObject({ frequency: 'weekly', interval: 1, weekdays: [5] });
    expect(mocked.calls[0].key).toMatch(uuid);
    expect(update.key).toMatch(uuid);
    await expect(toast(page, 'Repeat updated: every Friday at 07:00.')).toBeVisible();
    await expect(editor).toBeHidden();
    await expect(page.getByRole('heading', { level: 2, name: 'Water the balcony plants' })).toBeVisible();
  });

  test('locks commands after an aborted response until Check again reads the reminder', async ({ page }) => {
    const mocked = await mockSeries(page, {
      series: seriesFixture('plants', 'Water the plants'),
      command: (name, _body, route) => (name === 'pause' ? route.abort('failed') : undefined),
    });
    await page.goto('/reminders/series/plants');
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    await pause.click();
    await expect.poll(() => mocked.calls.length).toBe(1);
    await expect(page.getByRole('alert').filter({ hasText: "We're not sure your change saved" })).toBeVisible();
    await expect(pause).toBeDisabled();
    await pause.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(50);
    expect(mocked.calls).toHaveLength(1);

    await page.getByRole('button', { name: 'Check again', exact: true }).click();
    await expect(page.getByText("Checked: your change didn't go through")).toBeVisible();
    await expect(pause).toBeEnabled();
    expect(mocked.calls).toHaveLength(1);
  });

  test('asks before skipping the next reminder and returns focus to Skip next', async ({ page }) => {
    const mocked = await mockSeries(page, { series: seriesFixture('plants', 'Water the plants') });
    await page.goto('/reminders/series/plants');
    const skip = page.getByRole('button', { name: /^Skip next \(tomorrow 07:00\)$/ });
    await skip.click();
    const confirm = page.getByRole('alertdialog', { name: "Skip tomorrow's reminder?" });
    await expect(confirm).toBeVisible();
    await expect.poll(() => confirm.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(skip).toBeFocused();
    expect(mocked.calls).toHaveLength(0);

    await skip.click();
    await confirm.getByRole('button', { name: 'Skip it', exact: true }).click();
    await expect.poll(() => mocked.calls.length).toBe(1);
    expect(mocked.calls[0]).toMatchObject({ name: 'skip-next', body: { expectedVersion: 1 } });
    await expect(toast(page, /Skipped the next reminder\. Next one: /)).toBeVisible();
  });

  test('opens Stop repeating from ?action=stop and keeps past reminders after stopping', async ({ page }) => {
    const mocked = await mockSeries(page, { series: seriesFixture('plants', 'Water the plants'), occurrences: [occurrenceFixture('fired', -7)] });
    await page.goto('/reminders/series/plants?action=stop');
    const confirm = page.getByRole('alertdialog', { name: 'Stop repeating "Water the plants"?' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Your past reminders stay here.');
    await confirm.getByRole('button', { name: 'Keep it', exact: true }).click();
    await expect(confirm).toBeHidden();
    expect(mocked.calls).toHaveLength(0);

    await page.getByRole('button', { name: 'Stop repeating', exact: true }).click();
    await confirm.getByRole('button', { name: 'Stop repeating', exact: true }).click();
    await expect.poll(() => mocked.calls.length).toBe(1);
    expect(mocked.calls[0]).toMatchObject({ name: 'cancel', body: { expectedVersion: 1 } });
    await expect(toast(page, 'Stopped repeating. Past reminders are kept.')).toBeVisible();
    await expect(page.locator('.item-title').getByText('Stopped', { exact: true })).toBeVisible();
    await expect(page.getByText(/No more reminders\. Your past reminders are kept below\./)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Past reminders' }).getByText('Not marked done', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
  });

  test('shows the not-found page for a missing repeating reminder', async ({ page }) => {
    await mockSeries(page, { series: seriesFixture('gone', 'Gone'), getStatus: 404 });
    await page.goto('/reminders/series/gone');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Automations');
    await expect(page.getByRole('heading', { name: "We can't find this reminder" })).toBeVisible();
    await expect(page.getByText('It may have been deleted, or the link is wrong.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Reminders' })).toHaveCount(1);
  });
});
