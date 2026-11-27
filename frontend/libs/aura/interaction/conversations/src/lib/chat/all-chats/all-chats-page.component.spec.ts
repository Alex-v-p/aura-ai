import { computed, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { AgentStore } from '@aura/aura/interaction/agents';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationListFilters } from '../../conversation-api';
import { ConversationStore, type AuthState, type Conversation, type RunState } from '../../conversation-store';
import { AllChatsPageComponent } from './all-chats-page.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ }

const DAY = 24 * 60 * 60 * 1000;

function chat(id: string, title: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id, title, turns: [], updatedAt: Date.now(), modelId: 'model', version: 1, archivedAt: null, currentRun: null, retryableRun: null,
    agent: { profileId: 'agent-helper', revisionId: 'rev', revision: 1, displayName: 'Home helper', status: 'active' },
    assignments: [], persona: null, personaOverride: false, personaAssignments: [], runs: [], ...extra,
  };
}

function fakeStore(initial: ReadonlyArray<Conversation>) {
  const conversations = signal<ReadonlyArray<Conversation>>(initial);
  const libraryFilters = signal<ConversationListFilters>({ archiveState: 'active' });
  const authState = signal<AuthState>('authenticated');
  const find = (id: string) => conversations().find((item) => item.id === id);
  const patch = (id: string, change: Partial<Conversation>) => conversations.update((items) => items.map((item) => item.id === id ? { ...item, ...change } : item));
  return {
    loading: signal(false),
    authState,
    authenticated: computed(() => authState() === 'authenticated'),
    conversations,
    runStates: signal<Readonly<Record<string, RunState>>>({}),
    libraryFilters,
    libraryLoading: signal(false),
    libraryLoadingMore: signal(false),
    libraryError: signal<string | null>(null),
    hasMoreConversations: signal(false),
    setLibraryFilters: vi.fn((filters: ConversationListFilters) => libraryFilters.set(filters)),
    reloadConversationLibrary: vi.fn(async () => undefined),
    loadMoreConversations: vi.fn(async () => undefined),
    // Like the real store: it can only rename a chat it holds, and refuses to rename an archived one.
    renameConversation: vi.fn(async (id: string, title: string) => { const item = find(id); if (!item || item.archivedAt) return false; patch(id, { title, version: item.version + 1 }); return true; }),
    archiveConversation: vi.fn(async (id: string) => { if (!find(id)) return false; patch(id, { archivedAt: new Date().toISOString() }); return true; }),
    restoreConversation: vi.fn(async (id: string) => { if (!find(id)) return false; patch(id, { archivedAt: null }); return true; }),
    setPinned: vi.fn(async (id: string, pinned: boolean) => { patch(id, { pinned, pinnedAt: pinned ? new Date().toISOString() : null }); }),
    openRunInspector: vi.fn(),
    create: vi.fn(),
    login: vi.fn(),
  };
}

function setup(chats: ReadonlyArray<Conversation>, configure?: (store: ReturnType<typeof fakeStore>) => void) {
  const store = fakeStore(chats);
  configure?.(store);
  const agents = {
    loading: signal(false),
    agents: signal([
      { id: 'agent-helper', displayName: 'Home helper', status: 'active', version: 1, currentRevisionId: 'r', revisions: [] },
      { id: 'agent-budget', displayName: 'Budget buddy', status: 'disabled', version: 1, currentRevisionId: 'r', revisions: [] },
    ]),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ConversationStore, useValue: store }, { provide: AgentStore, useValue: agents }],
  });
  const toasts = TestBed.inject(AuraToastService);
  const fixture = TestBed.createComponent(AllChatsPageComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = () => root.textContent?.replace(/\s+/g, ' ') ?? '';
  const button = (label: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const openRowMenu = (title: string) => {
    const trigger = root.querySelector(`button[aria-label="Actions for ${title}"]`) as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll('aura-menu [role="menuitem"]')) as HTMLButtonElement[];
  };
  const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); };
  return { fixture, store, toasts, root, text, button, openRowMenu, settle };
}

describe('AllChatsPageComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((element) => element.remove());
  });

  it('shows the Chats header and groups chats into Pinned, Today, Last 7 days and Older', () => {
    const { root, text } = setup([
      chat('c-pin', 'Energy contract comparison', { pinned: true, pinnedAt: new Date().toISOString(), updatedAt: Date.now() - 20 * DAY }),
      chat('c-today', 'Plan for the garden shed'),
      chat('c-week', 'Birthday gift ideas', { updatedAt: Date.now() - 3 * DAY }),
      chat('c-old', 'Holiday in May', { updatedAt: Date.now() - 40 * DAY }),
    ]);
    expect(root.querySelector('h1')?.textContent).toContain('Chats');
    expect(Array.from(root.querySelectorAll('.group-title')).map((item) => item.textContent?.trim())).toEqual(['Pinned', 'Today', 'Last 7 days', 'Older']);
    const links = Array.from(root.querySelectorAll('a.row-link')) as HTMLAnchorElement[];
    expect(links[0].getAttribute('href')).toBe('/conversation/c-pin');
    expect(text()).toContain('Home helper · ');
    expect(root.querySelector('button[aria-label="Actions for Plan for the garden shed"]')).not.toBeNull();
  });

  it('hides drafts and archived chats unless Show archived is on', () => {
    const { text } = setup([
      chat('draft-1', 'New conversation'),
      chat('c-1', 'Visible chat'),
      chat('c-2', 'Archived chat', { archivedAt: '2026-11-01T10:00:00Z' }),
    ]);
    expect(text()).toContain('Visible chat');
    expect(text()).not.toContain('Archived chat');
    expect(text()).not.toContain('New conversation');
  });

  it('shows a skeleton while loading, an error with Try again, and a friendly empty state', () => {
    const loading = setup([], (store) => store.loading.set(true));
    expect(loading.root.querySelector('aura-loading-state')).not.toBeNull();
    TestBed.resetTestingModule();

    const failed = setup([], (store) => store.libraryError.set('Aura is not reachable.'));
    expect(failed.text()).toContain("We couldn't load your chats. Your chats are safe.");
    failed.button('Try again')?.click();
    expect(failed.store.reloadConversationLibrary).toHaveBeenCalled();
    TestBed.resetTestingModule();

    const empty = setup([]);
    expect(empty.text()).toContain('Your chats will appear here');
    expect(empty.text()).toContain('Ask Aura anything to start your first one.');
  });

  it('searches, toggles archived and clears filters through the store', () => {
    const { fixture, store, root, button, text } = setup([]);
    const search = root.querySelector('#all-chats-search') as HTMLInputElement;
    expect(root.querySelector('label[for="all-chats-search"]')?.textContent).toContain('Search chats');
    search.value = 'shed';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(store.setLibraryFilters).toHaveBeenLastCalledWith({ archiveState: 'active', q: 'shed' });
    expect(text()).toContain('No chats match these filters');

    button('Show archived')?.click();
    fixture.detectChanges();
    expect(store.setLibraryFilters).toHaveBeenLastCalledWith({ archiveState: 'all', q: 'shed' });
    expect(button('Show archived')?.getAttribute('aria-pressed')).toBe('true');

    button('Clear filters')?.click();
    fixture.detectChanges();
    expect(store.setLibraryFilters).toHaveBeenLastCalledWith({ archiveState: 'active' });
  });

  it('filters by assistant from the Assistant menu, including turned-off assistants', () => {
    const { fixture, store, root } = setup([chat('c-1', 'One chat')]);
    (root.querySelector('button[aria-label="Assistant: All"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('aura-menu [role="menuitem"]')) as HTMLButtonElement[];
    expect(items.map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['All assistants', 'Home helper', 'Budget buddy, Turned off · older chats still show']);
    items[1].click();
    fixture.detectChanges();
    expect(store.setLibraryFilters).toHaveBeenLastCalledWith({ archiveState: 'active', agentProfileId: 'agent-helper' });
  });

  it('pins a chat from the row menu with an Undo toast', async () => {
    const { store, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const undo = vi.spyOn(toasts, 'undo');
    const items = openRowMenu('Plan for the garden shed');
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Open', 'Pin to top', 'Rename', 'Archive', 'Details (advanced)']);
    items[1].click();
    await settle();
    expect(store.setPinned).toHaveBeenCalledWith('c-1', true);
    expect(undo).toHaveBeenCalledWith('Pinned to the top of your chats.', expect.any(Function));
    undo.mock.calls[0][1]();
    await settle();
    expect(store.setPinned).toHaveBeenLastCalledWith('c-1', false);
  });

  it('says so when pinning fails and offers Try again', async () => {
    const { store, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    store.setPinned.mockRejectedValueOnce(new Error('nope'));
    const show = vi.spyOn(toasts, 'show');
    openRowMenu('Plan for the garden shed')[1].click();
    await settle();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: "Couldn't pin this chat.", tone: 'danger', actionLabel: 'Try again' }));
  });

  it('archives with Undo, and Undo brings the chat back even after the list dropped it', async () => {
    const { store, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const undo = vi.spyOn(toasts, 'undo');
    openRowMenu('Plan for the garden shed')[3].click();
    await settle();
    expect(store.archiveConversation).toHaveBeenCalledWith('c-1');
    expect(undo).toHaveBeenCalledWith('Chat archived.', expect.any(Function));
    // The real store removes the archived chat while archived chats are hidden.
    const archived = store.conversations()[0];
    store.conversations.set([]);
    store.setLibraryFilters.mockImplementationOnce((filters: ConversationListFilters) => { store.libraryFilters.set(filters); store.conversations.set([archived]); });
    undo.mock.calls[0][1]();
    await settle(); await settle();
    expect(store.setLibraryFilters).toHaveBeenLastCalledWith({ archiveState: 'all' });
    expect(store.restoreConversation).toHaveBeenCalledWith('c-1');
  });

  it('offers only Restore and Details on an archived chat', () => {
    const { store, fixture, openRowMenu } = setup([chat('c-1', 'Old chat', { archivedAt: '2026-11-01T10:00:00Z' })]);
    store.libraryFilters.set({ archiveState: 'all' });
    fixture.detectChanges();
    expect(openRowMenu('Old chat').map((item) => item.textContent?.trim())).toEqual(['Open', 'Restore', 'Details (advanced)']);
  });

  it('renames through the dialog and keeps the typed name when it fails', async () => {
    const { store, fixture, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const undo = vi.spyOn(toasts, 'undo');
    openRowMenu('Plan for the garden shed')[2].click();
    fixture.detectChanges();
    const input = document.querySelector('#rename-chat-title') as HTMLInputElement;
    expect(input.value).toBe('Plan for the garden shed');
    store.renameConversation.mockResolvedValueOnce(false);
    input.value = 'Shed plans';
    input.dispatchEvent(new Event('input'));
    (document.querySelector('#rename-chat-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(document.body.textContent).toContain("Couldn't rename. Try again.");
    expect((document.querySelector('#rename-chat-title') as HTMLInputElement).value).toBe('Shed plans');
    (document.querySelector('#rename-chat-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(store.renameConversation).toHaveBeenLastCalledWith('c-1', 'Shed plans');
    expect(undo).toHaveBeenCalledWith('Renamed to “Shed plans”.', expect.any(Function));
  });

  it('labels the rename field "Chat name" visibly', () => {
    const { fixture, openRowMenu } = setup([chat('c-1', 'Plan for the garden shed')]);
    openRowMenu('Plan for the garden shed')[2].click();
    fixture.detectChanges();
    const label = document.querySelector('label[for="rename-chat-title"]') as HTMLLabelElement;
    expect(label.textContent?.trim()).toBe('Chat name');
    expect(label.classList.contains('sr-only')).toBe(false);
  });

  it('Undo on the rename toast puts the old name back right away', async () => {
    const { store, fixture, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const undo = vi.spyOn(toasts, 'undo');
    openRowMenu('Plan for the garden shed')[2].click();
    fixture.detectChanges();
    const input = document.querySelector('#rename-chat-title') as HTMLInputElement;
    input.value = 'Shed plans';
    input.dispatchEvent(new Event('input'));
    (document.querySelector('#rename-chat-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(store.conversations()[0].title).toBe('Shed plans');
    undo.mock.calls[0][1]();
    await settle();
    expect(store.renameConversation).toHaveBeenLastCalledWith('c-1', 'Plan for the garden shed');
    expect(store.conversations()[0].title).toBe('Plan for the garden shed');
  });

  it('Undo on the rename toast still works after the chat was archived (rename → archive → undo rename)', async () => {
    const { store, fixture, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const undo = vi.spyOn(toasts, 'undo');
    const show = vi.spyOn(toasts, 'show');
    openRowMenu('Plan for the garden shed')[2].click();
    fixture.detectChanges();
    const input = document.querySelector('#rename-chat-title') as HTMLInputElement;
    input.value = 'Shed plans';
    input.dispatchEvent(new Event('input'));
    (document.querySelector('#rename-chat-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(undo).toHaveBeenLastCalledWith('Renamed to “Shed plans”.', expect.any(Function));
    const undoRename = undo.mock.calls[0][1];

    openRowMenu('Shed plans')[3].click();
    await settle();
    expect(undo).toHaveBeenLastCalledWith('Chat archived.', expect.any(Function));
    const versionAfterArchive = store.conversations()[0].version;
    // The real store drops the archived chat while archived chats are hidden; it comes back on reload.
    const archived = store.conversations()[0];
    store.conversations.set([]);
    store.setLibraryFilters.mockImplementationOnce((filters: ConversationListFilters) => { store.libraryFilters.set(filters); store.conversations.set([archived]); });

    undoRename();
    await settle(); await settle(); await settle();
    expect(store.setLibraryFilters).toHaveBeenLastCalledWith({ archiveState: 'all' });
    expect(store.renameConversation).toHaveBeenLastCalledWith('c-1', 'Plan for the garden shed');
    const latest = store.conversations().find((item) => item.id === 'c-1');
    expect(latest?.title).toBe('Plan for the garden shed');
    expect(latest?.version).toBeGreaterThan(versionAfterArchive);
    // The archive the user chose stays in place.
    expect(latest?.archivedAt).not.toBeNull();
    expect(show).not.toHaveBeenCalledWith(expect.objectContaining({ tone: 'danger' }));
  });

  it('says so when undoing a rename fails', async () => {
    const { store, fixture, toasts, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const undo = vi.spyOn(toasts, 'undo');
    const show = vi.spyOn(toasts, 'show');
    openRowMenu('Plan for the garden shed')[2].click();
    fixture.detectChanges();
    const input = document.querySelector('#rename-chat-title') as HTMLInputElement;
    input.value = 'Shed plans';
    input.dispatchEvent(new Event('input'));
    (document.querySelector('#rename-chat-form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    store.renameConversation.mockResolvedValueOnce(false);
    undo.mock.calls[0][1]();
    await settle();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: "Couldn't undo the rename. Try again from the chat menu.", tone: 'danger' }));
  });

  it('opens a chat and loads more through the store', async () => {
    const { store, fixture, root, openRowMenu, settle } = setup([chat('c-1', 'Plan for the garden shed')]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    openRowMenu('Plan for the garden shed')[0].click();
    expect(navigate).toHaveBeenCalledWith(['/conversation', 'c-1']);
    store.hasMoreConversations.set(true);
    fixture.detectChanges();
    (Array.from(root.querySelectorAll('aura-load-more button')) as HTMLButtonElement[])[0].click();
    await settle();
    expect(store.loadMoreConversations).toHaveBeenCalled();
    expect(root.textContent).toContain('Showing 1 chats');
  });

  it('shows the session-ended banner instead of the list when signed out', () => {
    const { text, button, store } = setup([chat('c-1', 'Private chat')], (fake) => fake.authState.set('unauthenticated'));
    expect(text()).toContain('Your session ended');
    expect(text()).not.toContain('Private chat');
    button('Sign in again')?.click();
    expect(store.login).toHaveBeenCalled();
  });
});
