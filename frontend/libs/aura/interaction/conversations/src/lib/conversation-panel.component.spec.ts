import { Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { TestBed, getTestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, RouterLink, convertToParamMap, provideRouter } from '@angular/router';
import {
  AuraInputDirective, BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent, IconButtonComponent,
  LoadingStateComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, NotOwnerPageComponent,
  PillComponent, StatePanelComponent, StatusMessageComponent, TruncateComponent,
} from '@aura/shared/ui';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_NOT_FOUND_ROUTE_NOTICE, ConversationPanelComponent, chatPageState, chatRenameError, resetChatPanelTabState,
} from './conversation-panel.component';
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
    expect(button(fixture, 'Back to Chats')).toBeDefined();
  });

  it('shows the new-chat welcome with the composer projected inside when no chat is open', async () => {
    store.selectedConversation.set(conversation({ id: 'draft-1', title: 'New chat', turns: [], runs: [] }));
    store.selectedId.set('draft-1');
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-new-chat-welcome aura-chat-composer')).not.toBeNull();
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

  it('opens run details when the thread asks for them', async () => {
    const fixture = await render();
    const thread = fixture.debugElement.query((node) => node.name === 'aura-chat-thread').componentInstance as ThreadStub;
    thread.openRunDetails.emit('run-9');
    await flush(fixture);
    expect(text(fixture)).toContain('Run details for run-9');
  });
});
