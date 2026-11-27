import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

type Revision = {
  id: string;
  profileId?: string;
  revision: number;
  displayName?: string;
  purpose?: string;
  instructions: string;
  personaRevisionId?: string;
  toolPolicyRevisionId?: string;
};

type Profile = {
  id: string;
  displayName: string;
  status: 'active' | 'disabled';
  version: number;
  currentRevisionId: string;
  revisions: Revision[];
};

async function installConfigurationFake(page: Page): Promise<void> {
  const now = (): string => new Date().toISOString();
  const neutralRevision: Revision = { id: 'persona-neutral-r1', profileId: 'persona-neutral', revision: 1, displayName: 'Neutral', instructions: 'Use a clear, calm style.' };
  const persona: Profile = { id: 'persona-neutral', displayName: 'Neutral', status: 'active', version: 1, currentRevisionId: neutralRevision.id, revisions: [neutralRevision] };
  const auraRevision: Revision = { id: 'agent-aura-r1', revision: 1, displayName: 'Aura', purpose: 'A helpful assistant.', instructions: 'Be helpful.', personaRevisionId: neutralRevision.id };
  const auraRevision2: Revision = { id: 'agent-aura-r2', revision: 2, displayName: 'Aura', purpose: 'A more focused Aura.', instructions: 'Be precise.', personaRevisionId: neutralRevision.id };
  const agent: Profile = { id: 'agent-aura', displayName: 'Aura', status: 'active', version: 2, currentRevisionId: auraRevision2.id, revisions: [auraRevision, auraRevision2] };
  const researcherRevision: Revision = { id: 'agent-researcher-r1', profileId: 'agent-researcher', revision: 1, displayName: 'Researcher', purpose: 'Research carefully.', instructions: 'Cite sources.', personaRevisionId: neutralRevision.id };
  const researcher: Profile = { id: 'agent-researcher', displayName: 'Researcher', status: 'active', version: 1, currentRevisionId: researcherRevision.id, revisions: [researcherRevision] };
  let version = 1;
  let draft = '';
  let assignmentRevision = auraRevision.id;
  let assignments: Array<Record<string, unknown>> = [{ id: 'assignment-0', agent: { profileId: agent.id, revisionId: auraRevision.id, revision: 1, displayName: agent.displayName, status: agent.status, newerRevisionAvailable: true }, reason: 'initial', effectiveAfterMessageId: null, createdAt: now() }];
  let disabledFixture = false;
  let toolPolicyRevision = 1;
  let toolPolicyId = 'tool-policy-aura-r1';
  let toolGrants: Array<{ toolId: string; toolVersion: number }> = [{ toolId: 'memory.search', toolVersion: 1 }];
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame() && frame.url().includes('fixture=disabled')) disabledFixture = true; });
  const revisionPayload = (profile: Profile, revision: Revision): Record<string, unknown> => ({ id: revision.id, profileId: profile.id, revision: revision.revision, displayName: revision.displayName ?? profile.displayName, purpose: revision.purpose ?? '', description: profile.id.startsWith('persona-') ? 'A reusable interaction style.' : '', instructions: revision.instructions, personaRevisionId: revision.personaRevisionId ?? null, promptBundleRevisionId: 'prompt-bundle-1', modelPolicyRevisionId: 'policy-1', memoryPolicyRevisionId: 'memory-policy-1', toolPolicyRevisionId: revision.toolPolicyRevisionId ?? (profile.id === agent.id ? toolPolicyId : 'tool-policy-deny-r1'), createdAt: now() });
  const profileSummary = (profile: Profile): Record<string, unknown> => {
    const current = profile.revisions.at(-1);
    if (!current) throw new Error(`Profile ${profile.id} has no revision`);
    return { id: profile.id, status: profile.status, version: profile.version, currentRevision: revisionPayload(profile, current), ...(profile.id.startsWith('persona-') ? { assignedAgentCount: 0 } : {}), createdAt: now(), updatedAt: now() };
  };
  const profileDetail = (profile: Profile): Record<string, unknown> => ({ ...profileSummary(profile), revisions: profile.revisions.map((revision) => revisionPayload(profile, revision)), ...(profile.id.startsWith('persona-') ? { assignedAgents: [], assignedAgentsTruncated: false } : {}) });
  const agentReference = (revisionId: string, status: 'active' | 'disabled' = agent.status): Record<string, unknown> => {
    const revision = agent.revisions.find((item) => item.id === revisionId) ?? auraRevision;
    return { profileId: agent.id, revisionId: revision.id, revision: revision.revision, displayName: agent.displayName, status, newerRevisionAvailable: revision.revision < (agent.revisions.at(-1)?.revision ?? revision.revision) };
  };
  const summary = (): Record<string, unknown> => ({
    id: 'welcome',
    title: 'A thoughtful beginning',
    agentProfileId: agent.id,
    agentRevisionId: assignmentRevision,
    agent: agentReference(assignmentRevision, disabledFixture ? 'disabled' : agent.status),
    agentAssignments: assignments,
    modelId: 'qwen2.5:7b',
    version,
    createdAt: now(),
    updatedAt: now(),
    currentRun: null,
  });

  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/auth/session') return route.fulfill({ json: { principal: { issuer: 'https://authentik.test', subject: 'owner', displayName: 'Owner' }, csrfToken: 'csrf', idleExpiresAt: now(), absoluteExpiresAt: now() } });
    if (url.pathname === '/api/v1/models') return route.fulfill({ json: { models: [{ id: 'qwen2.5:7b', displayName: 'Qwen 2.5', provider: 'ollama', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }], defaultModelId: 'qwen2.5:7b', observedAt: now() } });
    if (url.pathname === '/api/v1/tools' && request.method() === 'GET') return route.fulfill({ json: { items: [{ id: 'memory.search', version: 1, displayName: 'Search memory', description: 'Search the agent\'s authorized private memory.', classification: 'read', permissionScope: 'memory:read', confirmation: 'never', timeoutMs: 30000, retryLimit: 0, idempotency: 'read_only', sensitivity: 'private', observableComponent: 'aura.runtime.tool_execution' }] } });
    if (url.pathname === '/api/v1/agents' && request.method() === 'GET') return route.fulfill({ json: { items: [profileSummary(agent), profileSummary(researcher)] } });
    if (url.pathname === '/api/v1/personas' && request.method() === 'GET') return route.fulfill({ json: { items: [profileSummary(persona)] } });
    if (url.pathname === '/api/v1/personas/preview' && request.method() === 'POST') return route.fulfill({ json: { modelId: 'qwen2.5:7b', content: 'A calm fixture preview.' } });
    if (url.pathname === '/api/v1/agents/agent-aura' && request.method() === 'GET') return route.fulfill({ json: profileDetail(agent) });
    if (url.pathname === '/api/v1/agents/agent-researcher' && request.method() === 'GET') return route.fulfill({ json: profileDetail(researcher) });
    if (url.pathname === '/api/v1/agents/agent-aura/tool-policies' && request.method() === 'GET') return route.fulfill({ json: { items: [{ id: toolPolicyId, agentProfileId: agent.id, revision: toolPolicyRevision, grants: toolGrants, maxCallsPerRun: toolGrants.length ? 1 : 0, timeoutMs: 30000, retryLimit: 0, createdAt: now() }], attachedPolicyRevisionId: toolPolicyId, agentVersion: agent.version } });
    if (url.pathname === '/api/v1/agents/agent-aura/tool-policies' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { grants?: Array<{ toolId: string; toolVersion: number }> };
      toolPolicyRevision += 1;
      toolPolicyId = `tool-policy-aura-r${toolPolicyRevision}`;
      toolGrants = body.grants ?? [];
      return route.fulfill({ status: 201, json: { id: toolPolicyId, agentProfileId: agent.id, revision: toolPolicyRevision, grants: toolGrants, maxCallsPerRun: toolGrants.length ? 1 : 0, timeoutMs: 30000, retryLimit: 0, createdAt: now() } });
    }
    if (url.pathname.startsWith('/api/v1/agents/agent-aura/tool-policies/') && request.method() === 'POST') return route.fulfill({ status: 201, json: profileDetail(agent) });
    if (url.pathname === '/api/v1/personas/persona-neutral' && request.method() === 'GET') return route.fulfill({ json: profileDetail(persona) });
    if (url.pathname === '/api/v1/conversations' && request.method() === 'GET') return route.fulfill({ json: { items: [summary()], nextCursor: null } });
    if (url.pathname === '/api/v1/conversations/welcome' && request.method() === 'GET') return route.fulfill({ json: { ...summary(), messages: [{ id: 'assistant-0', conversationId: 'welcome', role: 'assistant', content: 'Welcome.', state: 'complete', runId: null, createdAt: now(), updatedAt: now() }], recentRuns: [], agentAssignments: assignments } });
    if (url.pathname === '/api/v1/conversations/welcome' && request.method() === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as { agentRevisionId?: string; transcriptSharingConfirmed?: boolean; version?: number };
      if (body.agentRevisionId && !body.transcriptSharingConfirmed) return route.fulfill({ status: 409, json: { detail: 'Confirm sharing the full completed transcript.' } });
      if (body.agentRevisionId) {
        assignmentRevision = body.agentRevisionId;
        disabledFixture = false;
        const replacement = body.agentRevisionId === researcherRevision.id ? researcherRevision : auraRevision2;
        const replacementAgent = replacement.profileId === agent.id ? agentReference(replacement.id) : { profileId: researcher.id, revisionId: replacement.id, revision: replacement.revision, displayName: researcher.displayName, status: 'active', newerRevisionAvailable: false };
        assignments = [...assignments, { id: `assignment-${assignments.length}`, agent: replacementAgent, reason: replacement.profileId === agent.id ? 'revision_upgrade' : 'manual_switch', effectiveAfterMessageId: 'assistant-0', createdAt: now() }];
      }
      version = (body.version ?? version) + 1;
      return route.fulfill({ json: summary() });
    }
    if (url.pathname === '/api/v1/agents' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { displayName: string; purpose: string; instructions: string };
      agent.displayName = body.displayName;
      agent.revisions = [{ id: 'agent-new-r1', revision: 1, displayName: body.displayName, purpose: body.purpose, instructions: body.instructions, personaRevisionId: neutralRevision.id }];
      agent.currentRevisionId = 'agent-new-r1';
      return route.fulfill({ status: 201, json: profileDetail(agent) });
    }
    if (url.pathname === '/api/v1/agents/agent-aura' && request.method() === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as { status?: 'active' | 'disabled' };
      if (body.status) agent.status = body.status;
      agent.version += 1;
      return route.fulfill({ json: profileDetail(agent) });
    }
    if (url.pathname === '/api/v1/conversations/welcome/runs' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { message?: string };
      draft = body.message ?? '';
      return route.fulfill({ status: 202, json: { conversation: summary(), userMessage: { id: 'user-1', conversationId: 'welcome', role: 'user', content: draft, state: 'complete', runId: 'run-1', createdAt: now(), updatedAt: now() }, run: { id: 'run-1', conversationId: 'welcome', userMessageId: 'user-1', assistantMessageId: null, status: 'queued', agentRevisionId: assignmentRevision, modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: 'qwen2.5:7b', retryOfRunId: null, createdAt: now(), startedAt: null, finishedAt: null, error: null } } });
    }
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: '' });
    return route.continue();
  });
}

function personalityOption(page: Page, name: string) {
  // The picker renders its options as menuitemradio inside a menu.
  return page.getByRole('menu').locator('[role="menuitem"], [role="menuitemradio"]').filter({ hasText: name });
}

test.beforeEach(async ({ page }) => { await installConfigurationFake(page); });

test('exposes keyboard-accessible assistant and personality management routes', async ({ page }) => {
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Assistants', level: 1 })).toBeVisible();
  await expect(page.locator('aura-agent-list-card').filter({ hasText: 'Aura' }).getByText('Personality: Neutral')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Personalities', exact: true })).toHaveAttribute('href', '/personas');
  // The one-page form replaced the six-step builder; phone fit is covered by ui5-new-assistant.spec.ts.
  await page.getByRole('link', { name: 'New assistant' }).first().click();
  await expect(page).toHaveURL(/\/agents\/new$/);
  await page.getByLabel('Name', { exact: true }).fill('Researcher');
  await page.getByLabel("What it's for").fill('Research questions carefully.');
  await page.getByRole('button', { name: /Personality/ }).click();
  await personalityOption(page, 'Neutral').click();
  await page.getByLabel('Instructions').fill('Cite sources.');
  await page.getByRole('button', { name: 'Create assistant' }).click();
  await expect(page).toHaveURL(/\/agents\/agent-aura$/);
  await page.goto('/agents');
  await expect(page.getByRole('link', { name: /Researcher/ }).first()).toBeVisible();
  await page.goto('/personas');
  await expect(page.getByRole('heading', { name: 'Assistants', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Personalities' }).getByRole('link', { name: /Neutral/ })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('keeps personality preview ephemeral and shows which assistants use it', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET' && path.startsWith('/api/') && path !== '/api/v1/personas/preview') writes.push(`${request.method()} ${path}`);
  });
  await page.goto('/personas/persona-neutral');
  await expect(page.getByRole('heading', { name: 'Neutral', level: 2 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Used by' })).toBeVisible();
  const tryIt = page.locator('[data-persona-try-it]');
  await tryIt.getByLabel('Test message').fill('Give me one calm next step.');
  await tryIt.getByText('Advanced', { exact: true }).click();
  await tryIt.getByLabel('Model for this preview').selectOption('qwen2.5:7b');
  const preview = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/personas/preview');
  await tryIt.getByRole('button', { name: 'Try', exact: true }).click();
  await preview;
  await expect(tryIt.locator('[data-try-it-reply]')).toContainText(/calm fixture preview/i);
  await expect(tryIt.getByText(/not saved/i).first()).toBeVisible();
  // Trying a personality never saves a version or writes into a chat.
  expect(writes).toEqual([]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('keeps assistant and personality list failures exclusive from empty states', async ({ page }) => {
  await page.route('**/api/v1/agents', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'Agents are temporarily unavailable.' } })
    : route.fallback());
  await page.goto('/agents');
  await expect(page.getByText("Assistants couldn't load")).toBeVisible();
  await expect(page.locator('aura-agent-list-card')).toHaveCount(0);
  await expect(page.getByText('Make one for a job')).toHaveCount(0);
  await expect(page.getByText(/No turned-(on|off) assistants/)).toHaveCount(0);
  await expect(page.getByText(/0 assistants/)).toHaveCount(0);

  await page.unroute('**/api/v1/agents');
  await page.route('**/api/v1/personas', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'Personas are temporarily unavailable.' } })
    : route.fallback());
  await page.goto('/personas');
  await expect(page.getByText("Personalities couldn't load")).toBeVisible();
  await expect(page.getByText('Give Aura a voice')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Personalities' })).toHaveCount(0);
});

test('keeps the assistant list in explicit sign-in recovery for 401', async ({ page }) => {
  await page.route('**/api/v1/agents', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 401, json: { detail: 'Sign in to manage agents.' } })
    : route.fallback());
  await page.goto('/agents');

  await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
  await expect(page.locator('aura-agent-list-card')).toHaveCount(0);
  await expect(page.getByText('Make one for a job')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New assistant' })).toHaveCount(0);
});

test('keeps the personality list in explicit permission recovery for 403', async ({ page }) => {
  await page.route('**/api/v1/personas', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 403, json: { detail: 'Permission denied.' } })
    : route.fallback());
  await page.goto('/personas');

  await expect(page.getByRole('heading', { name: "You can't see personalities" })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByText('Give Aura a voice')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New personality' })).toHaveCount(0);
});

test('shows a recoverable detail failure instead of an indefinite loading state', async ({ page }) => {
  let failPersonas = true;
  await page.route('**/api/v1/agents**', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'Agent details are temporarily unavailable.' } })
    : route.fallback());
  await page.route('**/api/v1/personas**', async (route) => failPersonas && route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'Persona details are temporarily unavailable.' } })
    : route.fallback());

  await page.goto('/agents/agent-aura');
  await expect(page.getByText('Assistant details are unavailable')).toBeVisible();
  await expect(page.getByText('Loading this assistant…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

  await page.goto('/personas/persona-neutral');
  await expect(page.getByText("Couldn't load this personality")).toBeVisible();
  await expect(page.getByText('Loading this personality…')).toHaveCount(0);
  failPersonas = false;
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await expect(page.getByRole('heading', { name: 'Neutral', level: 2 })).toBeVisible();
});

test('omits the personality line instead of showing an id when personalities cannot load', async ({ page }) => {
  await page.route('**/api/v1/personas', async (route) => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { detail: 'Personas are temporarily unavailable.' } })
    : route.fallback());
  await page.goto('/agents');
  const card = page.locator('aura-agent-list-card').filter({ hasText: 'Aura' }).first();
  await expect(card).toBeVisible();
  await expect(card.getByText(/Personality:/)).toHaveCount(0);
  await expect(card.getByText('persona-neutral-r1')).toHaveCount(0);
});

test('keeps assistant and personality edits after a save conflict', async ({ page }) => {
  await page.route('**/api/v1/agents/agent-aura/revisions', async (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { detail: 'This agent changed elsewhere.' } })
    : route.fallback());
  await page.route('**/api/v1/personas/persona-neutral/revisions', async (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { detail: 'This persona changed elsewhere.' } })
    : route.fallback());

  await page.goto('/agents/agent-aura');
  await page.getByLabel('Name', { exact: true }).fill('Aura conflict draft');
  await page.getByLabel("What it's for").fill('Keep the current purpose while resolving the conflict.');
  await page.getByLabel('Instructions').fill('Keep this draft available.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/was changed somewhere else|Couldn't save\. Your changes are kept\./).first()).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Aura conflict draft');
  await expect(page.getByLabel('Instructions')).toHaveValue('Keep this draft available.');

  await page.goto('/personas/persona-neutral');
  await page.getByLabel('Name', { exact: true }).fill('Neutral conflict draft');
  await page.getByLabel('Description', { exact: true }).fill('Keep this description while resolving the conflict.');
  await page.getByLabel('How it talks').fill('Keep the persona draft available.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Neutral was changed somewhere else')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load latest, keep my edits' })).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Neutral conflict draft');
  await expect(page.getByLabel('How it talks')).toHaveValue('Keep the persona draft available.');
});

// "Keeps builder drafts after a failed publish" is covered by ui5-new-assistant.spec.ts
// ("keeps everything typed when create fails") and ui5-new-personality.spec.ts (failNextCreate keeps the draft).

test('confirms full-transcript sharing and renders an assignment transition marker', async ({ page }) => {
  await page.goto('/conversation/welcome');
  await page.getByRole('button', { name: 'Conversation options' }).click();
  const options = page.getByRole('dialog', { name: 'Conversation options' });
  const picker = options.getByLabel('Agent');
  await expect(picker).toBeVisible();
  await picker.selectOption('agent-aura-r2');
  await options.getByRole('button', { name: 'Apply changes' }).click();
  const confirmation = page.locator('.agent-confirm[role="dialog"]');
  await expect(confirmation).toContainText(/full completed transcript/i);
  await confirmation.getByRole('button', { name: 'Confirm change' }).click();
  await expect(page.getByText(/agent changed/i)).toBeVisible();
  await page.getByRole('button', { name: 'Conversation options' }).click();
  const reopenedOptions = page.getByRole('dialog', { name: 'Conversation options' });
  const reopenedPicker = reopenedOptions.getByLabel('Agent');
  await reopenedPicker.selectOption('agent-researcher-r1');
  await reopenedOptions.getByRole('button', { name: 'Apply changes' }).click();
  await expect(confirmation).toContainText(/full completed transcript/i);
  await confirmation.getByRole('button', { name: 'Confirm change' }).click();
  await expect(page.getByText(/agent changed/i)).toBeVisible();
});

test('saves a new read-only tool version with accessible controls', async ({ page }) => {
  await page.goto('/agents/agent-aura/tools');
  await expect(page.getByRole('heading', { name: 'What it can use' })).toBeVisible();
  const search = page.getByRole('switch', { name: 'Search your memory' });
  await expect(search).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('memory.search')).toHaveCount(0);
  await search.click();
  await expect(search).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText("Saved. Aura won't use anything extra.")).toBeVisible();
  const versions = page.getByRole('region', { name: 'Earlier versions' });
  await expect(versions.getByText('Version 2')).toBeVisible();
  await expect(versions.getByText('Nothing turned on').first()).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('preserves a draft and offers an active replacement when the assigned agent is disabled', async ({ page }) => {
  await page.goto('/conversation/welcome?fixture=disabled');
  const composer = page.getByRole('textbox', { name: /message/i });
  await composer.fill('Keep this draft while I choose a replacement.');
  await expect(page.getByRole('heading', { name: 'This agent is disabled' })).toBeVisible();
  await expect(composer).toHaveValue('Keep this draft while I choose a replacement.');
  await expect(page.getByRole('button', { name: /send/i })).toBeDisabled();
  await page.getByRole('button', { name: 'Conversation options' }).click();
  const options = page.getByRole('dialog', { name: 'Conversation options' });
  await options.getByLabel('Agent').selectOption('agent-researcher-r1');
  await options.getByRole('button', { name: 'Apply changes' }).click();
  await page.locator('.agent-confirm[role="dialog"]').getByRole('button', { name: 'Confirm change' }).click();
  await expect(composer).toHaveValue('Keep this draft while I choose a replacement.');
  await expect(page.getByRole('button', { name: /send/i })).toBeEnabled();
});
