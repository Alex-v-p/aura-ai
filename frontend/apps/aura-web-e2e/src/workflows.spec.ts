import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const now = '2099-10-28T09:00:00.000Z';
const workflowId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const revisionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const instanceId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const streamEventId = '11111111-1111-4111-8111-111111111111';
const streamEventId2 = '22222222-2222-4222-8222-222222222222';
const streamEventId3 = '33333333-3333-4333-8333-333333333333';

type FixtureState = {
  readonly workflow: Record<string, unknown>;
  readonly revision: Record<string, unknown>;
  instance: Record<string, unknown>;
  draft: Record<string, unknown> | null;
  listRequests: number;
  streamRequests: number;
  streamLastEventIds: string[];
  createRequests: number;
  createKeys: string[];
  createMode: 'success' | 'unknown-once' | 'unavailable';
  deletionScopes: string[];
  mutationRequests: Array<{ readonly pathname: string; readonly body: unknown; readonly idempotencyKey: string }>;
  startRequests: Array<{ readonly body: unknown; readonly idempotencyKey: string }>;
  cursorExpired: boolean;
  cursorStatuses: number[];
  streamMode: 'normal' | 'invalid-eof' | 'overflow' | 'heartbeat' | 'coalesced' | 'unrelated' | 'workflow-only' | 'eof-in-flight';
  streamStatuses: number[];
  listFailureOnce: boolean;
  /** With listFailureOnce: the first list request after this many succeeds fails once. */
  listFailureOnceAfter: number;
  listFailureConsumed: boolean;
  startMode: 'success' | 'unknown-once';
  draftUpdateRequests: Array<{ readonly pathname: string; readonly body: unknown; readonly idempotencyKey: string }>;
  listFailureAfter: number | null;
  listFailureStatus: number;
  publishDelayMs: number;
  listDelayAfter: number | null;
  listDelayMs: number;
  /** Overrides the list response items; null keeps the single fixture workflow. */
  listItems: Array<Record<string, unknown>> | null;
};

const step = (ordinal: number, kind: 'agent_run' | 'owner_approval' | 'owner_notification' | 'wait_until') => ({
  ordinal,
  kind,
  stepExecutionId: `execution-${ordinal}`,
  status: ordinal === 1 ? 'running' : 'pending',
  effectOutcome: 'not_attempted',
  recoveryCapabilities: ordinal === 1 ? ['cancel'] : [],
  replayUsed: false,
  result: null,
  startedAt: ordinal === 1 ? now : null,
  settledAt: null,
});

const instance = (status: 'running' | 'waiting_for_approval' | 'terminal' = 'running') => ({
  id: instanceId,
  workflowId,
  revisionId,
  input: { owner_note: 'private owner input' },
  status,
  terminalOutcome: status === 'terminal' ? 'completed' : null,
  currentStepOrdinal: status === 'terminal' ? null : 1,
  steps: [step(1, 'agent_run'), step(2, 'owner_approval'), step(3, 'owner_notification'), step(4, 'wait_until')],
  completedEffects: [],
  checkpoints: [{ id: 'checkpoint-e2e', stepOrdinal: 1, status: 'current', version: 1, createdAt: now }],
  result: null,
  version: status === 'terminal' ? 3 : 1,
  admittedAt: now,
  deadlineAt: '2099-11-28T09:00:00.000Z',
  updatedAt: now,
  terminalAt: status === 'terminal' ? now : null,
});

function workflowFixture(): FixtureState {
  return {
    workflow: { id: workflowId, displayName: 'Prepare owner update', status: 'active', latestRevisionId: revisionId, version: 3, createdAt: now, updatedAt: now, retiredAt: null },
    revision: { id: revisionId, workflowId, revision: 1, displayName: 'Prepare owner update', inputFields: [{ name: 'owner_note', valueType: 'bounded_text' }], steps: [{ kind: 'owner_approval' }], limits: { maxSteps: 8, maxAgentRuns: 1, agentRunDeadlineSeconds: 300, approvalLifetimeSeconds: 604800, waitHorizonSeconds: 2592000, instanceLifetimeSeconds: 2592000, maxDefinitionBytes: 65536, maxInstanceInputBytes: 32768, maxStepRecordBytes: 32768, maxCombinedValueBytes: 65536, maxCheckpointBytes: 8192, maxCheckpoints: 9, toolsEnabled: false, memoryEnabled: false, delegationEnabled: false, agentRunReplayEnabled: false }, status: 'published', version: 1, publishedAt: now, retiredAt: null },
    instance: instance(),
    draft: null,
    listRequests: 0,
    streamRequests: 0,
    streamLastEventIds: [],
    createRequests: 0,
    createKeys: [],
    createMode: 'success',
    deletionScopes: [],
    mutationRequests: [],
    startRequests: [],
    cursorExpired: false,
  cursorStatuses: [],
    streamMode: 'normal',
    streamStatuses: [],
    listFailureOnce: false,
    listFailureOnceAfter: 1,
    listFailureConsumed: false,
    startMode: 'success',
    draftUpdateRequests: [],
    listFailureAfter: null,
    listFailureStatus: 503,
    publishDelayMs: 0,
    listDelayAfter: null,
    listDelayMs: 0,
    listItems: null,
  };
}

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', json: body });
}

async function installFixtures(page: Page, state = workflowFixture()): Promise<FixtureState> {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (url.pathname.endsWith('/auth/session')) {
      return json(route, { principal: { issuer: 'https://authentik.test', subject: 'fixture-owner', displayName: 'Fixture Owner' }, csrfToken: 'fixture-csrf', idleExpiresAt: '2099-10-28T10:00:00Z', absoluteExpiresAt: '2099-10-29T09:00:00Z' });
    }
    if (url.pathname.endsWith('/workflows/stream')) {
      state.streamRequests += 1;
      state.streamLastEventIds.push(request.headers()['last-event-id'] ?? '');
      const streamStatus = state.streamStatuses[state.streamRequests - 1];
      if (streamStatus) return json(route, { detail: streamStatus === 401 ? 'session expired' : 'permission denied' }, streamStatus);
      if (state.cursorExpired) return json(route, { detail: 'cursor expired' }, 410);
      const cursorStatus = state.cursorStatuses[state.streamRequests - 2];
      if (cursorStatus) return json(route, { detail: 'cursor expired' }, cursorStatus);
      if (state.streamMode === 'overflow') return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `data: ${'x'.repeat(65_537)}\n\n` });
      const event = { schemaVersion: 1, eventId: streamEventId, eventType: 'workflow.instance.status_changed', workflowId, revisionId, instanceId, instanceStatus: 'waiting_for_approval', terminalOutcome: null, currentStepOrdinal: 2, version: 2, occurredAt: now };
      if (state.streamMode === 'heartbeat') {
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `event: heartbeat\ndata: ${JSON.stringify({ schemaVersion: 1, eventType: 'heartbeat', occurredAt: now })}\n\nevent: heartbeat\ndata: ${JSON.stringify({ schemaVersion: 1, eventType: 'heartbeat', occurredAt: now, privateContent: 'reject' })}\n\n` });
      }
      if (state.streamMode === 'coalesced') {
        const stepEvent = { schemaVersion: 1, eventId: streamEventId2, eventType: 'workflow.step.status_changed', workflowId, revisionId, instanceId, stepExecutionId: '33333333-3333-4333-8333-333333333333', stepOrdinal: 1, stepKind: 'agent_run', stepStatus: 'completed', effectOutcome: 'completed', recoveryCapabilities: [], instanceVersion: 2, occurredAt: now };
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `event: heartbeat\ndata: ${JSON.stringify({ schemaVersion: 1, eventType: 'heartbeat', occurredAt: now })}\n\nid: ${streamEventId}\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(event)}\n\nid: ${streamEventId2}\nevent: workflow.step.status_changed\ndata: ${JSON.stringify(stepEvent)}\n\n` });
      }
      if (state.streamMode === 'workflow-only') {
        const workflowEvent = { schemaVersion: 1, eventId: streamEventId3, eventType: 'workflow.revision.published', workflowId, revisionId, version: 2, occurredAt: now };
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `id: ${streamEventId3}\nevent: workflow.revision.published\ndata: ${JSON.stringify(workflowEvent)}\n\n` });
      }
      if (state.streamMode === 'eof-in-flight') {
        if (state.streamRequests === 1) return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `id: ${streamEventId}\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(event)}\n\n` });
        if (state.streamRequests === 2) {
          await new Promise((resolve) => setTimeout(resolve, 2_000));
          return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `event: heartbeat\ndata: ${JSON.stringify({ schemaVersion: 1, eventType: 'heartbeat', occurredAt: now })}\n\n` });
        }
      }
      if (state.streamMode === 'unrelated') {
        const unrelated = { ...event, eventId: streamEventId2, workflowId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', revisionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', instanceId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' };
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `id: ${streamEventId2}\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(unrelated)}\n\n` });
      }
      if (state.streamMode === 'invalid-eof') {
        const invalid = { ...event, privateContent: 'must be rejected' };
        const followUp = { ...event, eventId: streamEventId2, instanceStatus: 'running', version: 3 };
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `id: forged\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(invalid)}\n\nid: ${streamEventId}\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(event)}\n\nid: ${streamEventId2}\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(followUp)}\n\n` });
      }
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `id: ${streamEventId}\nevent: workflow.instance.status_changed\ndata: ${JSON.stringify(event)}\n\n` });
    }
    if (url.pathname === '/api/v1/workflows' && method === 'GET') {
      state.listRequests += 1;
      if (state.listFailureOnce && !state.listFailureConsumed && state.listRequests > state.listFailureOnceAfter) { state.listFailureConsumed = true; return json(route, { detail: 'authoritative refresh unavailable' }, state.listFailureStatus); }
      if (state.listFailureAfter !== null && state.listRequests >= state.listFailureAfter) return json(route, { detail: 'authoritative refresh unavailable' }, state.listFailureStatus);
      if (state.listDelayAfter !== null && state.listRequests >= state.listDelayAfter && state.listDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.listDelayMs));
      return json(route, { items: state.listItems ?? [state.workflow], nextCursor: null });
    }
    if (url.pathname === '/api/v1/workflows' && method === 'POST') {
      state.createRequests += 1;
      state.createKeys.push(request.headers()['idempotency-key'] ?? '');
      if (state.createMode === 'unknown-once' && state.createRequests === 1) return route.abort('failed');
      if (state.createMode === 'unavailable') return json(route, { detail: 'Workflow admission is unavailable.' }, 503);
      const body = request.postDataJSON() as { readonly displayName?: string; readonly inputFields?: unknown[]; readonly steps?: unknown[] };
      state.draft = { id: 'draft-e2e', workflowId, displayName: body.displayName ?? 'New workflow', inputFields: body.inputFields ?? [], steps: body.steps ?? [], version: 1, createdAt: now, updatedAt: now };
      return json(route, state.draft);
    }
    if (url.pathname === `/api/v1/workflows/${workflowId}/instances` && method === 'POST') {
      state.startRequests.push({ body: request.postDataJSON(), idempotencyKey: request.headers()['idempotency-key'] ?? '' });
      if (state.startMode === 'unknown-once' && state.startRequests.length === 1) return route.abort('failed');
      return json(route, { ...state.instance, status: 'running', terminalOutcome: null, version: 2 });
    }
    if (url.pathname === `/api/v1/workflows/${workflowId}` && method === 'GET') return json(route, state.workflow);
    if (url.pathname === `/api/v1/workflows/${workflowId}/revisions/${revisionId}` && method === 'GET') return json(route, state.revision);
    if (url.pathname === `/api/v1/workflows/${workflowId}/instances` && method === 'GET') return json(route, { items: [state.instance], nextCursor: null });
    if (url.pathname === `/api/v1/workflows/${workflowId}/instances/${instanceId}` && method === 'GET') return json(route, state.instance);
    if (method === 'POST') state.mutationRequests.push({ pathname: url.pathname, body: request.postDataJSON(), idempotencyKey: request.headers()['idempotency-key'] ?? '' });
    if (url.pathname.endsWith('/drafts/draft-e2e') && method === 'PATCH') state.draftUpdateRequests.push({ pathname: url.pathname, body: request.postDataJSON(), idempotencyKey: request.headers()['idempotency-key'] ?? '' });
    if (url.pathname === `/api/v1/workflows/${workflowId}/drafts/draft-e2e` && method === 'GET') return json(route, state.draft ?? { id: 'draft-e2e', workflowId, displayName: 'New workflow', inputFields: [], steps: [], version: 1, createdAt: now, updatedAt: now });
    if (url.pathname.includes('/deletions') || url.pathname.includes('/history-deletions') || url.pathname.includes('/result-deletions') || url.pathname.includes('/checkpoint-deletions')) {
      const body = request.postDataJSON() as { readonly scope?: string };
      state.deletionScopes.push(body.scope ?? 'unknown');
      return json(route, { scope: body.scope, deleted: true, tombstoneRetained: true, deletedAt: now });
    }
    if (url.pathname.includes(`/revisions/${revisionId}/`) && url.pathname.endsWith('/retire') && method === 'POST') {
      Object.assign(state.revision, { status: 'retired', retiredAt: now, version: 2 });
      return json(route, state.revision);
    }
    if (url.pathname.endsWith('/retire') && method === 'POST') {
      // Later reads see the stopped workflow too, as the real service does.
      Object.assign(state.workflow, { status: 'retired', retiredAt: now, version: 4 });
      return json(route, state.workflow);
    }
    if (url.pathname.endsWith('/publish') && method === 'POST') {
      if (state.publishDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.publishDelayMs));
      return json(route, state.revision);
    }
    if (url.pathname.endsWith('/cancel') && method === 'POST') {
      state.instance = { ...instance('terminal'), terminalOutcome: 'canceled' };
      return json(route, state.instance);
    }
    if (url.pathname.endsWith('/resolve') && method === 'POST') return json(route, instance('waiting_for_approval'));
    if (url.pathname.endsWith('/validate') && method === 'POST') return json(route, { valid: true, issues: [], validatedVersion: 1 });
    if (url.pathname.endsWith('/drafts/draft-e2e') && method === 'PATCH') return json(route, state.draft);

    // The shell asks for these resources while the workflow route is loading.
    if (url.pathname.endsWith('/models')) return json(route, { models: [], defaultModelId: null, observedAt: now });
    if (url.pathname.endsWith('/agents')) return json(route, { items: [{ id: 'agent-e2e', status: 'active', currentRevision: { id: 'agent-revision-e2e', displayName: 'Owner update agent', revision: 3 } }], nextCursor: null });
    if (url.pathname.endsWith('/personas') || url.pathname.endsWith('/conversations')) return json(route, { items: [], nextCursor: null });
    return json(route, { detail: 'fixture endpoint not implemented' }, 404);
  });
  return state;
}

// The editor, run view and dialogs are UI4 FW-B / FW-C components. Selectors follow their roles,
// labels and the exported editor ids (`wf-name`, `wf-step-N-assistant`, `wf-step-N-source`,
// `wf-input-N-name`, `wf-input-N-type`, `wf-add-step`).
const stepKindButton: Record<'agent_run' | 'owner_approval' | 'owner_notification' | 'wait_until', RegExp> = {
  agent_run: /^An assistant does a task/,
  owner_approval: /^Ask me first/,
  owner_notification: /^Send me an update/,
  wait_until: /^Wait until/,
};

async function openNewWorkflow(page: Page): Promise<void> {
  await page.goto('/workflows/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Automations', exact: true })).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
}

async function addStep(page: Page, kind: keyof typeof stepKindButton): Promise<void> {
  await page.locator('#wf-add-step').click();
  await page.getByRole('button', { name: stepKindButton[kind] }).click();
}

async function fillMinimumDraft(page: Page): Promise<void> {
  await page.getByLabel('Name', { exact: true }).fill('Prepare owner update');
  await addStep(page, 'owner_approval');
}

/** Makes every later stream connection answer with this status. */
function failLaterStreams(state: FixtureState, status: number): void {
  state.streamStatuses = [...Array.from({ length: state.streamRequests }, () => 0), ...Array.from({ length: 20 }, () => status)];
}

const sourceValues = (page: Page, index: number) => page.locator(`#wf-step-${index}-source option`).evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));

test.describe('workflow studio authoring and privacy', () => {
  test('authors all four step kinds, enforces eight ordered steps, revalidates mappings, and stays accessible', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'mobile', 'The phone editor shows one step at a time; covered by the mobile test below.');
    const state = await installFixtures(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openNewWorkflow(page);
    await expect(page.getByRole('heading', { name: 'Steps', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Run inputs', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Add input', exact: true }).click();
    await page.getByRole('button', { name: 'Add input', exact: true }).click();
    await expect(page.locator('#wf-input-0-name')).toHaveAttribute('autocomplete', 'off');
    await page.locator('#wf-input-0-name').fill('owner note');
    await page.locator('#wf-input-1-name').fill('send at');
    await page.locator('#wf-input-1-type').selectOption('instant');
    await addStep(page, 'agent_run');
    await expect(page.locator('#wf-step-0-assistant')).toContainText('Owner update agent');
    await page.locator('#wf-step-0-assistant').selectOption('agent-revision-e2e');
    await page.locator('#wf-step-0-instructions').fill('Prepare the bounded owner update.');
    expect(await sourceValues(page, 0)).toEqual(['', 'input:owner_note']);
    await page.locator('#wf-step-0-source').selectOption('input:owner_note');
    await addStep(page, 'owner_approval');
    await addStep(page, 'owner_notification');
    expect(await sourceValues(page, 2)).toEqual(['', 'input:owner_note', 'step:1:output', 'step:2:decision', 'step:2:status']);
    await page.locator('#wf-step-2-source').selectOption('input:owner_note');
    await addStep(page, 'wait_until');
    // Wait until only offers date-and-time answers or an earlier wait.
    expect(await sourceValues(page, 3)).toEqual(['', 'input:send_at']);
    await page.locator('#wf-step-3-source').selectOption('input:send_at');
    // Only one assistant task per workflow.
    await page.locator('#wf-add-step').click();
    await expect(page.getByRole('button', { name: stepKindButton.agent_run })).toBeDisabled();
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    for (let count = 0; count < 4; count += 1) {
      await page.getByRole('button', { name: 'More for step 2: move, duplicate, remove', exact: true }).click();
      await page.getByRole('menuitem', { name: /Duplicate/ }).click();
    }
    await expect(page.locator('aura-workflow-step-card')).toHaveCount(8);
    await expect(page.locator('#wf-add-step')).toBeDisabled();
    await expect(page.getByText('8 of 8 steps. Remove a step to add another.', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'More for step 8: move, duplicate, remove', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Remove step', exact: true }).click();
    await page.getByRole('dialog', { name: 'Remove step 8?', exact: true }).getByRole('button', { name: 'Remove step', exact: true }).click();
    await expect(page.locator('aura-workflow-step-card')).toHaveCount(7);

    // Removing a question the steps use is caught when saving, never silently dropped.
    await page.getByRole('button', { name: 'Remove input Owner note', exact: true }).click();
    if (await page.getByRole('dialog').count()) await page.getByRole('dialog').getByRole('button').last().click();
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect(page.getByText(/things? to fix before saving/)).toBeVisible();
    expect(state.createRequests).toBe(0);

    expect(page.url()).not.toContain('Prepare');
    expect(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)).join(' '))).not.toMatch(/workflow|owner update|agent-revision/i);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
    expect(state.streamRequests).toBeGreaterThan(0);
  });

  test('checks the draft in an accessible dialog before Save and use publishes it', async ({ page }) => {
    const state = await installFixtures(page);
    await openNewWorkflow(page);
    await page.getByLabel('Name', { exact: true }).fill('Prepare owner update');
    await page.getByRole('button', { name: 'Add input', exact: true }).click();
    await page.locator('#wf-input-0-name').fill('owner note');
    await addStep(page, 'agent_run');
    await page.locator('#wf-step-0-assistant').selectOption('agent-revision-e2e');
    await page.locator('#wf-step-0-instructions').fill('Prepare the bounded owner update.');
    await page.locator('#wf-step-0-source').selectOption('input:owner_note');
    await addStep(page, 'owner_approval');
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect.poll(() => state.createRequests).toBe(1);
    await expect(page).toHaveURL(new RegExp(`/workflows/${workflowId}$`));
    const saveAndUse = page.getByRole('button', { name: 'Save and use', exact: true });
    await saveAndUse.click();
    const review = page.getByRole('dialog', { name: 'Check before saving', exact: true });
    await expect(review).toBeVisible();
    await expect(review).toContainText('Owner update agent');
    await expect(review).toContainText('Ask me first');
    const dialogAxe = await new AxeBuilder({ page }).include('dialog[open]').analyze();
    expect(dialogAxe.violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(review).toBeHidden();
    await expect(saveAndUse).toBeFocused();
    await saveAndUse.click();
    state.publishDelayMs = 1_000;
    await review.getByRole('button', { name: 'Save and use', exact: true }).click();
    await expect.poll(() => state.mutationRequests.some((request) => request.pathname.endsWith('/publish'))).toBe(true);
    expect(state.mutationRequests.find((request) => request.pathname.endsWith('/publish'))?.body).toEqual({ expectedVersion: 1 });
    await expect(page.getByText('Saved and in use', { exact: true })).toBeVisible();
  });

  test('preserves an unsaved draft and stable idempotency key through an unknown outcome', async ({ page }) => {
    const state = await installFixtures(page);
    state.createMode = 'unknown-once';
    await openNewWorkflow(page);
    await fillMinimumDraft(page);
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect(page.getByText("We're not sure your last change went through", { exact: true })).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Prepare owner update');
    state.streamMode = 'unrelated';
    await expect.poll(() => state.streamRequests, { timeout: 10_000 }).toBeGreaterThan(1);
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect.poll(() => state.createRequests).toBe(2);
    expect(state.createKeys[0]).toBeTruthy();
    expect(state.createKeys[0]).toBe(state.createKeys[1]);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain('private owner input');
    failLaterStreams(state, 401);
    await page.goto('/workflows/new');
    await expect(page.getByText('Your session ended', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('');
    failLaterStreams(state, 403);
    await page.goto('/workflows/new');
    await expect(page.getByRole('heading', { name: "You don't have access to this workflow", exact: true })).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
  });

  test('adopts the authoritative parent after create and rebinds draft saves to that parent', async ({ page }) => {
    const state = await installFixtures(page);
    await openNewWorkflow(page);
    await page.getByLabel('Name', { exact: true }).fill('Created owner workflow');
    await addStep(page, 'owner_approval');
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect.poll(() => state.createRequests).toBe(1);
    await expect(page).toHaveURL(new RegExp(`/workflows/${workflowId}$`));
    await expect(page.getByText('Draft not in use yet', { exact: true })).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Created owner workflow v2');
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect.poll(() => state.draftUpdateRequests.length).toBe(1);
    expect(state.draftUpdateRequests[0].pathname).toBe(`/api/v1/workflows/${workflowId}/drafts/draft-e2e`);
    expect(state.draftUpdateRequests[0].body).toMatchObject({ expectedVersion: 1, displayName: 'Created owner workflow v2' });
    expect(state.draftUpdateRequests[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('keeps stale usable state and reconciles metadata-only SSE through authoritative REST', async ({ page }) => {
    const state = await installFixtures(page);
    state.streamMode = 'invalid-eof';
    state.listFailureAfter = 3;
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    await expect.poll(() => state.listRequests).toBeGreaterThanOrEqual(2);
    await expect.poll(() => state.streamRequests).toBeGreaterThan(0);
    expect(state.streamLastEventIds[0]).toBe('');
    // The failed background refresh keeps the last good cards and says live updates are catching up.
    await expect(page.getByRole('status').filter({ hasText: /Reconnecting|Live updates stopped/ }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    await expect(page.getByText('Workflows are unavailable', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain('private owner input');
  });

  test('resumes an EOF retry after a delayed authoritative refresh with the committed cursor', async ({ page }) => {
    const state = await installFixtures(page);
    state.streamMode = 'eof-in-flight';
    state.listDelayAfter = 1;
    state.listDelayMs = 750;
    await page.goto(`/workflows/${workflowId}/instances/${instanceId}`);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    await expect.poll(() => state.listRequests).toBeGreaterThanOrEqual(1);
    await expect.poll(() => state.streamRequests, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    expect(state.streamLastEventIds[0]).toBe('');
    expect(state.streamLastEventIds[1]).toBe(streamEventId);
    await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toHaveCount(0);
  });

  test('coalesces lifecycle projections and commits the cursor only after REST succeeds', async ({ page }) => {
    const state = await installFixtures(page);
    state.streamMode = 'coalesced';
    state.listFailureOnce = true;
    state.listFailureOnceAfter = 0;
    await page.goto(`/workflows/${workflowId}/instances/${instanceId}`);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    const runHeadings = await page.locator('aura-workflow-run-view').locator('h2, h3').allTextContents();
    const runHeading = runHeadings.findIndex((text) => text.startsWith('Run from '));
    expect(runHeading).toBeGreaterThanOrEqual(0);
    expect(runHeading).toBeLessThan(runHeadings.indexOf('Steps'));
    await expect.poll(() => state.streamRequests).toBeGreaterThan(0);
    await expect.poll(() => state.streamLastEventIds.includes(streamEventId2), { timeout: 10_000 }).toBe(true);
    expect(state.streamLastEventIds[0]).toBe('');
    expect(state.streamLastEventIds[1]).toBe(streamEventId2);
    expect(state.streamLastEventIds).toContain(streamEventId2);
    expect(state.listRequests).toBeLessThanOrEqual(4);
  });

  test('accepts the exact heartbeat envelope while ignoring malformed heartbeat fields', async ({ page }) => {
    const state = await installFixtures(page);
    state.streamMode = 'heartbeat';
    await page.goto('/workflows');
    await expect.poll(() => state.streamRequests).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    // Working live updates show nothing; heartbeats never trigger a refresh.
    await expect(page.getByText('Live updates stopped', { exact: true })).toHaveCount(0);
    await expect.poll(() => state.listRequests).toBe(1);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain('privateContent');
  });

  test('sends Last-Event-ID on reconnect and surfaces expired persisted cursors without accepting content', async ({ page }) => {
    const state = await installFixtures(page);
    state.cursorStatuses = [404, 410];
    await page.goto('/workflows');
    await expect.poll(() => state.streamRequests, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
    expect(state.streamLastEventIds.slice(0, 4)).toEqual(['', streamEventId, '', '']);
    expect(state.listRequests).toBeGreaterThan(1);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain('private owner input');
  });

  for (const status of [401, 403] as const) {
    test(`clears private state and advances the session epoch on stream ${status}`, async ({ page }) => {
      const state = await installFixtures(page);
      state.streamStatuses = [0, status];
      await page.goto(`/workflows/${workflowId}`);
      await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Run history', exact: true })).toBeVisible();
      await expect.poll(() => state.streamRequests, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      if (status === 401) {
        await expect(page.getByText('Your session ended', { exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Sign in again', exact: true })).toHaveAttribute('href', /\/api\/v1\/auth\/login\?return_to=/);
      } else {
        await expect(page.getByRole('heading', { name: "You don't have access to this workflow", exact: true })).toBeVisible();
        await expect(page.getByText('Ask the owner of this Aura to give you access, then check again.', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Check again', exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: 'All workflows', exact: true })).toHaveAttribute('href', '/workflows');
      }
      // The reset store holds no workflow, revision or run data from the old session.
      if (status === 403) await expect(page.locator('aura-workflow-editor')).toHaveCount(0);
      expect(await page.evaluate(() => document.body.innerText)).not.toContain('private owner input');
    });
  }

  test('supports direct run deep links with progress, approval handoff, recovery, cancellation, and terminal result', async ({ page }) => {
    const state = await installFixtures(page);
    state.instance = {
      ...state.instance,
      status: 'waiting_for_approval',
      steps: [
        { ...step(1, 'agent_run'), recoveryCapabilities: ['request_replay'], replayUsed: true, startedAt: '2099-10-28T09:01:00.000Z', settledAt: '2099-10-28T09:02:00.000Z', result: { output: 'bounded result' } },
        { ...step(2, 'owner_approval'), status: 'waiting_for_approval', recoveryCapabilities: ['reconcile'], effectOutcome: 'completed', startedAt: '2099-10-28T09:03:00.000Z', settledAt: null, result: { decision: 'pending' } },
        step(3, 'owner_notification'),
        step(4, 'wait_until'),
      ],
    };
    await page.goto(`/workflows/${workflowId}/instances/${instanceId}`);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Prepare owner update', exact: true })).toHaveAttribute('href', `/workflows/${workflowId}`);
    await expect(page.getByText('Waiting for your OK', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open in Inbox', exact: true }).first()).toHaveAttribute('href', /approvals/);
    await expect(page.getByRole('button', { name: 'Cancel run', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try step 1 again', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop at step 1', exact: true })).toHaveCount(0);
    await expect(page.getByText(/bounded result/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Try step 1 again', exact: true }).click();
    await page.getByRole('dialog').getByRole('button').last().click();
    await expect.poll(() => state.mutationRequests.some((request) => request.pathname.endsWith('/resolve'))).toBe(true);
    expect(state.mutationRequests.find((request) => request.pathname.endsWith('/resolve'))?.body).toEqual({ action: 'request_replay', stepExecutionId: 'execution-1', expectedVersion: 1 });
    await page.getByRole('button', { name: 'Cancel run', exact: true }).click();
    const cancel = page.getByRole('dialog', { name: 'Cancel this run?', exact: true });
    await cancel.getByRole('button', { name: 'Cancel run', exact: true }).click();
    await expect.poll(() => state.mutationRequests.some((request) => request.pathname.endsWith('/cancel'))).toBe(true);
    await expect(page.getByText(/Cancel(l)?ed/).first()).toBeVisible();
  });
});

test.describe('workflow studio responsive and lifecycle affordances', () => {
  test('keeps an open run selected for same-workflow definition and revision SSE, then clears it on parent navigation', async ({ page }) => {
    const state = await installFixtures(page);
    state.streamMode = 'workflow-only';
    await page.goto(`/workflows/${workflowId}/instances/${instanceId}`);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    await expect.poll(() => state.streamRequests).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    expect(state.streamLastEventIds).toContain('');
    await page.getByRole('link', { name: 'Back to Prepare owner update', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Run from / })).toHaveCount(0);
  });

  test('rebinds route selection from an instance to its parent definition without stale run state', async ({ page }) => {
    await installFixtures(page);
    await page.goto(`/workflows/${workflowId}/instances/${instanceId}`);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    await page.goto(`/workflows/${workflowId}`);
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Run from / })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Run history', exact: true })).toBeVisible();
  });

  test('gates an unknown start until reconciliation, then adopts the authoritative run', async ({ page }) => {
    const state = await installFixtures(page);
    state.startMode = 'unknown-once';
    await page.goto(`/workflows/${workflowId}`);
    await page.getByRole('button', { name: 'Run now', exact: true }).first().click();
    const runNow = page.getByRole('dialog', { name: 'Run Prepare owner update now', exact: true });
    await runNow.getByLabel('Owner note', { exact: true }).fill('start once');
    await runNow.getByRole('button', { name: 'Start run', exact: true }).click();
    await expect(runNow.getByText("We're not sure the run started", { exact: true })).toBeVisible();
    await expect.poll(() => state.startRequests.length).toBe(1);
    await runNow.getByRole('button', { name: 'Start run', exact: true }).click();
    await expect.poll(() => state.startRequests.length).toBe(1);
    state.startMode = 'success';
    await runNow.getByRole('button', { name: 'Refresh', exact: true }).click();
    await runNow.getByRole('button', { name: 'Start run', exact: true }).click();
    await expect.poll(() => state.startRequests.length).toBe(2);
    await expect(page).toHaveURL(new RegExp(`/workflows/${workflowId}/instances/${instanceId}$`));
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    expect(state.startRequests[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.startRequests[1].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('gates version deletion until it is no longer in use and sends exact versions', async ({ page }) => {
    const state = await installFixtures(page);
    await page.goto(`/workflows/${workflowId}`);
    await page.getByText('Advanced', { exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Stop using version 1', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete saved version 1', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Stop using version 1', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Stop using version 1?', exact: true }).getByRole('button', { name: 'Stop using it', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Delete saved version 1', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Delete saved version 1', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Delete version 1?', exact: true }).getByRole('button', { name: 'Delete version', exact: true }).click();
    await expect.poll(() => state.mutationRequests.some((request) => request.pathname.endsWith(`/revisions/${revisionId}/deletions`))).toBe(true);
    const retirement = state.mutationRequests.find((request) => request.pathname.endsWith(`/revisions/${revisionId}/retire`));
    const deletion = state.mutationRequests.find((request) => request.pathname.endsWith(`/revisions/${revisionId}/deletions`));
    expect(retirement?.body).toEqual({ expectedVersion: 1 });
    expect(deletion?.body).toEqual({ scope: 'published_revision', expectedVersion: 2 });
  });

  test('clears a finished run part by part, the run itself last, without showing its content afterwards', async ({ page }) => {
    const state = await installFixtures(page);
    state.instance = { ...instance('terminal'), result: { summary: 'private result must not be in the tombstone' } };
    await page.goto(`/workflows/${workflowId}/instances/${instanceId}`);
    await expect(page.getByRole('heading', { name: /^Run from / })).toBeVisible();
    await expect(page.getByText('private result must not be in the tombstone').first()).toBeVisible();
    await page.getByText('Advanced', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Clear this run…', exact: true }).click();
    const clear = page.getByRole('dialog', { name: 'Clear this run?', exact: true });
    await expect(clear.getByRole('checkbox')).toHaveCount(4);
    await clear.getByRole('button', { name: /^Clear / }).click();
    await expect.poll(() => state.deletionScopes.length).toBe(4);
    expect(state.deletionScopes).toEqual(['terminal_instance_result', 'terminal_instance_history', 'terminal_instance_checkpoints', 'terminal_instance_state']);
    expect(state.mutationRequests.filter((request) => request.pathname.includes('deletions')).every((request) => (request.body as { expectedVersion?: number }).expectedVersion === 3)).toBe(true);
  });

  test('keeps mobile and tablet authoring usable at 200% zoom and reduced motion', async ({ page }, testInfo) => {
    await installFixtures(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/workflows/new');
    await page.evaluate(() => document.documentElement.style.zoom = '2');
    await expect(page.getByRole('heading', { level: 1, name: 'Automations', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'New workflow', exact: true })).toBeVisible();
    if (testInfo.project.name === 'mobile') await page.getByRole('tab', { name: 'Details', exact: true }).click();
    await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2)).toBe(true);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
    testInfo.annotations.push({ type: 'responsive-project', description: testInfo.project.name });
  });

  test('shows one step at a time on a phone with Previous and Next', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Phone step navigation');
    await installFixtures(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openNewWorkflow(page);
    await addStep(page, 'owner_approval');
    await addStep(page, 'agent_run');
    await addStep(page, 'owner_notification');
    const navigation = page.getByRole('navigation', { name: 'Step by step', exact: true });
    await expect(navigation).toContainText('Step 3 of 3');
    await expect(page.getByText('This is the last step.', { exact: true })).toBeVisible();
    await expect(page.locator('aura-workflow-step-card')).toHaveCount(1);
    await navigation.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(navigation).toContainText('Step 2 of 3');
    await navigation.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(navigation).toContainText('Step 1 of 3');
    await expect(navigation.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled();
    await navigation.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(navigation).toContainText('Step 2 of 3');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
  });

  test('runs a saved workflow, stops it for good and keeps it in the list as Stopped', async ({ page }) => {
    const state = await installFixtures(page);
    await page.goto(`/workflows/${workflowId}`);
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    await expect(page.getByText('Active', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Run now', exact: true }).first().click();
    const runNow = page.getByRole('dialog', { name: 'Run Prepare owner update now', exact: true });
    await runNow.getByLabel('Owner note', { exact: true }).fill('bounded owner input');
    await runNow.getByRole('button', { name: 'Start run', exact: true }).click();
    await expect.poll(() => state.startRequests.length).toBe(1);
    expect(state.startRequests[0].body).toEqual({ revisionId, input: { owner_note: 'bounded owner input' } });
    expect(state.startRequests[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await page.goto(`/workflows/${workflowId}`);
    await page.getByText('Advanced', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Stop this workflow for good', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Stop Prepare owner update for good?', exact: true }).getByRole('button', { name: 'Stop for good', exact: true }).click();
    await expect.poll(() => state.mutationRequests.some((request) => request.pathname === `/api/v1/workflows/${workflowId}/retire`)).toBe(true);
    const retirement = state.mutationRequests.find((request) => request.pathname === `/api/v1/workflows/${workflowId}/retire`);
    expect(retirement?.body).toEqual({ expectedVersion: 3 });
    expect(retirement?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByText('Stopped', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit as new draft', exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Delete this workflow', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Delete Prepare owner update?', exact: true }).getByRole('button', { name: 'Delete workflow', exact: true }).click();
    await expect.poll(() => state.deletionScopes).toContain('retired_definition');
    const deletion = state.mutationRequests.find((request) => request.pathname.endsWith('/deletions'));
    expect(deletion?.body).toEqual({ scope: 'retired_definition', expectedVersion: 4 });
    expect(deletion?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });
});

test.describe('workflows list, templates and page-wide states', () => {
  const otherWorkflowId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  test('lists workflows as cards under the Automations hub, newest first and stopped last', async ({ page }) => {
    const state = await installFixtures(page);
    state.listItems = [
      { ...state.workflow, id: otherWorkflowId, displayName: 'Birthday nudge', status: 'retired', updatedAt: '2099-10-28T10:00:00.000Z', retiredAt: now },
      { ...state.workflow, id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', displayName: 'Heat pump follow-up', latestRevisionId: null, updatedAt: '2099-10-27T09:00:00.000Z' },
      { ...state.workflow, updatedAt: '2099-10-28T09:30:00.000Z' },
    ];
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { level: 1, name: 'Automations', exact: true })).toBeVisible();
    for (const tab of ['Reminders', 'Briefings', 'Workflows']) await expect(page.getByRole('link', { name: tab, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Workflows', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'New workflow', exact: true }).first()).toHaveAttribute('href', '/workflows/new');
    const cards = page.locator('.wf-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.locator('h3')).toHaveText(['Prepare owner update', 'Heat pump follow-up', 'Birthday nudge']);
    await expect(cards.nth(0)).toContainText('Active');
    await expect(cards.nth(0)).toContainText('You start it with Run now');
    await expect(cards.nth(1)).toContainText('Draft');
    await expect(cards.nth(2)).toContainText('Stopped');
    // The list endpoint has no step counts or runs, so the cards never invent them.
    await expect(page.locator('.wf-grid')).not.toContainText(/Last run|Never run|\d+ steps/);
    await expect(page.getByRole('heading', { name: 'Start from a template', exact: true })).toBeVisible();
    await expect(page.locator('.wf-template')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await cards.nth(0).click();
    await expect(page).toHaveURL(new RegExp(`/workflows/${workflowId}$`));
    await expect(page.getByRole('link', { name: 'Workflows', exact: true })).toHaveAttribute('aria-current', 'page');
  });

  test('offers templates in the empty state and opens a prefilled new workflow', async ({ page }) => {
    const state = await installFixtures(page);
    state.listItems = [];
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { name: 'No workflows yet', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Start from a template', exact: true })).toBeVisible();
    for (const name of ['Weekly summary', 'Bill check before payday', 'Ask me before sending a note', 'Follow up later']) {
      await expect(page.getByRole('link', { name: `Use template: ${name}`, exact: true })).toBeVisible();
    }
    expect(await page.locator('main').innerText()).not.toMatch(/e-?mail|download|news/i);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const results = await new AxeBuilder({ page }).include('main').analyze();
    expect(results.violations).toEqual([]);
    await page.getByRole('link', { name: 'Use template: Follow up later', exact: true }).click();
    await expect(page).toHaveURL(/\/workflows\/new\?template=follow-up-later$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Automations', exact: true })).toBeVisible();
    if (test.info().project.name === 'mobile') await page.getByRole('tab', { name: 'Details', exact: true }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Follow up later');
    if (test.info().project.name !== 'mobile') await expect(page.locator('aura-workflow-step-card')).toHaveCount(2);
    // Using a template saves nothing until Save draft.
    expect(state.createRequests).toBe(0);
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect.poll(() => state.createRequests).toBe(1);
    expect(state.draft).toMatchObject({
      displayName: 'Follow up later',
      inputFields: [{ name: 'follow_up_date', valueType: 'instant' }, { name: 'what_to_follow_up_on', valueType: 'bounded_text' }],
      steps: [
        { kind: 'wait_until', dueAt: { source: 'instance_input', field: 'follow_up_date' } },
        { kind: 'owner_notification', content: { source: 'instance_input', field: 'what_to_follow_up_on' } },
      ],
    });
    expect(state.createKeys[0]).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page).toHaveURL(new RegExp(`/workflows/${workflowId}$`));
  });

  test('never picks an assistant for a template: the assistant task asks for one before saving', async ({ page }) => {
    test.skip(test.info().project.name === 'mobile', 'The phone editor shows one step at a time.');
    const state = await installFixtures(page);
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { name: 'Start from a template', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Use template: Weekly summary', exact: true }).click();
    await expect(page).toHaveURL(/\/workflows\/new\?template=weekly-summary$/);
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Weekly summary');
    await expect(page.locator('#wf-step-0-assistant')).toHaveValue('');
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect(page.getByText(/things? to fix before saving/)).toBeVisible();
    expect(state.createRequests).toBe(0);
    await page.locator('#wf-step-0-assistant').selectOption('agent-revision-e2e');
    await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
    await expect.poll(() => state.createRequests).toBe(1);
    expect((state.draft?.['steps'] as Array<Record<string, unknown>>)[0]).toMatchObject({ kind: 'agent_run', agentRevisionId: 'agent-revision-e2e' });
  });

  test('replaces the cards with an error and recovers on Try again', async ({ page }) => {
    const state = await installFixtures(page);
    state.listFailureAfter = 1;
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { name: 'Workflows are unavailable', exact: true })).toBeVisible();
    await expect(page.getByText("Aura can't reach your workflows right now. Nothing was lost.", { exact: true })).toBeVisible();
    await expect(page.locator('.wf-template')).toHaveCount(0);
    state.listFailureAfter = null;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
  });

  test('shows the session banner with a sign-in link back to the list after a 401', async ({ page }) => {
    const state = await installFixtures(page);
    state.listFailureAfter = 1;
    state.listFailureStatus = 401;
    await page.goto('/workflows');
    await expect(page.getByText('Your session ended', { exact: true })).toBeVisible();
    await expect(page.getByText('Sign in again to see your workflows. Nothing was changed.', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in again', exact: true })).toHaveAttribute('href', /\/api\/v1\/auth\/login\?return_to=%2Fworkflows$/);
    await expect(page.locator('.wf-card')).toHaveCount(0);
    await expect(page.locator('.wf-template')).toHaveCount(0);
  });

  test('shows no access after a 403 and checks again', async ({ page }) => {
    const state = await installFixtures(page);
    state.listFailureAfter = 1;
    state.listFailureStatus = 403;
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { name: "You don't have access to workflows", exact: true })).toBeVisible();
    await expect(page.getByText('Ask the owner of this Aura to give you access, then check again.', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New workflow', exact: true })).toHaveCount(0);
    state.listFailureAfter = null;
    await page.getByRole('button', { name: 'Check again', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
  });

  test('shows not-found pages for a missing workflow and a missing run', async ({ page }) => {
    await installFixtures(page);
    await page.goto(`/workflows/${otherWorkflowId}`);
    await expect(page.getByRole('heading', { name: "We can't find this workflow", exact: true })).toBeVisible();
    await expect(page.getByText('It may have been deleted, or the link is wrong.', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'All workflows', exact: true })).toHaveAttribute('href', '/workflows');
    await page.goto(`/workflows/${workflowId}/instances/ffffffff-ffff-4fff-8fff-ffffffffffff`);
    await expect(page.getByRole('heading', { name: "We can't find this run", exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Back to / }).last()).toHaveAttribute('href', `/workflows/${workflowId}`);
  });

  test('shows Live updates stopped after repeated stream failures and reconnects on request', async ({ page }) => {
    test.setTimeout(60_000);
    const state = await installFixtures(page);
    state.streamStatuses = [500, 500, 500, 500, 500, 500];
    await page.goto('/workflows');
    await expect(page.getByRole('heading', { name: 'Prepare owner update', exact: true })).toBeVisible();
    await expect(page.getByText('Live updates stopped', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("This page won't update on its own. Your work is safe.", { exact: true })).toBeVisible();
    const before = state.streamRequests;
    state.streamStatuses = [];
    await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await expect.poll(() => state.streamRequests).toBeGreaterThan(before);
    await expect(page.getByText('Live updates stopped', { exact: true })).toHaveCount(0);
  });
});
