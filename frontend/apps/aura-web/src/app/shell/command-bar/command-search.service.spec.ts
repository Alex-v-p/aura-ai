import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuraConversationApi } from '@aura/aura/interaction/conversations';
import { DOCUMENT_API } from '@aura/aura/knowledge/documents';
import { MEMORY_API } from '@aura/aura/knowledge/memory';
import { CommandSearchService } from './command-search.service';

const chat = (id: string, title = `Chat ${id}`) => ({ id, title, agent: { displayName: 'Aura' } });
const hit = (documentId: string, displayName = `File ${documentId}`) => ({ documentId, displayName, excerpt: 'A  short\nexcerpt' });
const made = (id: string, title: string | null, contentState = 'active') => ({ id, title, contentState });
const memory = (id: string, scope: object = { type: 'user' }) => ({ id, scope, currentRevision: { content: `Memory ${id}` } });
const page = <T>(items: T[], nextCursor: string | null = null) => ({ items, nextCursor });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('CommandSearchService', () => {
  let conversations: { listConversations: ReturnType<typeof vi.fn> };
  let documents: { search: ReturnType<typeof vi.fn> };
  let artifacts: { list: ReturnType<typeof vi.fn> };
  let memories: { listMemories: ReturnType<typeof vi.fn> };
  let service: CommandSearchService;

  beforeEach(async () => {
    // The artifacts library is lazy-loaded in the app, so it is imported the same way here.
    const { ARTIFACTS_API } = await import('@aura/aura/knowledge/artifacts');
    vi.useFakeTimers();
    conversations = { listConversations: vi.fn(async () => page([chat('c1')])) };
    documents = { search: vi.fn(async () => page([hit('d1')])) };
    artifacts = { list: vi.fn(async () => page([made('a1', 'Trip plan'), made('a2', 'Budget')])) };
    memories = { listMemories: vi.fn(async () => page([memory('m1')])) };
    const injector = Injector.create({
      providers: [
        { provide: AuraConversationApi, useValue: conversations },
        { provide: DOCUMENT_API, useValue: documents },
        { provide: ARTIFACTS_API, useValue: artifacts },
        { provide: MEMORY_API, useValue: memories },
      ],
    });
    service = runInInjectionContext(injector, () => new CommandSearchService());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const group = (id: string) => service.groups().find((g) => g.id === id);

  it('waits 250ms after the last keystroke and needs at least 2 characters', async () => {
    service.search('t');
    await vi.advanceTimersByTimeAsync(300);
    expect(conversations.listConversations).not.toHaveBeenCalled();
    expect(service.state()).toBe('idle');

    service.search('tr');
    await vi.advanceTimersByTimeAsync(100);
    service.search('tri');
    expect(service.state()).toBe('searching');
    await vi.advanceTimersByTimeAsync(249);
    expect(conversations.listConversations).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(conversations.listConversations).toHaveBeenCalledTimes(1);
    expect(conversations.listConversations).toHaveBeenCalledWith(undefined, { q: 'tri' });
    expect(documents.search).toHaveBeenCalledWith('tri');
    expect(memories.listMemories).toHaveBeenCalledWith(undefined, { q: 'tri', scopeType: 'all' });
    expect(artifacts.list).toHaveBeenCalledTimes(1);
  });

  it('maps every group to routes in a fixed order', async () => {
    memories.listMemories.mockResolvedValue(page([memory('m1'), memory('m2', { type: 'agent', agentProfileId: 'ag1' })]));
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);

    expect(service.state()).toBe('ready');
    expect(service.groups().map((g) => g.label)).toEqual(['Chats', 'Files', 'Made by Aura', 'Memories']);
    expect(group('chats')?.items[0]).toMatchObject({ title: 'Chat c1', subtitle: 'Aura', route: ['/conversation', 'c1'], icon: 'message-circle' });
    expect(group('files')?.items[0]).toMatchObject({ title: 'File d1', subtitle: 'A short excerpt', route: ['/documents', 'd1'] });
    expect(group('made')?.items.map((i) => i.title)).toEqual(['Trip plan']);
    expect(group('made')?.items[0].route).toEqual(['/artifacts', 'a1']);
    expect(group('memories')?.items[0]).toMatchObject({ route: ['/memory', 'm1'], queryParams: { scopeType: 'user' } });
    expect(group('memories')?.items[1].queryParams).toEqual({ scopeType: 'agent', agentProfileId: 'ag1' });
  });

  it('caps each group at 5 and says when there are more', async () => {
    conversations.listConversations.mockResolvedValue(page(['1', '2', '3', '4', '5', '6', '7'].map((id) => chat(id))));
    documents.search.mockResolvedValue(page(['1', '2', '3'].map((id) => hit(id)), 'next'));
    memories.listMemories.mockResolvedValue(page(['1', '2', '3', '4', '5'].map((id) => memory(id))));
    artifacts.list.mockResolvedValue(page([made('x', null, 'deleted'), made('b', 'Trip'), made('c', 'Old trip')]));
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);

    expect(group('chats')?.items).toHaveLength(5);
    expect(group('chats')?.hasMore).toBe(true);
    expect(group('files')?.items).toHaveLength(3);
    expect(group('files')?.hasMore).toBe(true);
    expect(group('memories')?.items).toHaveLength(5);
    expect(group('memories')?.hasMore).toBe(false);
    expect(group('made')?.items.map((i) => i.id)).toEqual(['made-b', 'made-c']);
  });

  it('shows each file once when several passages match', async () => {
    documents.search.mockResolvedValue(page([hit('d1'), hit('d1'), hit('d2')]));
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);
    expect(group('files')?.items.map((i) => i.id)).toEqual(['file-d1', 'file-d2']);
  });

  it('drops a stale search and aborts its requests', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    conversations.listConversations.mockReturnValueOnce(slow.promise);
    service.search('old');
    await vi.advanceTimersByTimeAsync(250);
    const firstSignal = artifacts.list.mock.calls[0][2] as AbortSignal;
    expect(group('chats')?.status).toBe('loading');

    conversations.listConversations.mockResolvedValue(page([chat('new', 'New chat')]));
    service.search('new');
    await vi.advanceTimersByTimeAsync(250);
    expect(firstSignal.aborted).toBe(true);

    slow.resolve(page([chat('stale', 'Stale chat')]));
    await vi.advanceTimersByTimeAsync(0);
    expect(group('chats')?.items.map((i) => i.title)).toEqual(['New chat']);
  });

  it('keeps the other groups when one fails, and retries just that one', async () => {
    documents.search.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 503 }));
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);

    expect(service.state()).toBe('ready');
    expect(group('files')).toMatchObject({ status: 'error', message: "We couldn't search your files.", items: [] });
    expect(group('chats')?.status).toBe('ready');

    group('files')?.retry();
    expect(group('files')?.status).toBe('loading');
    expect(service.state()).toBe('searching');
    await vi.advanceTimersByTimeAsync(0);

    expect(documents.search).toHaveBeenCalledTimes(2);
    expect(documents.search).toHaveBeenLastCalledWith('trip');
    expect(conversations.listConversations).toHaveBeenCalledTimes(1);
    expect(group('files')?.status).toBe('ready');
    expect(group('files')?.items).toHaveLength(1);
  });

  it('asks to sign in again on 401 and says there is no access on 403, neither retryable', async () => {
    memories.listMemories.mockRejectedValue({ status: 401 });
    artifacts.list.mockRejectedValue({ status: 403 });
    documents.search.mockRejectedValue({ status: 403 });
    conversations.listConversations.mockRejectedValue({ status: 403 });
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);

    expect(group('memories')).toMatchObject({ status: 'error', message: 'Sign in again to search', retryable: false });
    expect(group('made')).toMatchObject({ status: 'error', message: "You don't have access to search your things Aura made.", retryable: false });
    expect(group('files')).toMatchObject({ status: 'error', message: "You don't have access to search your files.", retryable: false });
    expect(group('chats')).toMatchObject({ status: 'error', message: "You don't have access to search your chats.", retryable: false });
    expect(service.groups().map((g) => g.id)).toEqual(['chats', 'files', 'made', 'memories']);
    expect(service.state()).toBe('ready');
  });

  it('says there is no access to memories on 403 and keeps other errors retryable', async () => {
    memories.listMemories.mockRejectedValue({ status: 403 });
    documents.search.mockRejectedValue({ status: 500 });
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);

    expect(group('memories')?.message).toBe("You don't have access to search your memories.");
    expect(group('files')).toMatchObject({ status: 'error', message: "We couldn't search your files." });
    expect(group('files')?.retryable).toBeUndefined();
  });

  it('clear() resets to idle and ignores answers still in flight', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    conversations.listConversations.mockReturnValueOnce(slow.promise);
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);
    service.clear();
    slow.resolve(page([chat('late')]));
    await vi.advanceTimersByTimeAsync(0);

    expect(service.state()).toBe('idle');
    expect(service.groups()).toEqual([]);
  });

  it('a query shorter than 2 characters clears the results', async () => {
    service.search('trip');
    await vi.advanceTimersByTimeAsync(250);
    expect(service.groups()).toHaveLength(4);
    service.search(' t ');
    expect(service.state()).toBe('idle');
    expect(service.groups()).toEqual([]);
  });
});
