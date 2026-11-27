import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const now = '2099-10-08T09:00:00.000Z';
const ids = {
  agent: '00000000-0000-4000-8000-000000000001',
  revision: '00000000-0000-4000-8000-000000000002',
  prompt: '00000000-0000-4000-8000-000000000003',
  model: '00000000-0000-4000-8000-000000000004',
  tool: '00000000-0000-4000-8000-000000000005',
  schedule: '00000000-0000-4000-8000-000000000006',
  occurrence: '00000000-0000-4000-8000-000000000007',
  result: '00000000-0000-4000-8000-000000000008',
  calendar: '00000000-0000-4000-8000-000000000009',
  document: '00000000-0000-4000-8000-000000000010',
  notification: '00000000-0000-4000-8000-000000000011',
  manualOccurrence: '00000000-0000-4000-8000-000000000016',
} as const;

const session = {
  principal: {
    issuer: 'https://authentik.test',
    subject: 'fixture-owner',
    displayName: 'Fixture Owner',
  },
  csrfToken: 'fixture-csrf',
  idleExpiresAt: '2099-10-08T10:00:00Z',
  absoluteExpiresAt: '2099-10-09T09:00:00Z',
};

const capabilities = {
  executionPolicyRevisionId: 'e80e8c61-575a-5a8c-862e-0c7cc91baa61',
  executionPolicyRevision: 'briefing-execution-v1',
  deadlineSeconds: 300,
  maxOutputTokens: 16_384,
  maxOutputChars: 32_768,
  cadenceKind: 'daily',
  memoryEnabled: false,
  toolsEnabled: false,
};

const agent = {
  id: ids.agent,
  status: 'active',
  version: 4,
  currentRevision: {
    id: ids.revision,
    profileId: ids.agent,
    revision: 3,
    displayName: 'Daily planner',
    purpose: 'Plans the owner’s day.',
    instructions: 'Use only the authorized briefing sources.',
    personaRevisionId: '00000000-0000-4000-8000-000000000012',
    promptBundleRevisionId: ids.prompt,
    modelPolicyRevisionId: ids.model,
    memoryPolicyRevisionId: '00000000-0000-4000-8000-000000000013',
    toolPolicyRevisionId: ids.tool,
    createdAt: now,
  },
  createdAt: now,
  updatedAt: now,
};

const schedule = (status: 'active' | 'paused' | 'deleted' = 'active', version = 1) => ({
  id: ids.schedule,
  displayName: 'My daily briefing',
  status,
  version,
  cadence: { kind: 'daily', localTime: '08:30', timeZone: 'Europe/Brussels' },
  sources: { includeReminders: true, calendarIds: [ids.calendar], documentIds: [ids.document] },
  agentRevisionId: ids.revision,
  executionPolicies: {
    executionPolicyRevisionId: capabilities.executionPolicyRevisionId,
    promptBundleRevisionId: ids.prompt,
    modelPolicyRevisionId: ids.model,
    toolPolicyRevisionId: ids.tool,
  },
  nextDueAt: '2099-10-09T06:30:00Z',
  createdAt: now,
  updatedAt: now,
  deletedAt: status === 'deleted' ? now : null,
});

const occurrence = (resultId: string | null = ids.result) => ({
  id: ids.occurrence,
  scheduleId: ids.schedule,
  sequence: 1,
  status: 'completed',
  version: 2,
  dueAt: '2099-10-08T06:30:00Z',
  dueLocalDate: '2099-10-08',
  dueLocalTime: '08:30',
  timeZone: 'Europe/Brussels',
  sourceCompleteness: 'complete',
  runId: '00000000-0000-4000-8000-000000000014',
  resultId,
  createdAt: now,
  updatedAt: now,
  startedAt: '2099-10-08T06:30:02Z',
  finishedAt: '2099-10-08T06:31:02Z',
});

/** The extra occurrence queued by "Get one now"; it settles to completed after a couple of reads. */
const manualOccurrence = (status: 'scheduled' | 'running' | 'completed') => ({
  ...occurrence(status === 'completed' ? ids.result : null),
  id: ids.manualOccurrence,
  sequence: 2,
  status,
  version: status === 'scheduled' ? 1 : 2,
  dueAt: now,
  dueLocalDate: '2099-10-08',
  dueLocalTime: '11:00',
  startedAt: status === 'scheduled' ? null : now,
  finishedAt: status === 'completed' ? now : null,
});

const result = (deleted = false) => ({
  id: ids.result,
  scheduleId: ids.schedule,
  occurrenceId: ids.occurrence,
  runId: '00000000-0000-4000-8000-000000000014',
  status: deleted ? 'deleted' : 'completed',
  version: deleted ? 2 : 1,
  sourceCompleteness: 'complete',
  content: deleted ? null : 'Private result content that must stay on the detail route.',
  createdAt: now,
  updatedAt: now,
  deletedAt: deleted ? now : null,
});

type BriefingFixture = {
  requests: Array<{ method: string; path: string; body: unknown }>;
  state: { schedule: ReturnType<typeof schedule>; result: ReturnType<typeof result> };
  createStatus?: number;
  pauseConflict?: boolean;
  authStatus?: number;
  scheduleStatus?: number;
  /** Status for GET /briefing-schedules/{id} (the briefing page), e.g. 404. */
  detailStatus?: number;
  /** Status for POST /manual-occurrences ("Get one now"), e.g. 409. */
  manualStatus?: number;
  manualReads?: number;
  calendarPagination?: 'complete' | 'incomplete' | 'recoverable';
  documentPagination?: 'complete' | 'incomplete' | 'recoverable';
};

const json = (value: unknown, headers: Record<string, string> = {}) => ({
  status: 200,
  headers: { 'cache-control': 'no-store', ...headers },
  json: value,
});

async function installBriefingFixture(
  page: Page,
  options: Omit<BriefingFixture, 'requests' | 'state'> = {},
): Promise<BriefingFixture> {
  const fixture: BriefingFixture = {
    requests: [],
    state: { schedule: schedule(), result: result() },
    calendarPagination: 'complete',
    documentPagination: 'complete',
    ...options,
  };
  let calendarListCalls = 0;
  let documentListCalls = 0;

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ? (request.postDataJSON() as unknown) : null;
    fixture.requests.push({ method: request.method(), path: url.pathname, body });

    if (url.pathname === '/api/v1/auth/session') {
      return route.fulfill(
        fixture.authStatus
          ? { status: fixture.authStatus, json: { detail: 'Session expired.' } }
          : json(session),
      );
    }
    if (url.pathname === '/api/v1/models')
      return route.fulfill(json({ models: [], defaultModelId: null, observedAt: now }));
    if (url.pathname === '/api/v1/personas') return route.fulfill(json({ items: [] }));
    if (url.pathname === '/api/v1/conversations')
      return route.fulfill(json({ items: [], nextCursor: null }));
    if (url.pathname === '/api/v1/agents') return route.fulfill(json({ items: [agent] }));
    if (url.pathname === `/api/v1/agents/${ids.agent}`)
      return route.fulfill(json({ ...agent, revisions: [agent.currentRevision] }));
    if (url.pathname === `/api/v1/agents/${ids.agent}/tool-policies`) {
      return route.fulfill(
        json({
          items: [
            {
              id: ids.tool,
              agentProfileId: ids.agent,
              revision: 1,
              grants: [],
              maxCallsPerRun: 0,
              timeoutMs: 0,
              retryLimit: 0,
              createdAt: now,
            },
          ],
          attachedPolicyRevisionId: ids.tool,
          agentVersion: agent.version,
        }),
      );
    }
    if (url.pathname === '/api/v1/briefing-capabilities') return route.fulfill(json(capabilities));
    if (url.pathname === '/api/v1/integrations/calendar/connection')
      return route.fulfill(
        json({
          status: 'connected',
          readsEnabled: true,
          selectedCalendarCount: 1,
          connectedAt: now,
          updatedAt: now,
          lastError: null,
          availableActions: ['disconnect'],
        }),
      );
    if (url.pathname === '/api/v1/integrations/calendar/calendars') {
      calendarListCalls += 1;
      const pagination = fixture.calendarPagination ?? 'complete';
      const nextCursor =
        pagination === 'complete' || (pagination === 'recoverable' && calendarListCalls > 2)
          ? null
          : 'calendar-page-2';
      return route.fulfill(
        json({
          items: [
            {
              id: ids.calendar,
              displayName: 'Owner planning calendar',
              timeZone: 'Europe/Brussels',
              selected: true,
              discoveredAt: now,
            },
          ],
          nextCursor,
          selectionVersion: 1,
          observedAt: now,
        }),
      );
    }
    if (
      (url.pathname === '/api/v1/integrations/calendar/events/query' ||
        url.pathname === '/api/v1/integrations/calendar/conflicts/query') &&
      request.method() === 'POST'
    )
      return route.fulfill(
        json({
          rangeStart: '2099-10-08T00:00:00.000Z',
          rangeEnd: '2099-10-09T00:00:00.000Z',
          displayTimeZone: 'Europe/Brussels',
          items: [],
          nextCursor: null,
          partial: false,
          warnings: [],
          ...(url.pathname.endsWith('/events/query') ? { retrievedAt: now } : { evaluatedAt: now }),
        }),
      );
    if (url.pathname === '/api/v1/documents') {
      documentListCalls += 1;
      const pagination = fixture.documentPagination ?? 'complete';
      const nextCursor =
        pagination === 'complete' || (pagination === 'recoverable' && documentListCalls > 1)
          ? null
          : 'documents-page-2';
      return route.fulfill(
        json({
          items: [
            {
              id: ids.document,
              filename: 'Owner-selected project brief',
              mediaType: 'text/plain',
              status: 'ready',
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          ],
          nextCursor,
        }),
      );
    }
    if (url.pathname === '/api/v1/reminders')
      return route.fulfill(
        json({
          items: [
            {
              id: '00000000-0000-4000-8000-000000000015',
              content: 'Take the recycling out',
              dueAt: now,
              status: 'scheduled',
              version: 1,
              createdAt: now,
              updatedAt: now,
              firedAt: null,
              completedAt: null,
              canceledAt: null,
            },
          ],
          nextCursor: null,
        }),
      );

    if (url.pathname === '/api/v1/briefing-schedules' && request.method() === 'GET') {
      if (fixture.scheduleStatus)
        return route.fulfill({
          status: fixture.scheduleStatus,
          headers: { 'cache-control': 'no-store' },
          json: { detail: 'Permission denied.' },
        });
      return route.fulfill(json({ items: [fixture.state.schedule], nextCursor: null }));
    }
    if (url.pathname === '/api/v1/briefing-schedules' && request.method() === 'POST') {
      if (fixture.createStatus)
        return route.fulfill({
          status: fixture.createStatus,
          headers: { 'cache-control': 'no-store' },
          json: { detail: 'The briefing could not be created yet.' },
        });
      fixture.state.schedule = schedule();
      return route.fulfill({ ...json(fixture.state.schedule), status: 201 });
    }
    if (url.pathname === `/api/v1/briefing-schedules/${ids.schedule}` && request.method() === 'GET') {
      if (fixture.detailStatus)
        return route.fulfill({
          status: fixture.detailStatus,
          headers: { 'cache-control': 'no-store' },
          json: { detail: 'Briefing schedule not found.' },
        });
      return route.fulfill(json(fixture.state.schedule));
    }
    if (
      url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/manual-occurrences` &&
      request.method() === 'POST'
    ) {
      if (fixture.manualStatus)
        return route.fulfill({
          status: fixture.manualStatus,
          headers: { 'cache-control': 'no-store' },
          json: { detail: 'A briefing is already queued or running.' },
        });
      fixture.manualReads = 0;
      return route.fulfill({ ...json(manualOccurrence('scheduled')), status: 202 });
    }
    if (
      url.pathname ===
      `/api/v1/briefing-schedules/${ids.schedule}/occurrences/${ids.manualOccurrence}`
    ) {
      fixture.manualReads = (fixture.manualReads ?? 0) + 1;
      return route.fulfill(json(manualOccurrence(fixture.manualReads >= 2 ? 'completed' : 'running')));
    }
    if (
      url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/occurrences` &&
      request.method() === 'GET'
    )
      return route.fulfill(
        json({
          items: [occurrence(fixture.state.result.deletedAt ? null : ids.result)],
          nextCursor: null,
        }),
      );
    if (url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/occurrences/${ids.occurrence}`)
      return route.fulfill(json(occurrence(fixture.state.result.deletedAt ? null : ids.result)));
    if (url.pathname === `/api/v1/briefing-results/${ids.result}` && request.method() === 'GET')
      return route.fulfill(json(fixture.state.result));
    if (url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/pause`) {
      if (fixture.pauseConflict)
        return route.fulfill({
          status: 409,
          headers: { 'cache-control': 'no-store' },
          json: { detail: 'This briefing changed elsewhere.' },
        });
      fixture.state.schedule = schedule('paused', fixture.state.schedule.version + 1);
      return route.fulfill(json(fixture.state.schedule));
    }
    if (url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/resume`) {
      fixture.state.schedule = schedule('active', fixture.state.schedule.version + 1);
      return route.fulfill(json(fixture.state.schedule));
    }
    if (url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/deletions`) {
      fixture.state.schedule = schedule('deleted', fixture.state.schedule.version + 1);
      return route.fulfill(
        json({
          deletionId: ids.notification,
          scope: 'schedule',
          scheduleId: ids.schedule,
          occurrenceId: null,
          resultId: null,
          deletedAt: now,
        }),
      );
    }
    if (url.pathname === `/api/v1/briefing-schedules/${ids.schedule}/history-deletions`) {
      return route.fulfill(
        json({
          deletionId: ids.notification,
          scope: 'occurrence_history',
          scheduleId: ids.schedule,
          occurrenceId: ids.occurrence,
          resultId: null,
          deletedAt: now,
        }),
      );
    }
    if (url.pathname === `/api/v1/briefing-results/${ids.result}/deletions`) {
      fixture.state.result = result(true);
      return route.fulfill(
        json({
          deletionId: ids.notification,
          scope: 'result_content',
          scheduleId: ids.schedule,
          occurrenceId: ids.occurrence,
          resultId: ids.result,
          deletedAt: now,
        }),
      );
    }

    if (url.pathname === '/api/v1/notifications')
      return route.fulfill(
        json({
          items: [
            {
              id: ids.notification,
              briefingScheduleId: ids.schedule,
              briefingOccurrenceId: ids.occurrence,
              briefingResultId: ids.result,
              status: 'delivered',
              version: 1,
              createdAt: now,
              updatedAt: now,
              deliveredAt: now,
              acknowledgedAt: null,
            },
          ],
          nextCursor: null,
          unacknowledgedCount: 1,
        }),
      );
    if (url.pathname === `/api/v1/notifications/${ids.notification}`)
      return route.fulfill(
        json({
          id: ids.notification,
          briefingScheduleId: ids.schedule,
          briefingOccurrenceId: ids.occurrence,
          briefingResultId: ids.result,
          status: 'delivered',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deliveredAt: now,
          acknowledgedAt: null,
        }),
      );
    if (url.pathname.endsWith('/notifications/stream'))
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
        body: 'event: heartbeat\ndata: {"schemaVersion":1,"eventType":"heartbeat","occurredAt":"2099-10-08T09:00:00.000Z"}\n\n',
      });
    return route.fulfill({
      status: 404,
      headers: { 'cache-control': 'no-store' },
      json: { detail: 'Fixture endpoint not implemented.' },
    });
  });
  return fixture;
}

function request(
  fixture: BriefingFixture,
  method: string,
  path: string,
): { method: string; path: string; body: unknown } | undefined {
  return fixture.requests.find((item) => item.method === method && item.path === path);
}


/** A toast in the shell's toast outlet (toasts announce through its live regions, not role=status). */
function toast(page: Page, text: string | RegExp) {
  return page.locator('aura-toast-outlet .toast').filter({ hasText: text });
}

/** Fills the new-briefing form the way a person would (timezone lives under Advanced). */
async function fillNewBriefing(page: Page, name: string): Promise<void> {
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Time', { exact: true }).fill('08:30');
  await page.getByLabel('Assistant', { exact: true }).selectOption(ids.revision);
  await page.getByText('Advanced: timezone and assistant version').click();
  await page.getByLabel('Timezone', { exact: true }).selectOption('Europe/Brussels');
  await page.getByRole('checkbox', { name: /owner planning calendar/i }).check();
  await page.getByRole('checkbox', { name: /owner-selected project brief/i }).check();
}

test.describe('scheduled briefing management', () => {
  test('discovers the closed capability and creates a daily owner briefing from selected sources', async ({
    page,
  }) => {
    const fixture = await installBriefingFixture(page);
    const capabilityResponse = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/v1/briefing-capabilities',
    );
    await page.goto('/briefings/new');
    await expect.poll(() => request(fixture, 'GET', '/api/v1/briefing-capabilities')).toBeTruthy();
    expect((await capabilityResponse).headers()['cache-control']).toBe('no-store');
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'New briefing', exact: true })).toBeVisible();
    // Design defaults (BRF-02): name, time and the default assistant are filled in.
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Morning briefing');
    await expect(page.getByLabel('Time', { exact: true })).toHaveValue('07:30');
    await expect(page.getByRole('checkbox', { name: /your reminders/i })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /your reminders/i })).toBeDisabled();

    await fillNewBriefing(page, 'My daily briefing');
    await page.getByRole('button', { name: 'Create briefing', exact: true }).click();

    await expect.poll(() => request(fixture, 'POST', '/api/v1/briefing-schedules')).toBeTruthy();
    const create = request(fixture, 'POST', '/api/v1/briefing-schedules');
    expect(create?.body).toMatchObject({
      displayName: 'My daily briefing',
      cadence: { kind: 'daily', localTime: '08:30', timeZone: 'Europe/Brussels' },
      sources: { includeReminders: true, calendarIds: [ids.calendar], documentIds: [ids.document] },
      agentRevisionId: ids.revision,
      executionPolicies: {
        executionPolicyRevisionId: capabilities.executionPolicyRevisionId,
        promptBundleRevisionId: ids.prompt,
        modelPolicyRevisionId: ids.model,
        toolPolicyRevisionId: ids.tool,
      },
    });
    await expect(toast(page, 'Briefing scheduled for 08:30.')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/briefings/${ids.schedule}$`));
    expect(
      fixture.requests.filter(
        (item) => item.method === 'GET' && item.path === '/api/v1/briefing-capabilities',
      ),
    ).toHaveLength(1);
    expect(capabilities).toEqual({
      executionPolicyRevisionId: capabilities.executionPolicyRevisionId,
      executionPolicyRevision: 'briefing-execution-v1',
      deadlineSeconds: 300,
      maxOutputTokens: 16_384,
      maxOutputChars: 32_768,
      cadenceKind: 'daily',
      memoryEnabled: false,
      toolsEnabled: false,
    });
    expect(Object.keys(capabilities).sort()).toEqual([
      'cadenceKind',
      'deadlineSeconds',
      'executionPolicyRevision',
      'executionPolicyRevisionId',
      'maxOutputChars',
      'maxOutputTokens',
      'memoryEnabled',
      'toolsEnabled',
    ]);
    expect(JSON.stringify(capabilities)).not.toMatch(
      /provider|modelId|prompt|ownerId|source|toolPolicy|runId|resultId/i,
    );
    expect(page.url()).not.toContain('Owner planning calendar');
    expect(page.url()).not.toContain(ids.result);
    expect(
      await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage })),
    ).not.toContain('Owner-selected');
  });

  test('keeps creation fail-closed while calendar pagination is incomplete and recovers after loading it', async ({
    page,
  }) => {
    await installBriefingFixture(page, { calendarPagination: 'recoverable' });
    await page.goto('/briefings/new');

    await expect(page.getByRole('button', { name: 'Create briefing', exact: true })).toBeDisabled();
    const loadMore = page.getByRole('button', { name: 'Load more calendars', exact: true });
    await expect(loadMore).toBeVisible();
    await loadMore.click();

    await expect(loadMore).toBeHidden();
    await expect(
      page.getByRole('checkbox', { name: 'Owner planning calendar' }).first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create briefing', exact: true })).toBeEnabled();
  });

  test('keeps creation fail-closed while document pagination is incomplete and recovers after loading it', async ({
    page,
  }) => {
    await installBriefingFixture(page, { documentPagination: 'recoverable' });
    await page.goto('/briefings/new');

    await expect(page.getByRole('button', { name: 'Create briefing', exact: true })).toBeDisabled();
    const loadMore = page.getByRole('button', { name: 'Load more', exact: true });
    await expect(loadMore).toBeVisible();
    await loadMore.click();

    await expect(loadMore).toBeHidden();
    await expect(
      page.getByRole('checkbox', { name: 'Owner-selected project brief' }).first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create briefing', exact: true })).toBeEnabled();
  });

  test('preserves the creation draft after an unknown server failure and clears it after discard', async ({
    page,
  }) => {
    const fixture = await installBriefingFixture(page, { createStatus: 503 });
    await page.goto('/briefings/new');
    await fillNewBriefing(page, 'Draft that must survive recovery');
    await page.getByRole('button', { name: 'Create briefing', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: "Your briefing wasn't created" })).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(
      'Draft that must survive recovery',
    );

    await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
    const draftDialog = page.getByRole('alertdialog');
    await expect(draftDialog).toContainText('Discard this briefing?');
    await expect(draftDialog).toContainText(/calendars and files you picked/i);
    await draftDialog.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await expect(page).toHaveURL(/\/briefings$/);
    await expect(toast(page, 'Draft discarded.')).toBeVisible();
    expect(
      await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage })),
    ).not.toContain('Draft that must survive recovery');
    expect(
      fixture.requests.filter(
        (item) => item.method === 'POST' && item.path === '/api/v1/briefing-schedules',
      ),
    ).toHaveLength(1);
  });

  test('keeps the draft on the page when the session ends during create', async ({ page }) => {
    await installBriefingFixture(page, { createStatus: 401 });
    await page.goto('/briefings/new');
    await fillNewBriefing(page, 'Draft kept after sign-out');
    await page.getByRole('button', { name: 'Create briefing', exact: true }).click();
    await expect(page.getByText('Your session ended')).toBeVisible();
    await expect(page.getByText(/your draft is kept on this page/i)).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Draft kept after sign-out');
    await expect(page.getByRole('button', { name: 'Sign in again' }).first()).toBeVisible();
  });

  test('lists briefing cards with plain facts and pauses from the card menu', async ({ page }) => {
    const fixture = await installBriefingFixture(page);
    await page.goto('/briefings');
    await expect.poll(() => request(fixture, 'GET', '/api/v1/briefing-schedules')).toBeTruthy();
    await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Briefings', exact: true })).toHaveAttribute('aria-current', 'page');
    const card = page.getByRole('listitem').filter({ hasText: 'My daily briefing' });
    await expect(card).toContainText('Active');
    await expect(card).toContainText(/Every day at 08:30/);
    await expect(card).toContainText('Owner planning calendar · 1 file · your reminders');
    await expect(card).toContainText(/arrived/);

    await page.getByRole('button', { name: 'More options for My daily briefing' }).click();
    await expect(page.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Pause' }).click();
    await expect.poll(() => request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/pause`)).toBeTruthy();
    await expect(card).toContainText('Paused');
    await expect(toast(page, 'My daily briefing paused.')).toBeVisible();

    await page.getByRole('button', { name: 'More options for My daily briefing' }).click();
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await expect(page).toHaveURL(new RegExp(`/briefings/${ids.schedule}`));
  });

  test('lists history, preserves source metadata, and recovers a stale pause before resuming', async ({
    page,
  }) => {
    const fixture = await installBriefingFixture(page, { pauseConflict: true });
    await page.goto('/briefings');
    await expect.poll(() => request(fixture, 'GET', '/api/v1/briefing-schedules')).toBeTruthy();
    await page.getByRole('link', { name: 'My daily briefing', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/briefings/${ids.schedule}$`));
    // Hub header first (one h1), then the back link, then the briefing's own h2 with its pill (BRF-06).
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Automations');
    await expect(page.getByRole('link', { name: 'Briefings', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Back to Briefings' }).first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'My daily briefing' })).toBeVisible();
    await expect(page.getByText(/Every day at 08:30 · next/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    const past = page.getByRole('region', { name: 'Past briefings' });
    await expect(past.getByRole('listitem')).toHaveCount(1);
    await expect(past.getByRole('listitem').first()).toContainText('Thu 8 Oct · 08:31');
    await expect(past.getByRole('listitem').first()).toContainText('Delivered');
    await expect(page.getByRole('region', { name: 'What it includes' })).toContainText('Owner planning calendar');
    await expect(page.getByRole('region', { name: 'What it includes' })).toContainText('Owner-selected project brief');
    await page.getByText('Advanced', { exact: true }).click();
    await expect(page.getByText(ids.schedule, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const conflict = page.getByRole('alert').filter({ hasText: "Couldn't pause this briefing" });
    await expect(conflict).toContainText('It changed somewhere else. Refresh and try again.');
    expect(
      fixture.requests.filter((item) => item.method === 'POST' && item.path.endsWith('/pause')),
    ).toHaveLength(1);
    fixture.pauseConflict = false;
    await conflict.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(toast(page, 'Paused. No briefings until you resume.')).toBeVisible();
    await expect(page.getByText('paused, none until you resume')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/resume`)).toBeTruthy();
    expect(request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/resume`)?.body).toMatchObject({ expectedVersion: 2 });
    await expect(toast(page, /Resumed\. Next one:/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  });

  test('shows private result content only on the occurrence route and deletes content by exact scope', async ({
    page,
  }) => {
    const fixture = await installBriefingFixture(page);
    const consoleMessages: string[] = [];
    page.on('console', (message) => consoleMessages.push(message.text()));
    await page.goto(`/briefings/${ids.schedule}/occurrences/${ids.occurrence}`);
    await expect(
      page.getByText('Private result content that must stay on the detail route.', { exact: true }),
    ).toBeVisible();
    expect(page.url()).not.toContain(ids.result);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Automations');
    await expect(page.getByRole('heading', { level: 2, name: 'Briefing from Thu 8 Oct' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to My daily briefing' })).toHaveAttribute('href', `/briefings/${ids.schedule}`);
    await expect(page.getByText('Ready at 08:31')).toBeVisible();
    const used = page.getByRole('region', { name: 'Used for this briefing' });
    await expect(used.getByRole('link', { name: 'Owner planning calendar' })).toHaveAttribute('href', '/integrations/calendar');
    await expect(used.getByRole('link', { name: 'Owner-selected project brief' })).toHaveAttribute('href', '/documents');
    await expect(used).toContainText('All the calendars and files you picked were available.');
    const privateState = await page.evaluate(async () => {
      const values = [
        window.location.href,
        ...Object.keys(localStorage),
        ...Object.keys(sessionStorage),
        ...Object.values(localStorage),
        ...Object.values(sessionStorage),
      ];
      const cacheNames = 'caches' in window ? await caches.keys() : [];
      const cachedUrls = await Promise.all(
        cacheNames.map(async (name) => (await caches.open(name)).keys()),
      ).then((entries) => entries.flat().map((request) => request.url));
      return { values, cachedUrls };
    });
    expect(privateState.values.join('\n')).not.toContain('Private result content');
    expect(privateState.cachedUrls.some((url) => url.includes('/api/v1/'))).toBe(false);
    expect(consoleMessages.join('\n')).not.toContain('Private result content');

    await page.getByRole('button', { name: "Delete this one's text…", exact: true }).click();
    const resultDialog = page.getByRole('alertdialog');
    await expect(resultDialog).toContainText('Delete the text of this briefing?');
    await expect(resultDialog).toContainText("The briefing from Thu 8 Oct stays in Past briefings with its date, but the text is gone for good.");
    await resultDialog.getByRole('button', { name: 'Delete text', exact: true }).click();
    await expect.poll(() => request(fixture, 'POST', `/api/v1/briefing-results/${ids.result}/deletions`)).toBeTruthy();
    const deletion = request(fixture, 'POST', `/api/v1/briefing-results/${ids.result}/deletions`);
    expect(deletion?.body).toMatchObject({ scope: 'result_content', expectedVersion: 1 });
    expect(fixture.requests.some((item) => item.path.endsWith('/history-deletions'))).toBe(false);
    await expect(toast(page, 'Text deleted. The date is kept.')).toBeVisible();
    await expect(page.getByText('The text was removed')).toBeVisible();
    await expect(page.getByText('Private result content that must stay on the detail route.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: "Delete this one's text…" })).toHaveCount(0);
  });

  test('keeps schedule, history, and result deletion scopes separate and requires focused confirmation', async ({
    page,
  }) => {
    const fixture = await installBriefingFixture(page);
    await page.goto(`/briefings/${ids.schedule}?action=delete`);
    const dialog = page.getByRole('dialog', { name: 'Delete My daily briefing?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Delete My daily briefing?');
    await expect(dialog).toContainText("Choose what to remove. You can't undo this.");
    await expect(page).not.toHaveURL(/action=delete/);
    await expect(dialog.getByRole('checkbox', { name: /stop future briefings/i })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: /delete past briefings/i })).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Delete briefing', exact: true }).click();
    await expect
      .poll(() => request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/deletions`))
      .toBeTruthy();
    const deletion = request(
      fixture,
      'POST',
      `/api/v1/briefing-schedules/${ids.schedule}/deletions`,
    );
    expect(deletion?.body).toMatchObject({ scope: 'schedule', expectedVersion: 1 });
    expect(deletion?.body).not.toHaveProperty('occurrenceId');
    expect(deletion?.body).not.toHaveProperty('resultId');
    expect(fixture.requests.some((item) => item.path.endsWith('/history-deletions'))).toBe(false);
    await expect(page).toHaveURL(/\/briefings$/);
    await expect(toast(page, 'My daily briefing deleted. Its 1 past briefing is kept.')).toBeVisible();
  });

  test('sends history deletion only after its own explicit confirmation', async ({ page }) => {
    const fixture = await installBriefingFixture(page);
    await page.goto(`/briefings/${ids.schedule}?action=delete`);
    const dialog = page.getByRole('dialog', { name: 'Delete My daily briefing?' });
    await dialog.getByRole('checkbox', { name: /stop future briefings/i }).uncheck();
    await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: /delete past briefings/i }).check();
    await dialog.getByRole('button', { name: 'Delete past briefings', exact: true }).click();
    await expect
      .poll(() =>
        request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/history-deletions`),
      )
      .toBeTruthy();
    const deletion = request(
      fixture,
      'POST',
      `/api/v1/briefing-schedules/${ids.schedule}/history-deletions`,
    );
    expect(deletion?.body).toMatchObject({
      scope: 'occurrence_history',
      expectedScheduleVersion: 1,
    });
    expect(deletion?.body).not.toHaveProperty('expectedVersion');
    // Deleting history only hides past briefings, so their text is removed first (result_content scope).
    const paths = fixture.requests.filter((item) => item.method === 'POST').map((item) => item.path);
    expect(paths.indexOf(`/api/v1/briefing-results/${ids.result}/deletions`)).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf(`/api/v1/briefing-results/${ids.result}/deletions`)).toBeLessThan(
      paths.indexOf(`/api/v1/briefing-schedules/${ids.schedule}/history-deletions`),
    );
    expect(paths).not.toContain(`/api/v1/briefing-schedules/${ids.schedule}/deletions`);
    await expect(page).toHaveURL(new RegExp(`/briefings/${ids.schedule}$`));
    await expect(toast(page, '1 past briefing deleted. Future briefings continue.')).toBeVisible();
  });

  test('keeps the dates and removes only the text when just the third box is ticked', async ({ page }) => {
    const fixture = await installBriefingFixture(page);
    await page.goto(`/briefings/${ids.schedule}?action=delete`);
    const dialog = page.getByRole('dialog', { name: 'Delete My daily briefing?' });
    await dialog.getByRole('checkbox', { name: /stop future briefings/i }).uncheck();
    await dialog.getByRole('checkbox', { name: /keep the dates, remove the text/i }).check();
    await dialog.getByRole('checkbox', { name: /delete past briefings/i }).check();
    await expect(dialog.getByRole('checkbox', { name: /keep the dates, remove the text/i })).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: /keep the dates, remove the text/i })).not.toBeChecked();
    await dialog.getByRole('checkbox', { name: /delete past briefings/i }).uncheck();
    await dialog.getByRole('checkbox', { name: /keep the dates, remove the text/i }).check();
    await dialog.getByRole('button', { name: 'Remove the text', exact: true }).click();
    await expect.poll(() => request(fixture, 'POST', `/api/v1/briefing-results/${ids.result}/deletions`)).toBeTruthy();
    expect(request(fixture, 'POST', `/api/v1/briefing-results/${ids.result}/deletions`)?.body).toMatchObject({ scope: 'result_content', expectedVersion: 1 });
    expect(fixture.requests.some((item) => item.path.endsWith(`/briefing-schedules/${ids.schedule}/deletions`))).toBe(false);
    expect(fixture.requests.some((item) => item.path.endsWith('/history-deletions'))).toBe(false);
    await expect(toast(page, 'Text removed from 1 past briefing. The dates are kept.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Past briefings' }).getByRole('listitem').first()).toContainText('Text removed');
  });

  test('gets one now: shows the preparing row, then "Your briefing is ready" with Read it (BRF-09)', async ({ page }) => {
    const fixture = await installBriefingFixture(page);
    await page.goto(`/briefings/${ids.schedule}`);
    await expect(page.getByRole('heading', { level: 2, name: 'My daily briefing' })).toBeVisible();
    await page.getByRole('button', { name: 'Get one now', exact: true }).click();
    await expect
      .poll(() => request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/manual-occurrences`))
      .toBeTruthy();
    const queued = request(fixture, 'POST', `/api/v1/briefing-schedules/${ids.schedule}/manual-occurrences`);
    expect(queued?.body).toEqual({ expectedVersion: 1 });
    await expect(page.getByRole('button', { name: 'Preparing…' })).toBeDisabled();
    const past = page.getByRole('region', { name: 'Past briefings' });
    await expect(past.getByRole('listitem').first()).toContainText('Preparing your briefing…');
    await expect(past.getByRole('listitem').first()).toContainText('Today · now');

    const ready = toast(page, 'Your briefing is ready.');
    await expect(ready).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Get one now', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Read it', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/briefings/${ids.schedule}/occurrences/${ids.manualOccurrence}$`));
  });

  test('says a briefing is already on its way when one is running (409)', async ({ page }) => {
    await installBriefingFixture(page, { manualStatus: 409 });
    await page.goto(`/briefings/${ids.schedule}`);
    await page.getByRole('button', { name: 'Get one now', exact: true }).click();
    await expect(page.getByText('A briefing is already on its way')).toBeVisible();
    await expect(page.getByText("Your briefing couldn't be made")).toHaveCount(0);
  });

  test('shows the not-found page for a missing briefing (BRF-15)', async ({ page }) => {
    await installBriefingFixture(page, { detailStatus: 404 });
    await page.goto(`/briefings/${ids.schedule}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Automations');
    await expect(page.getByRole('heading', { name: "We can't find this briefing" })).toBeVisible();
    await expect(page.getByText('It may have been deleted, or the link is wrong.')).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Back to Briefings' }).last().click();
    await expect(page).toHaveURL(/\/briefings$/);
  });

  test('notification deep-link contains schedule and occurrence only, never a result identifier', async ({
    page,
  }) => {
    await installBriefingFixture(page);
    await page.goto('/notifications');
    await expect(page.getByText(/morning briefing is ready/i).first()).toBeVisible();
    const opener = page.getByRole('link', { name: /morning briefing is ready/i }).first();
    await opener.click();
    const detail = page.getByRole('dialog');
    await expect(detail).toBeVisible();
    const link = detail.getByRole('link', { name: /open|view.*briefing/i });
    await expect(link).toHaveAttribute('href', new RegExp(`${ids.schedule}.*${ids.occurrence}`));
    const href = await link.getAttribute('href');
    expect(href).not.toContain(ids.result);
    await link.click();
    await expect(page).toHaveURL(
      new RegExp(`/briefings/${ids.schedule}/occurrences/${ids.occurrence}$`),
    );
  });

  test('supports permission recovery, reduced motion, dark theme, keyboard focus, and 200% reflow', async ({
    page,
  }) => {
    await installBriefingFixture(page, { scheduleStatus: 403 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/briefings');
    await expect(page.getByText("You can't see these briefings")).toBeVisible();
    await expect(page.getByRole('button', { name: /refresh|try again/i })).toHaveCount(0);
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      transition: getComputedStyle(document.body).transitionDuration,
      canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim(),
      text: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(),
    }));
    expect(metrics.overflow).toBe(true);
    expect(metrics.reduced).toBe(true);
    expect(Number.parseFloat(metrics.transition.replace('s', ''))).toBeLessThan(0.001);
    expect(metrics.canvas).not.toBe('');
    expect(metrics.text).not.toBe('');
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
  });

  test('new briefing form has no axe violations and fits a 375px phone', async ({ page }) => {
    await installBriefingFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/briefings/new');
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Morning briefing');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
  });
});
