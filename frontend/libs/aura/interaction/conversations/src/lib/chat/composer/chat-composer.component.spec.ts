import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentStore } from '@aura/aura/interaction/agents';
import { PersonaStore } from '@aura/aura/interaction/personas';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { ConversationAttachmentStore } from '../../conversation-attachments';
import { ConversationStore } from '../../conversation-store';
import { ChatComposerComponent } from './chat-composer.component';
import { addFilesLabel, composerFileKind, documentUploadRow, formatBytes, modelOptionText, uploadSummary, visionHint } from './composer-copy';
import {
  RESEARCHER, agentRef, fakeAgentStore, fakeAttachmentStore, fakeConversationStore, fakeDocumentsStore, fakePersonaStore, imageAttachment, setMockFactory,
  type FakeConversationOptions,
} from './composer-test-fakes';

setMockFactory(vi.fn);

function render(options: FakeConversationOptions = {}, extra: { images?: ReturnType<typeof imageAttachment>[]; documents?: { id: string; filename: string }[] } = {}) {
  const conversation = fakeConversationStore(options);
  const attachments = fakeAttachmentStore(extra.images ?? []);
  const documents = fakeDocumentsStore(extra.documents ?? []);
  const agents = fakeAgentStore();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ConversationStore, useValue: conversation.store },
      { provide: ConversationAttachmentStore, useValue: attachments },
      { provide: DocumentsStore, useValue: documents },
      { provide: AgentStore, useValue: agents },
      { provide: PersonaStore, useValue: fakePersonaStore() },
    ],
  });
  const fixture = TestBed.createComponent(ChatComposerComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const box = el.querySelector('textarea') as HTMLTextAreaElement;
  const button = (text: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
  return { fixture, el, box, button, conversation, attachments, documents, agents };
}

function type(box: HTMLTextAreaElement, value: string): void {
  box.value = value;
  box.dispatchEvent(new Event('input'));
}

function key(box: HTMLTextAreaElement, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init });
  box.dispatchEvent(event);
  return event;
}

describe('ChatComposerComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('labels the box, shows the chat options chip and keeps Send off until there is text', () => {
    const { el, box, button, fixture } = render();
    expect(el.querySelector(`label[for="${box.id}"]`)?.textContent?.trim()).toBe('Message Aura');
    expect(button('Chat options: Home helper')).toBeDefined();
    expect(button('Send message')?.disabled).toBe(true);
    type(box, 'Hello');
    fixture.detectChanges();
    expect(button('Send message')?.disabled).toBe(false);
  });

  it('sends on Enter and keeps Shift+Enter for a new line', () => {
    const { box, fixture, conversation } = render({ draft: 'Compare these offers' });
    fixture.detectChanges();
    const shifted = key(box, { shiftKey: true });
    expect(shifted.defaultPrevented).toBe(false);
    expect(conversation.store.send).not.toHaveBeenCalled();
    const plain = key(box, {});
    expect(plain.defaultPrevented).toBe(true);
    expect(conversation.store.send).toHaveBeenCalledTimes(1);
    expect(conversation.store.setDraftAttachments).toHaveBeenCalled();
  });

  it('turns Send into Stop while Aura answers', () => {
    const { button, conversation } = render({ runState: 'working' });
    expect(button('Send message')).toBeUndefined();
    button('Stop the answer')?.click();
    expect(conversation.store.stop).toHaveBeenCalled();
  });

  it('disables the box on an archived chat', () => {
    const { box, button } = render({ archived: true });
    expect(box.disabled).toBe(true);
    expect(box.placeholder).toBe('This chat is archived. Restore it to reply.');
    expect(button('Add files')?.disabled).toBe(true);
  });

  it('shows picked files as chips and removes them', () => {
    const { el, fixture, attachments, documents } = render({}, { documents: [{ id: 'doc-1', filename: 'Rental contract.pdf' }] });
    attachments.selected.set([{ kind: 'document', documentId: 'doc-1' }]);
    fixture.detectChanges();
    const chip = el.querySelector('.chip');
    expect(chip?.textContent).toContain('Rental contract.pdf');
    (el.querySelector('button[aria-label="Remove Rental contract.pdf"]') as HTMLButtonElement).click();
    expect(attachments.remove).toHaveBeenCalledWith({ kind: 'document', documentId: 'doc-1' });
    expect(documents.load).toHaveBeenCalled();
  });

  it('holds Send while a file uploads and offers Try again when it fails', () => {
    const { el, box, button, fixture, documents } = render({ draft: 'Read this' });
    documents.uploads.set([{ key: 'u1', filename: 'Heat pump quote.pdf', byteCount: 1, mediaType: 'application/pdf', progress: 62, state: 'uploading', message: null, documentId: null, documentVersion: null, retryable: false }]);
    fixture.detectChanges();
    expect(el.textContent).toContain('Uploading… 62%');
    expect(button('Send message')?.disabled).toBe(true);
    documents.uploads.set([{ key: 'u1', filename: 'Heat pump quote.pdf', byteCount: 1, mediaType: 'application/pdf', progress: 0, state: 'failed', message: null, documentId: null, documentVersion: null, retryable: false, file: new File(['x'], 'Heat pump quote.pdf') }]);
    fixture.detectChanges();
    expect(el.textContent).toContain('Upload stopped. Check your connection.');
    button('Try again')?.click();
    expect(documents.retryUpload).toHaveBeenCalledWith('u1');
    expect(box).toBeTruthy();
  });

  it('explains when the model cannot look at images, without naming the model', () => {
    const { el, fixture, attachments, button } = render({ draft: 'What is this?' }, { images: [imageAttachment('img-1', 'Boiler display.jpg')] });
    attachments.selected.set([{ kind: 'image', attachmentId: 'img-1' }]);
    fixture.detectChanges();
    const hint = el.querySelector('.vision') as HTMLElement;
    expect(hint.textContent).toContain("Home helper can't look at images. Choose a model that can in Chat options › Advanced, or remove the image.");
    expect(hint.textContent).not.toContain('llama');
    expect(hint.getAttribute('title')).toContain('LLaVA 13B');
    expect(button('Send message')?.disabled).toBe(true);
  });

  it('shows the default model banner when the chat model is not available', () => {
    const { el } = render({ modelId: 'old:1b' });
    expect(el.textContent).toContain("Home helper's default model isn't available.");
    expect(el.querySelector('a[href="/settings/advanced"]')).not.toBeNull();
    expect(el.querySelector('.attention')).not.toBeNull();
  });

  it('opens Chat options above the chip and applies an assistant switch through the confirm', async () => {
    const { el, fixture, button, conversation } = render();
    button('Chat options: Home helper')?.click();
    fixture.detectChanges();
    const popover = el.querySelector('.popover[role="dialog"]') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain('Changes apply to your next message.');
    const researcher = Array.from(popover.querySelectorAll<HTMLInputElement>('input[type="radio"]')).find((input) => input.value === RESEARCHER.id) as HTMLInputElement;
    researcher.click();
    researcher.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const apply = Array.from(popover.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Apply changes') as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    apply.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(conversation.store.stageConfiguration).toHaveBeenCalledWith(agentRef(RESEARCHER), null, true);
    expect(el.querySelector('.popover')).toBeNull();
    expect(el.textContent).toContain('Switch this chat to Researcher?');
    expect(el.textContent).toContain('Assistant: Home helper → Researcher');
    const confirm = Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Switch assistant') as HTMLButtonElement;
    confirm.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(conversation.store.confirmConfigurationChange).toHaveBeenCalled();
    expect(conversation.selected().agent?.profileId).toBe(RESEARCHER.id);
    expect(Array.from(el.querySelectorAll('button')).some((item) => item.textContent?.trim() === 'Switch assistant')).toBe(false);
  });

  it('keeps the confirm open with the old setup named when the switch fails', async () => {
    const { el, fixture, button, conversation } = render();
    vi.mocked(conversation.store.confirmConfigurationChange).mockImplementationOnce(async () => { conversation.pendingConfiguration.set(null); });
    conversation.store.stageConfiguration(agentRef(RESEARCHER), null, true);
    fixture.detectChanges();
    button('Switch assistant')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain("Couldn't switch the assistant. This chat still uses Home helper.");
    const confirm = el.querySelector('aura-chat-change-setup-dialog') as HTMLElement;
    const buttons = Array.from(confirm.querySelectorAll('button'));
    expect(buttons.some((item) => item.textContent?.trim() === 'Try again')).toBe(true);
    (buttons.find((item) => item.textContent?.trim() === 'Cancel') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(conversation.store.cancelPendingConfiguration).toHaveBeenCalled();
    expect(confirm.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('opens Add files from the paperclip button', () => {
    const { el, fixture, button } = render();
    button('Add files')?.click();
    fixture.detectChanges();
    expect(el.querySelector('aura-chat-add-files dialog')?.hasAttribute('open')).toBe(true);
  });
});

describe('composer copy helpers', () => {
  it('sorts files into documents, images and refused types', () => {
    expect(composerFileKind({ name: 'Offer.PDF', type: '' })).toBe('document');
    expect(composerFileKind({ name: 'Notes.docx', type: '' })).toBe('document');
    expect(composerFileKind({ name: 'Kitchen plan.jpg', type: 'image/jpeg' })).toBe('image');
    expect(composerFileKind({ name: 'Old scan 2019.tiff', type: 'image/tiff' })).toBe('unsupported');
  });

  it('formats sizes, upload rows, summaries and button labels in plain words', () => {
    expect(formatBytes(2_400_000)).toBe('2.4 MB');
    expect(formatBytes(820_000)).toBe('820 KB');
    expect(documentUploadRow({ key: 'k', filename: 'a.pdf', byteCount: 1, mediaType: 'application/pdf', progress: 0, state: 'processing', message: null, documentId: 'd', documentVersion: 1, retryable: false }).text).toBe("Reading… you can send once it's ready");
    expect(uploadSummary([{ key: 'a', source: 'image', filename: 'a', phase: 'ready', progress: null, text: '', canRetry: false }, { key: 'b', source: 'document', filename: 'b', phase: 'working', progress: 5, text: '', canRetry: false }])).toBe('1 ready · 1 on the way');
    expect(addFilesLabel(2, 0)).toBe('Add 2 files');
    expect(addFilesLabel(0, 1)).toBe('Add 1 image');
    expect(addFilesLabel(0, 0)).toBe('Done');
    expect(visionHint('')).toContain('This assistant');
    expect(modelOptionText({ displayName: 'LLaVA 13B', selectable: true, capabilities: ['vision'] })).toBe('LLaVA 13B · can see images');
  });
});
