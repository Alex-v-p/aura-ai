import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const now = '2026-11-20T10:00:00Z';

const agent = (id: string, name: string, purpose: string) => {
  const revision = { id: `${id}-revision`, profileId: id, revision: 1, displayName: name, purpose, instructions: 'Fixture instructions', personaRevisionId: 'persona-1', promptBundleRevisionId: 'prompt-1', modelPolicyRevisionId: 'model-1', createdAt: now };
  return { id, status: 'active', version: 5, currentRevision: revision, revisions: [revision], createdAt: now, updatedAt: now };
};

const policy = (revision: number, patch: Record<string, unknown> = {}) => ({
  id: `policy-${revision}`, agentProfileId: 'helper', revision, recallMode: 'automatic', automaticRecallThreshold: 0.7,
  sharedUserRead: true, currentAgentRead: true, sharedUserPromotion: false, fallbackRelevanceThreshold: 0.45,
  maxMemories: 5, contextBudgetFraction: 0.05, fallbackAgentProfileIds: [], createdAt: now, ...patch,
});

interface MockState {
  policies: Array<ReturnType<typeof policy>>;
  attached: string;
  agentVersion: number;
  created: Array<Record<string, unknown>>;
  attachCalls: Array<{ policyId: string; body: Record<string, unknown> }>;
}

async function mockApi(page: Page, state: MockState): Promise<void> {
  const agents = [agent('helper', 'Home helper', 'Keeps track of the house'), agent('aura', 'Aura', 'Your everyday assistant'), agent('money', 'Money check', 'Reads statements and contracts')];
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith('/auth/session')) return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-08T10:00:00Z', absoluteExpiresAt: '2099-10-09T10:00:00Z' } });
    if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: [{ id: 'fixture-model', displayName: 'Fixture model', provider: 'fixture', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'fixture-model' } });
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: { items: [], nextCursor: null } });
    if (url.pathname.endsWith('/agents')) return route.fulfill({ json: { items: agents } });
    const detail = agents.find((item) => url.pathname.endsWith(`/agents/${item.id}`));
    if (detail) return route.fulfill({ json: { ...detail, version: state.agentVersion } });
    if (url.pathname.endsWith('/agents/helper/memory-policies')) {
      if (method === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        state.created.push(body);
        const created = policy(state.policies.length + 1, { ...body, createdAt: '2026-11-27T09:00:00Z' });
        delete (created as Record<string, unknown>)['expectedRevision'];
        state.policies.push(created);
        return route.fulfill({ json: created });
      }
      return route.fulfill({ json: { items: state.policies, attachedPolicyRevisionId: state.attached, agentVersion: state.agentVersion } });
    }
    const attach = /\/agents\/helper\/memory-policies\/([^/]+)\/attach$/.exec(url.pathname);
    if (attach && method === 'POST') {
      state.attachCalls.push({ policyId: attach[1], body: route.request().postDataJSON() as Record<string, unknown> });
      state.attached = attach[1];
      state.agentVersion += 1;
      return route.fulfill({ json: { ...agents[0], version: state.agentVersion } });
    }
    return route.fulfill({ status: 404, json: { detail: 'fixture endpoint not implemented' } });
  });
}

test.describe('Assistant › What it remembers', () => {
  test('changes memory settings in plain words, picks a fallback assistant and switches versions', async ({ page }) => {
    const state: MockState = { policies: [policy(1, { recallMode: 'off', createdAt: '2026-09-14T10:00:00Z' }), policy(2)], attached: 'policy-2', agentVersion: 5, created: [], attachCalls: [] };
    await mockApi(page, state);

    await page.goto('/agents/helper/memory');
    await expect(page.getByRole('heading', { name: 'What it remembers', level: 3 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Home helper', level: 2 })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Automatic' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

    await page.locator('aura-segmented label', { hasText: 'Off' }).click();
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
    await expect(page.getByText('Remembering is off for Home helper.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Memory › To review' })).toHaveAttribute('href', '/memory/candidates');

    await page.getByText('More memory options', { exact: true }).click();
    const max = page.getByRole('spinbutton', { name: 'Most memories per answer' });
    await max.fill('12');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Between 1 and 8.')).toBeVisible();
    await expect(max).toHaveAttribute('aria-invalid', 'true');
    expect(state.created).toHaveLength(0);
    await max.fill('4');
    await expect(max).not.toHaveAttribute('aria-invalid', 'true');

    await page.getByLabel('How closely a memory must match').selectOption({ label: 'Strict' });
    await page.getByRole('button', { name: 'Add assistant' }).click();
    const picker = page.getByRole('dialog', { name: 'Add assistants to read from' });
    await expect(picker).toBeVisible();
    await picker.getByLabel('Find an assistant').fill('mo');
    await expect(picker.getByText('1 of 2 match')).toBeVisible();
    await picker.getByRole('checkbox', { name: /Money check/ }).check();
    await picker.getByRole('button', { name: 'Done' }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByRole('button', { name: 'Remove Money check' })).toBeVisible();

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved. New chats with Home helper use this.')).toBeVisible();
    expect(state.created).toHaveLength(1);
    expect(state.created[0]).toMatchObject({ recallMode: 'off', automaticRecallThreshold: 0.85, maxMemories: 4, fallbackAgentProfileIds: ['money'], expectedRevision: 2 });
    expect(state.attachCalls[0]).toEqual({ policyId: 'policy-3', body: { expectedAgentVersion: 5 } });

    const versions = page.locator('aura-agent-memory-policy-versions');
    await expect(versions.locator('.vrow').first()).toContainText('Version 3');
    await expect(versions.locator('.vrow').first()).toContainText('Current');
    await expect(versions.locator('.vrow').first()).toContainText('Off');

    const versionOne = versions.locator('.vrow', { hasText: 'Version 1' });
    await versionOne.getByRole('button', { name: 'Use this version' }).click();
    await expect(page.getByText('Now using version 1.')).toBeVisible();
    await expect(versionOne).toContainText('Current');
    expect(state.attachCalls[1]).toEqual({ policyId: 'policy-1', body: { expectedAgentVersion: 6 } });

    const a11y = await new AxeBuilder({ page }).include('aura-agent-memory-policy-page').analyze();
    expect(a11y.violations).toEqual([]);
  });

  test('fits a 375px screen with the fallback picker open', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockApi(page, { policies: [policy(1)], attached: 'policy-1', agentVersion: 5, created: [], attachCalls: [] });
    await page.goto('/agents/helper/memory');
    await expect(page.getByRole('heading', { name: 'What it remembers', level: 3 })).toBeVisible();
    await page.getByText('More memory options', { exact: true }).click();
    await page.getByRole('button', { name: 'Add assistant' }).click();
    const picker = page.getByRole('dialog', { name: 'Add assistants to read from' });
    await expect(picker).toBeVisible();
    const box = await picker.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('keeps choices after a failed save and shows the starting settings when nothing was saved', async ({ page }) => {
    const state: MockState = { policies: [], attached: '', agentVersion: 1, created: [], attachCalls: [] };
    await mockApi(page, state);
    let failNextCreate = true;
    await page.route('**/api/v1/agents/helper/memory-policies', async (route) => {
      if (route.request().method() === 'POST' && failNextCreate) { failNextCreate = false; return route.fulfill({ status: 500, json: { detail: 'fixture failure' } }); }
      return route.fallback();
    });

    await page.goto('/agents/helper/memory');
    await expect(page.getByText("Using Aura's starting settings")).toBeVisible();
    await expect(page.getByText('No earlier versions.')).toBeVisible();
    const share = page.getByRole('switch', { name: 'Share what it learns' });
    await share.click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText("Couldn't save memory settings")).toBeVisible();
    await expect(share).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Saved. New chats with Home helper use this.')).toBeVisible();
    expect(state.created[0]).toMatchObject({ sharedUserPromotion: true, expectedRevision: 0 });
  });
});
