import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { ConversationAttachmentStore } from '../../conversation-attachments';
import { ConversationStore } from '../../conversation-store';
import { AddFilesDialogComponent } from './add-files-dialog.component';
import { fakeAttachmentStore, fakeConversationStore, fakeDocumentsStore, imageAttachment, setMockFactory } from './composer-test-fakes';

setMockFactory(vi.fn);

function render(options: { documents?: { id: string; filename: string; status?: string }[]; images?: ReturnType<typeof imageAttachment>[] } = {}) {
  const conversation = fakeConversationStore();
  const attachments = fakeAttachmentStore(options.images ?? []);
  const documents = fakeDocumentsStore(options.documents ?? []);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ConversationStore, useValue: conversation.store },
      { provide: ConversationAttachmentStore, useValue: attachments },
      { provide: DocumentsStore, useValue: documents },
    ],
  });
  const fixture = TestBed.createComponent(AddFilesDialogComponent);
  fixture.componentRef.setInput('open', true);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  const button = (text: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
  const tab = (name: string): void => { (Array.from(el.querySelectorAll('[role="tab"]')).find((item) => item.textContent?.trim() === name) as HTMLElement).click(); fixture.detectChanges(); };
  return { fixture, el, button, tab, closed, conversation, attachments, documents };
}

describe('AddFilesDialogComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('opens on Upload with the drop zone, the limits and three tabs', () => {
    const { el } = render();
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(Array.from(el.querySelectorAll('[role="tab"]')).map((item) => item.textContent?.trim())).toEqual(['Upload', 'Files', 'Images']);
    expect(el.textContent).toContain('Drop files here, or');
    expect(el.textContent).toContain('Documents: PDF or Word (.docx), up to 100 MB. Images: PNG, JPEG or WebP, up to 25 MB.');
  });

  it('routes picked files to the right store and refuses other types with a plain reason', async () => {
    const { fixture, el, button, attachments, documents } = render();
    vi.mocked(documents.upload).mockImplementation(async () => {
      documents.uploads.set([{ key: 'u1', filename: 'Offer.pdf', byteCount: 1, mediaType: 'application/pdf', progress: 100, state: 'processing', message: null, documentId: 'doc-9', documentVersion: 1, retryable: false }]);
      return true;
    });
    await fixture.componentInstance.addFiles([new File(['a'], 'Offer.pdf', { type: 'application/pdf' }), new File(['b'], 'Kitchen plan.jpg', { type: 'image/jpeg' }), new File(['c'], 'Old scan 2019.tiff', { type: 'image/tiff' })]);
    fixture.detectChanges();
    expect(documents.upload).toHaveBeenCalledTimes(1);
    expect(attachments.upload).toHaveBeenCalledTimes(1);
    expect(attachments.isSelected({ kind: 'document', documentId: 'doc-9' })).toBe(true);
    expect(el.textContent).toContain("Reading… you can send once it's ready");
    expect(el.textContent).toContain("This file type can't be added. Use PDF, Word, PNG, JPEG or WebP.");
    expect(el.textContent).toContain('1 on the way');
    button('Remove')?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain("This file type can't be added.");
  });

  it('lists ready files with search, selects them and labels the add button', () => {
    const { el, fixture, tab, button } = render({ documents: [{ id: 'd1', filename: 'Rental contract.pdf' }, { id: 'd2', filename: 'Board minutes October.docx' }, { id: 'd3', filename: 'Still reading.pdf', status: 'processing' }] });
    tab('Files');
    const rows = Array.from(el.querySelectorAll<HTMLButtonElement>('.pick-row'));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('PDF · 2.4 MB · added 3 Nov');
    rows[0].click();
    rows[1].click();
    fixture.detectChanges();
    expect(rows[0].getAttribute('aria-pressed')).toBe('true');
    expect(button('Add 2 files')).toBeDefined();
    expect(el.textContent).toContain('2 selected · up to 8 per message');
    const search = el.querySelector('input[type="search"]') as HTMLInputElement;
    search.value = 'board';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('.pick-row')).toHaveLength(1);
    expect(el.textContent).toContain('1 of 2 files');
  });

  it('shows an empty state with Upload a file when nothing is ready', () => {
    const { el, tab, button, fixture } = render();
    tab('Files');
    expect(el.textContent).toContain('No ready files yet');
    button('Upload a file')?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Drop files here, or');
  });

  it('separates a session that ended from a refused access', () => {
    const first = render();
    first.documents.authRequired.set(true);
    first.tab('Files');
    expect(first.el.textContent).toContain('Sign in again to see your files. Nothing was changed.');
    first.button('Sign in again')?.click();
    expect(first.conversation.store.login).toHaveBeenCalled();
    TestBed.resetTestingModule();
    const second = render();
    second.documents.permissionDenied.set(true);
    second.tab('Files');
    expect(second.el.textContent).toContain("You can't open your files from here");
    expect(second.button('Sign in again')).toBeUndefined();
  });

  it('puts the selection back on Cancel', () => {
    const { fixture, el, tab, button, attachments, closed } = render({ documents: [{ id: 'd1', filename: 'Rental contract.pdf' }] });
    tab('Files');
    (el.querySelector('.pick-row') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(attachments.selected()).toHaveLength(1);
    button('Cancel')?.click();
    expect(attachments.setSelected).toHaveBeenLastCalledWith([]);
    expect(closed).toHaveBeenCalled();
  });

  it('asks inline before deleting a saved image and reports a failed delete', async () => {
    const { fixture, el, tab, button, attachments } = render({ images: [imageAttachment('img-1', 'Old boiler label.jpg')] });
    tab('Images');
    button('Delete Old boiler label.jpg')?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Delete Old boiler label.jpg?');
    expect(el.textContent).toContain('Chats that used it will show "Image removed".');
    vi.mocked(attachments.deleteImage).mockResolvedValueOnce('failed');
    button('Delete')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain("Couldn't delete the image. It's still in your library.");
    button('Retry deletion')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(attachments.deleteImage).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain('Old boiler label.jpg was deleted.');
  });

  it('selects a saved image and opens its preview', async () => {
    const { fixture, el, tab, button, attachments } = render({ images: [imageAttachment('img-1', 'Boiler display.jpg')] });
    tab('Images');
    button('Select Boiler display.jpg')?.click();
    fixture.detectChanges();
    expect(attachments.isSelected({ kind: 'image', attachmentId: 'img-1' })).toBe(true);
    expect(button('Add 1 image')).toBeDefined();
    button('Preview Boiler display.jpg')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    const preview = el.querySelector('aura-chat-image-preview img') as HTMLImageElement;
    expect(preview?.getAttribute('src')).toBe('blob:preview-1');
  });

  it('warns at the file limit', () => {
    const { el, fixture, attachments } = render();
    attachments.limitNotice.set('limit');
    fixture.detectChanges();
    expect(el.textContent).toContain('You can add up to 8 files to one message (4 images). Remove one to add another.');
  });
});
