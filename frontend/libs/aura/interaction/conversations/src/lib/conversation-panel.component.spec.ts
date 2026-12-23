import { Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { TestBed, getTestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Location } from '@angular/common';
import { ActivatedRoute, Router, RouterLink, convertToParamMap, provideRouter, type Navigation } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import {
  AuraInputDirective, AuraToastService, BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent, IconButtonComponent,
  LoadingStateComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, NotOwnerPageComponent,
  PillComponent, StatePanelComponent, StatusMessageComponent, TruncateComponent,
} from '@aura/shared/ui';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_NOT_FOUND_ROUTE_NOTICE, ConversationPanelComponent, chatPageState, chatRenameError, resetChatPanelTabState, visibleFocusTarget,
} from './conversation-panel.component';
import { ConversationAttachmentStore, type AttachmentSelection } from './conversation-attachments';
import { ConversationStore } from './conversation-store';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ }

// Child components are stubbed: each has its own spec. The panel only composes them.
@Component({ selector: 'aura-all-chats', standalone: true, template: '<p>All chats page</p>' })
class AllChatsStub {}

@Component({ selector: 'aura-chat-thread', standalone: true, template: '<p>Thread</p>' })
class ThreadStub { @Output() readonly openRunDetails = new EventEmitter<string>(); }

@Component({ selector: 'aura-chat-composer', standalone: true, template: '<textarea aria-label="Message"></textarea>' })
class ComposerStub {
  @Input() autofocus = false;
  @Input() sendBlockedReason: string | null = null;
  @Input() placeholder = '';
  @Input() showOptions = true;
}

@Component({ selector: 'aura-new-chat-welcome', standalone: true, template: '<h1>What can I help with?</h1><ng-content />' })
class WelcomeStub {}

@Component({ selector: 'aura-chat-details-drawer', standalone: true, template: '@if (open) { <p>Details drawer open</p> }' })
class DetailsStub { @Input() open = false; @Output() readonly closed = new EventEmitter<void>(); }

@Component({ selector: 'aura-run-details-dialog', standalone: true, template: '@if (open) { <p>Run details for {{ runId }}</p> }' })
class RunDetailsStub { @Input() open = false; @Input() runId: string | null = null; @Output() readonly closed = new EventEmitter<void>(); }

interface FakeConversation {
  id: string; title: string; turns: unknown[]; runs: { id: string }[]; currentRun: { id: string } | null;
  archivedAt: string | null; pinned: boolean; branch?: undefined;
}

function conversation(overrides: Partial<FakeConversation> = {}): FakeConversation {
  return { id: 'chat-1', title: 'Plan the garden', turns: [{ id: 't1' }], runs: [{ id: 'run-1' }], currentRun: null, archivedAt: null, pinned: false, ...overrides };
}

function fakeStore() {
  const selectedConversation = signal<FakeConversation>(conversation());
  const selectedId = signal('chat-1');
  return {
    authState: signal<string>('authenticated'),
    selectedConversation,
    selected: computed(() => selectedConversation()),
    selectedId,
    selectedAgent: signal({ profileId: 'aura', displayName: 'Aura', status: 'active' }),
    notice: signal<string | null>(null),
    accountName: signal<string | null>('Sam Taylor'),
    runInspectorRequested: signal(0),
    runInspectorFocusId: signal<string | null>(null),
    selectedBranch: signal({ activeId: null, summaries: [], loading: false, error: null, editingMessageId: null }),
    recoverOrphanedEdit: vi.fn(),
    selectBranch: vi.fn(async () => true),
    setPinned: vi.fn(async (_id: string, pinned: boolean) => { selectedConversation.update((item) => ({ ...item, pinned })); }),
    renameConversation: vi.fn(async (_id: string, title: string) => { selectedConversation.update((item) => ({ ...item, title })); return true; }),
    archiveConversation: vi.fn(async () => { selectedConversation.update((item) => ({ ...item, archivedAt: '2026-11-27T10:00:00Z' })); return true; }),
    restoreConversation: vi.fn(async () => { selectedConversation.update((item) => ({ ...item, archivedAt: null })); return true; }),
    login: vi.fn(),
    logout: vi.fn(async () => undefined),
    create: vi.fn(),
    select: vi.fn(),
    load: vi.fn(async () => undefined),
  };
}

type FakeStore = ReturnType<typeof fakeStore>;

const flush = async (fixture: ComponentFixture<unknown>): Promise<void> => {
  for (let i = 0; i < 3; i += 1) { await Promise.resolve(); fixture.detectChanges(); }
};

describe('chatPageState', () => {
  const base = { view: null, authState: 'authenticated', hadSession: false, notFound: false };
  it('maps the route and session to one page state', () => {
    expect(chatPageState({ ...base, view: 'all' })).toBe('all-chats');
    expect(chatPageState({ ...base, authState: 'loading' })).toBe('loading');
    expect(chatPageState({ ...base, authState: 'unauthenticated' })).toBe('sign-in');
    expect(chatPageState({ ...base, authState: 'unauthenticated', hadSession: true })).toBe('session-ended');
    expect(chatPageState({ ...base, authState: 'forbidden' })).toBe('forbidden');
    expect(chatPageState({ ...base, authState: 'error' })).toBe('error');
    expect(chatPageState({ ...base, notFound: true })).toBe('not-found');
    expect(chatPageState(base)).toBe('chat');
  });
});

describe('chatRenameError', () => {
  it('needs a name of at most 255 characters', () => {
    expect(chatRenameError('   ')).toBe('Give the chat a name.');
    expect(chatRenameError('x'.repeat(256))).toContain('under 256');
    expect(chatRenameError('  Garden plan ')).toBeNull();
  });
});

describe('visibleFocusTarget', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  function attach(html: string): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    return host.firstElementChild as HTMLElement;
  }

  it('prefers the first candidate that is on the page, shown and focusable', () => {
    const removed = document.createElement('button');
    const hidden = attach('<button style="display: none">Hidden</button>');
    const disabled = attach('<button disabled>Disabled</button>');
    const shell = attach('<button aria-label="Open menu">Menu</button>');
    expect(visibleFocusTarget(removed, hidden, disabled, null, shell)).toBe(shell);
    expect(visibleFocusTarget(shell, removed)).toBe(shell);
    expect(visibleFocusTarget(removed, hidden)).toBeNull();
  });
});

describe('ConversationPanelComponent', () => {
  let store: FakeStore;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  beforeEach(() => {
    resetChatPanelTabState();
    store = fakeStore();
    query = new BehaviorSubject(convertToParamMap({}));
    TestBed.configureTestingModule({
      imports: [ConversationPanelComponent],
      providers: [
        // A catch-all route keeps the panel's own navigations (Back to Chats, after archive) from rejecting.
        provideRouter([{ path: '**', children: [] }]),
        { provide: ConversationStore, useValue: store },
        { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable(), snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    TestBed.overrideComponent(ConversationPanelComponent, {
      set: {
        imports: [
          RouterLink, AllChatsStub, ThreadStub, ComposerStub, WelcomeStub, DetailsStub, RunDetailsStub, ButtonComponent, IconButtonComponent,
          MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuSeparatorComponent, PillComponent, BadgeComponent, TruncateComponent,
          FieldComponent, AuraInputDirective, StatusMessageComponent, LoadingStateComponent, ErrorStateComponent, EmptyStateComponent,
          StatePanelComponent, NotOwnerPageComponent,
        ],
      },
    });
  });

  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  async function render(): Promise<ComponentFixture<ConversationPanelComponent>> {
    const fixture = TestBed.createComponent(ConversationPanelComponent);
    fixture.detectChanges();
    await flush(fixture);
    return fixture;
  }

  const text = (fixture: ComponentFixture<unknown>): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (fixture: ComponentFixture<unknown>, label: string): HTMLButtonElement | undefined =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button, a')]
      .find((item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label) as HTMLButtonElement | undefined;

  it('composes the header, thread and composer for an open chat', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1#chat-title')?.textContent).toContain('Plan the garden');
    expect(el.querySelector('aura-chat-thread')).not.toBeNull();
    expect(el.querySelector('aura-chat-composer')).not.toBeNull();
    expect(el.querySelector('aura-new-chat-welcome')).toBeNull();
    expect(button(fixture, 'Chat details')).toBeDefined();
    expect(button(fixture, 'Chat menu')?.getAttribute('aria-haspopup')).toBe('menu');
    expect(button(fixture, 'Back to Chats')?.tagName).toBe('BUTTON');
    expect(button(fixture, 'Back to Chats')?.getAttribute('title')).toBe('Back to Chats');
  });

  it('phone Back goes to All chats when the chat was opened directly', async () => {
    const fixture = await render();
    const router = TestBed.inject(Router);
    const location = TestBed.inject(Location);
    vi.spyOn(router, 'lastSuccessfulNavigation', 'get').mockReturnValue(signal<Navigation | null>(null));
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const back = vi.spyOn(location, 'back');
    button(fixture, 'Back to Chats')?.click();
    expect(navigate).toHaveBeenCalledWith(['/conversation'], { queryParams: { view: 'all' } });
    expect(back).not.toHaveBeenCalled();
  });

  it('phone Back returns to the previous page when Aura navigated here', async () => {
    const fixture = await render();
    const router = TestBed.inject(Router);
    const location = TestBed.inject(Location);
    vi.spyOn(router, 'lastSuccessfulNavigation', 'get')
      .mockReturnValue(signal({ previousNavigation: {} } as unknown as Navigation));
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const back = vi.spyOn(location, 'back').mockImplementation(() => undefined);
    button(fixture, 'Back to Chats')?.click();
    expect(back).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers only Restore and Details in the menu of an archived chat, even a pinned one', async () => {
    store.selectedConversation.set(conversation({ archivedAt: '2026-11-27T10:00:00Z', pinned: true }));
    const fixture = await render();
    button(fixture, 'Chat menu')?.click();
    await flush(fixture);
    const items = [...document.body.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim() ?? '');
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('Restore');
    expect(items[1]).toContain('Details (advanced)');
    expect(items.join(' ')).not.toMatch(/Unpin|Pin to top|Rename|Archive/u);
  });

  it('shows the new-chat welcome with the composer projected inside when no chat is open', async () => {
    store.selectedConversation.set(conversation({ id: 'draft-1', title: 'New chat', turns: [], runs: [] }));
    store.selectedId.set('draft-1');
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-new-chat-welcome aura-chat-composer')).not.toBeNull();
    // The welcome's own picker row is the only assistant chip; the composer's options chip is hidden.
    const composer = fixture.debugElement.query((node) => node.nativeElement?.tagName === 'AURA-CHAT-COMPOSER');
    expect((composer.componentInstance as ComposerStub).showOptions).toBe(false);
    expect(el.querySelector('aura-chat-thread')).toBeNull();
    expect(el.querySelector('.chat-header')).toBeNull();
    expect(el.querySelector('section.chat')?.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('shows the All chats page for ?view=all', async () => {
    query.next(convertToParamMap({ view: 'all' }));
    const fixture = await render();
    expect(text(fixture)).toContain('All chats page');
    expect((fixture.nativeElement as HTMLElement).querySelector('aura-chat-thread')).toBeNull();
  });

  it('asks a cold visitor to sign in, and says the session ended only after one was seen', async () => {
    store.authState.set('unauthenticated');
    const fixture = await render();
    expect(text(fixture)).toContain('Sign in to continue');
    expect(text(fixture)).not.toContain('Your session ended');
    button(fixture, 'Sign in')?.click();
    expect(store.login).toHaveBeenCalled();

    store.authState.set('authenticated');
    await flush(fixture);
    store.authState.set('unauthenticated');
    await flush(fixture);
    expect(text(fixture)).toContain('Your session ended');
    expect(button(fixture, 'Sign in again')).toBeDefined();
  });

  it('shows the not-owner page when the account is forbidden', async () => {
    store.authState.set('forbidden');
    const fixture = await render();
    expect(text(fixture)).toContain('This Aura belongs to someone else');
    expect(text(fixture)).toContain('Sam Taylor');
    expect((fixture.nativeElement as HTMLElement).querySelector('aura-chat-composer')).toBeNull();
  });

  it('shows "We can\'t find this chat" with Back to Chats for an unknown chat link', async () => {
    store.notice.set(CHAT_NOT_FOUND_ROUTE_NOTICE);
    const fixture = await render();
    expect(text(fixture)).toContain('We can\'t find this chat');
    const back = button(fixture, 'Back to Chats') as unknown as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/conversation?view=all');
    button(fixture, 'New chat')?.click();
    expect(store.create).toHaveBeenCalled();
  });

  it('shows the archived banner and restores the chat from it', async () => {
    store.selectedConversation.set(conversation({ archivedAt: '2026-11-27T10:00:00Z' }));
    const fixture = await render();
    expect(text(fixture)).toContain('This chat is archived.');
    button(fixture, 'Restore chat')?.click();
    await flush(fixture);
    expect(store.restoreConversation).toHaveBeenCalledWith('chat-1');
    expect(text(fixture)).not.toContain('This chat is archived.');
  });

  it('warns when the assistant is turned off and blocks send', async () => {
    store.selectedAgent.set({ profileId: 'writer', displayName: 'Writer', status: 'disabled' });
    const fixture = await render();
    expect(text(fixture)).toContain('Writer is turned off.');
    expect(fixture.componentInstance.sendBlockedReason()).toContain('assistant that\'s turned on');
    expect(button(fixture, 'Turn it on in Assistants')?.getAttribute('href')).toBe('/agents/writer');
  });

  it('shows the offline strip while the browser is offline', async () => {
    const fixture = await render();
    window.dispatchEvent(new Event('offline'));
    await flush(fixture);
    expect(text(fixture)).toContain('You\'re offline.');
    expect(fixture.componentInstance.sendBlockedReason()).toContain('back online');
    window.dispatchEvent(new Event('online'));
    await flush(fixture);
    expect(text(fixture)).not.toContain('You\'re offline.');
  });

  it('pins and unpins through the store and shows the Pinned pill', async () => {
    const fixture = await render();
    await fixture.componentInstance.togglePin();
    await flush(fixture);
    expect(store.setPinned).toHaveBeenCalledWith('chat-1', true);
    expect(text(fixture)).toContain('Pinned');
    await fixture.componentInstance.togglePin();
    expect(store.setPinned).toHaveBeenLastCalledWith('chat-1', false);
  });

  it('renames in place, validates the name and keeps it on failure', async () => {
    const fixture = await render();
    fixture.componentInstance.startRename();
    await flush(fixture);
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#chat-rename');
    expect(input?.value).toBe('Plan the garden');

    input!.value = '  ';
    input!.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveRename();
    await flush(fixture);
    expect(text(fixture)).toContain('Give the chat a name.');
    expect(store.renameConversation).not.toHaveBeenCalled();

    store.renameConversation.mockResolvedValueOnce(false);
    fixture.componentInstance.renameValue.set('Garden plan');
    await fixture.componentInstance.saveRename();
    await flush(fixture);
    expect(text(fixture)).toContain('Couldn\'t rename the chat.');
    expect(fixture.componentInstance.renameValue()).toBe('Garden plan');

    await fixture.componentInstance.saveRename();
    await flush(fixture);
    expect(store.renameConversation).toHaveBeenLastCalledWith('chat-1', 'Garden plan');
    expect(fixture.componentInstance.renaming()).toBe(false);
  });

  it('archives through the store', async () => {
    const fixture = await render();
    await fixture.componentInstance.archive();
    await flush(fixture);
    expect(store.archiveConversation).toHaveBeenCalledWith('chat-1');
    expect(text(fixture)).toContain('This chat is archived.');
  });

  it('opens the details drawer and hosts one run details dialog', async () => {
    const fixture = await render();
    button(fixture, 'Chat details')?.click();
    await flush(fixture);
    expect(text(fixture)).toContain('Details drawer open');

    fixture.componentInstance.openRunDetails('run-1');
    await flush(fixture);
    expect(text(fixture)).toContain('Run details for run-1');
    expect(text(fixture)).not.toContain('Details drawer open');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('aura-run-details-dialog')).toHaveLength(1);
  });

  it('puts focus on the chat menu button when the control that opened run details is gone', async () => {
    const fixture = await render();
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    fixture.componentInstance.openRunDetails('run-1');
    await flush(fixture);
    opener.remove();
    fixture.componentInstance.closeRunDetails();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(button(fixture, 'Chat menu'));
  });

  it('falls back to the visible shell menu button when the saved opener and the chat menu are hidden', async () => {
    const fixture = await render();
    const shellTrigger = document.createElement('button');
    shellTrigger.setAttribute('aria-label', 'Open menu');
    document.body.append(shellTrigger);
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    fixture.componentInstance.openRunDetails('run-1');
    await flush(fixture);
    opener.style.display = 'none';
    opener.blur();
    (button(fixture, 'Chat menu') as HTMLElement).style.display = 'none';
    fixture.componentInstance.closeRunDetails();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(shellTrigger);
  });

  it('opens run details when the thread asks for them', async () => {
    const fixture = await render();
    const thread = fixture.debugElement.query((node) => node.name === 'aura-chat-thread').componentInstance as ThreadStub;
    thread.openRunDetails.emit('run-9');
    await flush(fixture);
    expect(text(fixture)).toContain('Run details for run-9');
  });
});

describe('ConversationPanelComponent: "Ask about this collection" handoff', () => {
  const fileA = '11111111-1111-4111-8111-111111111111';
  const fileB = '22222222-2222-4222-8222-222222222222';
  let store: ReturnType<typeof handoffStore>;
  let documents: ReturnType<typeof fakeDocuments>;
  let picker: { setSelected: ReturnType<typeof vi.fn> };
  let toastShow: ReturnType<typeof vi.spyOn>;

  function handoffStore() {
    const base = fakeStore();
    const attachments = signal<Record<string, ReadonlyArray<AttachmentSelection>>>({});
    return {
      ...base,
      attachments,
      create: vi.fn(() => {
        base.selectedId.set('draft-1');
        base.selectedConversation.set(conversation({ id: 'draft-1', title: 'New conversation', turns: [], runs: [] }));
      }),
      setDraftAttachmentsFor: vi.fn((id: string, items: ReadonlyArray<AttachmentSelection>) => attachments.update((all) => ({ ...all, [id]: [...items] }))),
      attachmentsFor: (id: string): ReadonlyArray<AttachmentSelection> => attachments()[id] ?? [],
    };
  }

  function fakeDocuments() {
    return {
      documents: signal<{ items: ReadonlyArray<{ id: string }>; nextCursor: string | null }>({ items: [], nextCursor: null }),
      loading: signal(false),
      loadMoreError: signal(false),
      loadMore: vi.fn(async () => undefined),
    };
  }

  beforeEach(() => {
    resetChatPanelTabState();
    store = handoffStore();
    documents = fakeDocuments();
    picker = { setSelected: vi.fn() };
    TestBed.configureTestingModule({
      imports: [ConversationPanelComponent],
      providers: [
        provideRouter([{ path: 'conversation', component: ConversationPanelComponent }, { path: '**', children: [] }]),
        { provide: ConversationStore, useValue: store },
        { provide: DocumentsStore, useValue: documents },
        { provide: ConversationAttachmentStore, useValue: picker },
      ],
    });
    TestBed.overrideComponent(ConversationPanelComponent, {
      set: {
        imports: [
          RouterLink, AllChatsStub, ThreadStub, ComposerStub, WelcomeStub, DetailsStub, RunDetailsStub, ButtonComponent, IconButtonComponent,
          MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuSeparatorComponent, PillComponent, BadgeComponent, TruncateComponent,
          FieldComponent, AuraInputDirective, StatusMessageComponent, LoadingStateComponent, ErrorStateComponent, EmptyStateComponent,
          StatePanelComponent, NotOwnerPageComponent,
        ],
      },
    });
    toastShow = vi.spyOn(TestBed.inject(AuraToastService), 'show');
  });

  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; window.history.replaceState(null, ''); });

  async function navigate(state?: Record<string, unknown>, url = '/conversation'): Promise<RouterTestingHarness> {
    const harness = await RouterTestingHarness.create();
    await TestBed.inject(Router).navigateByUrl(url, state ? { state } : {});
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    return harness;
  }

  const expectNothingApplied = (): void => {
    expect(store.create).not.toHaveBeenCalled();
    expect(store.setDraftAttachmentsFor).not.toHaveBeenCalled();
    expect(picker.setSelected).not.toHaveBeenCalled();
    expect(toastShow).not.toHaveBeenCalled();
  };

  it('opens a draft with the files attached, says so, and drops the state from history', async () => {
    const harness = await navigate({ auraAskAbout: { documentIds: [fileA, fileB], label: 'Garden plans' } });
    const selection = [{ kind: 'document', documentId: fileA }, { kind: 'document', documentId: fileB }];
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(store.setDraftAttachmentsFor).toHaveBeenCalledWith('draft-1', selection);
    expect(picker.setSelected).toHaveBeenCalledWith(selection);
    expect(toastShow).toHaveBeenCalledWith({ message: 'Asking about "Garden plans". Write your question.' });
    expect(window.history.state?.auraAskAbout).toBeUndefined();
    expect(window.location.href).not.toContain(fileA);
    expect((harness.routeNativeElement as HTMLElement).querySelector('aura-new-chat-welcome aura-chat-composer')).not.toBeNull();
  });

  it('applies the handoff once: a later navigation that reuses the page does not repeat it', async () => {
    const harness = await navigate({ auraAskAbout: { documentIds: [fileA], label: 'Trip notes' } });
    await TestBed.inject(Router).navigateByUrl('/conversation?branch=b1');
    harness.detectChanges();
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(toastShow).toHaveBeenCalledTimes(1);
  });

  it('pages the file list until the attached files are listed, so the composer can name and send them', async () => {
    documents.documents.set({ items: [{ id: 'other' }], nextCursor: 'page-2' });
    await navigate({ auraAskAbout: { documentIds: [fileA], label: 'Trip notes' } });
    expect(documents.loadMore).toHaveBeenCalledTimes(1);
  });

  it('drops files the list cannot show and says so, so Send is never silently blocked', async () => {
    documents.documents.set({ items: [{ id: fileA }], nextCursor: 'page-2' });
    documents.loadMoreError.set(true);
    const harness = await navigate({ auraAskAbout: { documentIds: [fileA, fileB], label: 'Trip notes' } });
    harness.detectChanges();
    await harness.fixture.whenStable();
    const kept = [{ kind: 'document', documentId: fileA }];
    expect(store.setDraftAttachmentsFor).toHaveBeenLastCalledWith('draft-1', kept);
    expect(picker.setSelected).toHaveBeenLastCalledWith(kept);
    expect(toastShow).toHaveBeenCalledWith({ message: 'Aura attached 1 of the 2 files. Some older files couldn\'t be attached; add them with Add files.' });
  });

  it('reads the handoff from history when no navigation is running', async () => {
    window.history.replaceState({ navigationId: 3, auraAskAbout: { documentIds: [fileA], label: 'Trip notes' } }, '');
    const fixture = TestBed.createComponent(ConversationPanelComponent);
    fixture.detectChanges();
    await flush(fixture);
    expect(store.setDraftAttachmentsFor).toHaveBeenCalledWith('draft-1', [{ kind: 'document', documentId: fileA }]);
    expect(window.history.state).toEqual({ navigationId: 3 });
  });

  it.each([
    ['more than 8 files', { documentIds: Array.from({ length: 9 }, (_, index) => `00000000-0000-4000-8000-00000000000${index}`), label: 'Big' }],
    ['ids that are not UUIDs', { documentIds: ['not-a-file'], label: 'x' }],
    ['a label that is too long', { documentIds: [fileA], label: 'x'.repeat(201) }],
    ['the wrong shape', 'ask about everything'],
  ])('ignores invalid state (%s) without crashing', async (_name, value) => {
    const harness = await navigate({ auraAskAbout: value });
    expectNothingApplied();
    expect((harness.routeNativeElement as HTMLElement).querySelector('aura-chat-composer')).not.toBeNull();
  });

  it('changes nothing when the page opens without the state', async () => {
    const harness = await navigate();
    expectNothingApplied();
    expect(documents.loadMore).not.toHaveBeenCalled();
    expect((harness.routeNativeElement as HTMLElement).querySelector('h1#chat-title')?.textContent).toContain('Plan the garden');
  });
});
