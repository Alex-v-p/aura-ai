import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const now = new Date();
const today = new Date(now);
today.setHours(12, 0, 0, 0);
const tomorrow = new Date(today);
tomorrow.setDate(tomorrow.getDate() + 1);

const session = {
  principal: {
    issuer: 'https://authentik.test',
    subject: 'fixture-owner',
    displayName: 'Fixture Owner',
  },
  csrfToken: 'fixture-csrf',
  idleExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  absoluteExpiresAt: new Date(Date.now() + 7_200_000).toISOString(),
};

const reminder = (
  id: string,
  content: string,
  dueAt: string,
  status: 'scheduled' | 'fired' = 'scheduled',
) => ({
  id,
  content,
  dueAt,
  status,
  version: 1,
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
  firedAt: status === 'fired' ? dueAt : null,
  completedAt: null,
  canceledAt: null,
});

const conversation = (id: string, title: string, updatedAt: string) => ({
  id,
  title,
  agentProfileId: 'general',
  agentRevisionId: 'agent-rev-1',
  modelId: 'fixture-chat',
  version: 1,
  createdAt: updatedAt,
  updatedAt,
  archivedAt: null,
  currentRun: null,
});

type TodayFixture = {
  sessionStatus?: number;
  approvalsStatus?: number;
  approvalsStatusAfterLoad?: number;
  approvalStreamRefreshAfterLoad?: boolean;
  notificationsStatus?: number;
  remindersStatus?: number;
  conversationsStatus?: number;
  calendarState?: 'disconnected' | 'ready' | 'partial' | 'stale' | 'rate-limited' | 'permission-denied' | 'offline';
  calendarComplex?: boolean;
  calendarLongTitle?: boolean;
  approvals: ReadonlyArray<Record<string, unknown>>;
  notifications: ReadonlyArray<Record<string, unknown>>;
  notificationsAfterHistory?: ReadonlyArray<Record<string, unknown>>;
  reminders: ReadonlyArray<Record<string, unknown>>;
  conversations: ReadonlyArray<Record<string, unknown>>;
  requestCounts: Record<string, number>;
};

async function installTodayFixture(
  page: Page,
  overrides: Partial<TodayFixture> = {},
): Promise<TodayFixture> {
  const fixture: TodayFixture = {
    approvals: [
      {
        id: 'approval-1',
        proposalId: 'proposal-private',
        runId: 'run-1',
        conversationId: 'conversation-1',
        toolCallId: 'call-1',
        toolId: 'reminder.create',
        toolVersion: 1,
        status: 'pending',
        executionStatus: 'not_started',
        version: 1,
        createdAt: today.toISOString(),
        updatedAt: today.toISOString(),
        // Relative to the real clock: noon + 1h would show the request as expired after 13:00.
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        decidedAt: null,
      },
    ],
    notifications: [
      {
        id: 'notification-1',
        reminderId: 'reminder-fired',
        status: 'delivered',
        version: 1,
        createdAt: today.toISOString(),
        updatedAt: today.toISOString(),
        deliveredAt: today.toISOString(),
        acknowledgedAt: null,
      },
    ],
    notificationsAfterHistory: undefined,
    reminders: [
      reminder('reminder-fired', 'Call the dentist', today.toISOString(), 'fired'),
      reminder('reminder-next', 'Pack for tomorrow', tomorrow.toISOString()),
    ],
    conversations: [
      conversation(
        'conversation-1',
        'Plan the weekend',
        new Date(Date.now() - 10 * 60_000).toISOString(),
      ),
      {
        ...conversation(
          'conversation-2',
          'Archived private title',
          new Date(Date.now() - 20 * 60_000).toISOString(),
        ),
        archivedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      },
    ],
    calendarState: 'disconnected',
    requestCounts: {},
    ...overrides,
  };

  let historyVisited = false;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = `${request.method()} ${url.pathname}`;
    fixture.requestCounts[key] = (fixture.requestCounts[key] ?? 0) + 1;

    if (url.pathname === '/api/v1/auth/session') {
      if (fixture.sessionStatus)
        return route.fulfill({
          status: fixture.sessionStatus,
          json: { detail: 'authentication required' },
        });
      return route.fulfill({ json: session });
    }
    if (url.pathname === '/api/v1/models') {
      return route.fulfill({
        json: { models: [], defaultModelId: null, observedAt: today.toISOString() },
      });
    }
    if (url.pathname === '/api/v1/agents' || url.pathname === '/api/v1/personas') {
      return route.fulfill({ json: { items: [] } });
    }
    if (url.pathname === '/api/v1/conversations') {
      if (fixture.conversationsStatus)
        return route.fulfill({
          status: fixture.conversationsStatus,
          json: { detail: 'conversation source unavailable' },
        });
      return route.fulfill({ json: { items: fixture.conversations, nextCursor: null } });
    }
    if (url.pathname === '/api/v1/reminders') {
      if (fixture.remindersStatus)
        return route.fulfill({
          status: fixture.remindersStatus,
          json: { detail: 'reminder source unavailable' },
        });
      return route.fulfill({
        json: {
          items: url.searchParams.get('view') === 'history' ? [] : fixture.reminders,
          nextCursor: null,
        },
      });
    }
    if (url.pathname === '/api/v1/reminder-series') {
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }
    if (url.pathname === '/api/v1/integrations/calendar/connection' && request.method() === 'GET') {
      if (fixture.calendarState === 'permission-denied') return route.fulfill({ status: 403, json: { category: 'authorization', message: 'Calendar permission was denied.', retryable: false, recoveryAction: 'contact_administrator' } });
      if (fixture.calendarState === 'rate-limited') return route.fulfill({ status: 429, json: { category: 'provider_rate_limit', message: 'Calendar reads are temporarily rate-limited.', retryable: true, recoveryAction: 'wait' } });
      if (fixture.calendarState === 'offline') return route.abort();
      return route.fulfill({ json: { status: fixture.calendarState === 'ready' || fixture.calendarState === 'partial' || fixture.calendarState === 'stale' ? 'connected' : 'disconnected', readsEnabled: fixture.calendarState !== 'disconnected', selectedCalendarCount: fixture.calendarState === 'disconnected' ? 0 : 1, connectedAt: fixture.calendarState === 'disconnected' ? null : today.toISOString(), updatedAt: today.toISOString(), lastError: null, availableActions: fixture.calendarState === 'disconnected' ? ['connect'] : ['disconnect'] } });
    }
    if (url.pathname === '/api/v1/integrations/calendar/calendars') {
      return route.fulfill({ json: { items: [{ id: '00000000-0000-4000-8000-000000000001', displayName: 'Personal', timeZone: 'Europe/Brussels', selected: true, discoveredAt: today.toISOString() }], nextCursor: null, selectionVersion: 1, observedAt: today.toISOString() } });
    }
    if (url.pathname === '/api/v1/integrations/calendar/events/query') {
      if (fixture.calendarState === 'stale') return route.fulfill({ status: 503, json: { category: 'provider_unavailable', message: 'Calendar agenda is temporarily unavailable.', retryable: true, recoveryAction: 'retry' } });
      const baseEvents = [
        { kind: 'all_day', id: 'today-calendar-all-day', calendarId: '00000000-0000-4000-8000-000000000001', title: 'Planning day', description: null, location: null, availability: 'busy', startDate: today.toISOString().slice(0, 10), endDateExclusive: tomorrow.toISOString().slice(0, 10), eventTimeZone: 'Europe/Brussels', displayTimeZone: 'Europe/Brussels', spansMultipleDays: false },
        { kind: 'timed', id: 'today-calendar-timed', calendarId: '00000000-0000-4000-8000-000000000001', title: 'Focus block', description: null, location: null, availability: 'busy', startInstant: today.toISOString(), endInstant: new Date(today.getTime() + 3_600_000).toISOString(), eventTimeZone: 'Europe/Brussels', displayTimeZone: 'Europe/Brussels', spansMultipleDays: false },
      ];
      const complexEvents = fixture.calendarComplex || fixture.calendarLongTitle ? [
        { kind: 'all_day', id: 'shared-event', calendarId: '00000000-0000-4000-8000-000000000002', title: fixture.calendarLongTitle ? 'A deliberately long multi-day planning title that remains readable on narrow screens and at two hundred percent zoom' : 'Team offsite', description: null, location: 'Brussels', availability: 'busy', startDate: today.toISOString().slice(0, 10), endDateExclusive: new Date(today.getTime() + 3 * 86_400_000).toISOString().slice(0, 10), eventTimeZone: 'Europe/Brussels', displayTimeZone: 'Europe/Brussels', spansMultipleDays: true },
        { kind: 'timed', id: 'shared-event', calendarId: '00000000-0000-4000-8000-000000000001', title: 'Focus block', description: null, location: null, availability: 'busy', startInstant: today.toISOString(), endInstant: new Date(today.getTime() + 3_600_000).toISOString(), eventTimeZone: 'Europe/Brussels', displayTimeZone: 'Europe/Brussels', spansMultipleDays: false },
      ] : [];
      return route.fulfill({ json: { rangeStart: today.toISOString(), rangeEnd: tomorrow.toISOString(), displayTimeZone: 'Europe/Brussels', items: [...baseEvents, ...complexEvents], nextCursor: null, partial: fixture.calendarState === 'partial', warnings: fixture.calendarState === 'partial' ? [{ calendarId: '00000000-0000-4000-8000-000000000001', category: 'provider_unavailable', retryable: true, recoveryAction: 'retry' }] : [], retrievedAt: today.toISOString() } });
    }
    if (url.pathname === '/api/v1/integrations/calendar/conflicts/query') {
      const conflicts = fixture.calendarComplex ? [
        { left: { eventId: 'shared-event', calendarId: '00000000-0000-4000-8000-000000000001' }, right: { eventId: 'shared-event', calendarId: '00000000-0000-4000-8000-000000000002' }, relationship: 'same_interval', overlapStart: today.toISOString(), overlapEnd: new Date(today.getTime() + 3_600_000).toISOString() },
        { left: { eventId: 'today-calendar-all-day', calendarId: '00000000-0000-4000-8000-000000000001' }, right: { eventId: 'today-calendar-timed', calendarId: '00000000-0000-4000-8000-000000000001' }, relationship: 'contains', overlapStart: today.toISOString(), overlapEnd: new Date(today.getTime() + 3_600_000).toISOString() },
      ] : [];
      return route.fulfill({ json: { rangeStart: today.toISOString(), rangeEnd: tomorrow.toISOString(), displayTimeZone: 'Europe/Brussels', items: conflicts, nextCursor: null, partial: false, warnings: [], evaluatedAt: today.toISOString() } });
    }
    if (
      url.pathname === '/api/v1/approvals/stream' ||
      url.pathname === '/api/v1/notifications/stream'
    ) {
      const streamRequestCount = fixture.requestCounts[`GET ${url.pathname}`] ?? 0;
      if (
        url.pathname === '/api/v1/approvals/stream' &&
        fixture.approvalStreamRefreshAfterLoad &&
        streamRequestCount === 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return route.fulfill({
          headers: { 'Content-Type': 'text/event-stream' },
          body: [
            'event: approval.pending',
            'data: {"schemaVersion":1,"eventId":"00000000-0000-4000-8000-000000000001","eventType":"approval.pending","approvalId":"00000000-0000-4000-8000-000000000002","proposalId":"00000000-0000-4000-8000-000000000003","runId":"00000000-0000-4000-8000-000000000004","conversationId":"00000000-0000-4000-8000-000000000005","toolId":"reminder.create","toolVersion":1,"status":"pending","executionStatus":"not_started","version":1,"occurredAt":"2026-10-26T12:00:00Z"}',
            '',
            '',
          ].join('\n'),
        });
      }
      // Keep the owner-scoped stream open for the duration of the page. A
      // closed fixture stream would intentionally move a healthy source into
      // reconnecting state before the action-center assertions run.
      await new Promise<void>(() => undefined);
      return route.abort();
    }
    if (url.pathname === '/api/v1/approvals') {
      const approvalRequestCount = fixture.requestCounts['GET /api/v1/approvals'] ?? 0;
      const approvalStatus =
        fixture.approvalsStatus ??
        (fixture.approvalsStatusAfterLoad && approvalRequestCount > 1
          ? fixture.approvalsStatusAfterLoad
          : undefined);
      if (approvalStatus)
        return route.fulfill({
          status: approvalStatus,
          json: { detail: 'approval source unavailable' },
        });
      return route.fulfill({ json: { items: fixture.approvals, nextCursor: null } });
    }
    if (url.pathname === '/api/v1/notifications') {
      if (fixture.notificationsStatus)
        return route.fulfill({
          status: fixture.notificationsStatus,
          json: { detail: 'notification source unavailable' },
        });
      return route.fulfill({
        json: {
          items:
            url.searchParams.get('status') === 'acknowledged'
              ? ((historyVisited = true),
                fixture.notifications.map((notification) => ({
                  ...notification,
                  status: 'acknowledged',
                  acknowledgedAt: notification.updatedAt,
                })))
              : historyVisited
                ? (fixture.notificationsAfterHistory ?? fixture.notifications)
                : fixture.notifications,
          nextCursor: null,
          unacknowledgedCount:
            url.searchParams.get('status') === 'acknowledged'
              ? 0
              : (historyVisited
                  ? (fixture.notificationsAfterHistory ?? fixture.notifications)
                  : fixture.notifications
                ).length,
        },
      });
    }
    // Memory suggestions, tasks, research and briefings: nothing to show, so those Today sections
    // load as empty instead of failing. Calendar paths keep the strict 404 above.
    if (request.method() === 'GET' && !url.pathname.startsWith('/api/v1/integrations/calendar/')) {
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });

  return fixture;
}

test.describe('Today action center', () => {
  test('merges the read-only calendar agenda without displacing reminder and conversation sections', async ({ page }) => {
    await installTodayFixture(page, { calendarState: 'ready' });
    await page.goto('/today');
    const schedule = page.locator('aura-today-schedule');
    await expect(schedule.getByRole('heading', { name: 'Schedule', exact: true })).toBeVisible();
    await expect(schedule.getByText('Planning day', { exact: true })).toBeVisible();
    await expect(schedule.getByText('Focus block', { exact: true })).toBeVisible();
    // All-day events come first, then timed ones, each in its own list.
    await expect(schedule.locator('.group-label')).toHaveText(['All day', 'Timed']);
    await expect(schedule.getByRole('list').nth(0)).toContainText('Planning day');
    await expect(schedule.getByRole('list').nth(1)).toContainText('Focus block');
    await expect(page.getByText('Call the dentist', { exact: true })).toBeVisible();
    await expect(page.getByText('Plan the weekend', { exact: true })).toBeVisible();
    const results = await new AxeBuilder({ page }).include('aura-today-schedule').analyze();
    expect(results.violations).toEqual([]);
  });

  test('keeps calendar partial and unavailable recovery local to the agenda', async ({ page }) => {
    await installTodayFixture(page, { calendarState: 'partial' });
    await page.goto('/today');
    const schedule = page.locator('aura-today-schedule');
    await expect(schedule).toContainText(/Some events couldn.t be loaded/i);
    await schedule.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(schedule).toContainText(/Some events couldn.t be loaded/i);
    await expect(schedule.getByText('Planning day', { exact: true })).toBeVisible();
    await expect(page.getByText('Call the dentist', { exact: true })).toBeVisible();

    await page.unroute('**/api/v1/**');
    await installTodayFixture(page, { calendarState: 'stale' });
    await page.goto('/today');
    await expect(schedule).toContainText(/Calendar isn.t available right now/i);
    await schedule.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(schedule).toContainText(/Calendar isn.t available right now/i);
    await expect(page.getByText('Plan the weekend', { exact: true })).toBeVisible();
  });

  test('renders multi-day events and server conflicts by composite calendar identity', async ({ page }) => {
    await installTodayFixture(page, { calendarState: 'ready', calendarComplex: true });
    await page.goto('/today');
    const schedule = page.locator('aura-today-schedule');
    await expect(schedule.getByText('Team offsite', { exact: true })).toBeVisible();
    await expect(schedule.getByText(/· multi-day/)).toBeVisible();
    // Two timed events share the id "shared-event"/"Focus block" title but live in different calendars:
    // each gets only its own server-returned conflict.
    await expect(schedule.getByText('Focus block', { exact: true })).toHaveCount(2);
    await expect(schedule.getByText('Overlaps with "Team offsite" (same time)', { exact: true })).toHaveCount(1);
    await expect(schedule.getByText('Overlaps with "Planning day" (during it)', { exact: true })).toHaveCount(1);
    await expect(schedule.getByRole('list').nth(0)).toContainText('Team offsite');
    await expect(schedule.getByRole('list').nth(1)).toContainText('Focus block');
  });

  test('keeps long calendar titles readable on mobile at 200 percent zoom', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Long-title geometry runs once in desktop.');
    await installTodayFixture(page, { calendarState: 'ready', calendarLongTitle: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/today');
    const schedule = page.locator('aura-today-schedule');
    await expect(schedule.getByText(/A deliberately long multi-day planning title/)).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(schedule.getByText(/· multi-day/)).toBeVisible();
  });

  // Copy from TODAY_SCHEDULE_COPY in libs/aura/daily-action/src/lib/cards/today-schedule.component.ts.
  const calendarStateCopy = {
    disconnected: {
      pill: 'Not connected',
      message: 'Connect your Google Calendar to see events next to your reminders. Aura only reads it.',
    },
    'rate-limited': { pill: 'Busy', message: 'Google is asking Aura to slow down. Try again in a minute.' },
    'permission-denied': {
      pill: 'No access',
      message: "Aura isn't allowed to read this calendar. Check which calendars it may read.",
    },
    offline: { pill: 'Offline', message: "You're offline. Your calendar will update when you're back." },
  } as const;

  for (const state of ['disconnected', 'rate-limited', 'permission-denied', 'offline'] as const) {
    test(`keeps Today useful when calendar is ${state}`, async ({ page }) => {
      // Known gap: the shell's agenda projection (apps/aura-web/src/main.ts) never reports 'offline'.
      // A failed connection read leaves no connection, so the card says "Not connected" and offers
      // "Connect calendar". Remove this once a network failure maps to the offline (or unavailable) copy.
      test.fail(state === 'offline', 'A failed calendar connection read is shown as "Not connected".');
      await installTodayFixture(page, { calendarState: state });
      await page.goto('/today');
      const schedule = page.locator('aura-today-schedule');
      const copy = calendarStateCopy[state];
      await expect(schedule.getByRole('heading', { name: 'Schedule', exact: true })).toBeVisible();
      await expect(schedule.getByText(copy.pill, { exact: true })).toBeVisible();
      await expect(schedule.getByText(copy.message, { exact: true })).toBeVisible();
      await expect(page.getByText('Call the dentist', { exact: true })).toBeVisible();
      await expect(page.getByText('Plan the weekend', { exact: true })).toBeVisible();
      // No calendar problem shows events.
      await expect(page.getByText('Planning day', { exact: true })).toHaveCount(0);
      await expect(page.getByText('Focus block', { exact: true })).toHaveCount(0);
      const connect = schedule.getByRole('link', { name: 'Connect calendar', exact: true });
      if (state === 'disconnected') {
        await expect(schedule.getByText('See your day here', { exact: true })).toBeVisible();
        await expect(connect).toHaveAttribute('href', '/integrations/calendar');
      } else {
        // Only a calendar that was never connected asks to be connected.
        await expect(connect).toHaveCount(0);
      }
      if (state === 'rate-limited' || state === 'offline') {
        await expect(schedule.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
      }
      if (state === 'permission-denied') {
        await expect(schedule.getByRole('link', { name: 'Open calendar settings', exact: true })).toHaveAttribute('href', '/integrations/calendar');
      }
      // The rest of Today still renders next to the calendar problem.
      await expect(page.locator('aura-today-reminders')).toBeVisible();
      await expect(page.locator('aura-today-pick-up')).toBeVisible();
    });
  }

  test('redirects the root to Today and composes its sections with links to each source', async ({
    page,
  }) => {
    await installTodayFixture(page);
    await page.goto('/');

    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    for (const name of ['Needs you', 'Reminders', 'Pick up where you left off']) {
      await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
    }
    const needsYou = page.locator('aura-today-needs-you');
    const reminders = page.locator('aura-today-reminders');
    const pickUp = page.locator('aura-today-pick-up');

    await expect(needsYou.getByText('Create a reminder', { exact: true })).toBeVisible();
    await expect(needsYou.getByText('Updates · 1 unread', { exact: true })).toBeVisible();
    await expect(reminders.getByRole('link', { name: 'Call the dentist', exact: true })).toHaveAttribute(
      'href',
      /\/reminders\/reminder-fired$/,
    );
    // Tomorrow's reminder sits behind the collapsed "Later this week" row.
    await reminders.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(reminders.getByRole('link', { name: 'Pack for tomorrow', exact: true })).toHaveAttribute(
      'href',
      /\/reminders\/reminder-next$/,
    );
    await expect(pickUp.getByRole('link', { name: /Plan the weekend/ })).toHaveAttribute(
      'href',
      /\/conversation\/conversation-1$/,
    );

    // Archived conversation titles and approval proposal content stay off Today.
    await expect(page.getByText('Archived private title', { exact: true })).toHaveCount(0);
    await expect(page.getByText('proposal-private', { exact: true })).toHaveCount(0);
    await expect(needsYou.getByRole('link', { name: 'See what it will do', exact: true })).toHaveAttribute(
      'href',
      /\/approvals\/approval-1$/,
    );
    await expect(needsYou.getByRole('link', { name: 'Reminder: Call the dentist', exact: true })).toHaveAttribute(
      'href',
      /\/notifications\/notification-1$/,
    );

    // The redesign decides approvals inline (today-redesign.spec.ts covers that), so the old
    // "no buttons on cards" check is gone. Approve only opens a review; nothing is sent from here.
    await expect(needsYou.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
    await expect(needsYou.getByRole('button', { name: 'Decline', exact: true })).toBeVisible();
    const results = await new AxeBuilder({ page }).include('.daily-action').analyze();
    expect(results.violations).toEqual([]);
  });

  test('keeps Today graceful when a typed briefing notification has no detail route yet', async ({ page }) => {
    await installTodayFixture(page, {
      notifications: [
        {
          id: 'notification-briefing',
          briefingScheduleId: 'briefing-schedule-private',
          briefingOccurrenceId: 'briefing-occurrence-private',
          briefingResultId: 'briefing-result-private',
          status: 'delivered',
          version: 1,
          createdAt: today.toISOString(),
          updatedAt: today.toISOString(),
          deliveredAt: today.toISOString(),
          acknowledgedAt: null,
        },
      ],
    });
    await page.goto('/today');

    const needsYou = page.locator('aura-today-needs-you');
    const briefingUpdate = needsYou.getByRole('link', { name: 'Your briefing is ready', exact: true });
    await expect(briefingUpdate).toBeVisible();
    await expect(briefingUpdate).toHaveAttribute('href', /\/notifications\/notification-briefing$/);
    await expect(briefingUpdate).not.toHaveAttribute('href', /briefing-result-private/);
    await expect(needsYou.getByText('Updates · 1 unread', { exact: true })).toBeVisible();
    await expect(needsYou.getByText('Create a reminder', { exact: true })).toBeVisible();
    await expect(page.getByText('Call the dentist', { exact: true })).toBeVisible();
    await expect(page.getByText('Plan the weekend', { exact: true })).toBeVisible();
    const results = await new AxeBuilder({ page }).include('.daily-action').analyze();
    expect(results.violations).toEqual([]);
  });

  test('keeps available sections when one source fails and exposes scoped retry without request amplification', async ({
    page,
  }) => {
    const fixture = await installTodayFixture(page, { notificationsStatus: 503 });
    await page.goto('/today');

    const needsYou = page.locator('aura-today-needs-you');
    const updatesError = needsYou
      .locator('aura-error-state')
      .filter({ hasText: "We couldn't load your unread updates" });
    await expect(updatesError).toBeVisible();
    await expect(page.getByText('Call the dentist', { exact: true })).toBeVisible();
    await expect(page.getByText('Plan the weekend', { exact: true })).toBeVisible();
    await expect(needsYou.getByText('Create a reminder', { exact: true })).toBeVisible();
    await expect(needsYou.getByRole('link', { name: /^Reminder: / })).toHaveCount(0);

    const notificationRequestsBeforeRetry = fixture.requestCounts['GET /api/v1/notifications'] ?? 0;
    await updatesError.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect
      .poll(() => fixture.requestCounts['GET /api/v1/notifications'] ?? 0)
      .toBe(notificationRequestsBeforeRetry + 1);
    await expect(updatesError).toBeVisible();
    expect(fixture.requestCounts['GET /api/v1/reminders'] ?? 0).toBeLessThanOrEqual(2);
    expect(fixture.requestCounts['GET /api/v1/conversations'] ?? 0).toBeLessThanOrEqual(2);
  });

  test('renders a calm all-clear state when every source is empty', async ({ page }) => {
    await installTodayFixture(page, {
      approvals: [],
      notifications: [],
      reminders: [],
      conversations: [],
    });
    await page.goto('/today');

    await expect(page.getByRole('heading', { level: 2, name: "You're all caught up", exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Needs you', exact: true })).toHaveCount(0);
    const reminders = page.locator('aura-today-reminders');
    await expect(reminders.getByRole('heading', { name: 'Nothing due today', exact: true })).toBeVisible();
    await expect(reminders.getByRole('link', { name: 'Add a reminder' }).first()).toHaveAttribute('href', '/reminders');
    const pickUp = page.locator('aura-today-pick-up');
    await expect(pickUp.getByRole('heading', { name: 'Start a chat', exact: true })).toBeVisible();
    await expect(pickUp.getByRole('button', { name: 'New chat', exact: true })).toBeVisible();
    // The old "Ask Aura" link became the ask box at the top of Today.
    await expect(page.getByRole('textbox', { name: 'Ask Aura anything' })).toBeVisible();
  });

  test('clears private Today data when an owner source rejects the accepted session', async ({
    page,
  }) => {
    await installTodayFixture(page, {
      approvalsStatusAfterLoad: 403,
      approvalStreamRefreshAfterLoad: true,
    });
    await page.goto('/today');

    await expect(page.getByText('Create a reminder', { exact: true })).toBeVisible();

    await expect(
      page.getByRole('heading', { level: 1, name: "Today isn't available right now", exact: true }),
    ).toBeVisible();
    await expect(page.locator('aura-today-needs-you')).toHaveCount(0);
    await expect(page.locator('aura-today-reminders')).toHaveCount(0);
    await expect(page.locator('aura-today-pick-up')).toHaveCount(0);
    await expect(page.getByText('Create a reminder', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Call the dentist', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Plan the weekend', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Archived private title', { exact: true })).toHaveCount(0);
    await expect(page.getByText('proposal-private', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /sign in/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /sign in/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Retry|Try again)$/ })).toHaveCount(0);
  });

  test('offers the canonical sign-in path when Today has no authenticated session', async ({
    page,
  }) => {
    await installTodayFixture(page, { sessionStatus: 401 });
    await page.goto('/today');

    await expect(page.getByRole('heading', { level: 1, name: 'Your session ended', exact: true })).toBeVisible();
    await expect(
      page.getByText('Sign in again to see your Today. Nothing was changed.', { exact: true }),
    ).toBeVisible();
    const signIn = page.getByRole('button', { name: /sign in/i });
    await expect(signIn).toHaveCount(1);
    await expect(signIn).toHaveText('Sign in again');
    await expect(signIn).toBeEnabled();
  });

  test('keeps an accepted session distinct from permission-unavailable Today access', async ({
    page,
  }) => {
    await installTodayFixture(page, {
      approvalsStatusAfterLoad: 403,
      approvalStreamRefreshAfterLoad: true,
    });
    await page.goto('/today');

    await expect(page.getByText('Create a reminder', { exact: true })).toBeVisible();

    const gate = page.locator('section[aria-labelledby="today-gate-h"]');
    await expect(gate.getByRole('heading', { level: 1, name: "Today isn't available right now", exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toHaveCount(0);
    await expect(gate.getByText("You don't need to sign in again.", { exact: false })).toBeVisible();
    await expect(gate.getByRole('button', { name: /sign in/i })).toHaveCount(0);
    await expect(gate.getByRole('link', { name: /sign in/i })).toHaveCount(0);
    // The redesigned gate deliberately offers a way on (settings, a new chat) instead of no actions;
    // a retry is still absent because retrying cannot fix a refused workspace.
    await expect(gate.getByRole('link', { name: 'Open settings', exact: true })).toHaveAttribute('href', '/settings');
    await expect(gate.getByRole('button', { name: 'Start a new chat instead', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Retry|Try again)$/ })).toHaveCount(0);
  });

  test('keeps unread notifications fresh on Today after visiting History', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'desktop',
      'Cross-workspace freshness runs once in desktop.',
    );
    const freshNotification = {
      id: 'notification-fresh',
      reminderId: 'reminder-next',
      status: 'delivered',
      version: 1,
      createdAt: today.toISOString(),
      updatedAt: today.toISOString(),
      deliveredAt: today.toISOString(),
      acknowledgedAt: null,
    };
    await installTodayFixture(page, {
      notificationsAfterHistory: [
        {
          ...freshNotification,
          id: 'notification-1',
          reminderId: 'reminder-fired',
        },
        freshNotification,
      ],
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/today');
    const reminderUpdates = page.locator('aura-today-needs-you').getByRole('link', { name: /^Reminder: / });
    await expect(reminderUpdates).toHaveText(['Reminder: Call the dentist']);

    await page.getByRole('link', { name: /^Notifications/ }).click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(page.getByRole('button', { name: /History/ })).toBeVisible();
    await page.getByRole('button', { name: /History/ }).click();
    await expect(page.getByRole('button', { name: /History/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('A reminder is due.', { exact: true })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'No notification history' })).toBeHidden();

    await page.getByRole('link', { name: /^Today$/ }).click();
    await expect(page).toHaveURL(/\/today$/);
    await expect(reminderUpdates).toHaveCount(2);
    await expect(reminderUpdates.filter({ hasText: 'Reminder: Call the dentist' })).toHaveCount(1);
    await expect(reminderUpdates.filter({ hasText: 'Reminder: Pack for tomorrow' })).toHaveCount(1);
  });

  test('keeps the Today columns readable without sideways scrolling at 900px and stacks them when narrow', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Today canvas geometry runs once in desktop.');
    await installTodayFixture(page);
    await page.setViewportSize({ width: 900, height: 1000 });
    await page.goto('/today');

    // The redesign keeps a side column ("Your day") next to the main column above 760px, where the
    // old page went single-column at 900px. What still matters: nothing overlaps or scrolls sideways.
    const side = page.getByRole('complementary', { name: 'Your day' });
    const reminders = page.locator('aura-today-reminders');
    await expect(side).toBeVisible();
    await expect(reminders).toBeVisible();
    const columnsApart = async (): Promise<boolean> => {
      const main = await reminders.boundingBox();
      const aside = await side.boundingBox();
      if (!main || !aside) return false;
      return aside.x >= main.x + main.width - 1 || aside.y >= main.y + main.height - 1;
    };
    const noSidewaysScroll = (): Promise<boolean> =>
      page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(await columnsApart()).toBe(true);
    expect(await noSidewaysScroll()).toBe(true);
    expect((await reminders.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(280);

    // At or below 760px the side column moves under the main column.
    await page.setViewportSize({ width: 740, height: 1000 });
    const pickUp = page.locator('aura-today-pick-up');
    await expect
      .poll(async () => {
        const main = await pickUp.boundingBox();
        const aside = await side.boundingBox();
        return Boolean(main && aside && aside.y >= main.y + main.height - 1);
      })
      .toBe(true);
    expect(await noSidewaysScroll()).toBe(true);
  });

  test('keeps a single mobile reading order, touch-sized rows, and a reduced-motion 200 percent reflow', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'desktop',
      'Today responsive geometry runs once in desktop.',
    );
    await installTodayFixture(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/today');

    const todayPage = page.locator('aura-daily-action-page');
    await expect(todayPage.getByRole('heading', { level: 2, name: 'Needs you', exact: true })).toBeVisible();
    await expect(todayPage.getByRole('heading', { level: 2, name: 'Morning briefing', exact: true })).toBeVisible();
    // Main column first, then the side column. "Running now" hides itself when nothing runs.
    await expect(todayPage.locator('h2:visible')).toHaveText([
      'Needs you',
      'Reminders',
      'Pick up where you left off',
      'Schedule',
      'Morning briefing',
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    // Content rows only: the "Updates · N unread" group label row is a heading strip, not a target.
    const rows = page.locator(
      'aura-today-needs-you li.li:not(.group), aura-today-reminders li.li:not(.group), aura-today-pick-up li a',
    );
    expect(await rows.count()).toBeGreaterThan(0);
    expect(
      await rows.evaluateAll((items) => items.every((item) => item.getBoundingClientRect().height >= 44)),
    ).toBe(true);
    const chatCard = page.locator('aura-today-pick-up').getByRole('link', { name: /Plan the weekend/ });
    expect(
      await chatCard.evaluate((card) =>
        getComputedStyle(card)
          .transitionDuration.split(',')
          .every((value) => Number.parseFloat(value) < 0.001),
      ),
    ).toBe(true);

    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });
});
