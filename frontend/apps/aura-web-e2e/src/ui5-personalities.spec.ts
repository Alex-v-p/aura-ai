import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** Personalities list + detail (PERS-01, 05, 06, 08, 09, 10, 13, 14) against a route-mocked API. */

type Assignment = { agentProfileId: string; displayName: string; status: 'active' | 'disabled'; currentRevisionNumber: number };
type Revision = { id: string; profileId: string; revision: number; displayName: string; description: string; instructions: string; createdAt: string };
type Persona = { id: string; status: 'active' | 'disabled'; version: number; revisions: Revision[]; assignedAgents: Assignment[] };

const created = '2026-11-18T10:00:00Z';

function revision(profileId: string, number: number, displayName: string, description: string, instructions: string): Revision {
  return { id: `${profileId}-r${number}`, profileId, revision: number, displayName, description, instructions, createdAt: created };
}

function fixtures(): Persona[] {
  return [
    {
      id: 'persona-calm', status: 'active', version: 1,
      revisions: [revision('persona-calm', 1, 'Calm and practical', 'Short, clear answers with no fuss.', 'Be calm and plain-spoken. Lead with the answer.')],
      assignedAgents: [
        { agentProfileId: 'agent-home', displayName: 'Home helper', status: 'active', currentRevisionNumber: 2 },
        { agentProfileId: 'agent-money', displayName: 'Money check', status: 'active', currentRevisionNumber: 1 },
      ],
    },
    {
      id: 'persona-gentle', status: 'disabled', version: 3,
      revisions: [revision('persona-gentle', 1, 'Gentle explainer', 'Slow, kind explanations.', 'Explain things slowly and kindly.')],
      assignedAgents: [],
    },
  ];
}

const detail = (persona: Persona) => {
  const current = persona.revisions.at(-1) as Revision;
  return {
    id: persona.id, status: persona.status, version: persona.version, currentRevision: current, revisions: persona.revisions,
    assignedAgentCount: persona.assignedAgents.length, assignedAgents: persona.assignedAgents, assignedAgentsTruncated: false,
    createdAt: created, updatedAt: created,
  };
};

async function mockApi(page: Page, options: { personas?: Persona[]; listStatus?: number } = {}): Promise<{ personas: Persona[] }> {
  const personas = options.personas ?? fixtures();
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
    if (path.endsWith('/models')) return route.fulfill({ json: { models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model' } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path.endsWith('/agents')) return route.fulfill({ json: { items: [] } });
    if (path === '/api/v1/personas' && request.method() === 'GET') {
      if (options.listStatus) return route.fulfill({ status: options.listStatus, json: { detail: 'fixture failure' } });
      return route.fulfill({ json: { items: personas.map((persona) => ({ id: persona.id, status: persona.status, version: persona.version, currentRevision: persona.revisions.at(-1), assignedAgentCount: persona.assignedAgents.length, createdAt: created, updatedAt: created })) } });
    }
    const match = /^\/api\/v1\/personas\/([^/]+)(\/revisions)?$/.exec(path);
    if (match && match[1] !== 'preview') {
      const persona = personas.find((item) => item.id === match[1]);
      if (!persona) return route.fulfill({ status: 404, json: { detail: 'Persona not found.' } });
      const body = JSON.parse(request.postData() ?? '{}') as { displayName?: string; description?: string; instructions?: string; status?: 'active' | 'disabled'; expectedVersion?: number };
      if (request.method() === 'GET') return route.fulfill({ json: detail(persona) });
      if (body.expectedVersion !== persona.version) return route.fulfill({ status: 409, json: { detail: 'Version conflict.' } });
      if (match[2] && request.method() === 'POST') {
        persona.revisions.push(revision(persona.id, persona.revisions.length + 1, body.displayName ?? '', body.description ?? '', body.instructions ?? ''));
        persona.version += 1;
        return route.fulfill({ status: 201, json: detail(persona) });
      }
      if (request.method() === 'PATCH' && body.status) {
        persona.status = body.status;
        persona.version += 1;
        return route.fulfill({ json: detail(persona) });
      }
    }
    if (path === '/api/v1/personas/preview') return route.fulfill({ json: { modelId: 'fixture-model', content: 'A calm fixture sample.' } });
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
  return { personas };
}

test.describe('UI5 personalities', () => {
  test('lists personalities and opens one beside the list', async ({ page }) => {
    await mockApi(page);
    await page.goto('/personas');
    await expect(page.getByRole('heading', { level: 1, name: 'Assistants' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New personality' })).toHaveAttribute('href', '/personas/new');
    const list = page.getByRole('navigation', { name: 'Personalities' });
    await expect(list.getByRole('link', { name: /Calm and practical.*Used by 2 assistants/ })).toBeVisible();
    await expect(list.getByRole('link', { name: /Gentle explainer.*Not used.*Turned off/ })).toBeVisible();
    await list.getByRole('link', { name: /Calm and practical/ }).click();
    await expect(page).toHaveURL(/\/personas\/persona-calm$/);
    await expect(list).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Calm and practical' })).toBeVisible();
    await expect(list.getByRole('link', { name: /Calm and practical/ })).toHaveAttribute('aria-current', 'page');
    const usedBy = page.getByRole('region', { name: 'Used by' });
    await expect(usedBy.getByRole('link', { name: /Home helper/ })).toHaveAttribute('href', '/agents/agent-home');
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(axe.violations).toEqual([]);
  });

  test('saves a new version and names the assistants it updates', async ({ page }) => {
    const { personas } = await mockApi(page);
    await page.goto('/personas/persona-calm');
    const how = page.getByLabel('How it talks');
    await expect(how).toHaveValue('Be calm and plain-spoken. Lead with the answer.');
    await expect(page.getByText('Saving updates Home helper and Money check. Old versions stay in History.')).toBeVisible();
    await how.fill('Be calm. Use short sentences.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved. Home helper and Money check now talk this way.')).toBeVisible();
    expect(personas[0].revisions.at(-1)?.instructions).toBe('Be calm. Use short sentences.');
    await page.getByLabel('Name').fill('Something else');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByLabel('Name')).toHaveValue('Calm and practical');
  });

  test('offers to load the latest version when it changed somewhere else', async ({ page }) => {
    const { personas } = await mockApi(page);
    await page.goto('/personas/persona-calm');
    await expect(page.getByLabel('How it talks')).toBeVisible();
    personas[0].version = 7;
    await page.getByLabel('How it talks').fill('My edit.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Calm and practical was changed somewhere else')).toBeVisible();
    await page.getByRole('button', { name: 'Load latest, keep my edits' }).click();
    await expect(page.getByLabel('How it talks')).toHaveValue('My edit.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved. Home helper and Money check now talk this way.')).toBeVisible();
  });

  test('turns a personality off with the affected assistants, then undoes it', async ({ page }) => {
    await mockApi(page);
    await page.goto('/personas/persona-calm');
    const opener = page.getByRole('button', { name: 'Turn off', exact: true });
    await opener.click();
    await expect(page.getByRole('heading', { name: 'Turn off Calm and practical?' })).toBeFocused();
    await expect(page.getByText('2 assistants use it')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await opener.click();
    await page.locator('aura-persona-detail-status').getByRole('button', { name: 'Turn off', exact: true }).click();
    await expect(page.getByText('Turned off Calm and practical.')).toBeVisible();
    await expect(page.getByText("New assistants can't pick it; assistants already using it keep it.")).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Turn off', exact: true })).toBeVisible();
  });

  test('turns a turned-off personality back on through the confirm panel', async ({ page }) => {
    await mockApi(page);
    await page.goto('/personas/persona-gentle');
    await page.getByRole('button', { name: 'Turn on', exact: true }).click();
    await expect(page.getByText('New assistants can pick it again. Assistants that already use it are not changed.')).toBeVisible();
    await page.locator('aura-persona-detail-status').getByRole('button', { name: 'Turn on', exact: true }).click();
    await expect(page.getByText('Turned on Gentle explainer.')).toBeVisible();
  });

  test('shows empty, error, not found and signed-out states', async ({ page }) => {
    await mockApi(page, { personas: [] });
    await page.goto('/personas');
    await expect(page.getByRole('heading', { name: 'Give Aura a voice' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create a personality' })).toHaveAttribute('href', '/personas/new');

    await page.unrouteAll();
    await mockApi(page, { listStatus: 500 });
    await page.goto('/personas');
    await expect(page.getByText("Personalities couldn't load")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

    await page.unrouteAll();
    await mockApi(page);
    await page.goto('/personas/persona-missing');
    await expect(page.getByRole('heading', { name: "We can't find this personality" })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Personalities' })).toHaveAttribute('href', '/personas');

    await page.unrouteAll();
    await mockApi(page, { listStatus: 401 });
    await page.goto('/personas');
    await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/api/v1/auth/login?return_to=%2Fpersonas');
  });

  test('phone: list full screen, then detail with a back link', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockApi(page);
    await page.goto('/personas');
    await expect(page.getByText('Pick a personality')).toBeHidden();
    await page.getByRole('navigation', { name: 'Personalities' }).getByRole('link', { name: /Calm and practical/ }).click();
    await expect(page.getByRole('navigation', { name: 'Personalities' })).toBeHidden();
    const back = page.getByRole('link', { name: 'All personalities' });
    await expect(back).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await back.click();
    await expect(page).toHaveURL(/\/personas$/);
    await expect(page.getByRole('navigation', { name: 'Personalities' })).toBeVisible();
  });
});
