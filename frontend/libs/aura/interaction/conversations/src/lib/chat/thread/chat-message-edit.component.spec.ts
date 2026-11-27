import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AttachmentSelection } from '../../conversation-attachments';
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

describe('ChatMessageEditComponent focus and files per message', () => {
  afterEach(() => TestBed.resetTestingModule());

  const turnA: ConversationTurn = {
    id: 'a', role: 'user', text: 'First question',
    attachments: [
      { kind: 'image', sourceId: 'image-a1', displayFilename: 'Boiler display.jpg', availability: 'available' } as never,
      { kind: 'document', sourceId: 'doc-a2', displayFilename: 'Heat pump quote.pdf', availability: 'available' } as never,
    ],
  };
  const turnB: ConversationTurn = { id: 'b', role: 'user', text: 'Second question', attachments: [{ kind: 'image', sourceId: 'image-b1', displayFilename: 'Meter.jpg', availability: 'available' } as never] };
  const files: Record<string, ReadonlyArray<AttachmentSelection>> = {
    a: [{ kind: 'image', attachmentId: 'image-a1' }, { kind: 'document', documentId: 'doc-a2' }],
    b: [{ kind: 'image', attachmentId: 'image-b1' }],
  };

  function renderTurn(first: ConversationTurn, extra: Record<string, unknown> = {}) {
    const branch = signal({ loading: false, error: null as string | null, errorAction: null as { kind: string } | null, editDraft: 'Edited question', editingMessageId: first.id, ...extra });
    const store = {
      selectedBranch: () => branch(),
      attachmentsForTurn: vi.fn((id: string) => files[id] ?? []),
      updateEditDraft: vi.fn(),
      cancelEditMessage: vi.fn(),
      editAndBranch: vi.fn(async () => true),
      retryBranchAction: vi.fn(async () => true),
    };
    TestBed.configureTestingModule({ imports: [ChatMessageEditComponent], providers: [{ provide: ConversationStore, useValue: store }] });
    const fixture = TestBed.createComponent(ChatMessageEditComponent);
    fixture.componentRef.setInput('turn', first);
    fixture.detectChanges();
    return { fixture, store, el: fixture.nativeElement as HTMLElement };
  }
  const names = (el: HTMLElement): string[] => Array.from(el.querySelectorAll('.file-name')).map((item) => item.textContent?.trim() ?? '');

  it('moves focus into the message box with the cursor at the end', async () => {
    const { el } = renderTurn(turnA);
    await Promise.resolve();
    await Promise.resolve();
    const textarea = el.querySelector('textarea') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe('Edited question'.length);
    expect(el.querySelector(`label[for="${textarea.id}"]`)?.textContent?.trim()).toBe('Edit your message');
  });

  it('tells the thread the edit was cancelled so focus can go back to Edit', () => {
    const { fixture, el, store } = renderTurn(turnA);
    let result: string | null = null;
    fixture.componentInstance.finished.subscribe((value) => (result = value));
    button(el, 'Cancel').click();
    expect(store.cancelEditMessage).toHaveBeenCalled();
    expect(result).toBe('cancelled');
  });

  it('shows each message its own files across A to B to A and keeps a removal on A', async () => {
    const { fixture, el, store } = renderTurn(turnA);
    expect(names(el)).toEqual(['Boiler display.jpg', 'Heat pump quote.pdf']);
    (el.querySelector('[aria-label="Remove Heat pump quote.pdf"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(names(el)).toEqual(['Boiler display.jpg']);
    fixture.componentRef.setInput('turn', turnB);
    fixture.detectChanges();
    expect(names(el)).toEqual(['Meter.jpg']);
    fixture.componentRef.setInput('turn', turnA);
    fixture.detectChanges();
    expect(names(el)).toEqual(['Boiler display.jpg']);
    button(el, 'Save and get new answer').click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(store.editAndBranch).toHaveBeenCalledWith([{ kind: 'image', attachmentId: 'image-a1' }]);
  });

  it('keeps the remaining files when trying the edit again', async () => {
    const { fixture, el, store } = renderTurn(turnA, { error: 'failed', errorAction: { kind: 'edit' } });
    (el.querySelector('[aria-label="Remove Boiler display.jpg"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    button(el, 'Try again').click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(store.retryBranchAction).toHaveBeenCalledWith([{ kind: 'document', documentId: 'doc-a2' }]);
    expect(store.editAndBranch).not.toHaveBeenCalled();
  });
});
