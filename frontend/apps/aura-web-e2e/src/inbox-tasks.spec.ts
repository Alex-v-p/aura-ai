import { expect, test, type Page, type Route } from '@playwright/test';
import type { DurableTaskDetail, DurableTaskSummary, TaskCommandReceipt } from '@aura/aura-api-client';

/**
 * Inbox › Tasks main flow (coverage TASK-01…TASK-14, INBOX-01): the grouped list, status chips in
 * the URL, the task drawer, Stop with confirmation, Try again without confirmation, and the phone
 * full page. Fictional data only.
 */

const NOW = new Date().toISOString();
const RUNNING_ID = '7c1e94d2-3b0a-4f6e-9d21-5a8e0c47b1f3';
const RESEARCH_ID = 'e2b4c8a1-90d7-4c3e-b15f-6d2a7e0f9c84';
const FAILED_ID = 'b93f0e27-6c4d-4a18-8e5b-1f7a2c9d0e63';
const DOCUMENT_ID = '4d8a1c6e-2f37-49b0-a5e1-c0b9f3e7d218';
const DONE_ID = '5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

interface TasksFixture {
  readonly requests: Array<{ method: string; pathname: string; query: string }>;
  readonly tasks: Map<string, DurableTaskDetail>;
}

function task(id: string, patch: Partial<DurableTaskDetail>): DurableTaskDetail {
  return {
    id, sourceKind: 'research', sourceId: RESEARCH_ID, sourceVersion: 14, status: 'running', sourceStatus: 'fetching', sourceOutcome: null, stage: 'fetching', progress: 0.6,
    capabilities: { canCancel: true, canRetry: false, hasSourceDetail: true }, routeKey: 'research_detail', createdAt: NOW, updatedAt: NOW,
    displayLabel: 'Best e-bikes under €2,000', failureClass: null, recoveryAction: null, artifactRefs: [], ...patch,
  };
}

function toSummary(detail: DurableTaskDetail): DurableTaskSummary {
  const { id, sourceKind, sourceId, sourceVersion, status, sourceStatus, sourceOutcome, stage, progress, capabilities, routeKey, createdAt, updatedAt } = detail;
  return { id, sourceKind, sourceId, sourceVersion, status, sourceStatus, sourceOutcome, stage, progress, capabilities, routeKey, createdAt, updatedAt };
}

async function installTasksFixture(page: Page): Promise<TasksFixture> {
  const fixture: TasksFixture = {
    requests: [],
    tasks: new Map([
      [RUNNING_ID, task(RUNNING_ID, {})],
      [FAILED_ID, task(FAILED_ID, {
        sourceKind: 'document_processing', sourceId: DOCUMENT_ID, routeKey: 'document_detail', status: 'failed', sourceStatus: 'failed', sourceOutcome: 'timeout', stage: 'failed',
        progress: null, capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true }, displayLabel: 'Heat pump quote – Whitmore.pdf', failureClass: 'timeout', sourceVersion: 6,
      })],
      [DONE_ID, task(DONE_ID, { status: 'completed', sourceStatus: 'completed', sourceOutcome: 'completed', stage: 'terminal', progress: 1, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: true }, displayLabel: 'Heat pumps vs gas boilers' })],
    ]),
  };
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    fixture.requests.push({ method: request.method(), pathname: url.pathname, query: url.search });
    const json = (body: unknown, status = 200): Promise<void> => route.fulfill({ status, headers: { 'cache-control': 'no-store' }, json: body });
    if (url.pathname === '/api/v1/auth/session') {
      return json({
        principal: { issuer: 'synthetic', subject: 'fixture-owner', displayName: 'Fixture Owner' },
        csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-30T10:00:00Z', absoluteExpiresAt: '2099-10-31T10:00:00Z',
      });
    }
    if (url.pathname === '/api/v1/models') return json({ models: [], defaultModelId: null, observedAt: NOW });
    if (url.pathname === '/api/v1/notifications') return json({ items: [], nextCursor: null, unacknowledgedCount: 0 });
    if (url.pathname === '/api/v1/tasks' && request.method() === 'GET') {
      const status = url.searchParams.get('status');
      // The list API returns summaries only: no displayLabel, failureClass or artifacts.
      const items: DurableTaskSummary[] = [...fixture.tasks.values()].filter((item) => !status || item.status === status).map(toSummary);
      return json({ items, nextCursor: null });
    }
    const detail = /^\/api\/v1\/tasks\/([^/]+)$/.exec(url.pathname);
    if (detail) {
      const found = fixture.tasks.get(detail[1] ?? '');
      return found ? json(found) : json({ detail: 'not found' }, 404);
    }
    if (/^\/api\/v1\/tasks\/[^/]+\/events$/.test(url.pathname)) {
      return route.fulfill({ status: 200, headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' }, body: '' });
    }
    const command = /^\/api\/v1\/tasks\/([^/]+)\/(cancel|retry)$/.exec(url.pathname);
    if (command && request.method() === 'POST') {
      const id = command[1] ?? '';
      const current = fixture.tasks.get(id);
      if (!current) return json({ detail: 'not found' }, 404);
      const kind = command[2] as 'cancel' | 'retry';
      const next = kind === 'cancel'
        ? { ...current, status: 'canceled' as const, sourceStatus: 'canceled', sourceOutcome: 'canceled', sourceVersion: current.sourceVersion + 1, capabilities: { ...current.capabilities, canCancel: false } }
        : { ...current, status: 'running' as const, sourceStatus: 'processing', sourceOutcome: null, failureClass: null, stage: 'processing', sourceVersion: current.sourceVersion + 1, capabilities: { canCancel: true, canRetry: false, hasSourceDetail: true } };
      fixture.tasks.set(id, next);
      return json({ taskId: id, command: kind, state: 'accepted', sourceVersion: next.sourceVersion } satisfies TaskCommandReceipt, 202);
    }
    return json({ items: [], nextCursor: null });
  });
  return fixture;
}

test.describe('Inbox › Tasks', () => {
  test('lists tasks by group and filters with status chips in the URL', async ({ page }) => {
    const fixture = await installTasksFixture(page);
    await page.goto('/tasks');
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Tasks/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: /Running · 1/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Failed · 1/ })).toBeVisible();
    await expect(page.getByText('Reading sources · step 3 of 5')).toBeVisible();
    await expect(page.getByText(/Couldn't finish: it took too long/)).toBeVisible();
    await expect(page.getByText(RESEARCH_ID)).toHaveCount(0);
    // Summaries carry no names, so rows use a plain name per kind (a file says when it was added) until a task is opened.
    await expect(page.getByRole('link', { name: 'Web research' })).toHaveCount(2);
    await expect(page.getByRole('link', { name: /^File added / })).toBeVisible();

    await page.getByRole('group', { name: 'Show tasks' }).getByRole('button', { name: /^Done/ }).click();
    await expect(page).toHaveURL(/status=done/);
    await expect(page.getByText(/Finished today/)).toBeVisible();
    await expect(page.getByText('Reading sources · step 3 of 5')).toHaveCount(0);
    expect(fixture.requests.some((request) => request.pathname === '/api/v1/tasks' && request.query.includes('status=canceled'))).toBe(true);
    await page.getByRole('group', { name: 'Show tasks' }).getByRole('button', { name: /^Done/ }).click();
    await expect(page).not.toHaveURL(/status=/);
  });

  test('opens a task in the drawer and stops it after confirming', async ({ page }) => {
    const fixture = await installTasksFixture(page);
    await page.goto('/tasks');
    const runningRow = page.locator('.task-row').filter({ hasText: 'Reading sources' });
    await expect(runningRow.getByRole('link')).toHaveText('Web research');
    await runningRow.getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${RUNNING_ID}`));
    const drawer = page.getByRole('dialog', { name: 'Best e-bikes under €2,000' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Step 3 of 5')).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Open research' })).toHaveAttribute('href', `/research/${RESEARCH_ID}`);
    await expect(drawer.getByText(RUNNING_ID)).toBeHidden();
    await drawer.getByText('Advanced').click();
    await expect(drawer.getByText(RUNNING_ID)).toBeVisible();

    await drawer.getByRole('button', { name: 'Stop task' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Stop this task?' });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Keep running' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    expect(fixture.requests.some((request) => request.pathname.endsWith('/cancel'))).toBe(false);

    await drawer.getByRole('button', { name: 'Stop task' }).click();
    await confirm.getByRole('button', { name: 'Stop task' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Task stopped|Stopping the task/ })).toBeVisible();
    await expect(drawer.getByText('Stopped', { exact: true }).first()).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/tasks$/);
    // The row now carries the name learned from the opened task, and gets focus back.
    await expect(page.getByRole('link', { name: 'Best e-bikes under €2,000' })).toBeFocused();
    await expect(page.getByRole('link', { name: 'Web research' })).toHaveCount(1);
  });

  test('tries a failed task again without asking', async ({ page }) => {
    const fixture = await installTasksFixture(page);
    await page.goto('/tasks');
    await page.getByRole('button', { name: /^Try again: File added / }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: /Trying again: File added [^.]+\./ })).toBeVisible();
    expect(fixture.requests.filter((request) => request.pathname === `/api/v1/tasks/${FAILED_ID}/retry`)).toHaveLength(1);
    await expect(page.getByRole('heading', { name: /Running · 2/ })).toBeVisible();
  });

  test('says a missing task is gone, with no retry', async ({ page }) => {
    await installTasksFixture(page);
    await page.goto('/tasks/00000000-0000-4000-8000-000000000000');
    await expect(page.getByRole('heading', { name: "We can't find this task" })).toBeVisible();
    await page.getByRole('button', { name: 'Back to Tasks' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
  });

  test('shows the task as a full page with ← Tasks on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await installTasksFixture(page);
    await page.goto(`/tasks/${RUNNING_ID}`);
    await expect(page.getByRole('dialog', { name: 'Best e-bikes under €2,000' })).toBeVisible();
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
