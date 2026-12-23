import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** UI5 Memory › To review (MEM-18 to MEM-23): review one suggestion, several at once, an incomplete one, and the phone view. */

type Candidate = Record<string, unknown> & { id: string; version: number; state: string };

const candidate = (id: string, content: string | null, extra: Record<string, unknown> = {}): Candidate => ({
  id, jobId: `job-${id}`, runId: `run-${id}`, version: 1, action: 'create', state: 'review', content,
  kind: content === null ? null : 'preference', scope: content === null ? null : { type: 'user' }, confidence: 0.81,
  importance: content === null ? null : 0.5, halfLifeDays: content === null ? null : 30, validTo: null, sensitivity: 'ordinary',
  relatedMemoryId: null, memoryId: null, decisionReason: null, createdAt: '2026-11-26T09:00:00Z', decidedAt: null, ...extra,
});

interface Fixture { queue: Candidate[]; decisions: Array<{ op: string; id: string; body: Record<string, unknown> }>; failOnce: Set<string> }

async function mockReviewApi(page: Page, queue: Candidate[], extras: Candidate[] = []): Promise<Fixture> {
  const fixture: Fixture = { queue: [...queue], decisions: [], failOnce: new Set() };
  await page.route('**/api/v1/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/auth/session')) return route.fulfill({ json: {
      principal: { issuer: 'https://auth.test', subject: 'fixture-owner', displayName: 'Fixture Owner' },
      csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z',
    } });
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [], defaultModelId: null } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
    if (path.endsWith('/memory-candidates') && route.request().method() === 'GET') {
      return route.fulfill({ json: { items: fixture.queue.filter((item) => item.state === 'review'), nextCursor: null } });
    }
    const decision = path.match(/\/memory-candidates\/([^/]+)\/(approve|reject)$/);
    if (decision) {
      const [, id, op] = decision;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      fixture.decisions.push({ op, id, body });
      if (fixture.failOnce.delete(id)) return route.fulfill({ status: 409, json: { detail: 'version conflict' } });
      const current = fixture.queue.find((item) => item.id === id) ?? extras.find((item) => item.id === id);
      if (!current) return route.fulfill({ status: 404, json: { detail: 'missing' } });
      const decided = { ...current, state: op === 'approve' ? 'accepted' : 'rejected', version: current.version + 1, memoryId: op === 'approve' ? `memory-${id}` : null, groundedMessageIds: [] };
      fixture.queue = fixture.queue.filter((item) => item.id !== id);
      return route.fulfill({ json: { candidate: decided, activityId: `activity-${id}` } });
    }
    const detail = path.match(/\/memory-candidates\/([^/]+)$/);
    if (detail) {
      const found = fixture.queue.find((item) => item.id === detail[1]) ?? extras.find((item) => item.id === detail[1]);
      return found ? route.fulfill({ json: { ...found, groundedMessageIds: [`message-${found.id}`] } }) : route.fulfill({ status: 404, json: { detail: 'missing' } });
    }
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return fixture;
}

const threeSuggestions = () => [
  candidate('cand-peanuts', 'Sam is allergic to peanuts', { sensitivity: 'health', version: 2 }),
  candidate('cand-veg', 'Prefers vegetarian restaurants'),
  candidate('cand-dentist', 'Dentist check-ups every 6 months'),
];

test.describe('UI5 memory review', () => {
  test('keeps one suggestion and moves to the next', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop layout: list and details side by side.');
    const fixture = await mockReviewApi(page, threeSuggestions());
    await page.goto('/memory/candidates');
    await expect(page.getByRole('heading', { level: 1, name: 'Assistants' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Memory' }).getByRole('link', { name: /To review/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Select a suggestion')).toBeVisible();
    await page.getByRole('link', { name: 'Sam is allergic to peanuts' }).click();
    await expect(page).toHaveURL(/selected=cand-peanuts/);
    await expect(page.getByRole('heading', { level: 2, name: 'Sam is allergic to peanuts' })).toBeVisible();
    await expect(page.getByText('Suggestion 1 of 3')).toBeVisible();
    const a11y = await new AxeBuilder({ page }).include('aura-memory-candidates-page').analyze();
    expect(a11y.violations).toEqual([]);
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect(page.getByText('Saved to memory.')).toBeVisible();
    expect(fixture.decisions[0]).toMatchObject({ op: 'approve', id: 'cand-peanuts', body: { expectedVersion: 2 } });
    await expect(page).toHaveURL(/selected=cand-veg/);
    await expect(page.getByRole('heading', { level: 2, name: 'Prefers vegetarian restaurants' })).toBeVisible();
  });

  test("doesn't keep with a reason chip", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop layout.');
    const fixture = await mockReviewApi(page, threeSuggestions());
    await page.goto('/memory/candidates?selected=cand-dentist');
    await page.getByRole('button', { name: "Don't keep", exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Not worth keeping' })).toBeChecked();
    await page.getByRole('radio', { name: 'Out of date' }).check();
    await page.getByRole('button', { name: "Don't keep", exact: true }).click();
    await expect(page.getByText('Not kept.')).toBeVisible();
    expect(fixture.decisions[0]).toMatchObject({ op: 'reject', id: 'cand-dentist', body: { expectedVersion: 1, reason: 'Out of date' } });
  });

  test('keeps several at once, then retries the one that failed', async ({ page }) => {
    const fixture = await mockReviewApi(page, threeSuggestions());
    fixture.failOnce.add('cand-veg');
    await page.goto('/memory/candidates');
    await page.getByRole('button', { name: 'Select all shown' }).click();
    const bar = page.getByRole('group', { name: 'Selected suggestions' });
    await expect(bar).toContainText('3 selected');
    await bar.getByRole('button', { name: 'Keep selected' }).click();
    await expect(page.getByText('2 of 3 kept').first()).toBeVisible();
    await expect(page.getByText('It changed somewhere else')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Select: Prefers vegetarian restaurants' })).toBeChecked();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Kept 1 memory.')).toBeVisible();
    await expect(page.getByText('Nothing to review')).toBeVisible();
    expect(fixture.decisions.map((item) => item.id)).toEqual(['cand-peanuts', 'cand-veg', 'cand-dentist', 'cand-veg']);
  });

  test("asks before not keeping several and sends 'Not worth keeping'", async ({ page }) => {
    const fixture = await mockReviewApi(page, threeSuggestions());
    await page.goto('/memory/candidates');
    await page.getByRole('checkbox', { name: 'Select: Sam is allergic to peanuts' }).check();
    await page.getByRole('checkbox', { name: 'Select: Dentist check-ups every 6 months' }).check();
    await page.getByRole('group', { name: 'Selected suggestions' }).getByRole('button', { name: "Don't keep selected" }).click();
    const dialog = page.getByRole('dialog', { name: "Don't keep 2 suggestions?" });
    await expect(dialog).toBeVisible();
    expect(fixture.decisions).toHaveLength(0);
    await dialog.getByRole('button', { name: "Don't keep 2" }).click();
    await expect(page.getByText('2 not kept.')).toBeVisible();
    expect(fixture.decisions.map((item) => item.body.reason)).toEqual(['Not worth keeping', 'Not worth keeping']);
  });

  test('offers only Don\'t keep and Skip for an incomplete suggestion from an old chat link', async ({ page }) => {
    const incomplete = candidate('cand-broken', null, { decisionReason: 'incomplete_provider_output', version: 3 });
    const fixture = await mockReviewApi(page, threeSuggestions(), [incomplete]);
    await page.goto('/memory/candidates?candidateId=cand-broken');
    await expect(page.getByText('This suggestion is incomplete')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit and keep' })).toHaveCount(0);
    await page.getByRole('button', { name: "Don't keep", exact: true }).click();
    await expect(page.getByText('Not kept.')).toBeVisible();
    expect(fixture.decisions[0]).toMatchObject({ op: 'reject', id: 'cand-broken', body: { expectedVersion: 3 } });
  });

  test('opens a suggestion full screen on a phone with Back', async ({ page }) => {
    await mockReviewApi(page, threeSuggestions());
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/memory/candidates');
    await page.getByRole('link', { name: 'Prefers vegetarian restaurants' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Prefers vegetarian restaurants' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sam is allergic to peanuts' })).toBeHidden();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
    await page.getByRole('button', { name: 'Back to To review' }).click();
    await expect(page.getByRole('link', { name: 'Sam is allergic to peanuts' })).toBeVisible();
    await expect(page).not.toHaveURL(/selected=/);
  });

  test('shows the queue error with Try again', async ({ page }) => {
    let calls = 0;
    await mockReviewApi(page, []);
    // Registered last, so it runs before the general mock.
    await page.route((url) => url.pathname.endsWith('/api/v1/memory-candidates'), async (route) => {
      calls += 1;
      return calls === 1 ? route.fulfill({ status: 503, json: { detail: '<private>' } }) : route.fallback();
    });
    await page.goto('/memory/candidates');
    await expect(page.getByText('Your review queue is unavailable')).toBeVisible();
    await expect(page.getByText(/private/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Nothing to review')).toBeVisible();
  });
});
