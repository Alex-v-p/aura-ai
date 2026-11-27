import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversationStore, type ConversationTurn } from '../../conversation-store';
import { ChatMessageEditComponent } from './chat-message-edit.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

const turn: ConversationTurn = { id: 'm1', role: 'user', text: 'Compare these', attachments: [{ kind: 'document', sourceId: 'doc-1', displayFilename: 'Offer.pdf', availability: 'available' } as never] };

function render(editDraft = 'Compare these', extra: Record<string, unknown> = {}) {
  const branch = signal({ loading: false, error: null as string | null, errorAction: null as { kind: string } | null, editDraft, editingMessageId: 'm1', ...extra });
  const store = {
    selectedBranch: () => branch(),
    attachmentsForTurn: () => [{ kind: 'document', documentId: 'doc-1' }],
    updateEditDraft: vi.fn((value: string) => branch.update((b) => ({ ...b, editDraft: value }))),
    cancelEditMessage: vi.fn(),
    editAndBranch: vi.fn(async () => true),
    retryBranchAction: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({ imports: [ChatMessageEditComponent], providers: [{ provide: ConversationStore, useValue: store }] });
  const fixture = TestBed.createComponent(ChatMessageEditComponent);
  fixture.componentRef.setInput('turn', turn);
  fixture.detectChanges();
  return { fixture, store, branch };
}
const button = (el: HTMLElement, text: string): HTMLButtonElement => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(text)) as HTMLButtonElement;

describe('ChatMessageEditComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('turns Save off with a hint when the text is empty', () => {
    const { fixture } = render('');
    const el = fixture.nativeElement as HTMLElement;
    expect(button(el, 'Save and get new answer').disabled).toBe(true);
    expect(el.textContent).toContain('Type a message to get a new answer.');
  });

  it('sends the remaining files when saving', async () => {
    const { fixture, store } = render();
    const el = fixture.nativeElement as HTMLElement;
    let result: string | null = null;
    fixture.componentInstance.finished.subscribe((value) => (result = value));
    (el.querySelector('[aria-label="Remove Offer.pdf"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    button(el, 'Save and get new answer').click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(store.editAndBranch).toHaveBeenCalledWith([]);
    expect(result).toBe('saved');
  });

  it('keeps the text and offers Try again after a failure', () => {
    const { fixture } = render('Edited text', { error: 'failed', errorAction: { kind: 'edit' } });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain("Couldn't create the new answer. Your edit is still here.");
    expect((el.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Edited text');
    expect(button(el, 'Try again')).toBeDefined();
  });

  it('cancels with Escape', () => {
    const { fixture, store } = render();
    (fixture.nativeElement as HTMLElement).querySelector('textarea')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(store.cancelEditMessage).toHaveBeenCalled();
  });
});
