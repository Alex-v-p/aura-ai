import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DocumentSearchResult, DocumentSummary } from '@aura/aura-api-client';
import { ButtonComponent, ChipComponent, EmptyStateComponent, IconButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TableBoxComponent } from '@aura/shared/ui';
import { DocumentsStore } from './documents-store';
import {
  DOCUMENT_SEARCH_LIMIT,
  DOCUMENT_TYPE_FILTERS,
  type DocumentBadge,
  type DocumentTypeFilter,
  documentBadge,
  documentFailureReason,
  documentLocatorLabel,
  documentStatusPill,
  documentTypeName,
  formatDocumentSize,
  highlightParts,
} from './documents-models';

/** Typing pause before the search request goes out. */
export const DOCUMENT_SEARCH_DEBOUNCE_MS = 300;
const SEARCH_MAX_LENGTH = 200;

/**
 * FILE-01/04/05: "Your files" heading + count, search, type chips, table, search results and list states.
 * Type chips are hidden while a search is shown: search results come from the server over every file,
 * while the chips only filter the loaded rows, so mixing them would misreport what matched.
 */
@Component({
  selector: 'aura-documents-list',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconButtonComponent, IconComponent, ChipComponent, PillComponent, TableBoxComponent, EmptyStateComponent, StatusMessageComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './documents-list.component.html',
  styleUrl: './documents-list.component.css',
})
export class DocumentsListComponent {
  readonly store = inject(DocumentsStore);
  /** Id for the "Your files" h2 (the page section is labelled by it). */
  @Input() headingId = 'files-heading';
  /** Route `:id`; that row is shown selected. */
  @Input() selectedId: string | null = null;
  /** "Upload your first file" in the empty state. */
  @Output() readonly uploadRequested = new EventEmitter<void>();
  /** Delete on a "Couldn't read this file" row; the page opens the drawer and its confirm dialog. */
  @Output() readonly deleteRequested = new EventEmitter<string>();

  @ViewChild('searchInput') private searchInput?: ElementRef<HTMLInputElement>;

  protected readonly typeFilters = DOCUMENT_TYPE_FILTERS;
  protected readonly searchMaxLength = SEARCH_MAX_LENGTH;
  protected readonly skeletonRows = [0, 1, 2, 3];
  /** What the user has typed (the store's `query` is what was last searched). */
  protected readonly draft = signal(this.store.query());
  /** Row whose "Try reading again" is in flight (its inline error shows under it). */
  protected readonly retryingId = signal<string | null>(null);
  protected readonly lastRetriedId = signal<string | null>(null);
  /** Clock for "Today"; replaceable in tests. */
  now: () => Date = () => new Date();

  private debounce: ReturnType<typeof setTimeout> | null = null;

  protected readonly searching = computed(() => this.store.query().trim().length > 0);
  protected readonly items = computed(() => this.store.documents().items);
  protected readonly rows = computed(() => this.store.filteredDocuments());
  protected readonly results = computed<ReadonlyArray<DocumentSearchResult>>(() => this.store.searchResults()?.items ?? []);
  /** Count next to "Your files": only when every file is loaded (the API has no total). */
  protected readonly loadedCount = computed(() => this.store.hasMore() ? null : this.items().length);
  protected readonly firstLoad = computed(() => this.store.loading() && !this.searching() && this.items().length === 0 && !this.store.error());
  protected readonly listError = computed(() => Boolean(this.store.error()) && !this.store.query() && this.items().length === 0 && !this.store.loading());
  /** A reload failed while loaded rows are still showing (the rows stay). */
  protected readonly refreshError = computed(() => Boolean(this.store.error()) && !this.store.query() && this.items().length > 0 && !this.store.loading());
  protected readonly empty = computed(() => !this.store.loading() && !this.store.error() && this.items().length === 0);
  protected readonly filterName = computed(() => {
    const option = DOCUMENT_TYPE_FILTERS.find((entry) => entry.value === this.store.typeFilter());
    return option?.mediaType ? documentTypeName(option.mediaType) : null;
  });
  protected readonly noMatchTitle = computed(() => `No files match "${this.store.query().trim()}"`);
  protected readonly matchedFiles =computed(() => new Set(this.results().map((result) => result.documentId)).size);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelDebounce());
  }

  protected onInput(value: string): void {
    this.draft.set(value.slice(0, SEARCH_MAX_LENGTH));
    this.cancelDebounce();
    this.debounce = setTimeout(() => this.runSearch(), DOCUMENT_SEARCH_DEBOUNCE_MS);
  }

  /** Enter searches straight away. */
  protected searchNow(event: Event): void {
    event.preventDefault();
    this.cancelDebounce();
    this.runSearch();
  }

  protected clearSearch(): void {
    this.cancelDebounce();
    this.draft.set('');
    if (this.store.query()) void this.store.search('');
    this.searchInput?.nativeElement.focus();
  }

  protected retrySearch(): void { void this.store.search(this.store.query()); }

  protected setFilter(value: DocumentTypeFilter): void { this.store.setTypeFilter(value); }

  protected async retryReading(row: DocumentSummary): Promise<void> {
    if (this.retryingId()) return;
    this.retryingId.set(row.id);
    this.lastRetriedId.set(row.id);
    try { await this.store.retry(row.id, row.version); } finally { this.retryingId.set(null); }
  }

  protected badge(row: DocumentSummary): DocumentBadge { return documentBadge(row.mediaType, row.filename); }
  protected resultBadge(result: DocumentSearchResult): DocumentBadge { return documentBadge(null, result.displayName); }
  protected typeName(row: DocumentSummary): string { return documentTypeName(row.mediaType); }
  protected size(row: DocumentSummary): string { return formatDocumentSize(row.byteCount); }
  protected pill(row: DocumentSummary) { return documentStatusPill(row.status); }
  protected locator(result: DocumentSearchResult): string { return documentLocatorLabel(result.locator); }
  protected parts(result: DocumentSearchResult) { return highlightParts(result.excerpt, this.store.query()); }
  protected failure(row: DocumentSummary) { return documentFailureReason(row.failure ?? { code: 'unknown', retryable: false }); }
  protected canRetry(row: DocumentSummary): boolean { return Boolean(row.failure?.retryable); }
  protected showBestOf(): boolean { return this.results().length >= DOCUMENT_SEARCH_LIMIT; }
  protected plural(count: number, one: string, many: string): string { return `${count} ${count === 1 ? one : many}`; }

  /** "Today", or a short date such as "12 Nov" (with the year when it isn't this year). */
  protected added(row: DocumentSummary): string {
    const created = new Date(row.createdAt);
    if (Number.isNaN(created.getTime())) return '';
    const now = this.now();
    if (created.toDateString() === now.toDateString()) return 'Today';
    const sameYear = created.getFullYear() === now.getFullYear();
    return created.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  }

  protected addedTitle(row: DocumentSummary): string {
    const created = new Date(row.createdAt);
    return Number.isNaN(created.getTime()) ? '' : created.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  private runSearch(): void {
    this.debounce = null;
    const query = this.draft().trim();
    if (query === this.store.query().trim()) return;
    void this.store.search(query);
  }

  private cancelDebounce(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
  }
}
