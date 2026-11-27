import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationApi, ConversationBranchDetail, ConversationBranchRunAccepted, ConversationBranchSummary, RunEventSubscription } from './conversation-api';
import type { ConversationDetail, ConversationRunAccepted, ConversationSummary, MemoryActivity, ModelCatalog, Run, RunEvent, RunMemoryActivitySnapshot, Session } from '@aura/aura-api-client';
import { ConversationStore, memoryActivityIndicators, normalizeDocumentCitations, normalizeOpaqueArtifactReferences, normalizeOpaqueTaskReferences, normalizeResearchCitations, reconcileModelThinkingDelta, safePublicHttpsUrl, visibleMemoryActivities, type ManagementSessionPort } from './conversation-store';
import type { AttachmentSelection } from './conversation-attachments';

const hydratedDefaultAgent = { profileId: 'aura-profile', revisionId: 'aura-revision-12', revision: 12, displayName: 'Aura', status: 'active' as const };
function hydrateDefaultAgent(store: ConversationStore): void { store.setDefaultDraftAgent(hydratedDefaultAgent); }

const model = { id: 'qwen2.5:7b', displayName: 'Qwen 2.5', provider: 'ollama', capabilities: ['chat'] as const, availability: 'available' as const, selectable: true, disabledReason: null };
const preferredModel = { id: 'llama3.2:3b', displayName: 'Llama 3.2', provider: 'ollama', capabilities: ['chat'] as const, availability: 'available' as const, selectable: true, disabledReason: null };
const session: Session = { principal: { issuer: 'https://authentik.test', subject: 'owner' }, csrfToken: 'csrf', idleExpiresAt: '2026-10-05T20:00:00Z', absoluteExpiresAt: '2026-10-06T12:00:00Z' };

function fakeApi(listConversations: ConversationApi['listConversations'] = async () => ({ items: [], nextCursor: null }), initialDetails: ReadonlyArray<ConversationDetail> = [], initialRuns: ReadonlyArray<Run> = [], streamRunEvents?: ConversationApi['streamRunEvents'], getConversation?: ConversationApi['getConversation'], modelCatalog?: ModelCatalog, createConversationOverride?: ConversationApi['createConversation'], listModelsOverride?: ConversationApi['listModels']): ConversationApi {
  let sequence = 0;
  const runs = new Map<string, Run>();
  const details = new Map<string, ConversationDetail>();
  for (const run of initialRuns) runs.set(run.id, run);
  for (const detail of initialDetails) details.set(detail.id, detail);
  const api: ConversationApi = {
    getSession: async () => session,
    startLogin: () => undefined,
    logout: async () => undefined,
    listModels: listModelsOverride ?? (async (): Promise<ModelCatalog> => modelCatalog ?? ({ models: [model, preferredModel], defaultModelId: preferredModel.id, observedAt: new Date().toISOString() })),
    listConversations,
    getConversation: getConversation ?? (async (id) => { const detail = details.get(id); if (!detail) throw new Error('missing detail'); return detail; }),
    createConversation: createConversationOverride ?? (async (message, modelId) => accepted(`conversation-${++sequence}`, message, modelId)),
    updateConversation: async (id, modelId, version) => { const detail = details.get(id); if (!detail) throw new Error('missing detail'); return { ...detail, modelId, version }; },
    createRun: async (id, message, version) => accepted(id, message, details.get(id)?.modelId ?? model.id, version),
    cancelRun: async (id) => { const current = runs.get(id); if (!current) throw new Error('missing run'); const run = { ...current, status: 'canceled' as const, finishedAt: new Date().toISOString() }; runs.set(id, run); return run; },
    retryRun: async (id) => { const current = runs.get(id); if (!current) throw new Error('missing run'); return accepted(current.conversationId, 'retry', current.modelId); },
    streamRunEvents: streamRunEvents ?? ((id, _last, onEvent): RunEventSubscription => { queueMicrotask(() => { const current = runs.get(id); if (!current) return; onEvent({ schemaVersion: 1, eventId: `event-${id}`, sequence: 1, eventType: 'assistant.delta', runId: id, conversationId: current.conversationId, occurredAt: new Date().toISOString(), data: { messageId: `assistant-${id}`, offset: 0, text: 'A server response' } }); }); return { close: () => undefined }; }),
  };
  function accepted(id: string, message: string, modelId: string, version = 1): ConversationRunAccepted {
    const now = new Date().toISOString(); const run: Run = { id: `run-${id}`, conversationId: id, userMessageId: `user-${id}`, assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null }; runs.set(run.id, run);
    const conversation = { id, title: message, agentProfileId: 'general', agentRevisionId: 'agent-rev-1', modelId, version, createdAt: now, updatedAt: now, currentRun: run };
    const userMessage = { id: `user-${id}`, conversationId: id, role: 'user' as const, content: message, state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now };
    details.set(id, { ...conversation, messages: [userMessage], recentRuns: [run] });
    return { conversation, userMessage, run };
  }
  return api;
}

function managementPort(): { readonly port: ManagementSessionPort; readonly resetCount: () => number; readonly triggerAuthorizationFailure: (status: 401 | 403) => void } {
  let resets = 0;
  let handler: ((status?: 401 | 403) => void) | null = null;
  return {
    port: {
      resetSessionState: () => { resets += 1; },
      registerSessionResetHandler: (next) => { handler = next; },
    },
    resetCount: () => resets,
    triggerAuthorizationFailure: (status) => handler?.(status),
  };
}

const changedSessions: ReadonlyArray<Session> = [
  { ...session, principal: { ...session.principal, issuer: 'https://next-authentik.test' } },
  { ...session, principal: { ...session.principal, subject: 'another-owner' } },
  { ...session, csrfToken: 'rotated-csrf' },
];

function summary(id: string): ConversationSummary {
  const now = new Date().toISOString();
  return { id, title: id, agentProfileId: 'general', agentRevisionId: 'agent-rev-1', modelId: model.id, version: 1, createdAt: now, updatedAt: now, currentRun: null };
}

function persistedRecoveryDetail(status: Run['status']): ConversationDetail {
  const now = new Date().toISOString();
  const run: Run = { id: `run-${status}`, conversationId: `conversation-${status}`, userMessageId: `user-${status}`, assistantMessageId: null, status, agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: status === 'failed' ? { code: 'MODEL_FAILED', message: 'The model failed.', retryable: true, traceId: 'trace' } : null };
  return { ...summary(run.conversationId), messages: [], recentRuns: [run], currentRun: null };
}

describe('ConversationStore', () => {
  it('normalizes generated research references once at the browser boundary', () => {
    expect(normalizeResearchCitations([
      { kind: 'web', sourceId: '11111111-1111-4111-8111-111111111111', label: 'Public source', url: 'https://example.com/report', retrievedAt: '2026-10-31T00:00:00Z', locator: 'section:1' },
      { kind: 'web', sourceId: '11111111-1111-4111-8111-111111111111', label: 'duplicate', url: 'https://example.com/other', retrievedAt: '2026-10-31T00:00:00Z', locator: null },
      { kind: 'web', sourceId: '55555555-5555-4555-8555-555555555555', label: 'Unsafe query', url: 'https://example.com/report?private=1', retrievedAt: '2026-10-31T00:00:00Z', locator: null },
      { kind: 'web', sourceId: '66666666-6666-4666-8666-666666666666', label: 'Unsafe port', url: 'https://example.com:8443/report', retrievedAt: '2026-10-31T00:00:00Z', locator: null },
      { kind: 'web', sourceId: '77777777-7777-4777-8777-777777777777', label: 'Unsafe IPv6', url: 'https://[feb0::1]/private', retrievedAt: '2026-10-31T00:00:00Z', locator: null },
      { kind: 'web', sourceId: '88888888-8888-4888-8888-888888888888', label: 'Too long', url: `https://example.com/${'a'.repeat(2030)}`, retrievedAt: '2026-10-31T00:00:00Z', locator: null },
      { kind: 'web', sourceId: '99999999-9999-4999-8999-999999999999', label: 'Bad date', url: 'https://example.com/report', retrievedAt: 'now', locator: null },
      { kind: 'web', sourceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'Impossible date', url: 'https://example.com/report', retrievedAt: '2026-02-30T00:00:00Z', locator: null },
      { kind: 'web', sourceId: 'source-1', label: 'Malformed ID', url: 'https://example.com/report', retrievedAt: '2026-10-31T00:00:00Z', locator: null },
      { kind: 'deleted_research', sourceId: '22222222-2222-4222-8222-222222222222', label: 'Research source deleted' },
      { kind: 'deleted_research', sourceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'private label' },
    ])).toEqual([
      { kind: 'web', sourceId: '11111111-1111-4111-8111-111111111111', label: 'Public source', url: 'https://example.com/report', retrievedAt: '2026-10-31T00:00:00Z', locator: 'section:1' },
      { kind: 'deleted_research', sourceId: '22222222-2222-4222-8222-222222222222', label: 'Research source deleted' },
    ]);
    expect(normalizeOpaqueTaskReferences([{ taskId: '33333333-3333-4333-8333-333333333333' }, { taskId: '33333333-3333-4333-8333-333333333333' }, { taskId: '../private' }])).toEqual([{ taskId: '33333333-3333-4333-8333-333333333333' }]);
    expect(normalizeOpaqueArtifactReferences([{ artifactId: '44444444-4444-4444-8444-444444444444' }, { artifactId: '44444444-4444-4444-8444-444444444444' }, { artifactId: 'artifact-1' }, { objectKey: 'secret' }])).toEqual([{ artifactId: '44444444-4444-4444-8444-444444444444' }]);
  });

  it('accepts only bounded public HTTPS citation destinations', () => {
    expect(safePublicHttpsUrl('https://example.com/report')).toBe('https://example.com/report');
    expect(safePublicHttpsUrl('https://example.com:443/report')).toBe('https://example.com/report');
    for (const url of ['http://example.com/report', 'https://example.com:8443/report', 'https://user:password@example.com/report', 'https://example.com/report?private=1', 'https://127.0.0.1/report', 'https://169.254.169.254/metadata', 'https://[::1]/report', 'https://[feb0::1]/report', 'https://[fd00::1]/report', `https://example.com/${'a'.repeat(2030)}`]) {
      expect(safePublicHttpsUrl(url), url).toBeNull();
    }
  });

  it('ignores workflow-origin runs and events without a conversation id', async () => {
    const workflowRun = {
      id: 'workflow-run',
      conversationId: null,
      userMessageId: null,
      assistantMessageId: null,
      status: 'running' as const,
      agentRevisionId: 'agent-rev-1',
      modelPolicyRevisionId: 'policy-1',
      provider: 'workflow',
      modelId: 'workflow-owner-approval',
      retryOfRunId: null,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      workflowOrigin: { workflowRevisionId: 'workflow-revision', workflowInstanceId: 'workflow-instance', workflowStepExecutionId: 'workflow-step' },
    } as Run;
    const conversationId = 'conversation-workflow-isolated';
    const detail = { ...summary(conversationId), currentRun: workflowRun, recentRuns: [workflowRun], messages: [] } as ConversationDetail;
    let streamCalls = 0;
    const api = fakeApi(async () => ({ items: [summary(conversationId)], nextCursor: null }), [detail], [workflowRun], (_id, _last, _onEvent) => { streamCalls += 1; return { close: () => undefined }; });
    const store = new ConversationStore(api);
    await vi.waitFor(() => expect(store.authState()).toBe('authenticated'));
    await expect(store.selectFromRoute(conversationId)).resolves.toEqual({ status: 'selected' });

    expect(store.selected().currentRun).toBeNull();
    expect(store.selected().retryableRun).toBeNull();
    expect(store.selected().runs).toEqual([]);
    expect(streamCalls).toBe(0);

    const applyEvent = (store as unknown as { applyEvent: (event: RunEvent) => void }).applyEvent.bind(store);
    applyEvent({ schemaVersion: 1, eventId: 'workflow-event', sequence: 1, eventType: 'run.status', runId: workflowRun.id, conversationId: null, workflowOrigin: workflowRun.workflowOrigin, occurredAt: new Date().toISOString(), data: { status: 'completed', startedAt: workflowRun.startedAt, finishedAt: new Date().toISOString() } } as RunEvent);
    expect(store.selected().currentRun).toBeNull();
    expect(store.runState()).toBe('idle');
  });

  it('normalizes citations to owner-safe internal-link data and drops malformed or duplicate markers', () => {
    expect(normalizeDocumentCitations([{ documentId: 'doc-a', displayLabel: 'Guide', locator: 'page:4', excerpt: 'private' }, { documentId: 'doc-a', displayLabel: 'Duplicate', locator: 'page:4' }, { documentId: 'https://attacker.test', displayLabel: 'Remote', locator: 'page:1' }, { documentId: 'doc-b', displayLabel: 'Notes', locator: 'section:2' }, { documentId: 'doc-c', displayLabel: 'Bad', locator: 'page:0' }])).toEqual([{ documentId: 'doc-a', displayLabel: 'Guide', locator: 'page:4' }, { documentId: 'doc-b', displayLabel: 'Notes', locator: 'section:2' }]);
  });

  it('clears management state synchronously before awaiting logout', async () => {
    const management = managementPort();
    const api = fakeApi();
    let releaseLogout!: () => void;
    let resetCountAtLogout = 0;
    api.logout = async () => {
      resetCountAtLogout = management.resetCount();
      await new Promise<void>((resolve) => { releaseLogout = resolve; });
    };
    const logoutStore = new ConversationStore(api, management.port);
    await vi.waitFor(() => expect(logoutStore.authState()).toBe('authenticated'));
    logoutStore.updateDraft('private before logout');
    logoutStore.setDraftAttachments([{ kind: 'document', documentId: 'private-document' }, { kind: 'image', attachmentId: 'private-image' }]);

    const pending = logoutStore.logout();
    expect(resetCountAtLogout).toBe(1);
    expect(logoutStore.session()).toBeNull();
    expect(logoutStore.authState()).toBe('unauthenticated');
    expect(logoutStore.draft()).toBe('');
    expect(logoutStore.selectedAttachments()).toEqual([]);
    releaseLogout();
    await pending;
  });

  it('keeps management state cleared when logout fails', async () => {
    const management = managementPort();
    const api = fakeApi();
    api.logout = async () => { throw new Error('logout unavailable'); };
    const logoutStore = new ConversationStore(api, management.port);
    await vi.waitFor(() => expect(logoutStore.authState()).toBe('authenticated'));

    await expect(logoutStore.logout()).rejects.toThrow('logout unavailable');
    expect(management.resetCount()).toBe(2);
    expect(logoutStore.session()).toBeNull();
    expect(logoutStore.authState()).toBe('unauthenticated');
  });

  it('does not let a pending logout clear a replacement session', async () => {
    const management = managementPort();
    const api = fakeApi();
    let currentSession = session;
    let releaseLogout!: () => void;
    api.getSession = async () => currentSession;
    api.logout = async () => await new Promise<void>((resolve) => { releaseLogout = resolve; });
    const logoutStore = new ConversationStore(api, management.port);
    await vi.waitFor(() => expect(logoutStore.authState()).toBe('authenticated'));

    const pendingLogout = logoutStore.logout();
    currentSession = { ...session, principal: { ...session.principal, subject: 'replacement-owner' }, csrfToken: 'replacement-csrf' };
    await logoutStore.load();
    expect(logoutStore.session()?.principal.subject).toBe('replacement-owner');
    releaseLogout();
    await pendingLogout;

    expect(logoutStore.session()?.principal.subject).toBe('replacement-owner');
    expect(logoutStore.authState()).toBe('authenticated');
  });

  it.each(changedSessions)('clears management state before accepting a changed session fingerprint', async (nextSession) => {
    const management = managementPort();
    const api = fakeApi();
    let currentSession = session;
    api.getSession = async () => currentSession;
    const sessionStore = new ConversationStore(api, management.port);
    await vi.waitFor(() => expect(sessionStore.authState()).toBe('authenticated'));
    expect(management.resetCount()).toBe(0);

    currentSession = nextSession;
    await sessionStore.load();
    expect(management.resetCount()).toBe(1);
    expect(sessionStore.session()).toEqual(nextSession);
  });

  it('clears owner-scoped drafts and admission state before hydrating a new owner', async () => {
    let currentSession = session;
    let ownerItems: ReadonlyArray<ConversationSummary> = [summary('owner-conversation')];
    const detail = { ...summary('owner-conversation'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: ownerItems, nextCursor: null }), [detail]);
    api.getSession = async () => currentSession;
    api.createRun = async () => { throw { status: 409, code: 'model_vision_required', message: 'vision required' }; };
    const ownerStore = new ConversationStore(api);
    await vi.waitFor(() => expect(ownerStore.selectedId()).toBe('owner-conversation'));
    ownerStore.updateDraft('owner-private draft');
    ownerStore.setDraftAttachments([{ kind: 'document', documentId: 'owner-document' }, { kind: 'image', attachmentId: 'owner-image' }]);
    expect(ownerStore.send()).toBe(true);
    await vi.waitFor(() => expect(ownerStore.modelVisionRequiredFor('owner-conversation')).toBe(true));

    currentSession = { ...session, principal: { ...session.principal, subject: 'new-owner' }, csrfToken: 'new-owner-csrf' };
    ownerItems = [];
    await ownerStore.load();

    expect(ownerStore.session()?.principal.subject).toBe('new-owner');
    expect(ownerStore.conversations().map((conversation) => conversation.id)).toEqual(['draft-welcome']);
    expect(ownerStore.draft()).toBe('');
    expect(ownerStore.selectedAttachments()).toEqual([]);
    expect(ownerStore.modelVisionRequiredFor()).toBe(false);
  });

  it.each([401, 403] as const)('keeps management authorization recovery explicit for %s responses', async (status) => {
    const management = managementPort();
    const sessionStore = new ConversationStore(fakeApi(), management.port);
    await vi.waitFor(() => expect(sessionStore.authState()).toBe('authenticated'));

    management.triggerAuthorizationFailure(status);

    expect(management.resetCount()).toBe(1);
    expect(sessionStore.authState()).toBe(status === 401 ? 'unauthenticated' : 'error');
    expect(sessionStore.session()).toEqual(status === 401 ? null : session);
  });

  it.each([401, 403] as const)('ignores a stale route-detail %s after the principal changes', async (status) => {
    const management = managementPort();
    let currentSession = session;
    let rejectDetail!: (error: unknown) => void;
    const api = fakeApi(undefined, [], [], undefined, async () => new Promise<ConversationDetail>((_resolve, reject) => { rejectDetail = reject; }));
    api.getSession = async () => currentSession;
    const routeStore = new ConversationStore(api, management.port);
    await vi.waitFor(() => expect(routeStore.authState()).toBe('authenticated'));

    const pending = routeStore.selectFromRoute('stale-detail');
    currentSession = { ...session, principal: { ...session.principal, subject: 'new-owner' }, csrfToken: 'new-csrf' };
    await routeStore.load();
    expect(management.resetCount()).toBe(1);

    rejectDetail({ status, message: 'old session response' });
    await expect(pending).resolves.toEqual({ status: 'stale' });
    expect(management.resetCount()).toBe(1);
    expect(routeStore.session()?.principal.subject).toBe('new-owner');
  });

  it.each([401, 403] as const)('ignores a stale run cancellation %s after the principal changes', async (status) => {
    const run: Run = { id: 'run-stale-cancel', conversationId: 'stale-cancel', userMessageId: 'user-stale-cancel', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: new Date().toISOString(), startedAt: new Date().toISOString(), finishedAt: null, error: null };
    const detail = { ...summary('stale-cancel'), currentRun: run, messages: [], recentRuns: [run] } as ConversationDetail;
    const management = managementPort();
    let currentSession = session;
    let rejectCancel!: (error: unknown) => void;
    const api = fakeApi(async () => ({ items: [summary(detail.id)], nextCursor: null }), [detail]);
    api.getSession = async () => currentSession;
    api.cancelRun = async () => new Promise<Run>((_resolve, reject) => { rejectCancel = reject; });
    const runStore = new ConversationStore(api, management.port);
    await vi.waitFor(() => expect(runStore.selected().id).toBe(detail.id));

    runStore.cancelRunById(detail.id, run.id);
    currentSession = { ...session, principal: { ...session.principal, subject: 'new-owner' }, csrfToken: 'new-csrf' };
    await runStore.load();
    expect(management.resetCount()).toBe(1);

    rejectCancel({ status, message: 'old session response' });
    await Promise.resolve();
    expect(management.resetCount()).toBe(1);
    expect(runStore.session()?.principal.subject).toBe('new-owner');
  });

  it('does not recurse when a shared reset callback is re-entered', async () => {
    let resets = 0;
    let handler: (() => void) | null = null;
    const port: ManagementSessionPort = {
      resetSessionState: () => { resets += 1; if (resets === 1) handler?.(); },
      registerSessionResetHandler: (next) => { handler = next; },
    };
    const resetStore = new ConversationStore(fakeApi(), port);
    await vi.waitFor(() => expect(resetStore.authState()).toBe('authenticated'));
    resetStore.logout();
    expect(resets).toBe(1);
  });

  it('keeps recall and creation/update indicators independent', () => {
    const recalled = { action: 'recalled' } as MemoryActivity;
    const created = { action: 'created' } as MemoryActivity;
    expect(memoryActivityIndicators([recalled])).toEqual({ recalled: true, updated: false });
    expect(memoryActivityIndicators([created])).toEqual({ recalled: false, updated: true });
    expect(memoryActivityIndicators([recalled, created])).toEqual({ recalled: true, updated: true });
  });
  it('does not expose identifier-free processing placeholders as memory activity', () => {
    const placeholder = { id: 'processing', action: 'queued_for_review', status: 'queued', candidateId: null, memoryId: null } as MemoryActivity;
    const candidate = { ...placeholder, id: 'candidate', candidateId: 'candidate-1' } as MemoryActivity;
    expect(visibleMemoryActivities([placeholder])).toEqual([]);
    expect(visibleMemoryActivities([placeholder, candidate])).toEqual([candidate]);
  });
  it('reconciles only exact-next bounded thinking deltas', () => {
    let state = reconcileModelThinkingDelta(null, 'run-1', 0, 'first');
    expect(state).toEqual({ runId: 'run-1', text: 'first', nextOffset: 5 });
    expect(reconcileModelThinkingDelta(state, 'run-1', 0, 'first')).toBeNull();
    expect(reconcileModelThinkingDelta(state, 'run-1', 4, 'stale')).toBeNull();
    expect(reconcileModelThinkingDelta(state, 'run-1', 7, 'out of order')).toBeNull();
    expect(reconcileModelThinkingDelta(state, 'run-2', 5, 'cross-run')).toBeNull();
    expect(reconcileModelThinkingDelta(state, 'run-1', 5.5, 'malformed')).toBeNull();
    const inert = reconcileModelThinkingDelta(state, 'run-1', 5, '<script>plain text</script>');
    expect(inert?.text).toBe('first<script>plain text</script>');
    expect(inert?.nextOffset).toBe(inert?.text.length);
    const unicode = reconcileModelThinkingDelta(null, 'run-unicode', 0, '🙂');
    expect(unicode?.nextOffset).toBe(1);
    expect(reconcileModelThinkingDelta(unicode, 'run-unicode', 1, '続き')?.text).toBe('🙂続き');
    expect(reconcileModelThinkingDelta(state, 'run-1', 5, 'x'.repeat(4_097))).toBeNull();
    state = { runId: 'run-1', text: 'x'.repeat(65_536), nextOffset: 65_536 };
    expect(reconcileModelThinkingDelta(state, 'run-1', 65_536, 'x')).toBeNull();
    expect(reconcileModelThinkingDelta(state, 'run-1', 65_536, { bad: true })).toBeNull();
  });
  it('keeps live thinking separate and collapses it when the run becomes terminal', async () => {
    const now = new Date().toISOString();
    const running: Run = { id: 'run-thinking-terminal', conversationId: 'conversation-thinking-terminal', userMessageId: 'user-thinking-terminal', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const detail: ConversationDetail = { ...summary(running.conversationId), currentRun: running, messages: [], recentRuns: [running] };
    let serverDetail: ConversationDetail = detail;
    const stream = (_id: string, _last: string | undefined, onEvent: (event: RunEvent, cursor?: string) => void): RunEventSubscription => {
      queueMicrotask(() => {
        onEvent({ schemaVersion: 1, eventId: 'thinking-live', sequence: 1, eventType: 'model.thinking.delta', runId: running.id, conversationId: running.conversationId, occurredAt: now, data: { offset: 0, text: '<private reasoning>' } });
        const completed: Run = { ...running, status: 'completed', finishedAt: now };
        serverDetail = { ...detail, currentRun: null, recentRuns: [completed] };
        onEvent({ schemaVersion: 1, eventId: 'thinking-terminal', sequence: 2, eventType: 'run.status', runId: running.id, conversationId: running.conversationId, occurredAt: now, data: { status: 'completed', startedAt: now, finishedAt: now } } as RunEvent, 'thinking-terminal');
      });
      return { close: () => undefined };
    };
    const api = fakeApi(async () => ({ items: [{ ...summary(running.conversationId), currentRun: running }], nextCursor: null }), [detail], [running], stream, async () => serverDetail);
    const thinkingStore = new ConversationStore(api);

    await vi.waitFor(() => expect(thinkingStore.thinkingForRun(running.id)?.text).toBe('<private reasoning>'));
    expect(thinkingStore.selected().turns).toEqual([]);
    await vi.waitFor(() => expect(thinkingStore.thinkingIsOpen(running.id)).toBe(false));
    expect(thinkingStore.thinkingForRun(running.id)?.text).toBe('<private reasoning>');
  });
  let store: ConversationStore;
  beforeEach(async () => { store = new ConversationStore(fakeApi()); await new Promise<void>((resolve) => queueMicrotask(resolve)); hydrateDefaultAgent(store); });

  it('keeps drafts in memory and validates empty sends', () => { store.updateDraft(''); expect(store.send()).toBe(false); expect(store.notice()).toContain('Write a message'); });
  it('updates a captured conversation draft without writing into the selected destination', async () => {
    const first = { ...summary('conversation-a'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('conversation-b'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const addressed = new ConversationStore(fakeApi(async () => ({ items: [first, second], nextCursor: null }), [first, second]));
    await vi.waitFor(() => expect(addressed.selectedId()).toBe('conversation-a'));
    addressed.updateDraftFor('conversation-a', 'Draft from A');
    addressed.select('conversation-b');
    expect(addressed.draft()).toBe('');
    addressed.updateDraftFor('conversation-a', 'Draft retained by A');
    expect(addressed.draft()).toBe('');
    addressed.select('conversation-a');
    expect(addressed.draft()).toBe('Draft retained by A');
  });
  it('migrates text and attachments typed during bootstrap when a persisted conversation replaces the draft', async () => {
    const detail = { ...summary('bootstrapped-conversation'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const bootstrapped = new ConversationStore(fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]));
    bootstrapped.updateDraft('Typed before conversation hydration');
    bootstrapped.setDraftAttachments([{ kind: 'document', documentId: 'document-during-bootstrap' }]);
    await vi.waitFor(() => expect(bootstrapped.conversations().some((conversation) => conversation.id === 'bootstrapped-conversation')).toBe(true));
    expect(bootstrapped.draft()).toBe('Typed before conversation hydration');
    expect(bootstrapped.selectedAttachments()).toEqual([{ kind: 'document', documentId: 'document-during-bootstrap' }]);
    bootstrapped.select('bootstrapped-conversation');
    expect(bootstrapped.draft()).toBe('');
    expect(bootstrapped.selectedAttachments()).toEqual([]);
  });
  it('blocks keyboard-style sends while the current agent is disabled', async () => {
    const disabled = { profileId: 'agent-profile', revisionId: 'agent-revision-1', revision: 1, displayName: 'Aura', status: 'disabled' as const };
    const detail = { ...summary('disabled-conversation'), agent: disabled, agentAssignments: [], messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const disabledStore = new ConversationStore(fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    disabledStore.updateDraft('  Keep this exact draft  ');

    expect(disabledStore.send()).toBe(false);
    expect(disabledStore.draft()).toBe('  Keep this exact draft  ');
    expect(disabledStore.notice()).toContain('disabled');
  });
  it('restores the draft and refreshes agent state when disablement races submission', async () => {
    const active = { profileId: 'agent-profile', revisionId: 'agent-revision-1', revision: 1, displayName: 'Aura', status: 'active' as const };
    const disabled = { ...active, status: 'disabled' as const };
    let serverDetail = { ...summary('race-conversation'), agent: active, agentAssignments: [], messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [serverDetail], nextCursor: null }), [serverDetail], [], undefined, async () => serverDetail);
    api.createRun = async () => {
      serverDetail = { ...serverDetail, agent: disabled };
      throw { status: 409, code: 'AGENT_DISABLED', message: 'agent is disabled', retryable: false };
    };
    const raceStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    raceStore.updateDraft('  Preserve this exact text  \n');

    expect(raceStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(raceStore.draft()).toBe('  Preserve this exact text  \n');
    expect(raceStore.selected().turns).toHaveLength(0);
    expect(raceStore.selectedAgent().status).toBe('disabled');
    expect(raceStore.notice()).toContain('disabled');
  });
  it('uses the server model catalog default for new drafts', () => { expect(store.selectedModelId()).toBe(preferredModel.id); store.create(); expect(store.selectedModelId()).toBe(preferredModel.id); });
  it('hydrates the transcript without waiting for model discovery', async () => {
    let resolveModels!: (catalog: ModelCatalog) => void;
    const now = new Date().toISOString();
    const detail = { ...summary('hydrated-before-models'), messages: [{ id: 'message-hydrated', conversationId: 'hydrated-before-models', role: 'user' as const, content: 'Loaded while Ollama is unavailable', state: 'complete' as const, runId: null, createdAt: now, updatedAt: now }], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [], undefined, undefined, undefined, undefined, () => new Promise<ModelCatalog>((resolve) => { resolveModels = resolve; }));
    const hydratedStore = new ConversationStore(api);

    await vi.waitFor(() => expect(hydratedStore.loading()).toBe(false));

    expect(hydratedStore.selected().id).toBe(detail.id);
    expect(hydratedStore.selected().turns[0]?.text).toBe('Loaded while Ollama is unavailable');
    expect(hydratedStore.modelCatalogNotice()).toBeNull();
    resolveModels({ models: [model, preferredModel], defaultModelId: preferredModel.id, observedAt: now });
    await vi.waitFor(() => expect(hydratedStore.models()).toHaveLength(2));
    hydratedStore.create();
    expect(hydratedStore.selectedModelId()).toBe(preferredModel.id);
  });
  it('keeps conversation loading non-blocking when model discovery fails', async () => {
    const detail = { ...summary('loaded-without-models'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [], undefined, undefined, undefined, undefined, async () => { throw { status: 503, message: 'Ollama is unavailable' }; });
    const degradedStore = new ConversationStore(api);

    await vi.waitFor(() => expect(degradedStore.loading()).toBe(false));

    expect(degradedStore.selected().id).toBe(detail.id);
    expect(degradedStore.authState()).toBe('authenticated');
    expect(degradedStore.notice()).toContain('Model discovery is temporarily unavailable');
  });
  it('does not replace a conversation error with a model discovery notice', async () => {
    const api = fakeApi(async () => { throw { status: 503, message: 'Conversation history is unavailable' }; }, [], [], undefined, undefined, undefined, undefined, async () => { throw { status: 503, message: 'Ollama is unavailable' }; });
    const failedStore = new ConversationStore(api);

    await vi.waitFor(() => expect(failedStore.loading()).toBe(false));

    expect(failedStore.notice()).toBe('Conversation history is unavailable');
    expect(failedStore.notice()).not.toContain('Model discovery');
  });
  it('ignores a stale model catalog success after a newer load fails discovery', async () => {
    let calls = 0;
    let resolveFirst!: (catalog: ModelCatalog) => void;
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, undefined, () => {
      calls += 1;
      if (calls === 1) return new Promise<ModelCatalog>((resolve) => { resolveFirst = resolve; });
      return Promise.reject({ status: 503, message: 'Ollama is unavailable' });
    });
    const raceStore = new ConversationStore(api);
    await vi.waitFor(() => expect(calls).toBe(1));

    const currentLoad = raceStore.load();
    await vi.waitFor(() => expect(calls).toBe(2));
    await currentLoad;
    await vi.waitFor(() => expect(raceStore.modelCatalogNotice()).toContain('Model discovery is temporarily unavailable'));

    resolveFirst({ models: [model, preferredModel], defaultModelId: preferredModel.id, observedAt: new Date().toISOString() });
    await Promise.resolve();
    expect(raceStore.models()).toEqual([]);
    expect(raceStore.modelCatalogNotice()).toContain('Model discovery is temporarily unavailable');
  });
  it('ignores a stale model catalog auth failure after a newer load succeeds', async () => {
    let calls = 0;
    let rejectFirst!: (error: unknown) => void;
    const catalog: ModelCatalog = { models: [model, preferredModel], defaultModelId: preferredModel.id, observedAt: new Date().toISOString() };
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, undefined, () => {
      calls += 1;
      if (calls === 1) return new Promise<ModelCatalog>((_resolve, reject) => { rejectFirst = reject; });
      return Promise.resolve(catalog);
    });
    const raceStore = new ConversationStore(api);
    await vi.waitFor(() => expect(calls).toBe(1));

    const currentLoad = raceStore.load();
    await vi.waitFor(() => expect(calls).toBe(2));
    await currentLoad;
    await vi.waitFor(() => expect(raceStore.models()).toEqual(catalog.models));
    expect(raceStore.authState()).toBe('authenticated');

    rejectFirst({ status: 401, message: 'Session expired' });
    await Promise.resolve();
    expect(raceStore.authState()).toBe('authenticated');
    expect(raceStore.models()).toEqual(catalog.models);
  });
  it.each([401, 403])('keeps current model discovery $0 responses as authentication failures', async (status) => {
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, undefined, async () => { throw { status, message: 'Authentication required' }; });
    const authStore = new ConversationStore(api);

    await vi.waitFor(() => expect(authStore.authState()).toBe(status === 403 ? 'forbidden' : 'unauthenticated'));
    expect(authStore.loading()).toBe(false);
  });
  it('preserves an explicitly selected draft model and notice when delayed discovery completes', async () => {
    let calls = 0;
    let resolveSecond!: (catalog: ModelCatalog) => void;
    const catalog: ModelCatalog = { models: [model, preferredModel], defaultModelId: preferredModel.id, observedAt: new Date().toISOString() };
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, undefined, () => {
      calls += 1;
      if (calls === 1) return Promise.resolve(catalog);
      return new Promise<ModelCatalog>((resolve) => { resolveSecond = resolve; });
    });
    const draftStore = new ConversationStore(api);
    await vi.waitFor(() => expect(draftStore.models()).toEqual(catalog.models));
    draftStore.create();
    await draftStore.selectModel(model.id);
    draftStore.showRouteNotice('Keep this conversation notice');

    const currentLoad = draftStore.load();
    await vi.waitFor(() => expect(calls).toBe(2));
    await currentLoad;
    resolveSecond(catalog);
    await vi.waitFor(() => expect(draftStore.models()).toEqual(catalog.models));

    expect(draftStore.selectedModelId()).toBe(model.id);
    expect(draftStore.notice()).toBe('Keep this conversation notice');
  });
  it('reuses one draft while preserving its text and configuration', async () => {
    const agent = { profileId: 'agent-profile', revisionId: 'agent-revision-2', revision: 2, displayName: 'Researcher', status: 'active' as const };
    const persona = { profileId: 'persona-profile', revisionId: 'persona-revision-2', revision: 2, displayName: 'Focused', status: 'active' as const, newerRevisionAvailable: false };
    await store.selectModel(model.id);
    store.requestAgent(agent);
    store.requestPersona(persona);
    store.updateDraft('Keep this unsent thought');
    const draftId = store.selectedId();

    store.create();

    expect(store.selectedId()).toBe(draftId);
    expect(store.draft()).toBe('Keep this unsent thought');
    expect(store.selectedModelId()).toBe(model.id);
    expect(store.selectedAgent().revisionId).toBe(agent.revisionId);
    expect(store.selectedPersona()?.revisionId).toBe(persona.revisionId);
  });
  it('retains a rejected first-send draft outside the library', async () => {
    const rejectedApi = fakeApi(undefined, [], [], undefined, undefined, undefined, async () => { throw { status: 503, message: 'Conversation service unavailable', retryable: true }; });
    const rejectedStore = new ConversationStore(rejectedApi);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(rejectedStore);
    rejectedStore.updateDraft('Keep this after rejection');

    expect(rejectedStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(rejectedStore.selectedId()).toMatch(/^draft-/);
    expect(rejectedStore.draft()).toBe('Keep this after rejection');
    expect(rejectedStore.selected().turns).toHaveLength(0);
    expect(rejectedStore.conversations().filter((conversation) => !conversation.id.startsWith('draft-'))).toHaveLength(0);
  });
  it('replaces a draft with exactly one durable conversation after acceptance', async () => {
    let createCalls = 0;
    const acceptedApi = fakeApi(undefined, [], [], undefined, undefined, undefined, async (message, modelId) => {
      createCalls += 1;
      return fakeApi().createConversation(message, modelId, 'accepted-once');
    });
    const acceptedStore = new ConversationStore(acceptedApi);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(acceptedStore);
    acceptedStore.updateDraft('Persist this once');

    expect(acceptedStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(createCalls).toBe(1);
    expect(acceptedStore.selectedId()).toMatch(/^conversation-/);
    expect(acceptedStore.conversations().filter((conversation) => !conversation.id.startsWith('draft-'))).toHaveLength(1);
    expect(acceptedStore.conversations().filter((conversation) => conversation.id.startsWith('draft-'))).toHaveLength(0);
  });
  it('does not clear a second conversation when an earlier run is accepted late', async () => {
    const first = { ...summary('conversation-a'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('conversation-b'), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [first, second], nextCursor: null }), [first, second]);
    let release!: () => void;
    api.createRun = async (id, message, version) => new Promise((resolve) => {
      release = () => { void fakeApi().createRun(id, message, version).then(resolve); };
    });
    const delayedStore = new ConversationStore(api);
    await vi.waitFor(() => expect(delayedStore.selectedId()).toBe('conversation-a'));
    delayedStore.updateDraft('first conversation');
    delayedStore.setDraftAttachments([{ kind: 'image', attachmentId: 'image-a' }]);
    expect(delayedStore.send()).toBe(true);
    delayedStore.select('conversation-b');
    delayedStore.updateDraft('second conversation');
    delayedStore.setDraftAttachments([{ kind: 'document', documentId: 'document-b' }]);

    release();
    await vi.waitFor(() => expect(delayedStore.attachmentAcceptanceConversationId()).toBe('conversation-a'));
    expect(delayedStore.selectedId()).toBe('conversation-b');
    expect(delayedStore.draft()).toBe('second conversation');
    expect(delayedStore.selectedAttachments()).toEqual([{ kind: 'document', documentId: 'document-b' }]);
  });
  it.each([
    { name: 'missing', defaultModelId: null },
    { name: 'incompatible', defaultModelId: 'embedding-only' },
  ])('does not silently fall back when the configured default is $name', async ({ defaultModelId }) => {
    const degradedCatalog: ModelCatalog = { models: [model], defaultModelId, observedAt: new Date().toISOString() };
    const degradedStore = new ConversationStore(fakeApi(undefined, [], [], undefined, undefined, degradedCatalog));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(degradedStore);

    expect(degradedStore.selectedModelId()).toBe('');
    degradedStore.updateDraft('Require an explicit model');
    expect(degradedStore.send()).toBe(false);
    expect(degradedStore.notice()).toContain('Choose an available model');
    await degradedStore.selectModel(model.id);
    expect(degradedStore.selectedModelId()).toBe(model.id);
    expect(degradedStore.send()).toBe(true);
  });
  it('creates a persisted conversation only on first send', async () => { expect(store.selected().id).toMatch(/^draft-/); store.updateDraft('A small thought'); expect(store.send()).toBe(true); await new Promise<void>((resolve) => queueMicrotask(resolve)); expect(store.selected().id).toMatch(/^conversation-/); expect(store.selected().turns[0].text).toBe('A small thought'); });
  it('shows the deterministic first-message fallback when the server title is still pending', async () => {
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, async (message, modelId) => {
      const accepted = await fakeApi().createConversation(message, modelId, 'pending-title');
      return { ...accepted, conversation: { ...accepted.conversation, title: 'New conversation' } };
    });
    const pendingTitleStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(pendingTitleStore);
    pendingTitleStore.updateDraft('A first message about nearby observatories');
    expect(pendingTitleStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(pendingTitleStore.selected().title).toBe('A first message about nearby obs…');
    expect(pendingTitleStore.draft()).toBe('');
  });
  it('refreshes generated title and sidebar summary after terminal status without losing a draft', async () => {
    const now = new Date().toISOString();
    const running: Run = { id: 'run-title-refresh', conversationId: 'title-refresh', userMessageId: 'user-title-refresh', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const completed: Run = { ...running, status: 'completed', finishedAt: now, assistantMessageId: 'assistant-title-refresh' };
    const user = { id: running.userMessageId, conversationId: running.conversationId, role: 'user' as const, content: 'A first message fallback', state: 'complete' as const, runId: running.id, createdAt: now, updatedAt: now };
    let serverDetail = { ...summary('title-refresh'), title: 'A first message fallback', currentRun: running, messages: [user], recentRuns: [running] } as ConversationDetail;
    let emitTerminal: (() => void) | undefined;
    const api = fakeApi(
      async () => ({ items: [serverDetail], nextCursor: null }),
      [serverDetail],
      [running],
      (_runId, _lastEventId, onEvent) => {
        emitTerminal = () => onEvent({ schemaVersion: 1, eventId: 'title-terminal', sequence: 1, eventType: 'run.status', runId: running.id, conversationId: running.conversationId, occurredAt: now, data: { status: 'completed', startedAt: now, finishedAt: now } } as RunEvent, 'title-terminal');
        return { close: () => undefined };
      },
      async () => serverDetail,
    );
    const titleStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    titleStore.updateDraft('Keep this draft during title refresh');
    serverDetail = { ...serverDetail, title: 'Generated observatory topic', currentRun: null, recentRuns: [completed], messages: [user, { id: completed.assistantMessageId!, conversationId: running.conversationId, role: 'assistant', content: 'The completed answer', state: 'complete', runId: running.id, createdAt: now, updatedAt: now }] } as ConversationDetail;
    emitTerminal?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(titleStore.selected().title).toBe('Generated observatory topic');
    expect(titleStore.conversations().find((item) => item.id === 'title-refresh')?.title).toBe('Generated observatory topic');
    expect(titleStore.draft()).toBe('Keep this draft during title refresh');
  });
  it('refreshes a terminal title in place without reordering the sidebar', async () => {
    const now = new Date().toISOString();
    const first = { ...summary('first-title'), title: 'First conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const running: Run = { id: 'run-second-title', conversationId: 'second-title', userMessageId: 'user-second-title', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const completed: Run = { ...running, status: 'completed', finishedAt: now, assistantMessageId: 'assistant-second-title' };
    const user = { id: running.userMessageId, conversationId: running.conversationId, role: 'user' as const, content: 'Second fallback title', state: 'complete' as const, runId: running.id, createdAt: now, updatedAt: now };
    let second = { ...summary('second-title'), title: 'Second fallback title', currentRun: running, messages: [user], recentRuns: [running] } as ConversationDetail;
    let emitTerminal: (() => void) | undefined;
    const api = fakeApi(
      async () => ({ items: [first, second], nextCursor: null }),
      [first, second],
      [running],
      (_runId, _lastEventId, onEvent) => {
        emitTerminal = () => onEvent({ schemaVersion: 1, eventId: 'second-title-terminal', sequence: 1, eventType: 'run.status', runId: running.id, conversationId: running.conversationId, occurredAt: now, data: { status: 'completed', startedAt: now, finishedAt: now } } as RunEvent, 'second-title-terminal');
        return { close: () => undefined };
      },
      async (id) => id === second.id ? second : first,
    );
    const titleStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    titleStore.select(second.id);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    second = { ...second, title: 'Generated second title', currentRun: null, recentRuns: [completed], messages: [user, { id: 'assistant-second-title', conversationId: second.id, role: 'assistant', content: 'Completed answer', state: 'complete', runId: running.id, createdAt: now, updatedAt: now }] } as ConversationDetail;
    emitTerminal?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(titleStore.conversations().map((conversation) => conversation.id)).toEqual(['first-title', 'second-title']);
    expect(titleStore.conversations().find((conversation) => conversation.id === second.id)?.title).toBe('Generated second title');
  });
  it('rehydrates the selected alternative branch after terminal reconciliation', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-terminal-refresh';
    const sourceUserId = 'branch-terminal-user';
    const rootRun: Run = { id: 'branch-terminal-root-run', conversationId, userMessageId: sourceUserId, assistantMessageId: 'branch-terminal-root-assistant', status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
    const alternativeRun: Run = { id: 'branch-terminal-alternative-run', conversationId, userMessageId: sourceUserId, assistantMessageId: 'branch-terminal-alternative-assistant', status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, regeneratedFromRunId: rootRun.id, branchId: 'branch-terminal-alternative', createdAt: now, startedAt: now, finishedAt: null, error: null };
    const sourceUser = { id: sourceUserId, conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId: rootRun.id, createdAt: now, updatedAt: now };
    const rootAssistant = { id: rootRun.assistantMessageId!, conversationId, role: 'assistant' as const, content: 'Original answer', state: 'complete' as const, runId: rootRun.id, createdAt: now, updatedAt: now };
    const alternativeAssistant = { id: alternativeRun.assistantMessageId!, conversationId, role: 'assistant' as const, content: 'Alternative answer', state: 'partial' as const, runId: alternativeRun.id, createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-terminal-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: rootAssistant.id, origin: 'root', createdAt: now };
    const alternativeBranch: ConversationBranchSummary = { id: 'branch-terminal-alternative', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: sourceUserId, headMessageId: sourceUserId, origin: 'regenerated_response', createdAt: now };
    let rootDetail = { ...summary(conversationId), version: 2, currentRun: null, messages: [sourceUser, rootAssistant], recentRuns: [rootRun], branches: [rootBranch, alternativeBranch] } as ConversationDetail;
    let alternativeDetail: ConversationBranchDetail = { branch: alternativeBranch, messages: [sourceUser, alternativeAssistant], recentRuns: [alternativeRun] };
    let deferAlternativeRead = false;
    let releaseAlternativeRead: (() => void) | undefined;
    const api = fakeApi(async () => ({ items: [rootDetail], nextCursor: null }), [rootDetail]);
    api.listConversationBranches = async () => ({ items: [rootBranch, alternativeBranch], nextCursor: null });
    api.getConversationBranch = async (_id, branchId) => { if (branchId !== alternativeBranch.id) throw new Error('missing branch'); if (deferAlternativeRead) await new Promise<void>((resolve) => { releaseAlternativeRead = resolve; }); return alternativeDetail; };
    api.getConversation = async () => rootDetail;
    const branchStore = new ConversationStore(api);
    await branchStore.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(branchStore.selectedBranch().summaries).toHaveLength(2));
    await expect(branchStore.selectBranch(alternativeBranch.id)).resolves.toBe(true);
    branchStore.runStates.update((states) => ({ ...states, [conversationId]: 'working' }));

    alternativeDetail = { ...alternativeDetail, recentRuns: [{ ...alternativeRun, status: 'completed', finishedAt: now }], messages: [sourceUser, { ...alternativeAssistant, state: 'complete' }] };
    rootDetail = { ...rootDetail, currentRun: null, recentRuns: [rootRun], messages: [sourceUser, rootAssistant] };
    await (branchStore as unknown as { refresh: (id: string) => Promise<boolean> }).refresh(conversationId);

    expect(branchStore.selectedBranch().activeId).toBe(alternativeBranch.id);
    expect(branchStore.selected().turns.at(-1)?.id).toBe(alternativeAssistant.id);
    expect(branchStore.selected().turns.at(-1)?.runId).toBe(alternativeRun.id);
    expect(branchStore.runState()).toBe('idle');

    deferAlternativeRead = true;
    const delayedRefresh = (branchStore as unknown as { refresh: (id: string) => Promise<boolean> }).refresh(conversationId);
    await vi.waitFor(() => expect(releaseAlternativeRead).toBeTypeOf('function'));
    branchStore.beginEditMessage(sourceUserId);
    branchStore.updateEditDraft('Keep this correction');
    releaseAlternativeRead?.();
    await delayedRefresh;

    expect(branchStore.selectedBranch().editingMessageId).toBe(sourceUserId);
    expect(branchStore.selectedBranch().editDraft).toBe('Keep this correction');
  });
  it('replays the exact branch request after a lost response and version refresh', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-lost-response';
    const sourceUserId = 'branch-lost-user';
    const sourceUser = { id: sourceUserId, conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId: 'branch-lost-root-run', createdAt: now, updatedAt: now, attachments: [{ kind: 'image' as const, sourceId: 'branch-lost-image', displayFilename: 'photo.png', mediaType: 'image/png', byteCount: 1, availability: 'available' as const }] };
    const rootBranch: ConversationBranchSummary = { id: 'branch-lost-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: sourceUserId, origin: 'root', createdAt: now };
    let serverVersion = 7;
    const detail = (): ConversationDetail => ({ ...summary(conversationId), version: serverVersion, messages: [sourceUser], recentRuns: [], currentRun: null });
    const api = fakeApi(async () => ({ items: [detail()], nextCursor: null }), [detail()]);
    api.getConversation = async () => detail();
    api.listConversationBranches = async () => ({ items: [rootBranch], nextCursor: null });
    const requests: Array<{ readonly version: number; readonly key: string; readonly message: string; readonly clientTimeZone?: string; readonly branchId?: string; readonly attachments?: ReadonlyArray<AttachmentSelection> }> = [];
    let attempts = 0;
    api.createConversationBranch = async (_id, _sourceUserMessageId, message, version, key, clientTimeZone, branchId, attachments): Promise<ConversationBranchRunAccepted> => {
      requests.push({ version, key, message, clientTimeZone, branchId, attachments });
      attempts += 1;
      if (attempts === 1) {
        serverVersion = 8;
        throw { status: 503, message: 'transport outcome unknown', retryable: true };
      }
      const run: Run = { id: 'branch-lost-run', conversationId, userMessageId: 'branch-lost-edited-user', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
      const branch: ConversationBranchSummary = { id: 'branch-lost-alternative', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: sourceUserId, headMessageId: run.id, origin: 'edited_message', createdAt: now };
      return { conversation: { ...summary(conversationId), version: serverVersion, currentRun: run }, branch, run, userMessage: { ...sourceUser, id: 'branch-lost-edited-user', content: message, runId: run.id } };
    };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(1));
    expect(store.attachmentsForTurn(sourceUserId)).toEqual([{ kind: 'image', attachmentId: 'branch-lost-image' }]);
    store.beginEditMessage(sourceUserId);
    store.updateEditDraft('Corrected question');

    await expect(store.editAndBranch()).resolves.toBe(false);
    expect(store.selectedBranch().error).toContain('could not confirm');
    await expect(store.retryBranchAction()).resolves.toBe(true);

    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]?.version).toBe(7);
    expect(requests[0]?.key).toBeTruthy();
    expect(requests[0]?.attachments).toEqual([{ kind: 'image', attachmentId: 'branch-lost-image' }]);
  });
  it('rehydrates a requested branch before retaining edit state and clears orphaned edits', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-route-restore';
    const rootUser = { id: 'branch-route-root-user', conversationId, role: 'user' as const, content: 'Root question', state: 'complete' as const, runId: 'branch-route-root-run', createdAt: now, updatedAt: now };
    const branchUser = { id: 'branch-route-source-user', conversationId, role: 'user' as const, content: 'Edited source question', state: 'complete' as const, runId: 'branch-route-branch-run', createdAt: now, updatedAt: now };
    const rootAssistant = { id: 'branch-route-root-assistant', conversationId, role: 'assistant' as const, content: 'Root answer', state: 'complete' as const, runId: 'branch-route-root-run', createdAt: now, updatedAt: now };
    const branchAssistant = { id: 'branch-route-branch-assistant', conversationId, role: 'assistant' as const, content: 'Branch answer', state: 'complete' as const, runId: 'branch-route-branch-run', createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-route-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: rootAssistant.id, origin: 'root', createdAt: now };
    const requestedBranch: ConversationBranchSummary = { id: 'branch-route-requested', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: rootUser.id, headMessageId: branchAssistant.id, origin: 'edited_message', createdAt: now };
    const detail = { ...summary(conversationId), messages: [rootUser, rootAssistant], recentRuns: [], currentRun: null } as ConversationDetail;
    let requestedDetail: ConversationBranchDetail = { branch: requestedBranch, messages: [branchUser, branchAssistant], recentRuns: [] };
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.getConversation = async () => detail;
    api.listConversationBranches = async () => ({ items: [rootBranch, requestedBranch], nextCursor: null });
    api.getConversationBranch = async (_id, branchId) => branchId === requestedBranch.id ? requestedDetail : { branch: rootBranch, messages: [rootUser, rootAssistant], recentRuns: [] };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(2));
    await expect(store.selectBranch(requestedBranch.id)).resolves.toBe(true);
    expect(store.selected().turns.some((turn) => turn.id === branchUser.id)).toBe(true);
    store.updateDraft('Existing ordinary composer prompt');
    store.beginEditMessage(branchUser.id);
    store.updateEditDraft('Changed edit text');
    requestedDetail = { branch: requestedBranch, messages: [branchAssistant], recentRuns: [] };

    // A sidebar round-trip can briefly restore the root projection while the
    // URL still requests the alternative branch. The branch reload must be
    // forced by the missing head and must not retain an edit target that the
    // restored branch cannot render.
    (store as unknown as { replaceConversation: (conversation: ConversationDetail) => void }).replaceConversation({
      ...store.selected(),
      turns: [rootUser, rootAssistant].map((message) => ({ id: message.id, conversationId, role: message.role, text: message.content, state: message.state, runId: message.runId, createdAt: message.createdAt, updatedAt: message.updatedAt })),
      branch: { ...store.selectedBranch(), activeId: requestedBranch.id },
    } as unknown as ConversationDetail);
    await expect(store.selectBranch(requestedBranch.id)).resolves.toBe(true);

    expect(store.selected().turns.some((turn) => turn.id === branchUser.id)).toBe(false);
    expect(store.selectedBranch().editingMessageId).toBeNull();
    expect(store.selectedBranch().editDraft).toBe('');
    expect(store.draft()).toBe('Existing ordinary composer prompt');
    expect(store.orphanedEditDraftFor(conversationId)).toBe('Changed edit text');
    expect(store.notice()).toBeNull();
  });
  it('requires an explicit replacement before recovering over an ordinary draft', () => {
    const store = new ConversationStore(fakeApi());
    const conversationId = store.selectedId();
    store.orphanedEditDrafts.set({ [conversationId]: 'Recovered edit text' });

    expect(store.restoreOrphanedEditDraft()).toBe(true);
    expect(store.draft()).toBe('Recovered edit text');
    store.updateDraft('Keep this ordinary prompt');
    store.orphanedEditDrafts.set({ [conversationId]: 'Another recovered edit' });
    expect(store.restoreOrphanedEditDraft()).toBe(false);
    expect(store.draft()).toBe('Keep this ordinary prompt');
    expect(store.restoreOrphanedEditDraft(true)).toBe(true);
    expect(store.draft()).toBe('Another recovered edit');
  });
  it('does not resurrect a cancelled edit when branch loading completes', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-cancel-during-load';
    const rootUser = { id: 'branch-cancel-root-user', conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId: 'branch-cancel-root-run', createdAt: now, updatedAt: now };
    const rootAssistant = { id: 'branch-cancel-root-assistant', conversationId, role: 'assistant' as const, content: 'Original answer', state: 'complete' as const, runId: 'branch-cancel-root-run', createdAt: now, updatedAt: now };
    const branchAssistant = { id: 'branch-cancel-branch-assistant', conversationId, role: 'assistant' as const, content: 'Alternative answer', state: 'complete' as const, runId: 'branch-cancel-branch-run', createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-cancel-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: rootAssistant.id, origin: 'root', createdAt: now };
    const alternativeBranch: ConversationBranchSummary = { id: 'branch-cancel-alternative', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: rootUser.id, headMessageId: branchAssistant.id, origin: 'edited_message', createdAt: now };
    const detail = { ...summary(conversationId), messages: [rootUser, rootAssistant], recentRuns: [], currentRun: null } as ConversationDetail;
    const alternativeDetail: ConversationBranchDetail = { branch: alternativeBranch, messages: [rootUser, branchAssistant], recentRuns: [] };
    let releaseBranchRead!: () => void;
    let branchReadStarted!: () => void;
    const branchReadStartedPromise = new Promise<void>((resolve) => { branchReadStarted = resolve; });
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.getConversation = async () => detail;
    api.listConversationBranches = async () => ({ items: [rootBranch, alternativeBranch], nextCursor: null });
    api.getConversationBranch = async () => {
      branchReadStarted();
      await new Promise<void>((resolve) => { releaseBranchRead = resolve; });
      return alternativeDetail;
    };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(2));
    store.beginEditMessage(rootUser.id);
    store.updateEditDraft('Keep this draft if loading fails');

    const pending = store.selectBranch(alternativeBranch.id);
    await branchReadStartedPromise;
    store.cancelEditMessage();
    releaseBranchRead();
    await expect(pending).resolves.toBe(true);

    expect(store.selectedBranch().activeId).toBe(alternativeBranch.id);
    expect(store.selectedBranch().editingMessageId).toBeNull();
    expect(store.selectedBranch().editDraft).toBe('');
  });
  it('retains edit intent when a requested branch detail read is retryable', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-retryable-detail-failure';
    const sourceUser = { id: 'branch-retryable-source-user', conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId: 'branch-retryable-root-run', createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-retryable-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: sourceUser.id, origin: 'root', createdAt: now };
    const requestedBranch: ConversationBranchSummary = { id: 'branch-retryable-requested', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: sourceUser.id, headMessageId: 'branch-retryable-head', origin: 'edited_message', createdAt: now };
    const detail = { ...summary(conversationId), messages: [sourceUser], recentRuns: [], currentRun: null } as ConversationDetail;
    let calls = 0;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.getConversation = async () => detail;
    api.listConversationBranches = async () => ({ items: [rootBranch, requestedBranch], nextCursor: null });
    api.getConversationBranch = async () => { calls += 1; throw { status: 503, message: 'branch detail temporarily unavailable', retryable: true }; };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(2));
    store.beginEditMessage(sourceUser.id);
    store.updateEditDraft('Keep this edit for an explicit retry');

    await expect(store.selectBranch(requestedBranch.id)).resolves.toBe(false);
    expect(calls).toBe(1);
    expect(store.selectedBranch().editingMessageId).toBe(sourceUser.id);
    expect(store.selectedBranch().editDraft).toBe('Keep this edit for an explicit retry');
    expect(store.selectedBranch().errorAction).toEqual({ kind: 'select', branchId: requestedBranch.id });
  });
  it('scopes a failed pending branch read to its origin conversation', async () => {
    const now = new Date().toISOString();
    const conversationA = 'branch-pending-origin';
    const conversationB = 'branch-pending-destination';
    const aUser = { id: 'branch-pending-a-user', conversationId: conversationA, role: 'user' as const, content: 'A question', state: 'complete' as const, runId: 'branch-pending-a-run', createdAt: now, updatedAt: now };
    const aAssistant = { id: 'branch-pending-a-assistant', conversationId: conversationA, role: 'assistant' as const, content: 'A answer', state: 'complete' as const, runId: 'branch-pending-a-run', createdAt: now, updatedAt: now };
    const bUser = { id: 'branch-pending-b-user', conversationId: conversationB, role: 'user' as const, content: 'B question', state: 'complete' as const, runId: 'branch-pending-b-run', createdAt: now, updatedAt: now };
    const bAssistant = { id: 'branch-pending-b-assistant', conversationId: conversationB, role: 'assistant' as const, content: 'B answer', state: 'complete' as const, runId: 'branch-pending-b-run', createdAt: now, updatedAt: now };
    const aRoot: ConversationBranchSummary = { id: 'branch-pending-a-root', conversationId: conversationA, parentBranchId: null, forkedFromMessageId: null, headMessageId: aAssistant.id, origin: 'root', createdAt: now };
    const aAlternative: ConversationBranchSummary = { id: 'branch-pending-a-alternative', conversationId: conversationA, parentBranchId: aRoot.id, forkedFromMessageId: aUser.id, headMessageId: 'branch-pending-a-alt-head', origin: 'edited_message', createdAt: now };
    const bRoot: ConversationBranchSummary = { id: 'branch-pending-b-root', conversationId: conversationB, parentBranchId: null, forkedFromMessageId: null, headMessageId: bAssistant.id, origin: 'root', createdAt: now };
    const detailA = { ...summary(conversationA), messages: [aUser, aAssistant], recentRuns: [], currentRun: null } as ConversationDetail;
    const detailB = { ...summary(conversationB), messages: [bUser, bAssistant], recentRuns: [], currentRun: null } as ConversationDetail;
    let releaseBranchRead!: () => void;
    let branchReadStarted!: () => void;
    const branchReadStartedPromise = new Promise<void>((resolve) => { branchReadStarted = resolve; });
    const api = fakeApi(async () => ({ items: [detailA, detailB], nextCursor: null }), [detailA, detailB]);
    api.getConversation = async (id) => id === conversationA ? detailA : detailB;
    api.listConversationBranches = async (id) => id === conversationA
      ? { items: [aRoot, aAlternative], nextCursor: null }
      : { items: [bRoot], nextCursor: null };
    api.getConversationBranch = async (id, branchId) => {
      if (id === conversationA && branchId === aAlternative.id) {
        branchReadStarted();
        await new Promise<void>((resolve) => { releaseBranchRead = resolve; });
        throw { status: 503, message: 'origin branch unavailable', retryable: true };
      }
      return { branch: bRoot, messages: [bUser, bAssistant], recentRuns: [] };
    };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationA);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(2));
    const pending = store.selectBranch(aAlternative.id);
    await branchReadStartedPromise;

    await expect(store.selectFromRoute(conversationB)).resolves.toEqual({ status: 'selected' });
    await vi.waitFor(() => expect(store.selectedId()).toBe(conversationB));
    releaseBranchRead();
    await expect(pending).resolves.toBe(false);

    expect(store.selectedId()).toBe(conversationB);
    expect(store.selectedBranch().error).toBeNull();
    expect(store.selectedBranch().errorAction).toBeNull();
    const origin = store.conversations().find((conversation) => conversation.id === conversationA);
    expect(origin?.branch?.error).toContain('could not complete');
    expect(origin?.branch?.errorAction).toEqual({ kind: 'select', branchId: aAlternative.id });
  });
  it('drops a pending branch response after logout instead of repopulating owner state', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-pending-logout';
    const user = { id: 'branch-pending-logout-user', conversationId, role: 'user' as const, content: 'Private question', state: 'complete' as const, runId: 'branch-pending-logout-run', createdAt: now, updatedAt: now };
    const assistant = { id: 'branch-pending-logout-assistant', conversationId, role: 'assistant' as const, content: 'Private answer', state: 'complete' as const, runId: 'branch-pending-logout-run', createdAt: now, updatedAt: now };
    const root: ConversationBranchSummary = { id: 'branch-pending-logout-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: assistant.id, origin: 'root', createdAt: now };
    const alternative: ConversationBranchSummary = { id: 'branch-pending-logout-alternative', conversationId, parentBranchId: root.id, forkedFromMessageId: user.id, headMessageId: 'branch-pending-logout-head', origin: 'edited_message', createdAt: now };
    const detail = { ...summary(conversationId), messages: [user, assistant], recentRuns: [], currentRun: null } as ConversationDetail;
    let releaseBranchRead!: () => void;
    let branchReadStarted!: () => void;
    const branchReadStartedPromise = new Promise<void>((resolve) => { branchReadStarted = resolve; });
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.getConversation = async () => detail;
    api.listConversationBranches = async () => ({ items: [root, alternative], nextCursor: null });
    api.getConversationBranch = async () => {
      branchReadStarted();
      await new Promise<void>((resolve) => { releaseBranchRead = resolve; });
      return { branch: alternative, messages: [user, assistant], recentRuns: [] };
    };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(2));
    store.beginEditMessage(user.id);
    store.updateEditDraft('Do not leak this edit');
    const pending = store.selectBranch(alternative.id);
    await branchReadStartedPromise;

    await store.logout();
    releaseBranchRead();
    await expect(pending).resolves.toBe(false);
    expect(store.conversations()).toHaveLength(1);
    expect(store.selectedId()).toBe('draft-welcome');
    expect(store.orphanedEditDrafts()).toEqual({});
  });
  it('retries a conflicted edit with the current explicit attachment set', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-edit-conflict-attachments';
    const sourceUserId = 'branch-edit-conflict-user';
    const sourceSelections: ReadonlyArray<AttachmentSelection> = [
      { kind: 'image', attachmentId: 'branch-edit-image-1' },
      { kind: 'image', attachmentId: 'branch-edit-image-2' },
      { kind: 'image', attachmentId: 'branch-edit-image-3' },
      { kind: 'image', attachmentId: 'branch-edit-image-4' },
      { kind: 'image', attachmentId: 'branch-edit-image-5' },
    ];
    const sourceUser = {
      id: sourceUserId,
      conversationId,
      role: 'user' as const,
      content: 'Original question',
      state: 'complete' as const,
      runId: 'branch-edit-conflict-root-run',
      createdAt: now,
      updatedAt: now,
      attachments: sourceSelections.map((attachment) => ({
        kind: attachment.kind,
        sourceId: attachment.attachmentId,
        displayFilename: `${attachment.attachmentId}.png`,
        mediaType: 'image/png',
        byteCount: 1,
        availability: 'available' as const,
      })),
    };
    const rootBranch: ConversationBranchSummary = { id: 'branch-edit-conflict-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: sourceUserId, origin: 'root', createdAt: now };
    const detail = (): ConversationDetail => ({ ...summary(conversationId), version: 2, messages: [sourceUser], recentRuns: [], currentRun: null });
    const api = fakeApi(async () => ({ items: [detail()], nextCursor: null }), [detail()]);
    api.getConversation = async () => detail();
    api.listConversationBranches = async () => ({ items: [rootBranch], nextCursor: null });
    const requests: Array<ReadonlyArray<AttachmentSelection> | undefined> = [];
    let attempts = 0;
    api.createConversationBranch = async (_id, _sourceUserMessageId, message, version, key, clientTimeZone, branchId, attachments): Promise<ConversationBranchRunAccepted> => {
      requests.push(attachments);
      attempts += 1;
      if (attempts === 1) throw { status: 409, message: 'stale conversation', retryable: false };
      const run: Run = { id: 'branch-edit-conflict-run', conversationId, userMessageId: 'branch-edit-conflict-edited-user', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
      const branch: ConversationBranchSummary = { id: 'branch-edit-conflict-alternative', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: sourceUserId, headMessageId: run.id, origin: 'edited_message', createdAt: now };
      return { conversation: { ...summary(conversationId), version: 3, currentRun: run }, branch, run, userMessage: { ...sourceUser, id: 'branch-edit-conflict-edited-user', content: message, runId: run.id } };
    };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(1));
    store.beginEditMessage(sourceUserId);
    store.updateEditDraft('Edited question');
    const modifiedSelections = sourceSelections.slice(0, 4);

    await expect(store.editAndBranch(modifiedSelections)).resolves.toBe(false);
    expect(store.selectedBranch().errorAction).toEqual({ kind: 'edit', messageId: sourceUserId });
    await expect(store.retryBranchAction(modifiedSelections)).resolves.toBe(true);

    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(modifiedSelections);
    expect(requests[1]).toEqual(modifiedSelections);
    expect(requests[1]).not.toEqual(sourceSelections);
    expect(store.selectedBranch().editingMessageId).toBeNull();
  });
  it('keeps forbidden branch failures separate from authentication copy', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-forbidden';
    const detail = { ...summary(conversationId), messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.listConversationBranches = async () => { throw { status: 403, message: 'raw permission detail', retryable: false }; };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().error).toBe('You do not have permission to view conversation branches.'));
    expect(store.selectedBranch().error).not.toContain('raw permission detail');
    expect(store.selectedBranch().errorAction).toBeNull();
  });
  it('clears an edit intent and suppresses retry after definitive permission rejection', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-edit-forbidden';
    const sourceUser = { id: 'branch-edit-user', conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId: 'branch-edit-run', createdAt: now, updatedAt: now };
    const assistant = { id: 'branch-edit-assistant', conversationId, role: 'assistant' as const, content: 'Original answer', state: 'complete' as const, runId: 'branch-edit-run', createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-edit-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: assistant.id, origin: 'root', createdAt: now };
    const detail = { ...summary(conversationId), messages: [sourceUser, assistant], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.listConversationBranches = async () => ({ items: [rootBranch], nextCursor: null });
    api.createConversationBranch = async () => { throw { status: 403, message: 'raw edit permission', retryable: false }; };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(1));
    store.beginEditMessage(sourceUser.id);
    store.updateEditDraft('Edited question');

    await expect(store.editAndBranch()).resolves.toBe(false);
    expect(store.selectedBranch().error).toBe('You do not have permission to edit this conversation.');
    expect(store.selectedBranch().errorAction).toBeNull();
    await expect(store.retryBranchAction()).resolves.toBe(false);
  });
  it('clears a regeneration intent and suppresses retry after definitive permission rejection', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-regenerate-forbidden';
    const sourceUser = { id: 'branch-regenerate-user', conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId: 'branch-regenerate-run', createdAt: now, updatedAt: now };
    const assistant = { id: 'branch-regenerate-assistant', conversationId, role: 'assistant' as const, content: 'Original answer', state: 'complete' as const, runId: 'branch-regenerate-run', createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-regenerate-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: assistant.id, origin: 'root', createdAt: now };
    const detail = { ...summary(conversationId), messages: [sourceUser, assistant], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.listConversationBranches = async () => ({ items: [rootBranch], nextCursor: null });
    api.regenerateRun = async () => { throw { status: 403, message: 'raw regenerate permission', retryable: false }; };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(1));

    await expect(store.regenerateAssistant(assistant.id)).resolves.toBe(false);
    expect(store.selectedBranch().error).toBe('You do not have permission to regenerate this response.');
    expect(store.selectedBranch().errorAction).toBeNull();
    await expect(store.retryBranchAction()).resolves.toBe(false);
  });
  it('replays regeneration with the exact original payload after an unknown outcome', async () => {
    const now = new Date().toISOString();
    const conversationId = 'branch-regenerate-replay';
    const runId = 'branch-regenerate-original-run';
    const sourceUser = { id: 'branch-regenerate-replay-user', conversationId, role: 'user' as const, content: 'Original question', state: 'complete' as const, runId, createdAt: now, updatedAt: now };
    const assistant = { id: 'branch-regenerate-replay-assistant', conversationId, role: 'assistant' as const, content: 'Original answer', state: 'complete' as const, runId, createdAt: now, updatedAt: now };
    const rootBranch: ConversationBranchSummary = { id: 'branch-regenerate-replay-root', conversationId, parentBranchId: null, forkedFromMessageId: null, headMessageId: assistant.id, origin: 'root', createdAt: now };
    const detail = { ...summary(conversationId), messages: [sourceUser, assistant], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.listConversationBranches = async () => ({ items: [rootBranch], nextCursor: null });
    const requests: Array<{ readonly runId: string; readonly version: number; readonly key: string; readonly clientTimeZone?: string }> = [];
    let attempts = 0;
    let acceptedBranchReady = false;
    const branchRun: Run = { id: 'branch-regenerate-new-run', conversationId, userMessageId: sourceUser.id, assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: runId, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const branch: ConversationBranchSummary = { id: 'branch-regenerate-alternative', conversationId, parentBranchId: rootBranch.id, forkedFromMessageId: sourceUser.id, headMessageId: branchRun.id, origin: 'regenerated_response', createdAt: now };
    api.regenerateRun = async (_id, nextRunId, version, key, clientTimeZone): Promise<ConversationBranchRunAccepted> => {
      requests.push({ runId: nextRunId, version, key, clientTimeZone });
      attempts += 1;
      if (attempts === 1) throw { status: 503, message: 'transport outcome unknown', retryable: true };
      acceptedBranchReady = true;
      return { conversation: { ...summary(conversationId), currentRun: branchRun }, userMessage: sourceUser, run: branchRun, branch };
    };
    api.getConversationBranch = async () => acceptedBranchReady
      ? { branch, messages: [sourceUser, { ...assistant, id: 'branch-regenerate-new-assistant', runId: branchRun.id, content: 'Alternative answer' }], recentRuns: [branchRun] }
      : { branch: rootBranch, messages: [sourceUser, assistant], recentRuns: [] };
    const store = new ConversationStore(api);
    await store.selectFromRoute(conversationId);
    await vi.waitFor(() => expect(store.selectedBranch().summaries).toHaveLength(1));

    await expect(store.regenerateAssistant(assistant.id)).resolves.toBe(false);
    expect(store.selectedBranch().errorAction).toEqual({ kind: 'regenerate', messageId: assistant.id });
    expect(store.selectedBranch().loading).toBe(false);
    expect(store.runState()).toBe('idle');
    expect(store.selected().turns.find((turn) => turn.id === assistant.id)?.runId).toBe(runId);
    await expect(store.retryBranchAction()).resolves.toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]?.runId).toBe(runId);
    expect(requests[0]?.version).toBe(1);
    expect(requests[0]?.key).toBeTruthy();
  });
  it('loads a generated title when a persisted conversation is opened directly', async () => {
    const detail = { ...summary('generated-route'), title: 'Generated observatory topic', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const routedStore = new ConversationStore(fakeApi(async () => ({ items: [], nextCursor: null }), [detail]));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const selection = await routedStore.selectFromRoute('generated-route');

    expect(selection.status).toBe('selected');
    expect(routedStore.selected().title).toBe('Generated observatory topic');
    expect(routedStore.conversations().find((item) => item.id === 'generated-route')?.title).toBe('Generated observatory topic');
  });
  it('preserves conversation order when opening and refreshing a route', async () => {
    const first = { ...summary('first'), title: 'First conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('second'), title: 'Second conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const routedStore = new ConversationStore(fakeApi(async () => ({ items: [first, second], nextCursor: null }), [first, second]));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    await routedStore.selectFromRoute('second');

    expect(routedStore.conversations().map((conversation) => conversation.id)).toEqual(['first', 'second']);
    expect(routedStore.selectedId()).toBe('second');
  });
  it('promotes an existing conversation only after Core accepts a new user send', async () => {
    const first = { ...summary('first'), title: 'First conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('second'), title: 'Second conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [first, second], nextCursor: null }), [first, second]);
    const orderedStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    orderedStore.select('second');
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    orderedStore.updateDraft('Accepted user message');

    expect(orderedStore.send()).toBe(true);
    expect(orderedStore.conversations().map((conversation) => conversation.id)).toEqual(['first', 'second']);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(orderedStore.conversations().map((conversation) => conversation.id)).toEqual(['second', 'first']);
  });
  it('preserves conversation order when Core rejects a user send', async () => {
    const first = { ...summary('first'), title: 'First conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('second'), title: 'Second conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [first, second], nextCursor: null }), [first, second]);
    api.createRun = async () => { throw { status: 503, message: 'unavailable', retryable: true }; };
    const rejectedStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    rejectedStore.select('second');
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    rejectedStore.updateDraft('Rejected user message');

    expect(rejectedStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(rejectedStore.conversations().map((conversation) => conversation.id)).toEqual(['first', 'second']);
  });
  it('fails closed until a draft has an authoritative agent revision', async () => {
    let createCalls = 0;
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, async (message, modelId, _idempotencyKey, agentRevisionId) => {
      createCalls += 1;
      expect(agentRevisionId).toBe('aura-revision-12');
      return fakeApi().createConversation(message, modelId, 'test');
    });
    const draftStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    draftStore.updateDraft('Use the seeded default');
    expect(draftStore.send()).toBe(false);
    expect(draftStore.notice()).toContain('preparing');
    expect(createCalls).toBe(0);
    hydrateDefaultAgent(draftStore);
    expect(draftStore.send()).toBe(true);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(createCalls).toBe(1);
  });
  it('pins the current built-in agent revision when the shell hydrates a new draft', async () => {
    const draftStore = new ConversationStore(fakeApi());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const currentAura = { profileId: 'aura-profile', revisionId: 'aura-revision-12', revision: 12, displayName: 'Aura', status: 'active' as const };
    draftStore.setDefaultDraftAgent(currentAura);
    expect(draftStore.selected().agent).toEqual(currentAura);

    const explicit = { profileId: 'research-profile', revisionId: 'research-revision-2', revision: 2, displayName: 'Researcher', status: 'active' as const };
    draftStore.requestAgent(explicit);
    draftStore.setDefaultDraftAgent({ ...currentAura, revisionId: 'aura-revision-13', revision: 13 });
    expect(draftStore.selected().agent).toEqual(explicit);
  });
  it('keeps a draft unsendable while the authoritative default agent is pending or failed', async () => {
    const draftStore = new ConversationStore(fakeApi());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    draftStore.updateDraft('Wait for the current Aura revision');
    draftStore.requireDefaultDraftAgent();
    expect(draftStore.defaultDraftAgentResolution()).toBe('pending');
    expect(draftStore.send()).toBe(false);
    draftStore.failDefaultDraftAgent('Agent inventory failed.');
    expect(draftStore.defaultDraftAgentResolution()).toBe('failed');
    expect(draftStore.defaultDraftAgentError()).toBe('Agent inventory failed.');
    expect(draftStore.send()).toBe(false);
    draftStore.setDefaultDraftAgent({ profileId: 'aura-profile', revisionId: 'aura-revision-12', revision: 12, displayName: 'Renamed built-in', status: 'active' });
    expect(draftStore.defaultDraftAgentResolution()).toBe('resolved');
  });
  it('does not keep a draft setup error visible after navigating to a persisted conversation', async () => {
    const draftStore = new ConversationStore(fakeApi());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    draftStore.requireDefaultDraftAgent();
    draftStore.failDefaultDraftAgent('Agent inventory failed.');
    expect(draftStore.selectedDefaultDraftAgentError()).toBe('Agent inventory failed.');
    draftStore.conversations.update((items) => [...items, { ...items[0], id: 'persisted-after-error', title: 'Loaded conversation', agent: hydratedDefaultAgent }]);
    draftStore.select('persisted-after-error');
    expect(draftStore.selectedDefaultDraftAgentError()).toBeNull();
  });
  it('resets agent hydration when creating a new draft after a resolved draft', async () => {
    const draftStore = new ConversationStore(fakeApi());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(draftStore);
    draftStore.updateDraft('Persist the resolved draft');
    expect(draftStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    draftStore.create();
    expect(draftStore.selected().id).toMatch(/^draft-/);
    expect(draftStore.selected().agent).toBeNull();
    expect(draftStore.defaultDraftAgentResolution()).toBe('pending');
    draftStore.updateDraft('Do not send before hydration');
    expect(draftStore.send()).toBe(false);
  });
  it('sends an explicitly selected UUID agent revision for a draft', async () => {
    let selectedAgentRevision: string | undefined;
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, async (message, modelId, _idempotencyKey, agentRevisionId) => {
      selectedAgentRevision = agentRevisionId;
      return fakeApi().createConversation(message, modelId, 'test');
    });
    const draftStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    draftStore.requestAgent({ profileId: '4d8b3df7-7ea0-4b31-95c7-4de2dcb5c80a', revisionId: '89a7ab75-124f-4f33-b0ea-85bcfb04d201', revision: 2, displayName: 'Researcher', status: 'active' });
    await draftStore.confirmAgentSwitch();
    draftStore.updateDraft('Use this explicit revision');
    draftStore.send();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(selectedAgentRevision).toBe('89a7ab75-124f-4f33-b0ea-85bcfb04d201');
  });
  it('sends an explicitly selected persona revision for a draft', async () => {
    let selectedPersonaRevision: string | undefined;
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, async (message, modelId, _idempotencyKey, _agentRevisionId, personaRevisionId) => {
      selectedPersonaRevision = personaRevisionId;
      return fakeApi().createConversation(message, modelId, 'test');
    });
    const draftStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(draftStore);
    draftStore.requestPersona({ profileId: 'persona-profile', revisionId: 'persona-revision-2', revision: 2, displayName: 'Researcher', status: 'active', newerRevisionAvailable: false });
    draftStore.updateDraft('Use this persona');
    draftStore.send();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(selectedPersonaRevision).toBe('persona-revision-2');
  });
  it('applies draft agent and persona changes immediately without confirmation', async () => {
    const draftStore = new ConversationStore(fakeApi());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    draftStore.requestAgent({ profileId: 'agent-profile', revisionId: 'agent-revision-2', revision: 2, displayName: 'Researcher', status: 'active' });
    draftStore.requestPersona({ profileId: 'persona-profile', revisionId: 'persona-revision-2', revision: 2, displayName: 'Researcher', status: 'active', newerRevisionAvailable: false });
    expect(draftStore.pendingAgent()).toBeNull();
    expect(draftStore.pendingPersona()).toBeNull();
    expect(draftStore.selectedAgent().revisionId).toBe('agent-revision-2');
    expect(draftStore.selectedPersona()?.revisionId).toBe('persona-revision-2');
    draftStore.requestUseAgentDefaultPersona();
    expect(draftStore.selected().personaOverride).toBe(false);
  });
  it('stages agent and persona together and submits one atomic configuration update', async () => {
    const now = new Date().toISOString();
    const currentAgent = { profileId: 'agent-profile', revisionId: 'agent-revision-1', revision: 1, displayName: 'Aura', status: 'active' as const };
    const nextAgent = { ...currentAgent, revisionId: 'agent-revision-2', revision: 2, displayName: 'Researcher' };
    const currentPersona = { profileId: 'persona-profile', revisionId: 'persona-revision-1', revision: 1, displayName: 'Neutral', status: 'active' as const, newerRevisionAvailable: false };
    const nextPersona = { ...currentPersona, revisionId: 'persona-revision-2', revision: 2, displayName: 'Focused' };
    const detail = { ...summary('combined-configuration'), agent: currentAgent, persona: currentPersona, personaOverride: false, agentAssignments: [], personaAssignments: [], messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    let updateCalls = 0;
    let updateArgs: unknown[] = [];
    api.updateConversation = async (...args) => { updateCalls += 1; updateArgs = args; return { ...detail, agent: nextAgent, persona: nextPersona, personaOverride: true, version: 2, updatedAt: now }; };
    const combinedStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    combinedStore.stageConfiguration(nextAgent, nextPersona, false);
    expect(combinedStore.pendingConfiguration()?.agentChanged).toBe(true);
    expect(combinedStore.pendingConfiguration()?.personaChanged).toBe(true);
    await combinedStore.confirmConfigurationChange();
    expect(updateCalls).toBe(1);
    expect(updateArgs[4]).toBe(nextAgent.revisionId);
    expect(updateArgs[6]).toBe(nextPersona.revisionId);
    expect(updateArgs[5]).toBe(true);
  });
  it('cancels configuration staged for conversation A when selecting conversation B', async () => {
    const first = { ...summary('conversation-a'), agent: { profileId: 'agent-a', revisionId: 'agent-a-r1', revision: 1, displayName: 'Aura', status: 'active' as const }, messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('conversation-b'), agent: { profileId: 'agent-b', revisionId: 'agent-b-r1', revision: 1, displayName: 'Researcher', status: 'active' as const }, messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const firstAgent = first.agent;
    if (!firstAgent) throw new Error('Expected an agent.');
    const api = fakeApi(async () => ({ items: [first, second], nextCursor: null }), [first, second]);
    let updateCalls = 0;
    api.updateConversation = async (...args) => { updateCalls += 1; return args as never; };
    const selectionStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    selectionStore.stageConfiguration({ ...firstAgent, revisionId: 'agent-a-r2', revision: 2, displayName: 'Aura Updated' }, null, true);
    expect(selectionStore.pendingConfiguration()?.conversationId).toBe('conversation-a');
    selectionStore.select('conversation-b');
    await selectionStore.confirmConfigurationChange();
    expect(selectionStore.pendingConfiguration()).toBeNull();
    expect(updateCalls).toBe(0);
    expect(selectionStore.notice()).toBeNull();
  });
  it('rejects a pending configuration after the origin conversation version changes', async () => {
    const detail = { ...summary('versioned-configuration'), agent: { profileId: 'agent-profile', revisionId: 'agent-revision-1', revision: 1, displayName: 'Aura', status: 'active' as const }, messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const detailAgent = detail.agent;
    if (!detailAgent) throw new Error('Expected an agent.');
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    let updateCalls = 0;
    api.updateConversation = async (...args) => { updateCalls += 1; return args as never; };
    const versionStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    versionStore.stageConfiguration({ ...detailAgent, revisionId: 'agent-revision-2', revision: 2, displayName: 'Researcher' }, null, true);
    versionStore.conversations.update((items) => items.map((item) => item.id === detail.id ? { ...item, version: item.version + 1 } : item));
    await versionStore.confirmConfigurationChange();
    expect(versionStore.pendingConfiguration()).toBeNull();
    expect(updateCalls).toBe(0);
    expect(versionStore.notice()).toContain('changed while the configuration was waiting');
  });
  it('guards configuration and model changes while a run is active', async () => {
    const detail = persistedRecoveryDetail('failed');
    const running = { ...detail.recentRuns[0], status: 'running' as const, finishedAt: null };
    const activeDetail = { ...detail, currentRun: running, recentRuns: [running] } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [activeDetail], nextCursor: null }), [activeDetail]);
    let updateCalls = 0;
    api.updateConversation = async (...args) => { updateCalls += 1; return args as never; };
    const activeStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    activeStore.stageConfiguration(null, null, false);
    await activeStore.selectModel(preferredModel.id);
    expect(activeStore.pendingConfiguration()).toBeNull();
    expect(updateCalls).toBe(0);
    expect(activeStore.notice()).toContain('active run');
  });
  it('confirms a persisted persona override with transcript sharing', async () => {
    const now = new Date().toISOString();
    const persona = { profileId: 'persona-profile', revisionId: 'persona-revision-1', revision: 1, displayName: 'Neutral', status: 'active' as const, newerRevisionAvailable: false };
    const detail = { ...summary('persona-conversation'), persona, personaOverride: false, personaAssignments: [], messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    let updateArgs: unknown[] = [];
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    api.updateConversation = async (...args) => { updateArgs = args; return { ...detail, persona, personaOverride: true, updatedAt: now }; };
    const personaStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    personaStore.requestPersona({ ...persona, revisionId: 'persona-revision-2', revision: 2, displayName: 'Researcher' });
    await personaStore.confirmPersonaChange();
    expect(updateArgs[5]).toBe(true);
    expect(updateArgs[6]).toBe('persona-revision-2');
    expect(personaStore.selected().personaOverride).toBe(true);
  });
  it.each(['failed', 'interrupted'] as const)('preserves %s retry recovery when applying a persona override', async (status) => {
    const detail = { ...persistedRecoveryDetail(status), persona: { profileId: 'persona-profile', revisionId: 'persona-revision-1', revision: 1, displayName: 'Neutral', status: 'active' as const, newerRevisionAvailable: false }, personaOverride: false, personaAssignments: [] } as ConversationDetail;
    const originalRun = detail.recentRuns[0];
    if (!originalRun) throw new Error('Expected a retryable run.');
    const originalPersona = detail.persona;
    if (!originalPersona) throw new Error('Expected a persona.');
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    let retriedRunId = '';
    api.updateConversation = async () => ({ ...detail, currentRun: null, personaOverride: true, persona: { ...originalPersona, revisionId: 'persona-revision-2', revision: 2, displayName: 'Researcher' } });
    api.retryRun = async (runId) => { retriedRunId = runId; return { conversation: detail, userMessage: detail.messages[0] ?? { id: 'message', conversationId: detail.id, role: 'user' as const, content: 'retry', state: 'complete' as const, runId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, run: originalRun }; };
    const recoveryStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    recoveryStore.requestPersona({ profileId: 'persona-profile', revisionId: 'persona-revision-2', revision: 2, displayName: 'Researcher', status: 'active', newerRevisionAvailable: false });
    await recoveryStore.confirmPersonaChange();

    expect(recoveryStore.selected().retryableRun?.id).toBe(originalRun.id);
    expect(recoveryStore.selected().runs.map((run) => run.id)).toContain(originalRun.id);
    recoveryStore.retry();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(retriedRunId).toBe(originalRun.id);
  });
  it.each(['failed', 'interrupted'] as const)('preserves %s retry recovery when resetting to the agent default persona', async (status) => {
    const detail = { ...persistedRecoveryDetail(status), persona: { profileId: 'persona-profile', revisionId: 'persona-revision-2', revision: 2, displayName: 'Researcher', status: 'active' as const, newerRevisionAvailable: false }, personaOverride: true, personaAssignments: [] } as ConversationDetail;
    const originalRun = detail.recentRuns[0];
    if (!originalRun) throw new Error('Expected a retryable run.');
    const originalPersona = detail.persona;
    if (!originalPersona) throw new Error('Expected a persona.');
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail]);
    let retriedRunId = '';
    api.updateConversation = async () => ({ ...detail, currentRun: null, personaOverride: false, persona: { ...originalPersona, revisionId: 'persona-revision-1', revision: 1, displayName: 'Neutral' } });
    api.retryRun = async (runId) => { retriedRunId = runId; return { conversation: detail, userMessage: detail.messages[0] ?? { id: 'message', conversationId: detail.id, role: 'user' as const, content: 'retry', state: 'complete' as const, runId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, run: originalRun }; };
    const recoveryStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    recoveryStore.requestUseAgentDefaultPersona();
    await recoveryStore.confirmPersonaChange();

    expect(recoveryStore.selected().retryableRun?.id).toBe(originalRun.id);
    recoveryStore.retry();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(retriedRunId).toBe(originalRun.id);
  });
  it('uses assignment boundaries and run provenance for historical metadata', async () => {
    const now = new Date().toISOString();
    const aura = { profileId: 'aura-profile', revisionId: 'aura-revision-1', revision: 1, displayName: 'Aura', status: 'active' as const, newerRevisionAvailable: false };
    const researcher = { profileId: 'research-profile', revisionId: 'research-revision-1', revision: 1, displayName: 'Researcher', status: 'active' as const, newerRevisionAvailable: false };
    const run: Run = { id: 'history-run', conversationId: 'history', userMessageId: 'message-one', assistantMessageId: 'message-two', status: 'completed', agentRevisionId: researcher.revisionId, modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
    const detail = { ...summary('history'), agent: researcher, agentAssignments: [{ id: 'assignment-initial', agent: aura, reason: 'initial' as const, effectiveAfterMessageId: null, createdAt: now }, { id: 'assignment-switch', agent: researcher, reason: 'manual_switch' as const, effectiveAfterMessageId: 'message-one', createdAt: now }], messages: [{ id: 'message-one', conversationId: 'history', role: 'user' as const, content: 'Question', state: 'complete' as const, runId: null, createdAt: now, updatedAt: now }, { id: 'message-two', conversationId: 'history', role: 'assistant' as const, content: 'Answer', state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null } as ConversationDetail;
    const historyStore = new ConversationStore(fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run]));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(historyStore.agentForTurn(historyStore.selected().turns[0]).displayName).toBe('Aura');
    expect(historyStore.agentForTurn(historyStore.selected().turns[1]).displayName).toBe('Researcher');
    expect(historyStore.transitionMarkerFor('message-one')).toContain('Aura r1 to Researcher r1');
    expect(historyStore.transitionMarkerFor('message-two')).toBeNull();
  });
  it('reuses the transient draft without stopping its background run', () => { store.updateDraft('Keep this running'); store.send(); const draftId = store.selectedId(); store.create(); expect(store.selectedId()).toBe(draftId); expect(store.selected().turns[0].text).toBe('Keep this running'); });
  it('preserves user work and sends an idempotent cancellation command', async () => { store.updateDraft('Keep this visible'); store.send(); await new Promise<void>((resolve) => queueMicrotask(resolve)); store.stop(); await new Promise<void>((resolve) => queueMicrotask(resolve)); expect(store.selected().turns[0].text).toBe('Keep this visible'); expect(store.runState()).toBe('interrupted'); expect(store.notice()).toContain('stopped'); });
  it('consumes the complete accepted response when retrying a run', async () => { store.updateDraft('Retry this safely'); store.send(); await new Promise<void>((resolve) => queueMicrotask(resolve)); store.stop(); await new Promise<void>((resolve) => queueMicrotask(resolve)); store.retry(); await new Promise<void>((resolve) => queueMicrotask(resolve)); expect(store.selected().currentRun?.status).toBe('running'); expect(store.selected().currentRun?.agentRevisionId).toBe('agent-rev-1'); expect(store.selected().currentRun?.modelPolicyRevisionId).toBe('policy-1'); expect(store.selected().currentRun?.provider).toBe('ollama'); });
  it('keeps a retried conversation in place through acceptance and completion', async () => {
    const now = new Date().toISOString();
    const first = { ...summary('first-retry'), title: 'First conversation', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const failed: Run = { id: 'run-second-retry-failed', conversationId: 'second-retry', userMessageId: 'user-second-retry', assistantMessageId: null, status: 'failed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: { code: 'MODEL_FAILED', message: 'The model failed.', retryable: true, traceId: 'trace' } };
    const originalUser = { id: failed.userMessageId, conversationId: failed.conversationId, role: 'user' as const, content: 'Retry this conversation', state: 'complete' as const, runId: failed.id, createdAt: now, updatedAt: now };
    let second = { ...summary('second-retry'), title: 'Second conversation', currentRun: null, messages: [originalUser], recentRuns: [failed] } as ConversationDetail;
    let emitCompletion: (() => void) | undefined;
    const api = fakeApi(
      async () => ({ items: [first, second], nextCursor: null }),
      [first, second],
      [failed],
      (runId, _lastEventId, onEvent) => {
        emitCompletion = () => onEvent({ schemaVersion: 1, eventId: 'second-retry-complete', sequence: 1, eventType: 'run.status', runId, conversationId: second.id, occurredAt: now, data: { status: 'completed', startedAt: now, finishedAt: now } } as RunEvent, 'second-retry-complete');
        return { close: () => undefined };
      },
      async (id) => id === second.id ? second : first,
    );
    const retriedRun: Run = { id: 'run-second-retry-accepted', conversationId: second.id, userMessageId: 'user-second-retry', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: failed.id, createdAt: now, startedAt: now, finishedAt: null, error: null };
    api.retryRun = async (runId) => {
      expect(runId).toBe(failed.id);
      second = { ...second, currentRun: retriedRun, recentRuns: [failed, retriedRun] };
      return { conversation: second, userMessage: originalUser, run: retriedRun };
    };
    const retryStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    retryStore.select(second.id);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    retryStore.retry();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(retryStore.conversations().map((conversation) => conversation.id)).toEqual(['first-retry', 'second-retry']);
    const completed = { ...retriedRun, status: 'completed' as const, finishedAt: now, assistantMessageId: 'assistant-second-retry' };
    second = { ...second, currentRun: null, recentRuns: [failed, completed], messages: [originalUser, { id: 'assistant-second-retry', conversationId: second.id, role: 'assistant', content: 'Completed retry', state: 'complete', runId: completed.id, createdAt: now, updatedAt: now }] } as ConversationDetail;
    emitCompletion?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(retryStore.conversations().map((conversation) => conversation.id)).toEqual(['first-retry', 'second-retry']);
  });
  it('updates model selection for future runs', async () => { await store.selectModel('qwen2.5:7b'); expect(store.selectedModelId()).toBe('qwen2.5:7b'); store.updateDraft('Choose a model'); expect(store.send()).toBe(true); });
  it('submits the selected model when a draft becomes a persisted conversation', async () => {
    let submittedModelId = '';
    const api = fakeApi(undefined, [], [], undefined, undefined, undefined, async (message, modelId) => {
      submittedModelId = modelId;
      return fakeApi().createConversation(message, modelId, 'selected-model');
    });
    const modelStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    hydrateDefaultAgent(modelStore);
    await modelStore.selectModel(model.id);
    modelStore.updateDraft('Persist this model choice');

    expect(modelStore.selectedModelId()).toBe(model.id);
    expect(modelStore.send()).toBe(true);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(submittedModelId).toBe(model.id);
  });
  it('loads older conversation pages only after an explicit request', async () => {
    const cursors: Array<string | undefined> = [];
    const totalPages = 27;
    const pagedApi = fakeApi(async (cursor) => {
      cursors.push(cursor);
      const pageNumber = cursor ? Number(cursor.replace('page-', '')) : 0;
      return { items: [summary(pageNumber === 0 ? 'newest' : `older-${pageNumber}`)], nextCursor: pageNumber + 1 < totalPages ? `page-${pageNumber + 1}` : null };
    });
    const pagedStore = new ConversationStore(pagedApi);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(cursors).toEqual([undefined]);
    expect(pagedStore.conversations()).toHaveLength(1);
    while (pagedStore.hasMoreConversations()) await pagedStore.loadMoreConversations();
    expect(cursors).toHaveLength(totalPages);
    expect(pagedStore.conversations()).toHaveLength(totalPages);
    expect(pagedStore.conversations().at(-1)?.id).toBe('older-26');
  });
  it('deduplicates repeated items when a Load more cursor is replayed', async () => {
    const cycleApi = fakeApi(async (cursor) => ({ items: [summary(cursor ? 'cycle-older' : 'cycle-newest')], nextCursor: 'cycle' }));
    const cycleStore = new ConversationStore(cycleApi);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(cycleStore.conversations().map((conversation) => conversation.id)).toEqual(['cycle-newest']);
    await cycleStore.loadMoreConversations();
    await cycleStore.loadMoreConversations();
    expect(cycleStore.conversations().map((conversation) => conversation.id)).toEqual(['cycle-newest', 'cycle-older']);
  });
  it.each(['canceled', 'failed'] as const)('retains a persisted %s run for retry after refresh', async (status) => {
    const detail = persistedRecoveryDetail(status);
    const recoveryStore = new ConversationStore(fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], detail.recentRuns));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(recoveryStore.selected().retryableRun?.id).toBe(detail.recentRuns[0].id);
    expect(recoveryStore.runState()).toBe(status === 'failed' ? 'error' : 'interrupted');
    recoveryStore.retry();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(recoveryStore.selected().currentRun?.status).toBe('running');
  });
  it('hydrates completed tool activity from the authorized replay stream after a fresh load', async () => {
    const now = new Date().toISOString();
    const run: Run = { id: 'run-completed-tools', conversationId: 'conversation-completed-tools', userMessageId: 'user-completed-tools', assistantMessageId: null, status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
    const detail: ConversationDetail = { ...summary(run.conversationId), currentRun: null, messages: [], recentRuns: [run] };
    let replayCalls = 0;
    const replayApi = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run], (id, _last, onEvent) => {
      replayCalls += 1;
      queueMicrotask(() => {
        onEvent({ schemaVersion: 1, eventId: 'tool-replay-pending', sequence: 1, eventType: 'tool.status', runId: id, conversationId: run.conversationId, occurredAt: now, data: { callId: 'replay-call', toolId: 'memory.search', toolVersion: 1, status: 'pending' } });
        onEvent({ schemaVersion: 1, eventId: 'tool-replay-completed', sequence: 2, eventType: 'tool.status', runId: id, conversationId: run.conversationId, occurredAt: now, data: { callId: 'replay-call', toolId: 'memory.search', toolVersion: 1, status: 'completed', resultCount: 1 } });
        onEvent({ schemaVersion: 1, eventId: 'tool-replay-terminal', sequence: 3, eventType: 'run.status', runId: id, conversationId: run.conversationId, occurredAt: now, data: { status: 'completed', startedAt: now, finishedAt: now } });
      });
      return { close: () => undefined };
    });
    const freshStore = new ConversationStore(replayApi);

    await vi.waitFor(() => expect(freshStore.toolActivitiesForRun(run.id)).toHaveLength(2));

    expect(replayCalls).toBe(1);
    expect(freshStore.toolActivitiesForRun(run.id).map((activity) => activity.status)).toEqual(['pending', 'completed']);
    expect(freshStore.toolActivitiesForRun(run.id)[1]?.resultCount).toBe(1);
  });
  it('deduplicates tool lifecycle events when a live stream resets its cursor', async () => {
    vi.useFakeTimers();
    const now = new Date().toISOString();
    const run: Run = { id: 'run-tool-cursor-reset', conversationId: 'conversation-tool-cursor-reset', userMessageId: 'user-tool-cursor-reset', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const detail: ConversationDetail = { ...summary(run.conversationId), currentRun: run, messages: [], recentRuns: [run] };
    let streamAttempts = 0;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run], (id, _last, onEvent, onError) => {
      streamAttempts += 1;
      queueMicrotask(() => {
        onEvent({ schemaVersion: 1, eventId: 'tool-cursor-pending', sequence: 1, eventType: 'tool.status', runId: id, conversationId: run.conversationId, occurredAt: now, data: { callId: 'cursor-call', toolId: 'memory.search', toolVersion: 1, status: 'pending' } }, 'tool-cursor-1');
        if (streamAttempts === 1) onError({ message: 'The event cursor has expired.', status: 410, retryable: true });
        else {
          onEvent({ schemaVersion: 1, eventId: 'tool-cursor-executing', sequence: 2, eventType: 'tool.status', runId: id, conversationId: run.conversationId, occurredAt: now, data: { callId: 'cursor-call', toolId: 'memory.search', toolVersion: 1, status: 'executing' } }, 'tool-cursor-2');
        }
      });
      return { close: () => undefined };
    });
    const cursorStore = new ConversationStore(api);
    await vi.runAllTicks();
    await vi.advanceTimersByTimeAsync(500);
    await vi.runAllTicks();

    expect(streamAttempts).toBe(2);
    expect(cursorStore.toolActivitiesForRun(run.id).map((activity) => activity.status)).toEqual(['pending', 'executing']);
    vi.useRealTimers();
  });
  it('reconciles and resumes an active run after a multi-second API and stream outage', async () => {
    vi.useFakeTimers();
    const now = new Date().toISOString();
    const run: Run = { id: 'run-reconnect', conversationId: 'conversation-reconnect', userMessageId: 'user-reconnect', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const detail: ConversationDetail = { ...summary(run.conversationId), currentRun: run, messages: [], recentRuns: [run] };
    let streamAttempts = 0;
    let detailReads = 0;
    const api = fakeApi(async () => ({ items: [{ ...summary(run.conversationId), currentRun: null }], nextCursor: null }), [detail], [run], (id, _last, onEvent, onError) => {
      streamAttempts += 1;
      queueMicrotask(() => {
        if (streamAttempts < 4) onError({ message: 'Aura is temporarily offline.', retryable: true });
        else onEvent({ schemaVersion: 1, eventId: `event-${streamAttempts}`, sequence: 1, eventType: 'assistant.delta', runId: id, conversationId: run.conversationId, occurredAt: now, data: { messageId: 'assistant-reconnect', offset: 0, text: 'recovered' } }, `cursor-${streamAttempts}`);
      });
      return { close: () => undefined };
    }, async () => {
      detailReads += 1;
      if (detailReads === 2) throw new Error('Aura API restarting');
      return detail;
    });
    const reconnectStore = new ConversationStore(api);
    await vi.runAllTicks();
    await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(4000);
    await vi.runAllTicks();

    expect(streamAttempts).toBe(4);
    expect(detailReads).toBe(5);
    expect(reconnectStore.selected().currentRun?.status).toBe('running');
    expect(reconnectStore.selected().turns.some((turn) => turn.text === 'recovered')).toBe(true);
    expect(reconnectStore.runState()).toBe('working');
    vi.useRealTimers();
  });
  it('clears an expired SSE cursor and recovers from a fresh snapshot', async () => {
    vi.useFakeTimers();
    const now = new Date().toISOString();
    const run: Run = { id: 'run-expired-cursor', conversationId: 'conversation-expired-cursor', userMessageId: 'user-expired-cursor', assistantMessageId: null, status: 'running', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
    const detail: ConversationDetail = { ...summary(run.conversationId), currentRun: run, messages: [], recentRuns: [run] };
    const cursors: Array<string | undefined> = [];
    const api = fakeApi(async () => ({ items: [{ ...summary(run.conversationId), currentRun: null }], nextCursor: null }), [detail], [run], (id, last, onEvent, onError) => {
      cursors.push(last);
      queueMicrotask(() => {
        if (cursors.length === 1) {
          onEvent({ schemaVersion: 1, eventId: 'old-event', sequence: 1, eventType: 'assistant.delta', runId: id, conversationId: run.conversationId, occurredAt: now, data: { messageId: 'assistant-expired', offset: 0, text: 'partial' } }, 'expired-cursor');
          onError({ message: 'The event cursor has expired.', status: 410, retryable: true });
        } else {
          onEvent({ schemaVersion: 1, eventId: 'fresh-event', sequence: 1, eventType: 'run.snapshot', runId: id, conversationId: run.conversationId, occurredAt: now, data: { run, assistantMessage: null } }, 'fresh-cursor');
        }
      });
      return { close: () => undefined };
    });
    const recoveryStore = new ConversationStore(api);
    await vi.runAllTicks();
    await vi.advanceTimersByTimeAsync(500);
    await vi.runAllTicks();

    expect(cursors).toEqual([undefined, undefined]);
    expect(recoveryStore.selected().currentRun?.id).toBe(run.id);
    expect(recoveryStore.runState()).toBe('working');
    vi.useRealTimers();
  });
  it('keeps library pagination explicit and preserves selection and drafts while loading more', async () => {
    const first = { ...summary('library-first'), title: 'First library item', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('library-second'), title: 'Second library item', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const third = { ...summary('library-third'), title: 'Third library item', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const cursors: Array<string | undefined> = [];
    const api = fakeApi(async (cursor) => {
      cursors.push(cursor);
      return cursor ? { items: [third], nextCursor: null } : { items: [first, second], nextCursor: 'library-cursor' };
    }, [first, second, third]);
    const libraryStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    libraryStore.select(second.id);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    libraryStore.updateDraft('Keep this draft while loading another page');

    expect(cursors).toEqual([undefined]);
    expect(libraryStore.hasMoreConversations()).toBe(true);
    await libraryStore.loadMoreConversations();

    expect(cursors).toEqual([undefined, 'library-cursor']);
    expect(libraryStore.conversations().map((item) => item.id)).toEqual([first.id, second.id, third.id]);
    expect(libraryStore.selectedId()).toBe(second.id);
    expect(libraryStore.draft()).toBe('Keep this draft while loading another page');
    expect(libraryStore.hasMoreConversations()).toBe(false);
  });
  it('debounces and normalizes session-only library filters without changing selection', async () => {
    const item = { ...summary('filter-item'), title: 'Filter item', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const filters: Array<Record<string, unknown> | undefined> = [];
    const api = fakeApi(async (_cursor, requestedFilters) => {
      filters.push(requestedFilters as Record<string, unknown> | undefined);
      return { items: [item], nextCursor: null };
    }, [item]);
    const filterStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    filterStore.updateDraft('A draft must survive filter refresh');
    filterStore.setLibraryFilters({ q: '  title fragment  ', archiveState: 'archived', activityFrom: '2026-10-01T00:00:00Z' });

    expect(filters).toHaveLength(1);
    await new Promise<void>((resolve) => setTimeout(resolve, 275));

    expect(filters).toHaveLength(2);
    expect(filters[1]).toEqual({ q: 'title fragment', archiveState: 'archived', activityFrom: '2026-10-01T00:00:00Z' });
    expect(filterStore.libraryFilters()).toEqual(filters[1]);
    expect(filterStore.selectedId()).toBe(item.id);
    expect(filterStore.draft()).toBe('A draft must survive filter refresh');
  });
  it('retains a selected conversation when a new filter excludes it from the library page', async () => {
    const first = { ...summary('filter-first'), title: 'First result', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('filter-second'), title: 'Second result', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async (_cursor, requestedFilters) => {
      const q = requestedFilters?.q?.toLocaleLowerCase() ?? '';
      return { items: [first, second].filter((item) => item.title.toLocaleLowerCase().includes(q)), nextCursor: null };
    }, [first, second]);
    const filterStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    filterStore.select(second.id);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    filterStore.updateDraft('Keep selected draft visible while filtered');
    filterStore.setLibraryFilters({ q: 'first' });
    await new Promise<void>((resolve) => setTimeout(resolve, 275));

    expect(filterStore.selectedId()).toBe(second.id);
    expect(filterStore.draft()).toBe('Keep selected draft visible while filtered');
  });
  it('keeps rejected archive and rename mutations non-destructive to the current draft', async () => {
    const item = { ...summary('rejected-metadata'), title: 'Original title', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [item], nextCursor: null }), [item]);
    api.updateConversationMetadata = async () => { throw { status: 409, message: 'The conversation changed while you were editing.', retryable: false }; };
    const mutationStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    mutationStore.updateDraft('Draft remains after rejected metadata');

    await expect(mutationStore.renameConversation(item.id, 'Rejected title')).resolves.toBe(false);
    expect(mutationStore.selectedId()).toBe(item.id);
    expect(mutationStore.draft()).toBe('Draft remains after rejected metadata');
    expect(mutationStore.selected().title).toBe('Original title');
    expect(mutationStore.notice()).toContain('changed');
  });
  it('makes archived conversations read-only and restores them without losing selection', async () => {
    const archived = { ...summary('archived-library-item'), title: 'Archived item', archivedAt: '2026-10-05T12:00:00Z', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [archived], nextCursor: null }), [archived]);
    let metadataCalls = 0;
    api.updateConversationMetadata = async (id, metadata) => { metadataCalls += 1; return { ...summary(id), title: archived.title, archivedAt: metadata.archived === false ? null : archived.archivedAt, version: archived.version + 1 }; };
    const archivedStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    archivedStore.updateDraft('Draft on archived conversation');

    expect(archivedStore.selected().archivedAt).toBeTruthy();
    expect(archivedStore.send()).toBe(false);
    expect(archivedStore.draft()).toBe('Draft on archived conversation');
    await expect(archivedStore.renameConversation(archived.id, 'Should not rename')).resolves.toBe(false);
    expect(metadataCalls).toBe(0);
    expect(archivedStore.selected().title).toBe('Archived item');
    await expect(archivedStore.restoreConversation(archived.id)).resolves.toBe(true);
    expect(metadataCalls).toBe(1);
    expect(archivedStore.selected().archivedAt).toBeNull();
    expect(archivedStore.selectedId()).toBe(archived.id);
    expect(archivedStore.draft()).toBe('Draft on archived conversation');
  });
  it('ignores stale filter responses after a newer filter request starts', async () => {
    const initial = { ...summary('initial-filter-item'), title: 'Initial', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const latest = { ...summary('latest-filter-item'), title: 'Latest', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    let requestCount = 0;
    let resolveStale: ((page: { items: ReadonlyArray<ConversationSummary>; nextCursor: string | null }) => void) | undefined;
    const stalePage = new Promise<{ items: ReadonlyArray<ConversationSummary>; nextCursor: string | null }>((resolve) => { resolveStale = resolve; });
    const api = fakeApi(async (_cursor, filters) => {
      requestCount += 1;
      if (requestCount === 2) return stalePage;
      return { items: filters?.q === 'latest' ? [latest] : [initial], nextCursor: null };
    }, [initial]);
    const filterStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    filterStore.setLibraryFilters({ q: 'stale' });
    await new Promise<void>((resolve) => setTimeout(resolve, 275));
    filterStore.setLibraryFilters({ q: 'latest' });
    await new Promise<void>((resolve) => setTimeout(resolve, 275));
    expect(filterStore.conversations().some((item) => item.id === latest.id)).toBe(true);
    resolveStale?.({ items: [{ ...summary('stale-filter-item'), title: 'Stale', currentRun: null }], nextCursor: null });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(filterStore.conversations().some((item) => item.id === 'stale-filter-item')).toBe(false);
  });
  it('reconciles archive visibility while preserving an intentionally selected conversation', async () => {
    const first = { ...summary('archive-first'), title: 'First', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const second = { ...summary('archive-second'), title: 'Second', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [first, second], nextCursor: 'cursor' }), [first, second]);
    api.updateConversationMetadata = async (id, metadata) => ({ ...summary(id), title: id === first.id ? first.title : second.title, archivedAt: metadata.archived ? '2026-10-06T12:00:00Z' : null, version: 2 });
    const archiveStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(archiveStore.selectedId()).toBe(first.id);
    await expect(archiveStore.archiveConversation(second.id)).resolves.toBe(true);
    expect(archiveStore.conversations().map((item) => item.id)).toEqual([first.id]);
    await expect(archiveStore.archiveConversation(first.id)).resolves.toBe(true);
    expect(archiveStore.conversations().map((item) => item.id)).toEqual([first.id]);
  });

  it('removes a restored nonselected row from the Archived view', async () => {
    const archived = { ...summary('restore-archived'), title: 'Archived', archivedAt: '2026-10-06T12:00:00Z', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const other = { ...summary('restore-other'), title: 'Other', archivedAt: '2026-10-06T11:00:00Z', messages: [], recentRuns: [], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [archived, other], nextCursor: null }), [archived, other]);
    api.updateConversationMetadata = async (id, metadata) => ({ ...summary(id), title: id === archived.id ? archived.title : other.title, archivedAt: metadata.archived === false ? null : '2026-10-06T12:00:00Z', version: 2 });
    const restoreStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    restoreStore.setLibraryFilters({ archiveState: 'archived' });
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    restoreStore.select(other.id);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(restoreStore.conversations().map((item) => [item.id, item.archivedAt])).toEqual([[archived.id, archived.archivedAt], [other.id, other.archivedAt]]);
    await expect(restoreStore.restoreConversation(archived.id)).resolves.toBe(true);
    expect(restoreStore.conversations().map((item) => item.id)).toEqual([other.id]);
  });
  it('authoritatively replaces queued memory activity after reconnect reconciliation', async () => {
    const now = new Date().toISOString();
    const assistantMessageId = 'assistant-memory-reconcile';
    const run: Run = { id: 'run-memory-reconcile', conversationId: 'memory-reconcile', userMessageId: 'user-memory-reconcile', assistantMessageId, status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
    const detail = { ...summary(run.conversationId), messages: [{ id: assistantMessageId, conversationId: run.conversationId, role: 'assistant' as const, content: 'Answer', state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null } as ConversationDetail;
    const queued: MemoryActivity = { id: 'memory-activity-1', action: 'queued_for_review', status: 'queued', scope: { type: 'user' }, candidateId: 'candidate-1', memoryId: null, memoryRevisionId: null, policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'pending', occurredAt: now };
    const authoritative: MemoryActivity = { ...queued, action: 'created', status: 'completed', memoryId: 'memory-1', memoryRevisionId: 'revision-1', reconciliationStatus: 'authoritative' };
    const candidateActivity: MemoryActivity = { ...queued, id: 'memory-activity-candidate', memoryId: null, candidateId: 'candidate-2', reconciliationStatus: 'authoritative' };
    let snapshot: RunMemoryActivitySnapshot = { runId: run.id, processingStatus: 'queued', items: [queued], lastEventId: 'activity-1', reconciledAt: now };
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run]);
    const assistantId = detail.messages[0]?.id;
    if (!assistantId) throw new Error('Expected an assistant message.');
    api.getRunMemoryActivity = async () => snapshot;
    const memoryReads: string[] = [];
    const candidateReads: string[] = [];
    api.getMemoryDetail = async (id) => { memoryReads.push(id); return { id, provenance: [{ type: 'run' }] } as never; };
    api.getMemoryCandidateDetail = async (id) => { candidateReads.push(id); return { id, runId: run.id, groundedMessageIds: ['message-1'] } as never; };
    const reconcileStore = new ConversationStore(api);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(reconcileStore.selected().turns[0]?.memoryActivities?.[0]?.status).toBe('queued');
    snapshot = { ...snapshot, processingStatus: 'settled', items: [authoritative], lastEventId: 'activity-2' };
    await reconcileStore.retryMemoryActivity(run.id);
    expect(reconcileStore.selected().turns[0]?.memoryActivities).toEqual([authoritative]);
    expect(reconcileStore.memoryActivityNotice()).toBeNull();
    await reconcileStore.loadMemoryPopup(assistantId);
    expect(memoryReads).toEqual(['memory-1']);
    expect(reconcileStore.memoryPopupRecord(authoritative.id)?.kind).toBe('memory');
    snapshot = { ...snapshot, items: [candidateActivity] };
    await reconcileStore.retryMemoryActivity(run.id);
    await reconcileStore.loadMemoryPopup(assistantId);
    expect(candidateReads).toEqual(['candidate-2']);
    expect(reconcileStore.memoryPopupRecord(candidateActivity.id)?.kind).toBe('candidate');
    const processingActivity: MemoryActivity = { ...queued, id: 'memory-activity-processing', candidateId: null, memoryId: null };
    snapshot = { ...snapshot, items: [processingActivity] };
    await reconcileStore.retryMemoryActivity(run.id);
    await reconcileStore.loadMemoryPopup(assistantId);
    expect(candidateReads).toEqual(['candidate-2']);
    expect(reconcileStore.memoryPopupError(processingActivity.id)).toBeNull();
    snapshot = { ...snapshot, items: [candidateActivity] };
    await reconcileStore.retryMemoryActivity(run.id);
    api.getMemoryCandidateDetail = async () => { throw new Error('private candidate evidence'); };
    await reconcileStore.loadMemoryPopup(assistantId);
    expect(reconcileStore.memoryPopupError(candidateActivity.id)).toBe('Record details are temporarily unavailable.');
    const applyEvent = (reconcileStore as unknown as { applyEvent: (event: RunEvent) => void }).applyEvent.bind(reconcileStore);
    applyEvent({ schemaVersion: 1, eventId: 'event-memory-candidate-settled', sequence: 2, eventType: 'memory.activity', runId: run.id, conversationId: run.conversationId, occurredAt: now, data: { ...candidateActivity, status: 'completed', reconciliationStatus: 'authoritative' } } as RunEvent);
    expect(reconcileStore.memoryPopupError(candidateActivity.id)).toBeNull();
    api.getRunMemoryActivity = async () => { throw new Error('temporarily unavailable'); };
    await reconcileStore.retryMemoryActivity(run.id);
    expect(reconcileStore.memoryActivityNotice()).toContain('transcript is preserved');
  });

  it('treats a missing memory activity projection as settled with no activity', async () => {
    const now = new Date().toISOString();
    const assistantMessageId = 'assistant-memory-none';
    const run: Run = { id: 'run-memory-none', conversationId: 'memory-none', userMessageId: 'user-memory-none', assistantMessageId, status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
    const detail = { ...summary(run.conversationId), messages: [{ id: assistantMessageId, conversationId: run.conversationId, role: 'assistant' as const, content: 'Answer', state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null } as ConversationDetail;
    const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run]);
    api.getRunMemoryActivity = async () => { throw { status: 404, message: 'run memory activity not found', retryable: false }; };
    const noActivityStore = new ConversationStore(api);

    await vi.waitFor(() => expect(noActivityStore.loading()).toBe(false));
    expect(noActivityStore.selected().turns[0]?.text).toBe('Answer');
    expect(noActivityStore.memoryActivityNotice()).toBeNull();

    api.getRunMemoryActivity = async () => { throw { status: 503, message: 'memory projection unavailable', retryable: true }; };
    await noActivityStore.retryMemoryActivity(run.id);
    expect(noActivityStore.memoryActivityNotice()).toContain('transcript is preserved');

    api.getRunMemoryActivity = async () => { throw { status: 404, message: 'run memory activity not found', retryable: false }; };
    await noActivityStore.retryMemoryActivity(run.id);
    expect(noActivityStore.memoryActivityNotice()).toBeNull();
  });

  it('keeps reconciling recall-only activity until a late extraction arrives', async () => {
    vi.useFakeTimers();
    try {
      const now = new Date().toISOString();
      const assistantMessageId = 'assistant-memory-recall-late-create';
      const run: Run = { id: 'run-memory-recall-late-create', conversationId: 'memory-recall-late-create', userMessageId: 'user-memory-recall-late-create', assistantMessageId, status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
      const detail = { ...summary(run.conversationId), messages: [{ id: assistantMessageId, conversationId: run.conversationId, role: 'assistant' as const, content: 'Your remembered answer', state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null } as ConversationDetail;
      const recalled: MemoryActivity = { id: 'memory-activity-recalled', action: 'recalled', status: 'completed', scope: { type: 'user' }, candidateId: null, memoryId: 'memory-recalled', memoryRevisionId: 'revision-recalled', policyRevisionId: 'policy-1', embeddingGenerationId: 'generation-1', reconciliationStatus: 'authoritative', occurredAt: now };
      const created: MemoryActivity = { id: 'memory-activity-created-late', action: 'created', status: 'completed', scope: { type: 'user' }, candidateId: 'candidate-created-late', memoryId: 'memory-created-late', memoryRevisionId: 'revision-created-late', policyRevisionId: 'policy-1', embeddingGenerationId: 'generation-1', reconciliationStatus: 'authoritative', occurredAt: now };
      const snapshot: RunMemoryActivitySnapshot = { runId: run.id, processingStatus: 'settled', items: [recalled], lastEventId: 'memory-recall', reconciledAt: now };
      const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run]);
      api.getRunMemoryActivity = async () => snapshot;
      const store = new ConversationStore(api);
      await vi.waitFor(() => expect(store.loading()).toBe(false));

      let attempts = 0;
      api.getRunMemoryActivity = async () => {
        attempts += 1;
        return attempts === 1 ? { ...snapshot, items: [recalled] } : { ...snapshot, items: [recalled, created], lastEventId: 'memory-created' };
      };
      await store.retryMemoryActivity(run.id);
      expect(store.selected().turns[0]?.memoryActivities).toEqual([recalled]);
      expect(store.memoryActivityNotice()).toBeNull();

      const applyEvent = (store as unknown as { applyEvent: (event: RunEvent) => void }).applyEvent.bind(store);
      applyEvent({ schemaVersion: 1, eventId: 'memory-recall-event', sequence: 1, eventType: 'memory.activity', runId: run.id, conversationId: run.conversationId, occurredAt: now, data: recalled } as RunEvent);
      await vi.advanceTimersByTimeAsync(250);

      expect(attempts).toBe(2);
      expect(store.selected().turns[0]?.memoryActivities).toEqual([recalled, created]);
      expect(memoryActivityIndicators(store.selected().turns[0]?.memoryActivities ?? [])).toEqual({ recalled: true, updated: true });
      expect(store.memoryActivityNotice()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('silently exhausts reconciliation for recall-only activity', async () => {
    vi.useFakeTimers();
    try {
      const now = new Date().toISOString();
      const assistantMessageId = 'assistant-memory-recall-only';
      const run: Run = { id: 'run-memory-recall-only', conversationId: 'memory-recall-only', userMessageId: 'user-memory-recall-only', assistantMessageId, status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
      const detail = { ...summary(run.conversationId), messages: [{ id: assistantMessageId, conversationId: run.conversationId, role: 'assistant' as const, content: 'A recalled answer', state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null } as ConversationDetail;
      const recalled: MemoryActivity = { id: 'memory-activity-recall-only', action: 'recalled', status: 'completed', scope: { type: 'user' }, candidateId: null, memoryId: 'memory-recall-only', memoryRevisionId: 'revision-recall-only', policyRevisionId: 'policy-1', embeddingGenerationId: 'generation-1', reconciliationStatus: 'authoritative', occurredAt: now };
      const snapshot: RunMemoryActivitySnapshot = { runId: run.id, processingStatus: 'settled', items: [recalled], lastEventId: 'memory-recall-only', reconciledAt: now };
      const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run]);
      api.getRunMemoryActivity = async () => snapshot;
      const store = new ConversationStore(api);
      await vi.waitFor(() => expect(store.loading()).toBe(false));

      let attempts = 0;
      api.getRunMemoryActivity = async () => { attempts += 1; return snapshot; };
      await store.retryMemoryActivity(run.id);
      await vi.advanceTimersByTimeAsync(400_000);

      expect(attempts).toBe(9);
      expect(store.selected().turns[0]?.memoryActivities).toEqual([recalled]);
      expect(store.memoryActivityNotice()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('silently retries an expected missing projection with bounded backoff', async () => {
    vi.useFakeTimers();
    try {
      const now = new Date().toISOString();
      const assistantMessageId = 'assistant-memory-retry';
      const run: Run = { id: 'run-memory-retry', conversationId: 'memory-retry', userMessageId: 'user-memory-retry', assistantMessageId, status: 'completed', agentRevisionId: 'agent-rev-1', modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId: model.id, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: now, error: null };
      const detail = { ...summary(run.conversationId), messages: [{ id: assistantMessageId, conversationId: run.conversationId, role: 'assistant' as const, content: 'Answer', state: 'complete' as const, runId: run.id, createdAt: now, updatedAt: now }], recentRuns: [run], currentRun: null } as ConversationDetail;
      const terminalActivity: MemoryActivity = { id: 'memory-activity-terminal', action: 'created', status: 'completed', scope: { type: 'user' }, candidateId: 'candidate-terminal', memoryId: 'memory-terminal', memoryRevisionId: 'revision-terminal', policyRevisionId: null, embeddingGenerationId: 'generation-terminal', reconciliationStatus: 'authoritative', occurredAt: now };
      const terminalSnapshot: RunMemoryActivitySnapshot = { runId: run.id, processingStatus: 'settled', items: [terminalActivity], lastEventId: null, reconciledAt: now };
      const api = fakeApi(async () => ({ items: [detail], nextCursor: null }), [detail], [run]);
      api.getRunMemoryActivity = async () => terminalSnapshot;
      const retryStore = new ConversationStore(api);
      await vi.waitFor(() => expect(retryStore.loading()).toBe(false));

      let attempts = 0;
      const emptySettledSnapshot: RunMemoryActivitySnapshot = { runId: run.id, processingStatus: 'settled', items: [], lastEventId: null, reconciledAt: now };
      api.getRunMemoryActivity = async () => {
        attempts += 1;
        return attempts === 1 ? emptySettledSnapshot : terminalSnapshot;
      };
      await retryStore.retryMemoryActivity(run.id);
      expect(attempts).toBe(1);
      expect(retryStore.memoryActivityNotice()).toBeNull();
      await vi.advanceTimersByTimeAsync(250);
      // The run stream can close before the memory projection publishes its
      // authoritative activity, so an empty settled snapshot is retried once
      // on the silent reconciliation horizon.
      expect(attempts).toBe(2);
      expect(retryStore.memoryActivityNotice()).toBeNull();

      const queuedSnapshot: RunMemoryActivitySnapshot = { runId: run.id, processingStatus: 'queued', items: [{ ...terminalActivity, id: 'memory-activity-queued', action: 'queued_for_review', status: 'queued', candidateId: null, memoryId: null, memoryRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'pending' }], lastEventId: null, reconciledAt: now };
      attempts = 0;
      api.getRunMemoryActivity = async () => {
        attempts += 1;
        return attempts < 5 ? queuedSnapshot : terminalSnapshot;
      };
      await retryStore.retryMemoryActivity(run.id);
      expect(attempts).toBe(1);
      expect(retryStore.memoryActivityNotice()).toBeNull();
      // The terminal projection arrives after the old 4.25-second horizon.
      await vi.advanceTimersByTimeAsync(250 + 1000 + 3000 + 10_000);
      expect(attempts).toBe(5);
      expect(retryStore.memoryActivityNotice()).toBeNull();

      attempts = 0;
      api.getRunMemoryActivity = async () => {
        attempts += 1;
        throw { status: 404, message: 'run memory activity not found', retryable: false };
      };
      await retryStore.retryMemoryActivity(run.id);
      await vi.advanceTimersByTimeAsync(400_000);
      expect(attempts).toBe(9);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(attempts).toBe(9);

      attempts = 0;
      api.getRunMemoryActivity = async () => {
        attempts += 1;
        return emptySettledSnapshot;
      };
      await retryStore.retryMemoryActivity(run.id);
      await vi.advanceTimersByTimeAsync(400_000);
      expect(attempts).toBe(9);
      expect(retryStore.memoryActivityNotice()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
