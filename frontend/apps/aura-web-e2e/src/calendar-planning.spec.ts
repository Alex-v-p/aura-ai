import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const calendarIds = {
  personal: '00000000-0000-4000-8000-000000000001',
  team: '00000000-0000-4000-8000-000000000002',
};
const session = {
  principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' },
  csrfToken: 'fixture-csrf',
  idleExpiresAt: '2026-10-27T20:00:00.000Z',
  absoluteExpiresAt: '2026-10-28T20:00:00.000Z',
};
const connection = (status: string, readsEnabled: boolean, availableActions: string[], lastError: Record<string, unknown> | null = null) => ({
  status,
  readsEnabled,
  selectedCalendarCount: readsEnabled ? 1 : 0,
  connectedAt: readsEnabled ? '2026-10-27T07:00:00Z' : null,
  updatedAt: '2026-10-27T07:00:00Z',
  lastError,
  availableActions,
});
const calendars = [
  { id: calendarIds.personal, displayName: 'Personal', timeZone: 'Europe/Brussels', selected: true, discoveredAt: '2026-10-27T07:00:00Z' },
  { id: calendarIds.team, displayName: 'Team calendar', timeZone: 'America/New_York', selected: false, discoveredAt: '2026-10-27T07:00:00Z' },
];
const eventPage = (partial = false) => ({
  rangeStart: '2026-10-27T00:00:00.000Z',
  rangeEnd: '2026-10-28T00:00:00.000Z',
  displayTimeZone: 'Europe/Brussels',
  items: [
    { kind: 'all_day', id: 'event-all-day', calendarId: calendarIds.personal, title: 'Planning day', description: null, location: null, availability: 'busy', startDate: '2026-10-27', endDateExclusive: '2026-10-28', eventTimeZone: 'Europe/Brussels', displayTimeZone: 'Europe/Brussels', spansMultipleDays: false },
    { kind: 'timed', id: 'event-timed', calendarId: calendarIds.personal, title: 'Focus block', description: null, location: 'Studio', availability: 'busy', startInstant: '2026-10-27T09:00:00Z', endInstant: '2026-10-27T10:00:00Z', eventTimeZone: 'America/New_York', displayTimeZone: 'Europe/Brussels', spansMultipleDays: false },
  ],
  nextCursor: null,
  partial,
  warnings: partial ? [{ calendarId: calendarIds.team, category: 'provider_rate_limit', retryable: true, recoveryAction: 'retry' }] : [],
  retrievedAt: '2026-10-27T07:05:00Z',
});
const conflictPage = () => ({
  rangeStart: '2026-10-27T00:00:00.000Z', rangeEnd: '2026-10-28T00:00:00.000Z', displayTimeZone: 'Europe/Brussels',
  items: [{ left: { eventId: 'event-all-day', calendarId: calendarIds.personal }, right: { eventId: 'event-timed', calendarId: calendarIds.personal }, relationship: 'overlaps', overlapStart: '2026-10-27T09:00:00Z', overlapEnd: '2026-10-27T10:00:00Z' }],
  nextCursor: null, partial: false, warnings: [], evaluatedAt: '2026-10-27T07:05:00Z',
});

type CalendarFixture = {
  state: 'disconnected' | 'connected' | 'partial' | 'stale' | 'rate-limited' | 'permission-denied' | 'loading' | 'connection-error' | 'disabled' | 'unavailable' | 'last-error' | 'oauth-success' | 'oauth-failure' | 'disconnecting' | 'reauthorization' | 'revocation-uncertain';
  requestCounts: Record<string, number>;
  selectionBodies: Array<Record<string, unknown>>;
};

async function installCalendarFixture(page: Page, state: CalendarFixture['state'] = 'connected'): Promise<CalendarFixture> {
  const fixture: CalendarFixture = { state, requestCounts: {}, selectionBodies: [] };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = `${request.method()} ${url.pathname}`;
    fixture.requestCounts[key] = (fixture.requestCounts[key] ?? 0) + 1;
    if (url.pathname === '/api/v1/auth/session') return route.fulfill({ json: session });
    if (url.pathname === '/api/v1/integrations/calendar/connection' && request.method() === 'GET') {
      if (fixture.state === 'disconnected') return route.fulfill({ json: connection('disconnected', false, ['connect']) });
      if (fixture.state === 'loading') { await new Promise((resolve) => setTimeout(resolve, 10_000)); return route.fulfill({ json: connection('connected', true, ['disconnect']) }); }
      if (fixture.state === 'connection-error') return route.fulfill({ status: 503, json: { category: 'provider_unavailable', message: 'Calendar connection status is unavailable.', retryable: true, recoveryAction: 'retry' } });
      if (fixture.state === 'permission-denied') return route.fulfill({ status: 403, json: { category: 'authorization', message: 'Calendar permission was denied.', retryable: false, recoveryAction: 'contact_administrator' } });
      if (fixture.state === 'rate-limited') return route.fulfill({ status: 429, json: { category: 'provider_rate_limit', message: 'Calendar reads are temporarily rate-limited.', retryable: true, recoveryAction: 'wait' } });
      if (fixture.state === 'disabled') return route.fulfill({ json: connection('disabled', false, []) });
      if (fixture.state === 'unavailable') return route.fulfill({ json: connection('unavailable', false, ['retry']) });
      if (fixture.state === 'last-error') return route.fulfill({ json: connection('connected', true, ['disconnect'], { category: 'provider_unavailable', message: 'The last calendar read failed.', retryable: true, recoveryAction: 'retry' }) });
      if (fixture.state === 'oauth-success' || fixture.state === 'oauth-failure') return route.fulfill({ json: connection('connecting', false, ['complete_connection']) });
      if (fixture.state === 'reauthorization') return route.fulfill({ json: connection('reauthorization_required', false, ['reauthorize', 'disconnect']) });
      if (fixture.state === 'revocation-uncertain') return route.fulfill({ json: connection('revocation_uncertain', false, ['disconnect']) });
      return route.fulfill({ json: connection('connected', true, ['disconnect']) });
    }
    if (url.pathname === '/api/v1/integrations/calendar/connection/start') return route.fulfill({ json: { connection: connection('connecting', false, ['complete_connection']), authorizationPath: '/api/v1/integrations/calendar/authorize/fixture-handle', expiresAt: '2026-10-27T07:10:00Z' } });
    if (url.pathname === '/api/v1/integrations/calendar/connection/disconnect') {
      if (fixture.state === 'disconnecting') await new Promise((resolve) => setTimeout(resolve, 2_000));
      return route.fulfill({ json: connection('disconnected', false, ['connect']) });
    }
    if (url.pathname === '/api/v1/integrations/calendar/connection/complete') {
      if (fixture.state === 'oauth-failure') return route.fulfill({ status: 502, json: { category: 'provider_unavailable', message: 'Calendar connection could not be completed.', retryable: true, recoveryAction: 'retry' } });
      await new Promise((resolve) => setTimeout(resolve, 250));
      return route.fulfill({ json: connection('connected', true, ['disconnect']) });
    }
    if (url.pathname === '/api/v1/integrations/calendar/calendars') return route.fulfill({ json: { items: calendars, nextCursor: null, selectionVersion: 7, observedAt: '2026-10-27T07:05:00Z' } });
    if (url.pathname === '/api/v1/integrations/calendar/calendars/selection') {
      const body = request.postDataJSON() as Record<string, unknown>;
      fixture.selectionBodies.push(body);
      return route.fulfill({ json: { calendarIds: body['calendarIds'], version: 8, updatedAt: '2026-10-27T07:06:00Z' } });
    }
    if (url.pathname === '/api/v1/integrations/calendar/events/query') {
      if (fixture.state === 'stale') return route.fulfill({ status: 503, json: { category: 'provider_unavailable', message: 'Calendar agenda is temporarily unavailable.', retryable: true, recoveryAction: 'retry' } });
      return route.fulfill({ json: eventPage(fixture.state === 'partial') });
    }
    if (url.pathname === '/api/v1/integrations/calendar/conflicts/query') return route.fulfill({ json: conflictPage() });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return fixture;
}

test.describe('Settings › Connections: Google Calendar', () => {
  test('lists the calendar on Settings › Connections and opens it with Manage', async ({ page }) => {
    await installCalendarFixture(page);
    await page.goto('/integrations');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'Settings sections' });
    await expect(tabs.getByRole('link', { name: 'Connections' })).toHaveAttribute('aria-current', 'page');
    await expect(tabs.getByRole('link', { name: 'Appearance' })).toHaveAttribute('href', '/settings');
    const card = page.getByRole('region', { name: /Google Calendar/ });
    await expect(card).toContainText('Connected');
    await expect(card).toContainText('1 calendar · Aura can read, never change, your events.');
    await expect(card).not.toContainText('Available actions');
    await card.getByRole('button', { name: 'More actions for Google Calendar' }).click();
    await expect(page.getByRole('menuitem', { name: 'Disconnect…' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card.getByRole('button', { name: 'More actions for Google Calendar' })).toBeFocused();
    await card.getByRole('link', { name: 'Manage' }).click();
    await expect(page).toHaveURL(/\/integrations\/calendar$/);
    await expect(page.getByRole('heading', { name: 'Calendars Aura can read' })).toBeVisible();
  });

  test('saves an explicit calendar selection and shows Saved', async ({ page }) => {
    const fixture = await installCalendarFixture(page);
    await page.goto('/integrations/calendar');
    await expect(page.getByRole('heading', { name: 'Google Calendar' })).toBeVisible();
    await expect(page.getByText('New calendars stay off until you turn them on. You can leave them all off.')).toBeVisible();
    const personal = page.getByRole('checkbox', { name: 'Personal' });
    const team = page.getByRole('checkbox', { name: 'Team calendar' });
    await expect(personal).toBeChecked();
    await expect(team).not.toBeChecked();
    await team.check();
    await page.getByRole('button', { name: 'Save selection', exact: true }).click();
    await expect.poll(() => fixture.selectionBodies.length).toBe(1);
    expect(fixture.selectionBodies[0]).toMatchObject({ calendarIds: [calendarIds.personal, calendarIds.team], expectedVersion: 7 });
    await expect(page.locator('.save-row')).toContainText('Saved');
    await expect(team).toBeChecked();
    await expect(page.locator('body')).not.toContainText('fixture-handle');
    expect(page.url()).not.toContain('Planning day');
  });

  test('shows the read-only agenda with all-day events first and Advanced details collapsed', async ({ page }) => {
    await installCalendarFixture(page);
    await page.goto('/integrations/calendar');
    await page.getByRole('button', { name: 'Refresh agenda', exact: true }).click();
    const rows = page.locator('.agenda-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('All day');
    await expect(rows.nth(0)).toContainText('Planning day');
    await expect(rows.nth(1)).toContainText('10:00–11:00');
    await expect(rows.nth(1)).toContainText('Focus block');
    await expect(rows.nth(1)).toContainText('set in New York time');
    await expect(rows.nth(1)).toContainText('Overlaps with Planning day');
    await expect(page.getByRole('button', { name: 'Refresh agenda', exact: true })).toBeFocused();
    const advanced = page.locator('details.advanced');
    await expect(advanced).not.toHaveAttribute('open', '');
    await advanced.locator('summary').click();
    await expect(advanced).toContainText('connected · reads enabled');
    await expect(page.getByRole('link', { name: 'See your briefings' })).toHaveAttribute('href', '/briefings');
    const results = await new AxeBuilder({ page }).include('.connection-panel').include('.selection-panel').include('.agenda-panel').include('details.advanced').analyze();
    expect(results.violations).toEqual([]);
  });

  test('covers loading, load error, turned off, unavailable and last-error states', async ({ page }) => {
    for (const state of ['loading', 'connection-error', 'disabled', 'unavailable', 'last-error'] as const) {
      await installCalendarFixture(page, state);
      await page.goto('/integrations/calendar', { waitUntil: state === 'loading' ? 'commit' : 'load' });
      if (state === 'loading') await expect(page.getByRole('status').filter({ hasText: 'Loading calendar…' })).toBeAttached({ timeout: 3_000 });
      if (state === 'connection-error') {
        await expect(page.getByRole('alert')).toContainText("We couldn't load your calendar connection.");
        await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
      }
      if (state === 'disabled') {
        await expect(page.locator('.connection-panel')).toContainText('Turned off');
        await expect(page.locator('.connection-panel')).toContainText('Calendar is turned off for this account. Contact your administrator for calendar access.');
        await expect(page.getByRole('button', { name: /connect|disconnect/i })).toHaveCount(0);
      }
      if (state === 'unavailable') {
        await expect(page.locator('.connection-panel')).toContainText("Google isn't responding. Your calendar choices are kept.");
        await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeDisabled();
        await expect(page.getByText('You can try again in a minute')).toBeVisible();
      }
      if (state === 'last-error') await expect(page.locator('.connection-error')).toContainText(/last calendar read failed/i);
      await page.unroute('**/api/v1/**');
    }
  });

  test('finishes the Google step on return: connected banner on success, plain retry on failure', async ({ page }) => {
    await installCalendarFixture(page, 'oauth-success');
    await page.goto('/integrations/calendar');
    await expect(page.getByText('Calendar connected. Pick the calendars Aura can read.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Calendars Aura can read' })).toBeFocused();

    await page.unroute('**/api/v1/**');
    const failure = await installCalendarFixture(page, 'oauth-failure');
    await page.goto('/integrations/calendar');
    await expect(page.getByRole('alert')).toContainText("Calendar wasn't connected. Nothing changed.");
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Finish connecting', exact: true })).toBeVisible();
    // The pending step is still offered, so Try again finishes it rather than starting a new sign-in.
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => failure.requestCounts['POST /api/v1/integrations/calendar/connection/complete'] ?? 0).toBe(2);
    expect(failure.requestCounts['POST /api/v1/integrations/calendar/connection/start'] ?? 0).toBe(0);
  });

  test('returns focus to the calendar card when going back to Connections', async ({ page }) => {
    await installCalendarFixture(page, 'disconnected');
    await page.goto('/integrations/calendar');
    await page.locator('a.back-link', { hasText: 'Connections' }).click();
    await expect(page).toHaveURL(/\/integrations$/);
    await expect(page.getByRole('button', { name: 'Connect Google Calendar', exact: true })).toBeFocused();
  });

  test('confirms disconnect in a dialog, submits once, toasts and returns to Connections', async ({ page }) => {
    const fixture = await installCalendarFixture(page, 'disconnecting');
    await page.goto('/integrations/calendar');
    const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
    await disconnect.click();
    const dialog = page.getByRole('alertdialog', { name: 'Disconnect Google Calendar?' });
    await expect(dialog).toContainText("Today's schedule will be empty.");
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(disconnect).toBeFocused();
    await disconnect.click();
    await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Disconnecting…' })).toBeDisabled();
    await expect.poll(() => fixture.requestCounts['POST /api/v1/integrations/calendar/connection/disconnect'] ?? 0).toBe(1);
    await expect(page).toHaveURL(/\/integrations$/);
    await expect(page.getByRole('status').filter({ hasText: 'Calendar disconnected.' })).toBeVisible();
    await expect(page.getByRole('region', { name: /Google Calendar/ })).toContainText('Not connected');
  });

  test('shows one Reconnect when access was lost and a Try again while a disconnect is unconfirmed', async ({ page }) => {
    await installCalendarFixture(page, 'reauthorization');
    await page.goto('/integrations/calendar');
    await expect(page.getByText('Aura lost access to your calendar. Briefings skip it until you reconnect. Your selection is kept.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reconnect', exact: true })).toHaveCount(1);
    await expect(page.getByText('Agenda paused until you reconnect.')).toBeVisible();

    await page.unroute('**/api/v1/**');
    await installCalendarFixture(page, 'revocation-uncertain');
    await page.goto('/integrations/calendar');
    await expect(page.locator('.connection-panel')).toContainText('Disconnect not confirmed');
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await expect(page.locator('.selection-panel')).toHaveCount(0);
  });

  test('supports keyboard selection without duplicate saves', async ({ page }) => {
    const fixture = await installCalendarFixture(page);
    await page.goto('/integrations/calendar');
    const team = page.getByRole('checkbox', { name: 'Team calendar' });
    await team.focus();
    await page.keyboard.press('Space');
    await expect(team).toBeChecked();
    const save = page.getByRole('button', { name: 'Save selection', exact: true });
    await save.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => fixture.selectionBodies.length).toBe(1);
    await expect(page.locator('.save-row')).toContainText('Saved');
  });

  test('keeps controls touch-sized at 375px and reflows the dark theme at zoom', async ({ page }) => {
    await installCalendarFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/integrations/calendar');
    await expect(page.getByRole('heading', { name: 'Calendars Aura can read' })).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.dataset['theme'] = 'dark';
      document.documentElement.style.zoom = '2';
    });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim(),
      text: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(),
    }));
    expect(metrics.overflow).toBe(true);
    expect(metrics.canvas).not.toBe('');
    expect(metrics.text).not.toBe('');
    const targets = page.locator('.calendar-page button, .calendar-page a, .calendar-page input[type="checkbox"]');
    expect(await targets.evaluateAll((items) => items.every((item) => {
      const box = item.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return true; // closed dialog, hidden
      const target = item.matches('input') ? (item.closest('label') ?? item).getBoundingClientRect() : box;
      return target.width >= 44 && target.height >= 44;
    }))).toBe(true);
  });

  test('keeps Settings current in the sidebar on both connection routes', async ({ page }) => {
    await installCalendarFixture(page);
    for (const path of ['/integrations', '/integrations/calendar']) {
      await page.goto(path);
      await expect(page.locator('a.nav-link[aria-current="page"]').filter({ hasText: 'Settings' }).first()).toBeVisible();
    }
  });

  test('preserves partial-read recovery and unrelated navigation when calendar reads fail', async ({ page }) => {
    await installCalendarFixture(page, 'partial');
    await page.goto('/integrations/calendar');
    await expect(page.locator('.agenda-panel')).toContainText("Some calendars couldn't be read");
    await expect(page.locator('.agenda-panel')).toContainText('Team calendar events may be missing. The rest is up to date.');
    await page.goto('/today');
    await expect(page).toHaveURL(/\/today$/);
  });

  for (const state of ['disconnected', 'permission-denied', 'rate-limited', 'stale'] as const) {
    test(`exposes a closed ${state} recovery state`, async ({ page }) => {
      await installCalendarFixture(page, state);
      await page.goto('/integrations/calendar');
      if (state === 'disconnected') await expect(page.getByRole('button', { name: 'Connect Google Calendar', exact: true })).toBeVisible();
      if (state === 'permission-denied') {
        await expect(page.getByRole('alert')).toContainText('No calendar access on this account.');
        await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
      }
      if (state === 'rate-limited') {
        await expect(page.getByRole('alert')).toContainText("Google isn't responding.");
        await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeDisabled();
      }
      if (state === 'stale') await expect(page.locator('.agenda-panel').getByRole('alert')).toContainText("We couldn't load today's agenda.");
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toMatch(/access_token|refresh_token|client_secret|authorization_code|provider_error/i);
    });
  }

  test('bounds calendar network amplification to one connection and bounded reads', async ({ page }) => {
    const fixture = await installCalendarFixture(page);
    await page.goto('/integrations/calendar');
    await page.getByRole('button', { name: 'Refresh calendars', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh agenda', exact: true }).click();
    expect(fixture.requestCounts['GET /api/v1/integrations/calendar/connection']).toBeLessThanOrEqual(2);
    expect(fixture.requestCounts['GET /api/v1/integrations/calendar/calendars']).toBeLessThanOrEqual(2);
    expect(fixture.requestCounts['POST /api/v1/integrations/calendar/events/query']).toBeLessThanOrEqual(3);
    expect(fixture.requestCounts['POST /api/v1/integrations/calendar/conflicts/query']).toBeLessThanOrEqual(3);
  });
});
