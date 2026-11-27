import { signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { ApprovalStore } from '@aura/aura/governance/approvals';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationAttachmentStore } from '../../conversation-attachments';
import { ConversationResearchActivityApi } from '../../conversation-research-activity-api';
import { ConversationStore, type ConversationTurn } from '../../conversation-store';
import { ChatThreadComponent } from './chat-thread.component';

beforeAll(() => {
  try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }
});

const flush = async (fixture: ComponentFixture<unknown>): Promise<void> => {
  for (let i = 0; i < 3; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve)); fixture.detectChanges(); }
};

function makeRun(id: string, status: string, extra: Record<string, unknown> = {}) {
  return { id, status, retryOfRunId: null, ...extra };
}

function fakeStore() {
  const branch = signal({ summaries: [] as Array<{ id: string }>, activeId: null as string | null, nextCursor: null, loading: false, error: null as string | null, errorAction: null as { kind: string } | null, editingMessageId: null as string | null, editDraft: '' });
  const conversation = signal({
    id: 'c1', title: 'Chat', turns: [] as ConversationTurn[], archivedAt: null as string | null, currentRun: null as { id: string } | null, retryableRun: null as { id: string } | null,
    runs: [] as ReturnType<typeof makeRun>[], assignments: [] as unknown[], personaAssignments: [] as unknown[], agent: null,
  });
  const runState = signal<'idle' | 'working' | 'waiting' | 'interrupted' | 'error'>('idle');
  const draft = signal('');
  const orphaned = signal<string | null>(null);
  return {
    branch, conversation, runStateSignal: runState, draftSignal: draft, orphaned,
    loading: signal(false),
    authState: signal('authenticated'),
    selectedId: signal('c1'),
    selected: () => conversation(),
    selectedBranch: () => branch(),
    runState: () => runState(),
    draft: () => draft(),
    memoryActivityNotice: signal<string | null>(null),
    branchAnnouncement: signal(''),
    agentForTurn: () => ({ displayName: 'Aura' }),
    toolActivitiesForRun: () => [],
    thinkingForRun: () => null,
    orphanedEditDraftFor: () => orphaned(),
    attachmentsForTurn: () => [],
    memoryPopupRecord: () => null, memoryPopupIsLoading: () => false, memoryPopupError: () => null,
    loadMemoryPopup: vi.fn(async () => undefined),
    retryMemoryActivity: vi.fn(async () => undefined),
    beginEditMessage: vi.fn((id: string) => branch.update((value) => ({ ...value, editingMessageId: id, editDraft: 'Original question' }))),
    cancelEditMessage: vi.fn(() => branch.update((value) => ({ ...value, editingMessageId: null, editDraft: '' }))),
    updateEditDraft: vi.fn((text: string) => branch.update((value) => ({ ...value, editDraft: text }))),
    editAndBranch: vi.fn(async () => { branch.update((value) => ({ ...value, editingMessageId: null, editDraft: '' })); return true; }),
    retryBranchAction: vi.fn(async () => true),
    navigateBranch: vi.fn(async () => true),
    regenerateAssistant: vi.fn(async () => true),
    retry: vi.fn(),
    retryRunById: vi.fn(),
    saveAnswerToLibrary: vi.fn(async () => ({ artifactId: 'art-1', title: 'Answer' })),
    restoreOrphanedEditDraft: vi.fn(() => true),
    dismissOrphanedEditDraft: vi.fn(),
  };
}

type FakeStore = ReturnType<typeof fakeStore>;

const userTurn: ConversationTurn = { id: 'm1', role: 'user', text: 'Which offer is cheapest?' };
const answerTurn: ConversationTurn = { id: 'm2', role: 'assistant', text: 'The **variable** offer is cheapest.', runId: 'r1' };

describe('ChatThreadComponent', () => {
  let store: FakeStore;
  let approvals: { start: ReturnType<typeof vi.fn>; forConversation: ReturnType<typeof vi.fn>; inspect: ReturnType<typeof vi.fn>; approve: ReturnType<typeof vi.fn>; reject: ReturnType<typeof vi.fn> };
  let toasts: AuraToastService;

  beforeEach(() => {
    store = fakeStore();
    approvals = { start: vi.fn(async () => undefined), forConversation: vi.fn(() => []), inspect: vi.fn(async () => ({ id: 'a1' })), approve: vi.fn(async () => true), reject: vi.fn(async () => true) };
    TestBed.configureTestingModule({
      imports: [ChatThreadComponent],
      providers: [
        provideRouter([]),
        { provide: ConversationStore, useValue: store },
        { provide: ApprovalStore, useValue: approvals },
        { provide: ConversationAttachmentStore, useValue: { preview: vi.fn(async () => null), revokePreview: vi.fn() } },
        { provide: ConversationResearchActivityApi, useValue: { getTask: vi.fn(() => new Promise(() => undefined)) } },
      ],
    });
    toasts = TestBed.inject(AuraToastService);
  });

  afterEach(() => { toasts.clear(); TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  function render(turns: ConversationTurn[] = [userTurn, answerTurn], runs = [makeRun('r1', 'completed')]): ComponentFixture<ChatThreadComponent> {
    store.conversation.update((value) => ({ ...value, turns, runs }));
    const fixture = TestBed.createComponent(ChatThreadComponent);
    fixture.detectChanges();
    return fixture;
  }
  const buttons = (fixture: ComponentFixture<unknown>, text: string): HTMLButtonElement[] =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).filter((button) => button.textContent?.includes(text)) as HTMLButtonElement[];

  it('shows skeleton bubbles while the chat loads', () => {
    store.loading.set(true);
    const fixture = render([]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Opening your chat');
    expect((fixture.nativeElement as HTMLElement).querySelector('aura-skeleton')).not.toBeNull();
  });

  it('renders the user message, the answer and the answer actions', () => {
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[aria-label="Your message"]')?.textContent).toContain('Which offer is cheapest?');
    expect(el.querySelector('aura-safe-markdown')).not.toBeNull();
    expect(el.querySelector('[aria-label="Copy answer"]')).not.toBeNull();
    expect(buttons(fixture, 'Try again')).toHaveLength(1);
    expect(buttons(fixture, 'Save to Library')[0].textContent).toContain('NEW');
    expect(el.querySelector('[aria-label="Edit your message"]')).not.toBeNull();
    expect(approvals.start).toHaveBeenCalled();
  });

  it('copies an answer and confirms with a toast', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const fixture = render();
    ((fixture.nativeElement as HTMLElement).querySelector('[aria-label="Copy answer"]') as HTMLButtonElement).click();
    await flush(fixture);
    expect(writeText).toHaveBeenCalledWith(answerTurn.text);
    expect(toasts.toasts().map((toast) => toast.message)).toContain('Copied');
  });

  it('saves an answer to the Library and offers to open it', async () => {
    const show = vi.spyOn(toasts, 'show');
    const fixture = render();
    buttons(fixture, 'Save to Library')[0].click();
    await flush(fixture);
    expect(store.saveAnswerToLibrary).toHaveBeenCalledWith('m2');
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Saved to Made by Aura', actionLabel: 'Open' }));
  });

  it('keeps nothing changed when saving fails', async () => {
    store.saveAnswerToLibrary.mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 409 }));
    const fixture = render();
    buttons(fixture, 'Save to Library')[0].click();
    await flush(fixture);
    const toast = toasts.toasts().at(-1);
    expect(toast?.tone).toBe('danger');
    expect(toast?.message).toContain('still being written');
    expect(buttons(fixture, 'Save to Library')[0].disabled).toBe(false);
  });

  it('switches answer versions with Previous and Next', async () => {
    store.branch.update((value) => ({ ...value, summaries: [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }], activeId: 'b2' }));
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.version-label')?.textContent).toContain('Version 2 of 3');
    (el.querySelector('[aria-label="Previous version"]') as HTMLButtonElement).click();
    await flush(fixture);
    expect(store.navigateBranch).toHaveBeenCalledWith(-1);
  });

  it('says when a version could not load and offers Try again', async () => {
    store.branch.update((value) => ({ ...value, summaries: [{ id: 'b1' }, { id: 'b2' }], activeId: 'b2', error: 'x', errorAction: { kind: 'select' } }));
    const fixture = render();
    expect((fixture.nativeElement as HTMLElement).querySelector('.inline-error')?.textContent).toContain("Couldn't load that version. You're still seeing version 2 of 2.");
    buttons(fixture, 'Try again').at(-1)?.click();
    await flush(fixture);
    expect(store.retryBranchAction).toHaveBeenCalled();
  });

  it('shows the failure with Try again and Details when Aura could not answer', () => {
    store.runStateSignal.set('error');
    store.conversation.update((value) => ({ ...value, retryableRun: { id: 'r2' } }));
    const fixture = render([userTurn], [makeRun('r2', 'failed')]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain("Aura couldn't answer.");
    let details: string | null = null;
    fixture.componentInstance.openRunDetails.subscribe((id) => (details = id));
    buttons(fixture, 'Try again')[0].click();
    buttons(fixture, 'Details')[0].click();
    expect(store.retry).toHaveBeenCalled();
    expect(details).toBe('r2');
  });

  it('shows thinking dots before the first word, then streams without answer actions', () => {
    store.runStateSignal.set('working');
    store.conversation.update((value) => ({ ...value, currentRun: { id: 'r3' } }));
    const fixture = render([userTurn], [makeRun('r3', 'running')]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Aura is thinking…');
    store.conversation.update((value) => ({ ...value, turns: [userTurn, { id: 'm3', role: 'assistant', text: 'For 12 km', runId: 'r3' }] }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Aura is thinking…');
    expect(el.querySelector('.has-caret')).not.toBeNull();
    expect(el.querySelector('[aria-label="Copy answer"]')).toBeNull();
  });

  it('labels a stopped answer and offers Continue and Start over', async () => {
    const stopped: ConversationTurn = { ...answerTurn, state: 'partial' };
    const fixture = render([userTurn, stopped], [makeRun('r1', 'canceled')]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Stopped early');
    buttons(fixture, 'Continue')[0].click();
    expect(store.retryRunById).toHaveBeenCalledWith('c1', 'r1');
    buttons(fixture, 'Start over')[0].click();
    await flush(fixture);
    expect(store.regenerateAssistant).toHaveBeenCalledWith('m2');
  });

  it('opens the editor on Edit and saves a new version', async () => {
    const fixture = render();
    ((fixture.nativeElement as HTMLElement).querySelector('[aria-label="Edit your message"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const textarea = (fixture.nativeElement as HTMLElement).querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('Original question');
    buttons(fixture, 'Save and get new answer')[0].click();
    await flush(fixture);
    expect(store.editAndBranch).toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelector('textarea')).toBeNull();
  });

  it('turns Edit off on archived chats and says why', () => {
    store.conversation.update((value) => ({ ...value, archivedAt: '2026-11-01T10:00:00Z' }));
    const fixture = render();
    const edit = (fixture.nativeElement as HTMLElement).querySelector('[aria-label="Edit your message"]') as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(edit.title).toBe('Restore the chat to edit messages');
  });

  it('shows Try again off with a tooltip on archived chats instead of hiding it', () => {
    store.conversation.update((value) => ({ ...value, archivedAt: '2026-11-01T10:00:00Z' }));
    const fixture = render();
    const retry = buttons(fixture, 'Try again');
    expect(retry).toHaveLength(1);
    expect(retry[0].disabled).toBe(true);
    expect(retry[0].title).toBe('Restore the chat to get a new answer');
    retry[0].click();
    expect(store.regenerateAssistant).not.toHaveBeenCalled();
    // Copy and Save to Library stay usable.
    expect(((fixture.nativeElement as HTMLElement).querySelector('[aria-label="Copy answer"]') as HTMLButtonElement).disabled).toBe(false);
    expect(buttons(fixture, 'Save to Library')[0].disabled).toBe(false);
  });

  it('shows the failure Try again off with a tooltip on archived chats', () => {
    store.runStateSignal.set('error');
    store.conversation.update((value) => ({ ...value, archivedAt: '2026-11-01T10:00:00Z', retryableRun: { id: 'r2' } }));
    const fixture = render([userTurn], [makeRun('r2', 'failed')]);
    const retry = buttons(fixture, 'Try again');
    expect(retry).toHaveLength(1);
    expect(retry[0].disabled).toBe(true);
    expect(retry[0].title).toBe('Restore the chat to get a new answer');
    retry[0].click();
    expect(store.retry).not.toHaveBeenCalled();
  });

  it('keeps Try again on and without a tooltip on chats that are not archived', () => {
    const fixture = render();
    const retry = buttons(fixture, 'Try again')[0];
    expect(retry.disabled).toBe(false);
    expect(retry.hasAttribute('title')).toBe(false);
  });

  it('has no image loading status while no image preview is open', () => {
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-dialog aura-loading-state')).toBeNull();
    expect(el.textContent).not.toContain('Loading the image');
    expect(el.textContent).not.toContain('Still loading');
  });

  it('shows the image loading status only while the preview loads, then clears it', async () => {
    let resolve: (url: string | null) => void = () => undefined;
    const attachments = TestBed.inject(ConversationAttachmentStore) as unknown as { preview: ReturnType<typeof vi.fn> };
    attachments.preview.mockImplementation(() => new Promise<string | null>((done) => { resolve = done; }));
    const image = { linkId: 'l1', sourceId: 's1', kind: 'image', availability: 'available', displayFilename: 'photo.png' };
    const withImage = { ...userTurn, attachments: [image] } as unknown as ConversationTurn;
    const fixture = render([withImage, answerTurn]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Loading the image');
    (el.querySelector('[aria-label="Preview photo.png"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('aura-dialog aura-loading-state')?.textContent).toContain('Loading the image');
    resolve(null);
    await flush(fixture);
    expect(el.querySelector('aura-dialog aura-loading-state')).toBeNull();
    expect(el.textContent).toContain("This image can't be shown right now.");
    fixture.componentInstance.closePreview(false);
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Loading the image');
    expect(el.textContent).not.toContain("This image can't be shown right now.");
  });

  it('shows the recovered edit notice with an inline discard confirm', () => {
    store.orphaned.set('We also get an electric car in spring');
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('You have an unsent edit from earlier.');
    buttons(fixture, 'Discard')[0].click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Discard this edit?');
    buttons(fixture, 'Discard edit')[0].click();
    expect(store.dismissOrphanedEditDraft).toHaveBeenCalled();
  });

  it('places a confirmation card under its answer and creates the reminder', async () => {
    const approval = { id: 'a1', runId: 'r1', conversationId: 'c1', toolId: 'reminder.create', status: 'pending', expiresAt: '2026-11-27T09:00:00Z' };
    approvals.forConversation.mockReturnValue([approval]);
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Create this reminder?');
    buttons(fixture, 'Create reminder')[0].click();
    await flush(fixture);
    expect(approvals.inspect).toHaveBeenCalledWith('a1');
    expect(approvals.approve).toHaveBeenCalledWith(approval);
    approvals.forConversation.mockReturnValue([]);
    store.conversation.update((value) => ({ ...value }));
    fixture.detectChanges();
    expect(el.textContent).toContain('Reminder created.');
  });

  it('offers Jump to latest after scrolling up', () => {
    const fixture = render();
    const host = fixture.nativeElement as HTMLElement;
    Object.defineProperty(host, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(host, 'clientHeight', { value: 500, configurable: true });
    host.scrollTop = 100;
    host.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    const jump = buttons(fixture, 'Jump to latest')[0];
    expect(jump).toBeDefined();
    jump.click();
    fixture.detectChanges();
    expect(buttons(fixture, 'Jump to latest')).toHaveLength(0);
  });

  it('shows a switch marker in plain words', () => {
    store.conversation.update((value) => ({ ...value, assignments: [{ afterMessageId: 'm2', reason: 'manual_switch', agent: { displayName: 'Researcher' } }] }));
    const fixture = render();
    expect((fixture.nativeElement as HTMLElement).querySelector('.marker')?.textContent).toContain('Switched to Researcher');
  });


  it('moves focus into the editor on Edit and back to Edit on Cancel', async () => {
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[aria-label="Edit your message"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);
    const textarea = el.querySelector('textarea') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(textarea);
    buttons(fixture, 'Cancel')[0].click();
    fixture.detectChanges();
    await flush(fixture);
    expect(store.cancelEditMessage).toHaveBeenCalled();
    expect(el.querySelector('textarea')).toBeNull();
    expect(document.activeElement?.id).toBe('edit-message-m1');
  });

  it('returns focus to Edit after saving a new version', async () => {
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[aria-label="Edit your message"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await flush(fixture);
    buttons(fixture, 'Save and get new answer')[0].click();
    // Let the save resolve, then render (as the app does) before the focus timer runs.
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    fixture.detectChanges();
    await flush(fixture);
    expect(store.editAndBranch).toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('edit-message-m1');
  });
});
