import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { DocumentPage, DocumentSummary } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DocumentCollectionPickerComponent } from './document-collection-picker.component';
import { DocumentCollectionsStore } from './document-collections-store';
import { FakeDocumentCollectionsApi, collectionDocumentFixture, collectionFixture, provideFakeDocumentCollections } from './document-collections-testing';
import { DOCUMENT_API, type DocumentApi } from './documents-models';

const trip = collectionFixture({ id: 'c-trip', name: 'Trip planning' });
const lease = collectionDocumentFixture('d-lease', { filename: 'Cabin lease.pdf', mediaType: 'application/pdf', byteCount: 2_400_000 });
const packing = collectionDocumentFixture('d-pack', { filename: 'Packing list.md', mediaType: 'text/markdown' });
const tickets = collectionDocumentFixture('d-tix', { filename: 'Ferry tickets.pdf', mediaType: 'application/pdf', status: 'processing' });
const going = collectionDocumentFixture('d-gone', { filename: 'Old notes.txt', status: 'deleting' });
const library = [lease, packing, tickets, going];

interface Setup {
  fixture: ComponentFixture<DocumentCollectionPickerComponent>;
  collectionsApi: FakeDocumentCollectionsApi;
  list: ReturnType<typeof vi.fn>;
  el: HTMLElement;
  events: { closed: ReturnType<typeof vi.fn>; added: ReturnType<typeof vi.fn> };
}

async function setup(options: { files?: ReadonlyArray<DocumentSummary>; list?: ReturnType<typeof vi.fn>; members?: ReadonlyArray<string>; prepare?: (api: FakeDocumentCollectionsApi) => void } = {}): Promise<Setup> {
  const files = options.files ?? library;
  const collectionsApi = new FakeDocumentCollectionsApi({ collections: [trip], documents: files, members: { 'c-trip': options.members ?? ['d-lease'] } });
  options.prepare?.(collectionsApi);
  const list = options.list ?? vi.fn(async (): Promise<DocumentPage> => ({ items: files, nextCursor: null }));
  TestBed.configureTestingModule({
    imports: [DocumentCollectionPickerComponent],
    providers: [provideFakeDocumentCollections(collectionsApi), { provide: DOCUMENT_API, useValue: { list } as unknown as DocumentApi }],
  });
  await TestBed.inject(DocumentCollectionsStore).load();
  const fixture = TestBed.createComponent(DocumentCollectionPickerComponent);
  const events = { closed: vi.fn(), added: vi.fn() };
  fixture.componentInstance.closed.subscribe(events.closed);
  fixture.componentInstance.added.subscribe(events.added);
  fixture.componentRef.setInput('collection', trip);
  fixture.componentRef.setInput('open', true);
  fixture.detectChanges();
  await settle(fixture);
  return { fixture, collectionsApi, list, el: fixture.nativeElement as HTMLElement, events };
}

/** The fakes answer on microtasks; one macrotask lets every pending answer land. */
async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

const button = (el: HTMLElement, label: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
const row = (el: HTMLElement, filename: string): HTMLLabelElement | undefined => Array.from(el.querySelectorAll<HTMLLabelElement>('label.row')).find((label) => label.querySelector('.name')?.textContent === filename);
const box = (el: HTMLElement, filename: string): HTMLInputElement => row(el, filename)?.querySelector('input') as HTMLInputElement;
const names = (el: HTMLElement): string[] => Array.from(el.querySelectorAll('label.row .name')).map((name) => name.textContent ?? '');

describe('DocumentCollectionPickerComponent', () => {
  beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ } });
  afterEach(() => TestBed.resetTestingModule());

  it('shows a loading state while the files load', async () => {
    let resolve!: (page: DocumentPage) => void;
    const list = vi.fn(() => new Promise<DocumentPage>((done) => { resolve = done; }));
    const { fixture, el } = await setup({ list });
    expect(el.querySelector('dialog h2')?.textContent).toBe('Add files');
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Loading your files');
    expect(el.querySelector('aura-skeleton')).not.toBeNull();
    resolve({ items: library, nextCursor: null });
    await settle(fixture);
    expect(el.querySelector('aura-skeleton')).toBeNull();
  });

  it('lists the files with checkboxes, marks members as already added and leaves out files being deleted', async () => {
    const { el } = await setup();
    expect(el.querySelector('dialog')?.textContent).toContain('Choose files for "Trip planning".');
    expect(names(el)).toEqual(['Cabin lease.pdf', 'Packing list.md', 'Ferry tickets.pdf']);
    expect(box(el, 'Cabin lease.pdf').checked).toBe(true);
    expect(box(el, 'Cabin lease.pdf').disabled).toBe(true);
    expect(row(el, 'Cabin lease.pdf')?.textContent).toContain('Already in this collection');
    expect(box(el, 'Packing list.md').checked).toBe(false);
    expect(row(el, 'Packing list.md')?.textContent).toContain('Markdown');
    expect(row(el, 'Ferry tickets.pdf')?.textContent).toContain('Reading…');
    expect(button(el, 'Add files')?.disabled).toBe(true);
    expect(el.querySelector('.picked-count')?.textContent).toBe('Nothing selected yet');
  });

  it('filters by name with the search box and says when nothing matches', async () => {
    const { fixture, el } = await setup();
    const search = el.querySelector('input[type="search"]') as HTMLInputElement;
    expect(el.querySelector(`label[for="${search.id}"]`)?.textContent?.trim()).toBe('Search your files');
    search.value = 'PACK';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(names(el)).toEqual(['Packing list.md']);
    search.value = 'boiler';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('.none[role="status"]')?.textContent).toContain('No files match "boiler".');
    expect(el.textContent).toContain('Check the spelling, or clear the search to see all your files.');
  });

  it('counts the picked files in the button and adds them, then emits added and closed', async () => {
    const { fixture, el, collectionsApi, events } = await setup();
    box(el, 'Packing list.md').click();
    fixture.detectChanges();
    expect(button(el, 'Add 1 file')?.disabled).toBe(false);
    box(el, 'Ferry tickets.pdf').click();
    fixture.detectChanges();
    expect(el.querySelector('.picked-count')?.textContent).toBe('2 selected');
    button(el, 'Add 2 files')?.click();
    fixture.detectChanges();
    expect(button(el, 'Adding…')?.disabled).toBe(true);
    await settle(fixture);
    expect(collectionsApi.calls.find((call) => call.method === 'addDocuments')?.args).toEqual(['c-trip', ['d-pack', 'd-tix']]);
    expect(collectionsApi.memberIdsOf('c-trip')).toEqual(['d-lease', 'd-pack', 'd-tix']);
    expect(events.added).toHaveBeenCalledWith(2);
    expect(events.closed).toHaveBeenCalledTimes(1);
  });

  it('unchecks a picked file again', async () => {
    const { fixture, el } = await setup();
    box(el, 'Packing list.md').click();
    fixture.detectChanges();
    box(el, 'Packing list.md').click();
    fixture.detectChanges();
    expect(button(el, 'Add files')?.disabled).toBe(true);
  });

  it('keeps the dialog open and says why when adding fails', async () => {
    const { fixture, el, collectionsApi, events } = await setup();
    collectionsApi.failNext('addDocuments', 404, 'document not found');
    box(el, 'Packing list.md').click();
    fixture.detectChanges();
    button(el, 'Add 1 file')?.click();
    await settle(fixture);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('One of those files is no longer in your library. Refresh and try again.');
    expect(events.added).not.toHaveBeenCalled();
    expect(events.closed).not.toHaveBeenCalled();
  });

  it('shows an error with Try again when the files cannot load', async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: library, nextCursor: null });
    const { fixture, el } = await setup({ list });
    expect(el.textContent).toContain("Your files couldn't load.");
    button(el, 'Try again')?.click();
    await settle(fixture);
    expect(names(el)).toEqual(['Cabin lease.pdf', 'Packing list.md', 'Ferry tickets.pdf']);
  });

  it('treats a failed member lookup as a load error instead of offering members again', async () => {
    const { el } = await setup({ prepare: (api) => api.failNext('listDocuments', 503) });
    expect(el.textContent).toContain("Your files couldn't load.");
    expect(el.querySelector('label.row')).toBeNull();
  });

  it('shows the no-files state for an empty library', async () => {
    const { el } = await setup({ files: [], members: [] });
    expect(el.textContent).toContain('No files yet');
    expect(el.textContent).toContain('Upload files on the Files page first, then add them here.');
  });

  it('says when every file is already in the collection', async () => {
    const { el } = await setup({ files: [lease, packing], members: ['d-lease', 'd-pack'] });
    expect(el.textContent).toContain('Every file here is already in this collection.');
  });

  it('loads more files on request', async () => {
    const list = vi.fn(async (cursor?: string): Promise<DocumentPage> => cursor ? { items: [tickets], nextCursor: null } : { items: [lease, packing], nextCursor: 'page-2' });
    const { fixture, el } = await setup({ list });
    expect(names(el)).toEqual(['Cabin lease.pdf', 'Packing list.md']);
    button(el, 'Show more files')?.click();
    await settle(fixture);
    expect(list).toHaveBeenLastCalledWith('page-2');
    expect(names(el)).toEqual(['Cabin lease.pdf', 'Packing list.md', 'Ferry tickets.pdf']);
    expect(button(el, 'Show more files')).toBeUndefined();
  });

  it('says a search only covered the loaded files while more pages exist', async () => {
    const list = vi.fn(async (cursor?: string): Promise<DocumentPage> => cursor ? { items: [tickets], nextCursor: null } : { items: [lease, packing], nextCursor: 'page-2' });
    const { fixture, el } = await setup({ list });
    const search = el.querySelector('input[type="search"]') as HTMLInputElement;
    search.value = 'ferry';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.textContent).toContain('None of the loaded files match "ferry".');
    expect(el.textContent).toContain('Not all your files are loaded yet. Choose "Show more files" to look through more.');
    expect(el.textContent).not.toContain('Check the spelling');
    button(el, 'Show more files')?.click();
    await settle(fixture);
    expect(names(el)).toEqual(['Ferry tickets.pdf']);
  });

  it('closes on Cancel and on Escape', async () => {
    const { el, events } = await setup();
    button(el, 'Cancel')?.click();
    el.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(events.closed).toHaveBeenCalledTimes(2);
  });
});
