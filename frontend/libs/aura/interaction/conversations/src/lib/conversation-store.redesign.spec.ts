import { describe, expect, it, vi } from 'vitest';
import type { ConversationDetail, ConversationRunAccepted, ConversationSummary, ModelCatalog, Run, Session } from '@aura/aura-api-client';
import { ConversationRequestError, type ConversationApi } from './conversation-api';
import { ConversationStore } from './conversation-store';

const model = { id: 'qwen2.5:7b', displayName: 'Qwen 2.5', provider: 'ollama', capabilities: ['chat'] as const, availability: 'available' as const, selectable: true, disabledReason: null };
const session: Session = { principal: { issuer: 'https://authentik.test', subject: 'owner', displayName: 'Sam Rivers' }, csrfToken: 'csrf', idleExpiresAt: '2026-10-05T20:00:00Z', absoluteExpiresAt: '2026-10-06T12:00:00Z' };
const agent = { profileId: 'aura-profile', revisionId: 'aura-revision-3', revision: 3, displayName: 'Aura', status: 'active' as const };

type PinFields = { readonly pinned?: boolean; readonly pinnedAt?: string | null };
function summary(id: string, updatedAt: string, pin: PinFields = {}, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return { id, title: id, agentProfileId: 'general', agentRevisionId: 'agent-rev-1', modelId: model.id, version: 1, createdAt: updatedAt, updatedAt, currentRun: null, ...pin, ...extra } as ConversationSummary;
}

function detail(item: ConversationSummary, messages: ConversationDetail['messages'] = []): ConversationDetail {
  return { ...item, messages, recentRuns: [], currentRun: null };
}

function assistantMessage(conversationId: string, id: string, state: 'complete' | 'partial' = 'complete'): ConversationDetail['messages'][number] {
  const now = '2026-11-20T10:00:00Z';
  return { id, conversationId, role: 'assistant', content: 'A finished answer', state, runId: 'run-1', createdAt: now, updatedAt: now } as ConversationDetail['messages'][number];
}

function api(items: ReadonlyArray<ConversationSummary>, overrides: Partial<ConversationApi> = {}, details: ReadonlyArray<ConversationDetail> = []): ConversationApi {
  const byId = new Map(details.map((item) => [item.id, item]));
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, detail(item));
  return {
    getSession: async () => session,
    startLogin: () => undefined,
    logout: async () => undefined,
    listModels: async (): Promise<ModelCatalog> => ({ models: [model], defaultModelId: model.id, observedAt: new Date().toISOString() }),
    listConversations: async () => ({ items, nextCursor: null }),
    getConversation: async (id) => { const found = byId.get(id); if (!found) throw { status: 404, message: 'missing' }; return found; },
    createConversation: async (message, modelId): Promise<ConversationRunAccepted> => {
      const now = new Date().toISOString();
      const run: Run = { id: 'run-new', conversationId: 'conversation-new', userMessageId: 'user-new', assistantMessageId: null, status: 'running', agentRevisionId: agent.revisionId, modelPolicyRevisionId: 'policy-1', provider: 'ollama', modelId, retryOfRunId: null, createdAt: now, startedAt: now, finishedAt: null, error: null };
      return { conversation: { ...summary('conversation-new', now), title: message, currentRun: run }, userMessage: { id: 'user-new', conversationId: 'conversation-new', role: 'user', content: message, state: 'complete', runId: run.id, createdAt: now, updatedAt: now }, run };
    },
    updateConversation: async () => { throw new Error('not used'); },
    createRun: async () => { throw new Error('not used'); },
    cancelRun: async () => { throw new Error('not used'); },
    retryRun: async () => { throw new Error('not used'); },
    streamRunEvents: () => ({ close: () => undefined }),
    ...overrides,
  };
}

async function ready(store: ConversationStore): Promise<void> {
  await vi.waitFor(() => expect(store.loading()).toBe(false));
}

describe('ConversationStore pinning', () => {
  it('maps pinned fields and lists pinned chats newest pin first', async () => {
    const store = new ConversationStore(api([
      summary('older-pin', '2026-11-20T09:00:00Z', { pinned: true, pinnedAt: '2026-11-01T00:00:00Z' }),
      summary('plain', '2026-11-25T09:00:00Z', { pinned: false, pinnedAt: null }),
      summary('newer-pin', '2026-11-19T09:00:00Z', { pinned: true, pinnedAt: '2026-11-10T00:00:00Z' }),
      summary('archived-pin', '2026-11-24T09:00:00Z', { pinned: true, pinnedAt: '2026-11-15T00:00:00Z' }, { archivedAt: '2026-11-24T10:00:00Z' }),
    ]));
    await ready(store);
    expect(store.pinnedConversations().map((item) => item.id)).toEqual(['newer-pin', 'older-pin']);
    expect(store.conversations().find((item) => item.id === 'plain')?.pinned).toBe(false);
  });

  it('treats a summary without pin fields as unpinned', async () => {
    const store = new ConversationStore(api([summary('legacy', '2026-11-20T09:00:00Z')]));
    await ready(store);
    expect(store.conversations().find((item) => item.id === 'legacy')).toMatchObject({ pinned: false, pinnedAt: null });
  });

  it('orders recent chats pinned first, then by activity, and respects the limit', async () => {
    const store = new ConversationStore(api([
      summary('busy', '2026-11-25T09:00:00Z'),
      summary('quiet', '2026-11-01T09:00:00Z'),
      summary('pinned', '2026-10-01T09:00:00Z', { pinned: true, pinnedAt: '2026-11-02T00:00:00Z' }),
      summary('gone', '2026-11-26T09:00:00Z', {}, { archivedAt: '2026-11-26T10:00:00Z' }),
    ]));
    await ready(store);
    expect(store.recentConversations(2).map((item) => item.id)).toEqual(['pinned', 'busy']);
    expect(store.recentConversations(10).map((item) => item.id)).toEqual(['pinned', 'busy', 'quiet']);
    expect(store.recentConversations(0)).toEqual([]);
  });

  it('pins optimistically and keeps the server state', async () => {
    let resolveUpdate!: (value: ConversationSummary) => void;
    const update = vi.fn((..._args: unknown[]) => new Promise<ConversationSummary>((resolve) => { resolveUpdate = resolve; }));
    const store = new ConversationStore(api([summary('chat', '2026-11-20T09:00:00Z')], { updateConversationMetadata: update }));
    await ready(store);

    const pending = store.setPinned('chat', true);
    expect(store.pinnedConversations().map((item) => item.id)).toEqual(['chat']);
    expect(update).toHaveBeenCalledWith('chat', { pinned: true, version: 1 }, expect.any(String));

    resolveUpdate(summary('chat', '2026-11-20T09:00:00Z', { pinned: true, pinnedAt: '2026-11-26T08:00:00Z' }, { version: 2 }));
    await pending;
    expect(store.conversations().find((item) => item.id === 'chat')).toMatchObject({ pinned: true, pinnedAt: '2026-11-26T08:00:00Z', version: 2 });
  });

  it('keeps the optimistic pin when the response leaves the field out', async () => {
    const store = new ConversationStore(api([summary('chat', '2026-11-20T09:00:00Z')], { updateConversationMetadata: async () => summary('chat', '2026-11-20T09:00:00Z', {}, { version: 2 }) }));
    await ready(store);
    await store.setPinned('chat', true);
    expect(store.conversations().find((item) => item.id === 'chat')?.pinned).toBe(true);
  });

  it('rolls back and rethrows when unpinning fails', async () => {
    const failure = new ConversationRequestError({ message: 'This chat changed. Refresh and try again.', retryable: false, status: 409 });
    const store = new ConversationStore(api([summary('chat', '2026-11-20T09:00:00Z', { pinned: true, pinnedAt: '2026-11-02T00:00:00Z' })], { updateConversationMetadata: async () => { throw failure; } }));
    await ready(store);

    await expect(store.setPinned('chat', false)).rejects.toBe(failure);
    expect(store.conversations().find((item) => item.id === 'chat')).toMatchObject({ pinned: true, pinnedAt: '2026-11-02T00:00:00Z' });
  });

  it('wraps plain failures in a ConversationRequestError', async () => {
    const store = new ConversationStore(api([summary('chat', '2026-11-20T09:00:00Z')], { updateConversationMetadata: async () => { throw new TypeError('network'); } }));
    await ready(store);
    await expect(store.setPinned('chat', true)).rejects.toMatchObject({ message: 'Aura couldn\'t change the pin. Try again.' });
    expect(store.conversations().find((item) => item.id === 'chat')?.pinned).toBe(false);
  });

  it('refuses to pin an unsent draft and skips a no-op', async () => {
    const update = vi.fn();
    const store = new ConversationStore(api([summary('chat', '2026-11-20T09:00:00Z')], { updateConversationMetadata: update }));
    await ready(store);
    store.create();
    await expect(store.setPinned(store.selectedId(), true)).rejects.toBeInstanceOf(ConversationRequestError);
    await store.setPinned('chat', false);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('ConversationStore saveAnswerToLibrary', () => {
  const chat = summary('chat', '2026-11-20T09:00:00Z');

  async function openStore(overrides: Partial<ConversationApi>, state: 'complete' | 'partial' = 'complete'): Promise<ConversationStore> {
    const store = new ConversationStore(api([chat], overrides, [detail(chat, [assistantMessage('chat', 'answer-1', state)])]));
    await ready(store);
    await store.selectFromRoute('chat');
    return store;
  }

  it('saves the answer with an idempotency key and returns the artifact', async () => {
    const save = vi.fn(async () => ({ artifactId: 'artifact-1', title: 'A finished answer', createdAt: '2026-11-26T08:00:00Z' }));
    const store = await openStore({ saveMessageToLibrary: save });
    await expect(store.saveAnswerToLibrary('answer-1')).resolves.toEqual({ artifactId: 'artifact-1', title: 'A finished answer' });
    expect(save).toHaveBeenCalledWith('chat', 'answer-1', expect.any(String));
  });

  it('reuses the key after an unknown outcome and drops it after a definite one', async () => {
    const keys: string[] = [];
    let attempt = 0;
    const store = await openStore({ saveMessageToLibrary: async (_conversationId, _messageId, key) => {
      keys.push(key);
      attempt += 1;
      if (attempt === 1) throw new ConversationRequestError({ message: 'Aura is busy.', retryable: true, status: 503 });
      if (attempt === 2) throw new ConversationRequestError({ message: 'Still writing.', retryable: true, status: 409 });
      return { artifactId: 'artifact-1', title: 'Answer', createdAt: '2026-11-26T08:00:00Z' };
    } });
    await expect(store.saveAnswerToLibrary('answer-1')).rejects.toMatchObject({ status: 503 });
    await expect(store.saveAnswerToLibrary('answer-1')).rejects.toMatchObject({ status: 409 });
    await store.saveAnswerToLibrary('answer-1');
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('refuses unknown messages and answers that are still being written', async () => {
    const save = vi.fn();
    const store = await openStore({ saveMessageToLibrary: save });
    await expect(store.saveAnswerToLibrary('missing')).rejects.toMatchObject({ status: 404 });
    const streaming = await openStore({ saveMessageToLibrary: save }, 'partial');
    await expect(streaming.saveAnswerToLibrary('answer-1')).rejects.toMatchObject({ status: 409 });
    expect(save).not.toHaveBeenCalled();
  });
});

describe('ConversationStore startWithPrompt', () => {
  it('starts a new chat with the prompt and the chosen assistant', async () => {
    const create = vi.fn(api([]).createConversation);
    const store = new ConversationStore(api([], { createConversation: create }));
    await store.startWithPrompt('  Plan my week  ', { agent });
    expect(create).toHaveBeenCalledWith('Plan my week', model.id, expect.any(String), agent.revisionId, undefined, expect.anything(), []);
    await vi.waitFor(() => expect(store.selectedId()).toBe('conversation-new'));
  });

  it('resolves an assistant id from assistants the store has seen', async () => {
    const create = vi.fn(api([]).createConversation);
    const known = summary('chat', '2026-11-20T09:00:00Z', {}, { agent } as Partial<ConversationSummary>);
    const store = new ConversationStore(api([known], { createConversation: create }));
    await store.startWithPrompt('Hello', { agentId: agent.profileId });
    expect(create).toHaveBeenCalledWith('Hello', model.id, expect.any(String), agent.revisionId, undefined, expect.anything(), []);
  });

  it('throws a friendly error for an unknown assistant or empty text', async () => {
    const store = new ConversationStore(api([]));
    await expect(store.startWithPrompt('   ')).rejects.toBeInstanceOf(ConversationRequestError);
    await expect(store.startWithPrompt('Hello', { agentId: 'unknown-agent' })).rejects.toMatchObject({ message: 'That assistant isn\'t available right now. Pick another one.' });
  });

  it('throws with the store notice when the message cannot be sent and keeps the text', async () => {
    const store = new ConversationStore(api([]));
    // No assistant given and none hydrated by the shell: the draft is not ready to send.
    await expect(store.startWithPrompt('Hello there')).rejects.toBeInstanceOf(ConversationRequestError);
    expect(store.draft()).toBe('Hello there');
  });

  it('refuses when not signed in', async () => {
    const store = new ConversationStore(api([], { getSession: async () => { throw { status: 401, message: 'Please sign in to continue.' }; } }));
    await expect(store.startWithPrompt('Hello', { agent })).rejects.toMatchObject({ status: 401 });
  });
});

describe('ConversationStore forbidden state', () => {
  it('reports forbidden when Core answers 403 at startup', async () => {
    const store = new ConversationStore(api([], { getSession: async () => { throw { status: 403, message: 'Not the owner' }; } }));
    await vi.waitFor(() => expect(store.authState()).toBe('forbidden'));
    expect(store.authenticated()).toBe(false);
  });

  it('reports forbidden and keeps the account name when a route answers 403', async () => {
    const store = new ConversationStore(api([], { getConversation: async () => { throw { status: 403, message: 'Not the owner' }; } }));
    await ready(store);
    expect(store.accountName()).toBe('Sam Rivers');
    await expect(store.selectFromRoute('someone-else')).resolves.toMatchObject({ status: 'forbidden' });
    expect(store.authState()).toBe('forbidden');
    expect(store.accountName()).toBe('Sam Rivers');
  });

  it('keeps 401 as unauthenticated and clears the account name', async () => {
    const store = new ConversationStore(api([], { getConversation: async () => { throw { status: 401, message: 'Sign in' }; } }));
    await ready(store);
    await store.selectFromRoute('chat');
    expect(store.authState()).toBe('unauthenticated');
    expect(store.accountName()).toBeNull();
  });
});
