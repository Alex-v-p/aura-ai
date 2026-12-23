import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { readFileSync } from 'node:fs';
import { computed, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import type { DocumentPage, DocumentSearchResultPage, DocumentSummary } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeDocumentCollectionsApi, collectionDocumentFixture, collectionFixture, provideFakeDocumentCollections } from './document-collections-testing';
import { DOCUMENT_SEARCH_DEBOUNCE_MS, DocumentsListComponent } from './documents-list.component';
import { DOCUMENT_API, matchesTypeFilter, type DocumentApi, type DocumentTypeFilter } from './documents-models';
import { DocumentsStore } from './documents-store';

const template = readFileSync('libs/aura/knowledge/documents/src/lib/documents-list.component.html', 'utf8');

const created = '2026-11-12T09:14:00.000Z';
const ready: DocumentSummary = { id: 'doc-ready', filename: 'Rental contract.pdf', mediaType: 'application/pdf', byteCount: 2_400_000, status: 'ready', failure: null, version: 2, createdAt: created, updatedAt: created };
const notes: DocumentSummary = { ...ready, id: 'doc-notes', filename: 'Notes from the notary.txt', mediaType: 'text/plain', byteCount: 4_000 };
const failed: DocumentSummary = { ...ready, id: 'doc-failed', filename: 'Scan bike receipt.pdf', status: 'failed', failure: { code: 'timeout', retryable: true }, version: 3 };
const failedFinal: DocumentSummary = { ...failed, id: 'doc-final', filename: 'Locked.pdf', failure: { code: 'parse_failed', retryable: false } };
const deleting: DocumentSummary = { ...notes, id: 'doc-deleting', status: 'deleting' };

function mockStore(items: ReadonlyArray<DocumentSummary>, overrides: Record<string, unknown> = {}) {
  const documents = signal({ items, nextCursor: null as string | null });
  const typeFilter = signal<DocumentTypeFilter>('all');
  const collectionFilter = signal<string | null>(null);
  const store = {
    documents, typeFilter, collectionFilter, collectionMissing: signal(false),
    setCollectionFilter: vi.fn(async (id: string | null) => collectionFilter.set(id)),
    filteredDocuments: computed(() => documents().items.filter((item) => matchesTypeFilter(item.mediaType, typeFilter()))),
    hasMore: computed(() => documents().nextCursor !== null),
    searchResults: signal<DocumentSearchResultPage | null>(null), query: signal(''), loading: signal(false),
    error: signal<string | null>(null), searchError: signal(false), loadMoreError: signal(false), retryError: signal<string | null>(null),
    load: vi.fn(async () => undefined), search: vi.fn(async () => undefined), loadMore: vi.fn(async () => undefined),
    setTypeFilter: vi.fn((value: DocumentTypeFilter) => typeFilter.set(value)), retry: vi.fn(async () => true),
    ...overrides,
  };
  return store;
}

type MockStore = ReturnType<typeof mockStore>;

interface RenderOptions { readonly collections?: FakeDocumentCollectionsApi; readonly library?: ReadonlyArray<DocumentSummary> }

function toastMock() {
  const ref = () => ({ id: 't', dismiss: vi.fn(), dismissed: Promise.resolve('timeout' as const) });
  return { show: vi.fn(ref), undo: vi.fn(ref) };
}

function configure(store: MockStore, options: RenderOptions = {}) {
  const collections = options.collections ?? new FakeDocumentCollectionsApi();
  const toast = toastMock();
  const library = options.library ?? store.documents().items;
  const documentsApi = { list: vi.fn(async (): Promise<DocumentPage> => ({ items: library, nextCursor: null })) } as unknown as DocumentApi;
  TestBed.configureTestingModule({
    imports: [DocumentsListComponent],
    providers: [
      provideRouter([]), { provide: DocumentsStore, useValue: store }, provideFakeDocumentCollections(collections),
      { provide: AuraToastService, useValue: toast }, { provide: DOCUMENT_API, useValue: documentsApi },
    ],
  });
  TestBed.overrideComponent(DocumentsListComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styleUrls: undefined, styles: [] } });
  return { collections, toast };
}

function render(store: MockStore, selectedId: string | null = null, options: RenderOptions = {}): ComponentFixture<DocumentsListComponent> {
  configure(store, options);
  return create(selectedId);
}

function create(selectedId: string | null = null): ComponentFixture<DocumentsListComponent> {
  const fixture = TestBed.createComponent(DocumentsListComponent);
  fixture.componentInstance.now = () => new Date('2026-11-26T10:00:00.000Z');
  fixture.componentInstance.selectedId = selectedId;
  fixture.detectChanges();
  return fixture;
}

function text(fixture: ComponentFixture<unknown>): string { return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? ''; }
function button(fixture: ComponentFixture<unknown>, label: string): HTMLButtonElement | undefined {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((element) => element.textContent?.trim() === label);
}

beforeAll(() => resolveComponentResources(async (url) => readFileSync(`libs/aura/knowledge/documents/src/lib/${url.replace(/^\.\//, '')}`, 'utf8')));

describe('DocumentsListComponent', () => {
  beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ } });
  afterEach(() => { vi.useRealTimers(); TestBed.resetTestingModule(); });

  it('shows the first-time empty state and asks the page to upload', () => {
    const fixture = render(mockStore([]));
    const emitted = vi.fn();
    fixture.componentInstance.uploadRequested.subscribe(emitted);
    expect(text(fixture)).toContain('No files yet');
    expect(text(fixture)).toContain('Add contracts, manuals or notes. Aura can read them, search them and quote them in chats.');
    expect(text(fixture)).toContain('PDF, Word (DOCX), Markdown or plain text · up to 100 MB');
    button(fixture, 'Upload your first file')?.click();
    expect(emitted).toHaveBeenCalledTimes(1);
  });

  it('shows table-shaped loading only on the first load', () => {
    const fixture = render(mockStore([], { loading: signal(true) }));
    const box = (fixture.nativeElement as HTMLElement).querySelector('aura-table-box');
    expect(box?.getAttribute('aria-busy')).toBe('true');
    expect(text(fixture)).toContain('Loading your files');
    expect((fixture.nativeElement as HTMLElement).querySelector('input[type="search"]')).not.toBeNull();
  });

  it('shows the list error banner and retries the load', () => {
    const store = mockStore([], { error: signal('The document service is temporarily unavailable. Try again shortly.') });
    const fixture = render(store);
    expect(text(fixture)).toContain("We couldn't load your files");
    expect(text(fixture)).toContain("Aura can't reach its file service right now. Your files are safe.");
    button(fixture, 'Try again')?.click();
    expect(store.load).toHaveBeenCalled();
  });

  it('tags each table row link for focus return after the drawer closes', () => {
    const fixture = render(mockStore([ready, notes]));
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a[data-file-row-link]'));
    expect(links.map((link) => link.dataset['documentId'])).toEqual(['doc-ready', 'doc-notes']);
  });

  it('keeps loaded rows and says so when a reload fails', () => {
    const store = mockStore([ready], { error: signal('The document service is temporarily unavailable. Try again shortly.') });
    const fixture = render(store);
    const banner = (fixture.nativeElement as HTMLElement).querySelector('[data-testid=refresh-error]');
    expect(banner?.textContent).toContain("We couldn't load your files");
    expect(text(fixture)).toContain('Rental contract.pdf');
    button(fixture, 'Try again')?.click();
    expect(store.load).toHaveBeenCalled();
  });

  it('names the search box "Search your files" only (Clear search sits outside the label)', () => {
    const store = mockStore([ready]);
    const fixture = render(store);
    const input = (fixture.nativeElement as HTMLElement).querySelector('input[type=search]') as HTMLInputElement;
    input.value = 'deposit';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const labels = Array.from(input.labels ?? []);
    expect(labels.map((label) => label.textContent?.trim())).toEqual(['Search your files']);
    expect(labels.some((label) => label.querySelector('button'))).toBe(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('button[aria-label="Clear search"]')).not.toBeNull();
  });

  it('renders rows with type, size and short date, and the loaded count when everything is loaded', () => {
    const fixture = render(mockStore([ready, notes]));
    const heading = (fixture.nativeElement as HTMLElement).querySelector('h2#files-heading');
    expect(heading?.textContent).toContain('2');
    expect(text(fixture)).toContain('Rental contract.pdf');
    expect(text(fixture)).toContain('12 Nov');
    expect(text(fixture)).toContain('Text');
    const link = (fixture.nativeElement as HTMLElement).querySelector('a.file-link');
    expect(link?.getAttribute('href')).toBe('/documents/doc-ready');
  });

  it('hides the count and offers "Show more files" when more pages exist', () => {
    const store = mockStore([ready]);
    store.documents.set({ items: [ready], nextCursor: 'next' });
    const fixture = render(store);
    expect((fixture.nativeElement as HTMLElement).querySelector('.count')).toBeNull();
    button(fixture, 'Show more files')?.click();
    expect(store.loadMore).toHaveBeenCalled();
  });

  it('replaces "Show more files" with the load-more error', () => {
    const store = mockStore([ready], { loadMoreError: signal(true) });
    store.documents.set({ items: [ready], nextCursor: 'next' });
    const fixture = render(store);
    expect(text(fixture)).toContain("We couldn't load more files.");
    expect(button(fixture, 'Show more files')).toBeUndefined();
  });

  it('summarises the type filter and shows the filter empty state', () => {
    const store = mockStore([ready, failed, notes]);
    const fixture = render(store);
    button(fixture, 'PDF')?.click();
    fixture.detectChanges();
    expect(store.setTypeFilter).toHaveBeenCalledWith('pdf');
    expect(text(fixture)).toContain('2 PDF files · from the 3 loaded');
    button(fixture, 'Markdown')?.click();
    fixture.detectChanges();
    expect(text(fixture)).toContain('Nothing matches this filter');
    expect(text(fixture)).toContain('None of your loaded files are Markdown.');
    button(fixture, 'Clear filter')?.click();
    expect(store.setTypeFilter).toHaveBeenLastCalledWith('all');
  });

  it('renders search results with highlighted matches and the footnote', () => {
    const results: DocumentSearchResultPage = { nextCursor: null, items: [
      { evidenceId: 'e1', documentId: 'doc-ready', displayName: 'Rental contract.pdf', excerpt: 'A deposit of two months rent.', locator: { kind: 'page', pageNumber: 1 }, score: 0.9 },
      { evidenceId: 'e2', documentId: 'doc-ready', displayName: 'Rental contract.pdf', excerpt: 'Keep part of the deposit.', locator: { kind: 'page', pageNumber: 4 }, score: 0.8 },
    ] } as unknown as DocumentSearchResultPage;
    const fixture = render(mockStore([ready], { query: signal('deposit'), searchResults: signal(results) }));
    expect(text(fixture)).toContain('2 matches for "deposit" in 1 file');
    const marks = (fixture.nativeElement as HTMLElement).querySelectorAll('mark.q');
    expect(marks.length).toBe(2);
    expect(marks[0].textContent).toBe('deposit');
    expect(text(fixture)).toContain('Page 4');
    expect(text(fixture)).toContain('Only files that show "Ready" can be searched.');
    expect(text(fixture)).not.toContain('Showing the best 20 matches.');
    expect((fixture.nativeElement as HTMLElement).querySelector('a.res')?.getAttribute('href')).toBe('/documents/doc-ready');
    expect((fixture.nativeElement as HTMLElement).querySelector('[aria-label="File type"]')).toBeNull();
  });

  it('shows the no-match and search error states', () => {
    const fixture = render(mockStore([ready], { query: signal('boiler warranty'), searchResults: signal({ items: [], nextCursor: null }) }));
    expect(text(fixture)).toContain('No files match "boiler warranty"');
    expect(text(fixture)).toContain('Try fewer words, or check that the file shows Ready.');
    TestBed.resetTestingModule();
    const store = mockStore([ready], { query: signal('boiler'), searchError: signal(true) });
    const errored = render(store);
    expect(text(errored)).toContain("Search isn't working right now");
    button(errored, 'Try again')?.click();
    expect(store.search).toHaveBeenCalledWith('boiler');
  });

  it('debounces typing before searching', () => {
    vi.useFakeTimers();
    const store = mockStore([ready]);
    const fixture = render(store);
    const input = (fixture.nativeElement as HTMLElement).querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'dep';
    input.dispatchEvent(new Event('input'));
    input.value = 'deposit';
    input.dispatchEvent(new Event('input'));
    expect(store.search).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DOCUMENT_SEARCH_DEBOUNCE_MS);
    expect(store.search).toHaveBeenCalledTimes(1);
    expect(store.search).toHaveBeenCalledWith('deposit');
  });

  it('offers "Try reading again" and "Delete" on a failed row', () => {
    const store = mockStore([failed, failedFinal]);
    const fixture = render(store);
    const deleted = vi.fn();
    fixture.componentInstance.deleteRequested.subscribe(deleted);
    expect(text(fixture)).toContain("Couldn't read this file");
    expect(text(fixture)).toContain('Reading stopped before it finished.');
    const retries = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).filter((element) => element.textContent?.trim() === 'Try reading again');
    expect(retries.length).toBe(1);
    retries[0].click();
    expect(store.retry).toHaveBeenCalledWith('doc-failed', 3);
    const finalRow = (fixture.nativeElement as HTMLElement).querySelector('tr[data-row="doc-final"]');
    Array.from(finalRow?.querySelectorAll('button') ?? []).find((element) => element.textContent?.trim() === 'Delete')?.click();
    expect(deleted).toHaveBeenCalledWith('doc-final');
  });

  it('marks the selected row and dims a deleting row', () => {
    const fixture = render(mockStore([ready, deleting]), 'doc-ready');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('tr[data-row="doc-ready"]')?.classList.contains('sel')).toBe(true);
    expect(root.querySelector('tr[data-row="doc-ready"] a')?.getAttribute('aria-current')).toBe('page');
    expect(root.querySelector('tr[data-row="doc-deleting"]')?.classList.contains('dim')).toBe(true);
    expect(text(fixture)).toContain('Deleting…');
  });
});

// ── Collections ────────────────────────────────────────────────────────────────────────────────

const trip = collectionFixture({ id: 'c-trip', name: 'Trip planning' });
const emptyCollection = collectionFixture({ id: 'c-empty', name: 'Garage' });
const big = collectionFixture({ id: 'c-big', name: 'Photo scans' });
const scans = Array.from({ length: 9 }, (_, index) => collectionDocumentFixture(`scan-${index}`));

function collectionsApi(): FakeDocumentCollectionsApi {
  return new FakeDocumentCollectionsApi({
    collections: [trip, emptyCollection, big],
    documents: [ready, notes, ...scans],
    members: { 'c-trip': ['doc-ready', 'doc-notes'], 'c-empty': [], 'c-big': scans.map((scan) => scan.id) },
  });
}

/** Renders the list at a URL (e.g. `/?collection=c-trip`) after the fake collections load. */
async function renderAt(url: string, store: MockStore, options: RenderOptions = {}) {
  const parts = configure(store, { collections: options.collections ?? collectionsApi(), library: options.library });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  const fixture = create();
  await settle(fixture);
  return { ...parts, fixture, router, el: fixture.nativeElement as HTMLElement };
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

function chip(el: HTMLElement, id: string): HTMLButtonElement | undefined {
  return Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-collection-chip]')).find((entry) => entry.dataset['collectionChip'] === id);
}

describe('DocumentsListComponent collections', () => {
  beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ } });
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  it('shows the Collections bar under the tools and hides it while a search is shown', async () => {
    const { el } = await renderAt('/', mockStore([ready, notes]));
    const tools = el.querySelector('.tools');
    expect(tools?.nextElementSibling?.tagName.toLowerCase()).toBe('aura-document-collections-bar');
    expect(chip(el, 'all')?.getAttribute('aria-pressed')).toBe('true');
    expect(chip(el, 'c-trip')?.getAttribute('aria-label')).toBe('Trip planning, 2 files');
    TestBed.resetTestingModule();
    const searching = await renderAt('/', mockStore([ready], { query: signal('deposit'), searchResults: signal({ items: [], nextCursor: null }) }));
    expect(searching.el.querySelector('aura-document-collections-bar')).toBeNull();
  });

  it('puts the chosen collection in the URL and loads it; "All files" takes it out again', async () => {
    const store = mockStore([ready, notes]);
    const { fixture, router, el } = await renderAt('/', store);
    chip(el, 'c-trip')?.click();
    await settle(fixture);
    expect(router.url).toBe('/?collection=c-trip');
    expect(store.setCollectionFilter).toHaveBeenLastCalledWith('c-trip');
    expect(chip(el, 'c-trip')?.getAttribute('aria-pressed')).toBe('true');
    chip(el, 'all')?.click();
    await settle(fixture);
    expect(router.url).toBe('/');
    expect(store.setCollectionFilter).toHaveBeenLastCalledWith(null);
  });

  it('follows the URL on a deep link and on Back/Forward', async () => {
    const store = mockStore([ready, notes]);
    const { fixture, router } = await renderAt('/?collection=c-trip', store);
    expect(store.setCollectionFilter).toHaveBeenCalledWith('c-trip');
    await router.navigateByUrl('/');
    await settle(fixture);
    expect(store.setCollectionFilter).toHaveBeenLastCalledWith(null);
    await router.navigateByUrl('/?collection=c-empty');
    await settle(fixture);
    expect(store.setCollectionFilter).toHaveBeenLastCalledWith('c-empty');
  });

  it('shows the collection header with its name, file count and actions, without the "Your files" count', async () => {
    const { el } = await renderAt('/?collection=c-trip', mockStore([ready, notes]));
    const header = el.querySelector('[data-testid="collection-header"]') as HTMLElement;
    expect(header.querySelector('h3')?.textContent?.trim()).toBe('Trip planning');
    expect(header.textContent).toContain('2 files');
    expect(Array.from(header.querySelectorAll('button')).map((b) => b.textContent?.trim())).toEqual(['Ask about this collection', 'Add files', 'Rename', 'Delete collection']);
    expect(el.querySelector('h2 .count')).toBeNull();
    expect(el.querySelector('table caption')?.textContent).toBe('Files in Trip planning');
    expect(el.querySelector('#collection-ask-note')).toBeNull();
  });

  it('says which files Ask uses when some are not Ready yet', async () => {
    const collections = collectionsApi();
    collections.setDocument({ ...notes, status: 'processing' });
    const { el } = await renderAt('/?collection=c-trip', mockStore([ready, { ...notes, status: 'processing' }]), { collections });
    const header = el.querySelector('[data-testid="collection-header"]') as HTMLElement;
    expect(header.textContent).toContain('2 files · 1 ready');
    expect(el.querySelector('#collection-ask-note')?.textContent?.trim()).toBe('Aura uses the ready file. The other one joins once it shows Ready.');
    const ask = Array.from(header.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ask about this collection');
    expect(ask?.disabled).toBe(false);
  });

  it('puts a short "Remove" under the name for phones, named like the column button', async () => {
    const { el } = await renderAt('/?collection=c-trip', mockStore([ready, notes]));
    const inline = el.querySelector<HTMLButtonElement>('tr[data-row="doc-notes"] .fname-text button[data-remove-from-collection-inline]');
    expect(inline?.textContent?.trim()).toBe('Remove');
    expect(inline?.getAttribute('aria-label')).toBe('Remove from collection: Notes from the notary.txt');
  });

  it('keeps ?collection= on the row links so the drawer returns to the same collection', async () => {
    const { el } = await renderAt('/?collection=c-trip', mockStore([ready, notes]));
    expect(el.querySelector('a.file-link')?.getAttribute('href')).toBe('/documents/doc-ready?collection=c-trip');
  });

  it('removes a file from the collection, reloads the list and offers Undo', async () => {
    const store = mockStore([ready, notes]);
    const { fixture, el, collections, toast } = await renderAt('/?collection=c-trip', store);
    const remove = el.querySelector<HTMLButtonElement>('tr[data-row="doc-ready"] button[data-remove-from-collection]');
    expect(remove?.textContent?.trim()).toBe('Remove from collection');
    expect(remove?.getAttribute('aria-label')).toBe('Remove from collection: Rental contract.pdf');
    store.load.mockClear();
    remove?.click();
    await settle(fixture);
    expect(collections.memberIdsOf('c-trip')).toEqual(['doc-notes']);
    expect(store.load).toHaveBeenCalledTimes(1);
    expect(toast.undo).toHaveBeenCalledWith('Removed "Rental contract.pdf" from "Trip planning".', expect.any(Function));
    expect(el.querySelector('[data-testid="collection-header"]')?.textContent).toContain('1 file');
    (toast.undo.mock.calls[0][1] as () => void)();
    await settle(fixture);
    expect(collections.memberIdsOf('c-trip')).toEqual(['doc-notes', 'doc-ready']);
    expect(store.load).toHaveBeenCalledTimes(2);
  });

  it('toasts the reason when removing fails and keeps the row', async () => {
    const store = mockStore([ready, notes]);
    const { fixture, el, collections, toast } = await renderAt('/?collection=c-trip', store);
    collections.failNext('removeDocument', 503);
    el.querySelector<HTMLButtonElement>('tr[data-row="doc-ready"] button[data-remove-from-collection]')?.click();
    await settle(fixture);
    expect(toast.show).toHaveBeenCalledWith({ message: "Aura couldn't save that. Try again.", tone: 'danger' });
    expect(collections.memberIdsOf('c-trip')).toEqual(['doc-ready', 'doc-notes']);
  });

  it('has no Remove buttons outside a collection', async () => {
    const { el } = await renderAt('/', mockStore([ready, notes]));
    expect(el.querySelector('button[data-remove-from-collection], button[data-remove-from-collection-inline]')).toBeNull();
    expect(el.querySelector('table caption')?.textContent).toBe('Your files');
  });

  it('asks about the collection: opens a new chat with its ready files in router state', async () => {
    const { fixture, el, router } = await renderAt('/?collection=c-trip', mockStore([ready, notes]));
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const ask = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ask about this collection');
    expect(ask?.disabled).toBe(false);
    ask?.click();
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith('/conversation', { state: { auraAskAbout: { documentIds: ['doc-ready', 'doc-notes'], label: 'Trip planning' } } });
  });

  it('disables "Ask about this collection" with a visible reason for 0 or more than 8 ready files', async () => {
    const empty = await renderAt('/?collection=c-empty', mockStore([]));
    const askEmpty = Array.from(empty.el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ask about this collection');
    expect(askEmpty?.disabled).toBe(true);
    expect(empty.el.querySelector('#collection-ask-note')?.textContent?.trim()).toBe('Add a file that shows Ready first.');
    expect(askEmpty?.getAttribute('aria-describedby')).toBe('collection-ask-note');
    TestBed.resetTestingModule();
    const many = await renderAt('/?collection=c-big', mockStore(scans));
    const askMany = Array.from(many.el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ask about this collection');
    expect(askMany?.disabled).toBe(true);
    expect(many.el.querySelector('#collection-ask-note')?.textContent?.trim()).toBe('Chats can use up to 8 files at once. This collection has 9.');
    expect(many.collections.calls.some((call) => call.method === 'listDocuments')).toBe(false);
  });

  it('says so when the ready files changed since the counts were loaded', async () => {
    const collections = collectionsApi();
    const { fixture, el, router } = await renderAt('/?collection=c-trip', mockStore([ready, notes]), { collections });
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    collections.setDocument({ ...ready, status: 'failed' });
    collections.setDocument({ ...notes, status: 'failed' });
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ask about this collection')?.click();
    await settle(fixture);
    expect(navigate).not.toHaveBeenCalled();
    expect(el.querySelector('#collection-ask-note')?.textContent?.trim()).toBe('Add a file that shows Ready first.');
  });

  it('shows the empty collection state with "Add files" opening the picker', async () => {
    const { fixture, el } = await renderAt('/?collection=c-empty', mockStore([]), { library: [ready, notes] });
    expect(text(fixture)).toContain('This collection is empty');
    expect(text(fixture)).toContain('Add files to it. Files you delete from Aura also leave their collections.');
    expect(text(fixture)).not.toContain('No files yet');
    const emptyState = el.querySelector('aura-empty-state') as HTMLElement;
    Array.from(emptyState.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Add files')?.click();
    await settle(fixture);
    const picker = el.querySelector('aura-document-collection-picker dialog');
    expect(picker?.hasAttribute('open')).toBe(true);
    expect(picker?.textContent).toContain('Choose files for "Garage".');
    expect(picker?.textContent).toContain('Rental contract.pdf');
  });

  it('reloads the list and confirms after files were added from the picker', async () => {
    const store = mockStore([]);
    const { fixture, el, collections, toast } = await renderAt('/?collection=c-empty', store, { library: [ready, notes] });
    Array.from(el.querySelectorAll('[data-testid="collection-header"] button')).find((b) => b.textContent?.trim() === 'Add files')?.click();
    await settle(fixture);
    const picker = el.querySelector('aura-document-collection-picker') as HTMLElement;
    (picker.querySelector('label.row input') as HTMLInputElement).click();
    fixture.detectChanges();
    store.load.mockClear();
    Array.from(picker.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Add 1 file')?.click();
    await settle(fixture);
    expect(collections.memberIdsOf('c-empty')).toEqual(['doc-ready']);
    expect(store.load).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith({ message: 'Added 1 file to "Garage".' });
    expect(picker.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('shows "This collection no longer exists" after a 404 and goes back to all files', async () => {
    const { fixture, el, router } = await renderAt('/?collection=c-trip', mockStore([], { collectionMissing: signal(true) }));
    expect(text(fixture)).toContain('This collection no longer exists');
    expect(el.querySelector('[data-testid="collection-header"]')).toBeNull();
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Show all files')?.click();
    await settle(fixture);
    expect(router.url).toBe('/');
  });

  it('reloads the collections after a 404 so the gone collection loses its chip', async () => {
    const store = mockStore([ready, notes]);
    const { fixture, el, collections } = await renderAt('/?collection=c-trip', store);
    expect(chip(el, 'c-trip')).toBeDefined();
    await collections.delete('c-trip');
    store.collectionMissing.set(true);
    await settle(fixture);
    await settle(fixture);
    expect(chip(el, 'c-trip')).toBeUndefined();
    expect(text(fixture)).toContain('This collection no longer exists');
  });

  it('loads the collections once, not again when the page is rebuilt for the drawer', async () => {
    const { collections } = await renderAt('/', mockStore([ready, notes]));
    const lists = () => collections.calls.filter((call) => call.method === 'list').length;
    expect(lists()).toBe(1);
    const rebuilt = create();
    await settle(rebuilt);
    expect(lists()).toBe(1);
  });

  it('refreshes the collection counts when another collection is chosen', async () => {
    const { fixture, el, collections } = await renderAt('/', mockStore([ready, notes]));
    chip(el, 'c-trip')?.click();
    await settle(fixture);
    expect(collections.calls.filter((call) => call.method === 'list').length).toBe(2);
  });

  it('treats a collection that is not among the loaded collections as gone', async () => {
    const { fixture } = await renderAt('/?collection=c-unknown', mockStore([]));
    expect(text(fixture)).toContain('This collection no longer exists');
  });

  it('creates a collection from "New collection", then shows it and confirms', async () => {
    const { fixture, el, router, toast } = await renderAt('/', mockStore([ready, notes]));
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'New collection')?.click();
    fixture.detectChanges();
    const dialog = el.querySelector('aura-document-collection-dialogs dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('h2')?.textContent).toBe('New collection');
    const input = dialog.querySelector('input') as HTMLInputElement;
    input.value = 'Garden plans';
    input.dispatchEvent(new Event('input'));
    dialog.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    await settle(fixture);
    expect(toast.show).toHaveBeenCalledWith({ message: 'Collection "Garden plans" created.' });
    expect(router.url).toBe('/?collection=collection-new-1');
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('renames and deletes the shown collection from its header', async () => {
    const { fixture, el, router, toast, collections } = await renderAt('/?collection=c-trip', mockStore([ready, notes]));
    const header = () => el.querySelector('[data-testid="collection-header"]') as HTMLElement;
    const dialog = el.querySelector('aura-document-collection-dialogs dialog') as HTMLDialogElement;
    Array.from(header().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Rename')?.click();
    await settle(fixture);
    expect(dialog.querySelector('h2')?.textContent).toBe('Rename collection');
    const input = dialog.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('Trip planning');
    input.value = 'Lake trip';
    input.dispatchEvent(new Event('input'));
    dialog.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    expect(toast.show).toHaveBeenCalledWith({ message: 'Collection renamed.' });
    expect(header().querySelector('h3')?.textContent?.trim()).toBe('Lake trip');

    Array.from(header().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Delete collection')?.click();
    await settle(fixture);
    expect(dialog.querySelector('h2')?.textContent).toBe('Delete "Lake trip"?');
    Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Delete collection')?.click();
    await settle(fixture);
    await settle(fixture);
    expect(collections.snapshot('c-trip')).toBeUndefined();
    expect(toast.show).toHaveBeenCalledWith({ message: 'Deleted "Lake trip". Your files are still in your library.' });
    expect(router.url).toBe('/');
  });

  it('says search looks through every file while a collection is selected', async () => {
    const results: DocumentSearchResultPage = { nextCursor: null, items: [
      { evidenceId: 'e1', documentId: 'doc-ready', displayName: 'Rental contract.pdf', excerpt: 'A deposit.', locator: { kind: 'page', pageNumber: 1 }, score: 0.9 },
    ] } as unknown as DocumentSearchResultPage;
    const { fixture } = await renderAt('/?collection=c-trip', mockStore([ready], { query: signal('deposit'), searchResults: signal(results) }));
    expect(text(fixture)).toContain('Search looks through all your files, not only this collection.');
  });
});
