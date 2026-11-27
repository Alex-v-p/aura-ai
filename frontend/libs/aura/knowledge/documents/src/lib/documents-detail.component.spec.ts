import { readFileSync } from 'node:fs';
import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { DocumentDetail } from '@aura/aura-api-client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentsDetailComponent, documentDateTime } from './documents-detail.component';
import type { DocumentApi } from './documents-models';
import { DocumentsStore, DocumentsStoreState } from './documents-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

beforeAll(() => resolveComponentResources(async (url) => readFileSync(`libs/aura/knowledge/documents/src/lib/${url.replace(/^\.\//, '')}`, 'utf8')));

const template = readFileSync('libs/aura/knowledge/documents/src/lib/documents-detail.component.html', 'utf8');

function detail(patch: Partial<DocumentDetail> = {}): DocumentDetail {
  return {
    id: 'doc-1', filename: 'Rental contract.pdf', mediaType: 'application/pdf', byteCount: 2_516_582, status: 'ready', failure: null,
    version: 3, extractedTextLength: 48_210, chunkCount: 37, createdAt: '2026-11-12T09:14:00', updatedAt: '2026-11-12T09:15:00', ...patch,
  };
}

function never<T>(): Promise<T> { return new Promise<T>(() => undefined); }

describe('DocumentsDetailComponent', () => {
  let store: DocumentsStoreState;
  let fixture: ComponentFixture<DocumentsDetailComponent>;

  const text = (): string => (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
  const button = (label: string): HTMLButtonElement | undefined =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((element) => element.textContent?.trim() === label);
  const render = async (): Promise<void> => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

  beforeEach(() => {
    const api = { get: () => never(), preview: () => never(), list: () => never(), search: () => never() } as unknown as DocumentApi;
    store = new DocumentsStoreState(api);
    TestBed.configureTestingModule({ imports: [DocumentsDetailComponent], providers: [{ provide: DocumentsStore, useValue: store }] });
    TestBed.overrideComponent(DocumentsDetailComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styleUrls: undefined, styles: [] } });
    fixture = TestBed.createComponent(DocumentsDetailComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.componentRef.setInput('documentId', 'doc-1');
  });

  afterEach(() => { fixture.destroy(); (fixture.nativeElement as HTMLElement).remove(); TestBed.resetTestingModule(); });

  it('shows a skeleton and a status while the file loads', async () => {
    store.detailLoading.set(true);
    await render();
    expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent).toContain('Loading file details');
  });

  it('shows a ready file with its facts and the truncated preview note', async () => {
    store.selected.set(detail());
    store.preview.set({ documentId: 'doc-1', text: 'RESIDENTIAL LEASE AGREEMENT', truncated: true, totalCharacters: 48_210 });
    await render();
    const content = text();
    expect(content).toContain('Rental contract.pdf');
    expect(content).toContain('Ready');
    expect(content).toContain('Searchable in chat');
    expect(content).toContain('PDF');
    expect(content).toContain('2.4 MB');
    expect(content).toContain('12 November 2026, 09:14');
    expect(content).toContain('First 20,000 characters');
    expect(content).toContain('The preview stops at 20,000 characters. Download the file to read all of it.');
    expect(content).toContain('RESIDENTIAL LEASE AGREEMENT');
    expect(content).toContain('48,210');
    expect(content).not.toContain('First page');
    expect(content).not.toContain('Use in chat');
    expect(content).not.toContain('doc-1');
  });

  it('says when no preview exists and when it failed to load', async () => {
    store.selected.set(detail());
    await render();
    expect(text()).toContain("A preview isn't available for this file. Aura can still search it.");
    store.previewError.set(true);
    await render();
    expect(text()).toContain("The preview couldn't be loaded.");
    expect(text()).toContain('The file itself is fine.');
  });

  it('shows the download progress and the download error', async () => {
    store.selected.set(detail());
    store.downloadProgress.set(40);
    await render();
    expect(button('Downloading… 40%')?.disabled).toBe(true);
    store.downloadProgress.set(null);
    store.downloadError.set(true);
    await render();
    expect(text()).toContain("The original file couldn't be downloaded");
    expect(text()).toContain('Nothing changed. Try again.');
  });

  it('offers Try reading again for a retryable failure', async () => {
    store.selected.set(detail({ status: 'failed', failure: { code: 'timeout', retryable: true } }));
    const retry = vi.spyOn(store, 'retry').mockResolvedValue(true);
    await render();
    const content = text();
    expect(content).toContain("Couldn't read this file");
    expect(content).toContain('Not searchable');
    expect(content).toContain('Aura stopped reading this file before it finished');
    expect(content).toContain('Choose Try reading again.');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    button('Try reading again')?.click();
    expect(retry).toHaveBeenCalledWith('doc-1', 3);
    await render();
    store.selected.set(detail({ status: 'processing', version: 4 }));
    await render();
    expect(text()).toContain('Reading…');
    expect(text()).toContain('Trying again.');
    expect(fixture.nativeElement.querySelector('[role="progressbar"]')).not.toBeNull();
    store.selected.set(detail({ version: 5 }));
    await render();
    expect(text()).toContain("Aura read the file. It's searchable now.");
  });

  it('only offers Delete when reading again cannot help', async () => {
    store.selected.set(detail({ status: 'failed', failure: { code: 'parse_failed', retryable: false } }));
    await render();
    expect(button('Try reading again')).toBeUndefined();
    expect(text()).not.toContain('What you can do');
    expect(button('Delete')).toBeDefined();
    expect(text()).toContain('parse_failed');
  });

  it.each(['uploading', 'queued', 'processing'] as const)('still offers Delete while the file is %s', async (status) => {
    store.selected.set(detail({ status }));
    await render();
    const remove = button('Delete');
    expect(remove).toBeDefined();
    remove!.click();
    fixture.detectChanges();
    expect(button('Delete permanently')).toBeDefined();
  });

  it('never offers Delete while the file is already being deleted', async () => {
    store.selected.set(detail({ status: 'deleting' }));
    await render();
    expect(button('Delete')).toBeUndefined();
  });

  it('confirms deletion and shows the dialog error copy', async () => {
    store.selected.set(detail());
    await render();
    button('Delete')?.click();
    await render();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.textContent).toContain('Delete "Rental contract.pdf"?');
    expect(dialog.textContent).toContain("Aura removes the file and the text it read from it. It won't show up in search or chats anymore. You can't undo this.");
    store.deleteError.set("The file service isn't available right now. Nothing was deleted. Try again shortly.");
    await render();
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("The file service isn't available right now. Nothing was deleted. Try again shortly.");
    store.actionLoading.set(true);
    await render();
    expect(button('Deleting…')?.disabled).toBe(true);
    expect(button('Cancel')?.disabled).toBe(true);
  });

  it('starts deletion from the dialog', async () => {
    store.selected.set(detail());
    const remove = vi.spyOn(store, 'remove').mockImplementation(async () => { store.selected.set(detail({ status: 'deleting', version: 4 })); return true; });
    await render();
    button('Delete')?.click();
    await render();
    button('Delete permanently')?.click();
    expect(remove).toHaveBeenCalledWith('doc-1', 3);
    await render();
    expect(fixture.componentInstance.dialogOpen()).toBe(false);
    expect(text()).toContain('Deleting this file');
  });

  it('shows the deleting box with Back to Files', async () => {
    store.selected.set(detail({ status: 'deleting' }));
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    await render();
    const content = text();
    expect(content).toContain('Deleting…');
    expect(content).toContain("It's no longer searchable or downloadable. Aura is removing the text it read; this usually takes a few seconds. You can leave this page.");
    expect(button('Download')).toBeUndefined();
    button('Back to Files')?.click();
    expect(closed).toHaveBeenCalled();
  });

  it('opens the confirmation for a delete intent once and reports it handled', async () => {
    const handled = vi.fn();
    fixture.componentInstance.deleteIntentHandled.subscribe(handled);
    fixture.componentRef.setInput('confirmDeleteFor', 'doc-1');
    store.selected.set(detail());
    await render();
    expect(fixture.componentInstance.dialogOpen()).toBe(true);
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it('shows not found and no permission without a retry', async () => {
    store.detailNotFound.set(true);
    await render();
    expect(text()).toContain("We can't find this file");
    expect(text()).toContain('It may have been deleted, or the link is wrong.');
    expect(button('Back to Files')).toBeDefined();
    expect(button('Try again')).toBeUndefined();
    store.detailNotFound.set(false);
    store.permissionDenied.set(true);
    await render();
    expect(text()).toContain("You don't have permission to view this file");
    expect(button('Try again')).toBeUndefined();
  });

  it('offers Try again when the details fail to load', async () => {
    store.detailError.set('This document is unavailable.');
    const load = vi.spyOn(store, 'loadDetail').mockResolvedValue();
    await render();
    expect(text()).toContain('File details are unavailable');
    expect(text()).toContain("Aura couldn't load this file just now.");
    button('Try again')?.click();
    expect(load).toHaveBeenCalledWith('doc-1');
  });

  it('formats dates as long date and time', () => {
    expect(documentDateTime('2026-11-12T09:14:00')).toBe('12 November 2026, 09:14');
    expect(documentDateTime('not a date')).toBe('');
  });
});
