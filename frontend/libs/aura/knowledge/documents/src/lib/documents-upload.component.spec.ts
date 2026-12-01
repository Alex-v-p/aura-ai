import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { readFileSync } from 'node:fs';
import { signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DocumentUploadItem } from './documents-models';
import { DocumentsStore } from './documents-store';
import { DocumentsUploadComponent, uploadRow, uploadsCount } from './documents-upload.component';

const template = readFileSync('libs/aura/knowledge/documents/src/lib/documents-upload.component.html', 'utf8');

const item = (key: string, patch: Partial<DocumentUploadItem> = {}): DocumentUploadItem => ({
  key, filename: `${key}.pdf`, byteCount: 860 * 1024, mediaType: 'application/pdf', progress: 0, state: 'creating',
  message: null, documentId: null, documentVersion: null, retryable: false, rejection: null, failure: null, ...patch,
});

function mockStore(items: ReadonlyArray<DocumentUploadItem> = []) {
  return {
    uploads: signal<ReadonlyArray<DocumentUploadItem>>(items),
    upload: vi.fn(async (_file: File) => true),
    cancelUpload: vi.fn(), retryUpload: vi.fn(), removeUpload: vi.fn(),
  };
}
type MockStore = ReturnType<typeof mockStore>;
const toastMock = () => ({ show: vi.fn((_options: { message: string; actionLabel?: string; action?: () => void }) => undefined) });

function render(store: MockStore, toast = toastMock()): ComponentFixture<DocumentsUploadComponent> {
  TestBed.configureTestingModule({ imports: [DocumentsUploadComponent], providers: [provideRouter([]), { provide: DocumentsStore, useValue: store }, { provide: AuraToastService, useValue: toast }] });
  TestBed.overrideComponent(DocumentsUploadComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styleUrls: undefined, styles: [] } });
  const fixture = TestBed.createComponent(DocumentsUploadComponent);
  fixture.detectChanges();
  return fixture;
}

const host = (fixture: ComponentFixture<unknown>): HTMLElement => fixture.nativeElement as HTMLElement;
const text = (element: Element): string => element.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const button = (fixture: ComponentFixture<unknown>, label: string): HTMLButtonElement | undefined =>
  Array.from(host(fixture).querySelectorAll('button')).find((element) => text(element) === label);

function dragEvent(type: string, fileCount: number | null): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const items = fileCount === null ? undefined : Array.from({ length: fileCount }, () => ({ kind: 'file' }));
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], items, files: [], dropEffect: 'none' } });
  return event;
}

beforeAll(() => resolveComponentResources(async (url) => readFileSync(`libs/aura/knowledge/documents/src/lib/${url.replace(/^\.\//, '')}`, 'utf8')));

describe('DocumentsUploadComponent', () => {
  beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ } });
  afterEach(() => TestBed.resetTestingModule());

  it('shows the idle drop zone and opens the picker from the link button', () => {
    const fixture = render(mockStore());
    const drop = host(fixture).querySelector('section.drop') as HTMLElement;
    expect(text(drop)).toContain('Drop files here, or choose from your device');
    expect(text(drop)).toContain('PDF, Word (DOCX), Markdown or plain text · up to 100 MB each');
    const input = host(fixture).querySelector('input[type=file]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(input.tabIndex).toBe(-1);
    const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    button(fixture, 'choose from your device')?.click();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('highlights the box with the drag count and survives nested enter/leave', () => {
    const fixture = render(mockStore());
    const drop = host(fixture).querySelector('section.drop') as HTMLElement;
    const enter = dragEvent('dragenter', 3);
    drop.dispatchEvent(enter);
    fixture.detectChanges();
    expect(enter.defaultPrevented).toBe(true);
    expect(drop.classList).toContain('over');
    expect(text(drop)).toContain('Drop to add 3 files');
    expect(text(drop)).toContain('Let go anywhere in this box.');
    drop.dispatchEvent(dragEvent('dragenter', 3));
    drop.dispatchEvent(dragEvent('dragleave', 3));
    fixture.detectChanges();
    expect(drop.classList).toContain('over');
    drop.dispatchEvent(dragEvent('dragleave', 3));
    fixture.detectChanges();
    expect(drop.classList).not.toContain('over');
    expect(text(drop)).toContain('Drop files here');
  });

  it('uses singular and unknown drag copy', () => {
    const fixture = render(mockStore());
    const drop = host(fixture).querySelector('section.drop') as HTMLElement;
    drop.dispatchEvent(dragEvent('dragenter', 1));
    fixture.detectChanges();
    expect(text(drop)).toContain('Drop to add 1 file');
    drop.dispatchEvent(dragEvent('dragleave', 1));
    drop.dispatchEvent(dragEvent('dragenter', null));
    fixture.detectChanges();
    expect(text(drop)).toContain('Drop to add files');
  });

  it('lists rejected files separately with the board reason and Remove', () => {
    const store = mockStore([
      item('Holiday video', { filename: 'Holiday video.mov', mediaType: null, state: 'failed', rejection: 'type' }),
      item('survey', { filename: 'Full house survey with photos.pdf', byteCount: 140 * 1024 * 1024, state: 'failed', rejection: 'size' }),
    ]);
    const fixture = render(store);
    const rows = host(fixture).querySelectorAll('[data-testid=rejected-row]');
    expect(rows).toHaveLength(2);
    expect(text(host(fixture))).toContain("Couldn't add 2 files");
    expect(text(host(fixture))).toContain('Nothing was uploaded for these.');
    expect(text(rows[0])).toContain('MOV');
    expect(text(rows[0])).toContain('Aura can read PDF, Word (DOCX), Markdown and plain text files.');
    expect(text(rows[0])).toContain("Can't add");
    expect(text(rows[1])).toContain('This file is 140 MB. Files can be up to 100 MB.');
    expect(text(rows[1])).toContain('Too big');
    expect(rows[1].querySelector('aura-truncate')?.getAttribute('title')).toBe('Full house survey with photos.pdf');
    expect(host(fixture).querySelector('#documents-uploads-heading')).toBeNull();
    (rows[0].querySelector('button') as HTMLButtonElement).click();
    expect(store.removeUpload).toHaveBeenCalledWith('Holiday video');
  });

  it('shows a determinate bar with the real upload % and an indeterminate bar while reading', () => {
    const fixture = render(mockStore([
      item('quote', { filename: 'Heat pump quote – Whitmore.pdf', state: 'uploading', progress: 62 }),
      item('letter', { filename: 'Insurance claim letter.docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', byteCount: 96 * 1024, state: 'processing', message: 'Aura is reading the text' }),
    ]));
    const bars = host(fixture).querySelectorAll('[role=progressbar]');
    expect(bars[0].getAttribute('aria-label')).toBe('Heat pump quote – Whitmore.pdf upload progress');
    expect(bars[0].getAttribute('aria-valuenow')).toBe('62');
    expect(bars[1].getAttribute('aria-label')).toBe('Reading Insurance claim letter.docx');
    expect(bars[1].hasAttribute('aria-valuenow')).toBe(false);
    const rows = host(fixture).querySelectorAll('[data-testid=upload-row]');
    expect(text(rows[0])).toContain('860 KB · 62% uploaded');
    expect(text(rows[0])).toContain('Uploading');
    expect(text(rows[1])).toContain('96 KB · Aura is reading the text');
    expect(text(rows[1])).toContain('Reading…');
    expect(text(host(fixture).querySelector('[data-testid=uploads-count]') as Element)).toBe('0 of 2 done');
    expect(text(host(fixture))).toContain('You can keep working while files upload.');
  });

  it('wires row actions: cancel, retry, open and delete', () => {
    const store = mockStore([
      item('a', { state: 'uploading', progress: 10 }),
      item('b', { state: 'failed', file: new File(['x'], 'b.pdf'), message: 'the upload was interrupted. Check your connection and try again.' }),
      item('c', { state: 'failed', documentId: 'doc-c', documentVersion: 3, retryable: true, failure: { code: 'parse_failed', retryable: true }, message: "uploaded, but Aura couldn't read the text" }),
    ]);
    const fixture = render(store);
    fixture.componentInstance.showAll.set(true);
    const deleted = vi.fn();
    fixture.componentInstance.deleteRequested.subscribe(deleted);
    button(fixture, 'Cancel upload')?.click();
    button(fixture, 'Retry upload')?.click();
    button(fixture, 'Try reading again')?.click();
    button(fixture, 'Delete')?.click();
    expect(store.cancelUpload).toHaveBeenCalledWith('a');
    expect(store.retryUpload).toHaveBeenCalledWith('b');
    expect(store.retryUpload).toHaveBeenCalledWith('c');
    expect(deleted).toHaveBeenCalledWith('doc-c');
    expect(text(host(fixture).querySelector('[data-testid=uploads-count]') as Element)).toBe('2 need you');
  });

  it('links ready and duplicate rows to the document', () => {
    const fixture = render(mockStore([
      item('r', { state: 'ready', documentId: 'doc-r', message: 'ready to use in chat' }),
      item('d', { state: 'duplicate', documentId: 'doc-d', message: 'you already have this file, so nothing new was added' }),
    ]));
    const links = Array.from(host(fixture).querySelectorAll('a'));
    expect(links.map((link) => [text(link), link.getAttribute('href')])).toEqual([['Open', '/documents/doc-r'], ['Open it', '/documents/doc-d']]);
    expect(text(host(fixture).querySelector('[data-testid=uploads-count]') as Element)).toBe('2 of 2 done');
  });

  it('shows only the first rows, then toggles the rest', () => {
    const fixture = render(mockStore(['a', 'b', 'c', 'd', 'e'].map((key) => item(key, { state: 'queued' }))));
    expect(host(fixture).querySelectorAll('[data-testid=upload-row]')).toHaveLength(3);
    button(fixture, 'Show 2 more uploads')?.click();
    fixture.detectChanges();
    expect(host(fixture).querySelectorAll('[data-testid=upload-row]')).toHaveLength(5);
    button(fixture, 'Show fewer uploads')?.click();
    fixture.detectChanges();
    expect(host(fixture).querySelectorAll('[data-testid=upload-row]')).toHaveLength(3);
  });

  it('toasts once a whole batch was accepted, and "Show them" asks the page to show the files', async () => {
    const toast = toastMock();
    const store = mockStore();
    const fixture = render(store, toast);
    const shown = vi.fn();
    fixture.componentInstance.showFiles.subscribe(shown);
    const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.md'), new File(['c'], 'c.txt')];
    await fixture.componentInstance.addFiles(files);
    expect(store.upload).toHaveBeenCalledTimes(3);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: '3 files added.', actionLabel: 'Show them' }));
    toast.show.mock.calls[0][0].action?.();
    expect(shown).toHaveBeenCalledTimes(1);
    await fixture.componentInstance.addFiles([new File(['a'], 'one.pdf')]);
    expect(toast.show).toHaveBeenLastCalledWith(expect.objectContaining({ message: '1 file added.' }));
  });

  it('does not toast when any file of the batch was refused', async () => {
    const toast = toastMock();
    const store = mockStore();
    store.upload.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const fixture = render(store, toast);
    await fixture.componentInstance.addFiles([new File(['a'], 'a.pdf'), new File([''], 'empty.txt')]);
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('uploads dropped files and resets the picker value', async () => {
    const store = mockStore();
    const fixture = render(store);
    const drop = host(fixture).querySelector('section.drop') as HTMLElement;
    const file = new File(['a'], 'a.pdf', { type: 'application/pdf' });
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], items: [{ kind: 'file' }], files: [file] } });
    drop.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(store.upload).toHaveBeenCalledWith(file);
  });

  it('announces state changes, not every percent', () => {
    const store = mockStore([]);
    const fixture = render(store);
    const announcer = host(fixture).querySelector('[data-testid=upload-announcer]') as HTMLElement;
    store.uploads.set([item('a', { filename: 'a.pdf', state: 'uploading', progress: 10 })]);
    fixture.detectChanges();
    expect(text(announcer)).toBe('a.pdf: Uploading');
    fixture.componentInstance.announcement.set('');
    store.uploads.set([item('a', { filename: 'a.pdf', state: 'uploading', progress: 40 })]);
    fixture.detectChanges();
    expect(text(announcer)).toBe('');
    store.uploads.set([item('a', { filename: 'a.pdf', state: 'ready', documentId: 'doc-a' })]);
    fixture.detectChanges();
    expect(text(announcer)).toBe('a.pdf: Ready');
  });

  it('does not re-announce existing rows when the page is rebuilt (drawer open/close)', () => {
    const store = mockStore([item('a', { filename: 'a.pdf', state: 'ready', documentId: 'doc-a' }), item('b', { filename: 'b.pdf', state: 'uploading', progress: 50 })]);
    const fixture = render(store);
    const announcer = host(fixture).querySelector('[data-testid=upload-announcer]') as HTMLElement;
    expect(text(announcer)).toBe('');
    store.uploads.set([item('a', { filename: 'a.pdf', state: 'ready', documentId: 'doc-a' }), item('b', { filename: 'b.pdf', state: 'queued', documentId: 'doc-b' })]);
    fixture.detectChanges();
    expect(text(announcer)).toBe('b.pdf: Waiting');
  });
});

describe('upload row helpers', () => {
  it('omits the size for a server-refused file and the count for canceled/duplicate only', () => {
    expect(uploadRow(item('x', { state: 'failed', message: 'Aura can read PDF, Word (DOCX), Markdown and plain text files.' })).sub).toBe('Aura can read PDF, Word (DOCX), Markdown and plain text files.');
    expect(uploadRow(item('y', { state: 'creating' })).sub).toBe('860 KB · getting ready to upload…');
    expect(uploadsCount([uploadRow(item('c', { state: 'canceled' })), uploadRow(item('d', { state: 'duplicate' }))])).toBeNull();
  });
});
