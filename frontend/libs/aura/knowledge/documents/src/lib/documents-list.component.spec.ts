import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { readFileSync } from 'node:fs';
import { computed, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { DocumentSearchResultPage, DocumentSummary } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DOCUMENT_SEARCH_DEBOUNCE_MS, DocumentsListComponent } from './documents-list.component';
import { matchesTypeFilter, type DocumentTypeFilter } from './documents-models';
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
  const store = {
    documents, typeFilter,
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

function render(store: MockStore, selectedId: string | null = null): ComponentFixture<DocumentsListComponent> {
  TestBed.configureTestingModule({ imports: [DocumentsListComponent], providers: [provideRouter([]), { provide: DocumentsStore, useValue: store }] });
  TestBed.overrideComponent(DocumentsListComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styleUrls: undefined, styles: [] } });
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
