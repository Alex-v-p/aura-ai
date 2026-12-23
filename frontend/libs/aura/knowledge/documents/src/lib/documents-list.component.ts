import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { DocumentCollection, DocumentSearchResult, DocumentSummary } from '@aura/aura-api-client';
import { AuraToastService, ButtonComponent, ChipComponent, EmptyStateComponent, IconButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TableBoxComponent } from '@aura/shared/ui';
import { DocumentCollectionDialogsComponent, type CollectionDialogMode } from './document-collection-dialogs.component';
import { DocumentCollectionPickerComponent } from './document-collection-picker.component';
import { DocumentCollectionsBarComponent } from './document-collections-bar.component';
import { ASK_ABOUT_MAX_FILES } from './document-collections-models';
import { DocumentCollectionsStore } from './document-collections-store';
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
/** Query parameter on /documents that holds the shown collection. */
export const COLLECTION_QUERY_PARAM = 'collection';
/** Router state the conversations page reads once to start a draft with these files attached. */
export interface AuraAskAboutState { readonly auraAskAbout: { readonly documentIds: ReadonlyArray<string>; readonly label: string } }

const NO_READY_FILES = 'Add a file that shows Ready first.';
const tooManyFiles = (count: number | null): string => `Chats can use up to ${ASK_ABOUT_MAX_FILES} files at once. This collection has ${count ?? `more than ${ASK_ABOUT_MAX_FILES}`}.`;

/**
 * FILE-01/04/05: "Your files" heading + count, search, type chips, table, search results and list states.
 * Type chips are hidden while a search is shown: search results come from the server over every file,
 * while the chips only filter the loaded rows, so mixing them would misreport what matched.
 * Collections: the bar under the tools picks one (the `collection` query param, so links and Back work);
 * the list then shows that collection's files with its header, per-row "Remove from collection", the
 * create / rename / delete dialogs and the "Add files" picker. Search still covers every file.
 */
@Component({
  selector: 'aura-documents-list',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, IconButtonComponent, IconComponent, ChipComponent, PillComponent, TableBoxComponent, EmptyStateComponent, StatusMessageComponent, SkeletonComponent,
    DocumentCollectionsBarComponent, DocumentCollectionDialogsComponent, DocumentCollectionPickerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './documents-list.component.html',
  styleUrl: './documents-list.component.css',
})
export class DocumentsListComponent {
  readonly store = inject(DocumentsStore);
  readonly collections = inject(DocumentCollectionsStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(AuraToastService);
  /** Id for the "Your files" h2 (the page section is labelled by it). */
  @Input() headingId = 'files-heading';
  /** Route `:id`; that row is shown selected. */
  @Input() selectedId: string | null = null;
  /** "Upload your first file" in the empty state. */
  @Output() readonly uploadRequested = new EventEmitter<void>();
  /** Delete on a "Couldn't read this file" row; the page opens the drawer and its confirm dialog. */
  @Output() readonly deleteRequested = new EventEmitter<string>();

  @ViewChild('searchInput') private searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild('collectionHeading') private collectionHeading?: ElementRef<HTMLElement>;
  @ViewChild(DocumentCollectionsBarComponent) private bar?: DocumentCollectionsBarComponent;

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
  /** Count next to "Your files": only when every file is loaded (the API has no total), and not inside a collection. */
  protected readonly loadedCount = computed(() => this.store.hasMore() || this.store.collectionFilter() ? null : this.items().length);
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

  /** Which collection dialog is open (New, Rename, Delete). */
  protected readonly dialogMode = signal<CollectionDialogMode | null>(null);
  protected readonly pickerOpen = signal(false);
  /** Row whose "Remove from collection" is in flight. */
  protected readonly removingId = signal<string | null>(null);
  protected readonly asking = signal(false);
  protected readonly askError = signal<string | null>(null);
  /** The shown collection (from the URL), once the collections are loaded. */
  protected readonly collection = computed<DocumentCollection | null>(() => {
    const id = this.store.collectionFilter();
    return id ? this.collections.collections().find((entry) => entry.id === id) ?? null : null;
  });
  /** The URL names a collection that is gone (the list answered 404, or it isn't among the loaded collections). */
  protected readonly collectionGone = computed(() => {
    if (!this.store.collectionFilter()) return false;
    if (this.store.collectionMissing()) return true;
    return this.collections.loaded() && !this.collections.loading() && !this.collections.error() && !this.collection();
  });
  /** "Ask about this collection": enabled for 1..8 ready files, else the reason it can't be used. */
  protected readonly askHint = computed<string | null>(() => {
    const collection = this.collection();
    if (!collection) return null;
    if (collection.readyDocumentCount === 0) return NO_READY_FILES;
    if (collection.readyDocumentCount > ASK_ABOUT_MAX_FILES) return tooManyFiles(collection.readyDocumentCount);
    return null;
  });
  /** The line under the header actions: a failed Ask, why Ask is off, or which files Ask uses when some aren't Ready. */
  protected readonly askNote = computed<string | null>(() => {
    const collection = this.collection();
    if (!collection) return null;
    const blocked = this.askError() ?? this.askHint();
    if (blocked) return blocked;
    const ready = collection.readyDocumentCount;
    const others = collection.documentCount - ready;
    if (others <= 0) return null;
    const uses = `Aura uses the ${ready === 1 ? 'ready file' : `${ready} ready files`}.`;
    return others === 1 ? `${uses} The other one joins once it shows Ready.` : `${uses} The other ${others} join once they show Ready.`;
  });
  /** "3 files · 2 ready" (only "3 files" when every file is ready). */
  protected readonly collectionCounts = computed(() => {
    const collection = this.collection();
    if (!collection) return '';
    const files = this.plural(collection.documentCount, 'file', 'files');
    return collection.readyDocumentCount === collection.documentCount ? files : `${files} · ${collection.readyDocumentCount} ready`;
  });
  protected readonly tableLabel = computed(() => { const collection = this.collection(); return collection ? `Files in ${collection.name}` : 'Your files'; });

  constructor() {
    // The URL is the source of truth for the shown collection: chips, deep links and Back/Forward all land here.
    // Switching collections also refreshes the chips' counts.
    const params = this.route.queryParamMap.subscribe((map) => {
      const id = map.get(COLLECTION_QUERY_PARAM) || null;
      this.askError.set(null);
      if (id === this.store.collectionFilter()) return;
      void this.store.setCollectionFilter(id);
      void this.collections.load();
    });
    // The page is rebuilt on every drawer open/close: load the collections only when nothing is loaded yet.
    if (!this.collections.loaded() && !this.collections.loading()) void this.collections.load();
    // The list answered 404 for the shown collection: reload the collections so its chip goes away too.
    const missing = effect(() => { if (this.store.collectionMissing()) untracked(() => void this.collections.load()); });
    inject(DestroyRef).onDestroy(() => { this.cancelDebounce(); params.unsubscribe(); missing.destroy(); });
  }

  /** Shows one collection (null: all files) by updating `?collection=`; the query param subscription loads it. */
  protected selectCollection(id: string | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { [COLLECTION_QUERY_PARAM]: id }, queryParamsHandling: 'merge' });
  }

  protected openDialog(mode: CollectionDialogMode): void { this.dialogMode.set(mode); }
  protected closeDialog(): void { this.dialogMode.set(null); }

  protected onCreated(collection: DocumentCollection): void {
    this.toast.show({ message: `Collection "${collection.name}" created.` });
    this.selectCollection(collection.id);
  }

  protected onRenamed(): void { this.toast.show({ message: 'Collection renamed.' }); }

  protected onDeleted(collection: DocumentCollection): void {
    this.toast.show({ message: `Deleted "${collection.name}". Your files are still in your library.` });
    if (this.store.collectionFilter() === collection.id) this.selectCollection(null);
    // Its Delete button left with the header: put focus on "All files".
    setTimeout(() => this.bar?.focusChip(null));
  }

  protected async onFilesAdded(count: number): Promise<void> {
    const name = this.collection()?.name ?? 'the collection';
    await this.store.load();
    this.toast.show({ message: count === 1 ? `Added 1 file to "${name}".` : `Added ${count} files to "${name}".` });
    // The empty state's "Add files" (the picker's opener) is gone once files are in: land on the collection name.
    setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) this.collectionHeading?.nativeElement.focus();
    });
  }

  protected async removeFromCollection(row: DocumentSummary): Promise<void> {
    const collection = this.collection();
    if (!collection || this.removingId()) return;
    this.removingId.set(row.id);
    try {
      if (!(await this.collections.removeDocument(collection.id, row.id))) {
        this.toast.show({ message: this.collections.dialogError() ?? "Aura couldn't remove the file from the collection. Try again.", tone: 'danger' });
        return;
      }
      await this.store.load();
      this.toast.undo(`Removed "${row.filename}" from "${collection.name}".`, () => void this.undoRemove(collection.id, row.id));
      this.collectionHeading?.nativeElement.focus();
    } finally {
      this.removingId.set(null);
    }
  }

  /**
   * Opens a new chat draft with the collection's ready files attached (router state, not the URL).
   * The counts can be stale, so the ids are read fresh; asking for one more than the limit tells "too many".
   */
  protected async askAbout(): Promise<void> {
    const collection = this.collection();
    if (!collection || this.asking() || this.askHint()) return;
    this.asking.set(true);
    this.askError.set(null);
    this.collections.clearDialogError();
    try {
      const documentIds = await this.collections.readyDocumentIds(collection.id, ASK_ABOUT_MAX_FILES + 1);
      // readyDocumentIds() answers [] and sets dialogError when the read fails.
      if (!documentIds.length && this.collections.dialogError()) throw new Error('ready files unavailable');
      if (documentIds.length >= 1 && documentIds.length <= ASK_ABOUT_MAX_FILES) {
        const state: AuraAskAboutState = { auraAskAbout: { documentIds: [...documentIds], label: collection.name } };
        await this.router.navigateByUrl('/conversation', { state });
        return;
      }
      this.askError.set(documentIds.length === 0 ? NO_READY_FILES : tooManyFiles(null));
      void this.collections.load();
    } catch {
      this.askError.set("Aura couldn't open a chat for this collection. Try again.");
    } finally {
      this.asking.set(false);
    }
  }

  private async undoRemove(collectionId: string, documentId: string): Promise<void> {
    if (!(await this.collections.addDocuments(collectionId, [documentId]))) {
      this.toast.show({ message: this.collections.dialogError() ?? "Aura couldn't put the file back. Try again.", tone: 'danger' });
      return;
    }
    if (this.store.collectionFilter() === collectionId) await this.store.load();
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
