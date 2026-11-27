import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Injector, Input, OnChanges, Output, SimpleChanges, ViewChild, afterNextRender, computed, inject, signal,
} from '@angular/core';
import type { DocumentCollection, DocumentSummary } from '@aura/aura-api-client';
import {
  AuraInputDirective, ButtonComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent, IconComponent, PillComponent, SkeletonComponent,
} from '@aura/shared/ui';
import { AuraDocumentsApi } from './documents-api';
import { DOCUMENT_API, documentBadge, documentStatusPill, documentTypeName, formatDocumentSize, type DocumentBadge } from './documents-models';
import { DocumentCollectionsStore } from './document-collections-store';

/** The API takes at most 100 files per add. */
export const COLLECTION_ADD_MAX = 100;

let nextPickerId = 0;

/**
 * "Add files" for one collection: search box, the owner's files with checkboxes, files already in the
 * collection shown checked and disabled, and "Add N files". The Files list may be showing only this
 * collection, so the picker reads all files itself (page by page) next to the collection's member ids.
 */
@Component({
  selector: 'aura-document-collection-picker',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent, IconComponent, PillComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" size="md" title="Add files" [description]="description()" [dismissible]="!store.saving()" (closed)="cancel()">
      <div class="body">
        @if (!open) {
          <!-- Nothing until it opens: the closed dialog stays in the DOM. -->
        } @else if (loading()) {
          <span class="sr-only" role="status">Loading your files</span>
          <aura-skeleton variant="row" [count]="4" />
        } @else if (loadError()) {
          <aura-error-state compact [headingLevel]="3" title="Your files couldn't load." message="Nothing was changed. Try again in a moment." (retry)="reload()" />
        } @else if (!files().length) {
          <aura-empty-state icon="file-text" [headingLevel]="3" title="No files yet" message="Upload files on the Files page first, then add them here." />
        } @else {
          <aura-field label="Search your files" [for]="searchId" hideLabel>
            <input #searchInput auraInput [id]="searchId" type="search" placeholder="Search your files" autocomplete="off" [value]="query()" (input)="query.set(searchInput.value)" />
          </aura-field>
          @if (visible().length) {
            <ul class="rows" aria-label="Your files">
              @for (file of visible(); track file.id) {
                <li>
                  <label class="row" [class.member]="isMember(file.id)" [class.on]="isPicked(file.id)">
                    <input type="checkbox" [checked]="isMember(file.id) || isPicked(file.id)" [disabled]="isMember(file.id) || (!isPicked(file.id) && atLimit())" (change)="toggle(file.id)" />
                    <span [class]="'ftype tone-' + badge(file).tone" aria-hidden="true">{{ badge(file).label }}</span>
                    <span class="main">
                      <span class="name" [attr.title]="file.filename">{{ file.filename }}</span>
                      <span class="meta">{{ meta(file) }}</span>
                    </span>
                    @if (!isMember(file.id) && file.status !== 'ready') { <aura-pill class="state" [tone]="pill(file).tone">{{ pill(file).label }}</aura-pill> }
                  </label>
                </li>
              }
            </ul>
          } @else {
            <div class="none" role="status">
              @if (nextCursor()) {
                <!-- The search only covers the loaded pages: say so instead of "check the spelling". -->
                <p class="none-title">None of the loaded files match "{{ query().trim() }}".</p>
                <p class="meta">Not all your files are loaded yet. Choose "Show more files" to look through more.</p>
              } @else {
                <p class="none-title">No files match "{{ query().trim() }}".</p>
                <p class="meta">Check the spelling, or clear the search to see all your files.</p>
              }
            </div>
          }
          @if (moreError()) {
            <div class="more"><p class="meta" role="alert">We couldn't load more files.</p><button auraButton type="button" variant="secondary" size="sm" (click)="loadMore()">Try again</button></div>
          } @else if (nextCursor()) {
            <div class="more"><button auraButton type="button" variant="ghost" size="sm" [busy]="loadingMore()" (click)="loadMore()">Show more files</button></div>
          }
          @if (allMembers()) { <p class="meta">Every file here is already in this collection.</p> }
          @if (atLimit()) { <p class="meta" role="status">You can add up to {{ addMax }} files at a time.</p> }
        }
        @if (open && store.dialogError(); as error) { <p class="ferr" role="alert"><aura-icon name="circle-alert" [size]="16" />{{ error }}</p> }
      </div>
      <div dialogActions>
        <p class="picked-count" role="status">{{ open ? countLabel() : '' }}</p>
        <button auraButton type="button" variant="secondary" [disabled]="store.saving()" (click)="cancel()">Cancel</button>
        <button auraButton type="button" variant="primary" [busy]="store.saving()" [disabled]="!picked().size || store.saving()" (click)="add()">{{ store.saving() ? 'Adding…' : addLabel() }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body { display: flex; flex-direction: column; gap: var(--space-3); min-height: 160px; min-width: 0; }
    .rows { border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; max-height: min(46dvh, 380px); min-width: 0; overflow-y: auto; padding: 0; }
    .rows li + li { border-top: 1px solid var(--border); }
    .row { align-items: center; box-sizing: border-box; cursor: pointer; display: flex; gap: var(--space-3); min-height: 52px; min-width: 0; padding: var(--space-2) var(--space-3); }
    .row:hover { background: var(--surface-subtle); }
    .row.on { background: var(--accent-subtle); }
    .row.member { cursor: default; }
    .row.member:hover { background: transparent; }
    .row input { accent-color: var(--accent); flex: 0 0 auto; height: 18px; margin: 0; width: 18px; }
    .row input:disabled { cursor: default; }
    .row:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: -2px; }
    .row input:focus-visible { outline: none; }
    .main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .name { font: var(--text-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .member .name { color: var(--text-muted); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .state { flex: 0 0 auto; }
    .none { border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-4); }
    .none p { margin: 0; overflow-wrap: anywhere; }
    .none-title { font: var(--text-label); }
    .picked-count { align-self: center; color: var(--text-muted); font: var(--text-meta); margin: 0 auto 0 0; }
    @media (max-width: 480px) { .picked-count { align-self: flex-start; margin: 0; } }
    .more { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .ferr { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: var(--space-1); margin: 0; }
    .ferr aura-icon { flex: 0 0 auto; margin-top: 1px; }
    .ftype { align-items: center; background: var(--surface-sunken); border-radius: var(--r-sm); color: var(--text-muted); display: flex; flex: 0 0 30px; font-size: 10px; font-weight: 800; height: 30px; justify-content: center; letter-spacing: .02em; width: 30px; }
    .ftype.tone-pdf { background: var(--danger-surface); color: var(--danger-text); }
    .ftype.tone-doc { background: var(--info-surface); color: var(--info-text); }
    .ftype.tone-md { background: var(--accent-subtle); color: var(--accent-text); }
    @media (max-width: 760px) { .rows { max-height: 50dvh; } }
    @media (forced-colors: active) { .row:has(input:focus-visible) { outline-color: Highlight; } }
  `],
})
export class DocumentCollectionPickerComponent implements OnChanges {
  readonly store = inject(DocumentCollectionsStore);
  private readonly api = inject(DOCUMENT_API, { optional: true }) ?? inject(AuraDocumentsApi);
  private readonly injector = inject(Injector);
  @Input() open = false;
  /** The collection files are added to. */
  @Input() collection: DocumentCollection | null = null;
  /** Cancel, Escape, the close button, or after the files were added. */
  @Output() readonly closed = new EventEmitter<void>();
  /** Emits how many files were added (the parent reloads the list and confirms). */
  @Output() readonly added = new EventEmitter<number>();

  @ViewChild('searchInput') private searchInput?: ElementRef<HTMLInputElement>;

  readonly searchId = `collection-picker-search-${nextPickerId++}`;
  readonly addMax = COLLECTION_ADD_MAX;
  readonly files = signal<ReadonlyArray<DocumentSummary>>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly members = signal<ReadonlySet<string>>(new Set());
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly query = signal('');
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly loadError = signal(false);
  readonly moreError = signal(false);
  private readonly name = signal('');
  private generation = 0;

  readonly description = computed(() => `Choose files for "${this.name()}". A file can be in more than one collection.`);
  readonly visible = computed(() => {
    const query = this.query().trim().toLowerCase();
    return query ? this.files().filter((file) => file.filename.toLowerCase().includes(query)) : this.files();
  });
  readonly allMembers = computed(() => this.files().length > 0 && !this.nextCursor() && this.files().every((file) => this.members().has(file.id)));
  readonly atLimit = computed(() => this.picked().size >= COLLECTION_ADD_MAX);
  readonly addLabel = computed(() => {
    const count = this.picked().size;
    return count === 0 ? 'Add files' : count === 1 ? 'Add 1 file' : `Add ${count} files`;
  });
  readonly countLabel = computed(() => this.picked().size ? `${this.picked().size} selected` : 'Nothing selected yet');

  ngOnChanges(changes: SimpleChanges): void {
    this.name.set(this.collection?.name ?? '');
    if (changes['open'] && this.open) void this.reload();
    if (changes['open'] && !this.open) this.generation++;
  }

  async reload(): Promise<void> {
    const collection = this.collection;
    if (!collection) return;
    const generation = ++this.generation;
    this.store.clearDialogError();
    this.picked.set(new Set());
    this.query.set('');
    this.loading.set(true);
    this.loadError.set(false);
    this.moreError.set(false);
    try {
      const [page, memberIds] = await Promise.all([this.api.list(), this.store.memberIds(collection.id)]);
      if (generation !== this.generation) return;
      // memberIds() answers [] and sets dialogError when it fails: without the members the list would lie.
      if (this.store.dialogError()) { this.store.clearDialogError(); throw new Error('members unavailable'); }
      this.files.set(usable(page.items));
      this.nextCursor.set(page.nextCursor);
      this.members.set(new Set(memberIds));
    } catch {
      if (generation === this.generation) this.loadError.set(true);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
    if (generation === this.generation && !this.loadError()) afterNextRender(() => this.searchInput?.nativeElement.focus(), { injector: this.injector });
  }

  async loadMore(): Promise<void> {
    const cursor = this.nextCursor();
    if (!cursor || this.loadingMore()) return;
    const generation = this.generation;
    this.loadingMore.set(true);
    this.moreError.set(false);
    try {
      const page = await this.api.list(cursor);
      if (generation !== this.generation) return;
      const known = new Set(this.files().map((file) => file.id));
      this.files.update((files) => [...files, ...usable(page.items).filter((file) => !known.has(file.id))]);
      this.nextCursor.set(page.nextCursor);
    } catch {
      if (generation === this.generation) this.moreError.set(true);
    } finally {
      if (generation === this.generation) this.loadingMore.set(false);
    }
  }

  isMember(id: string): boolean { return this.members().has(id); }
  isPicked(id: string): boolean { return this.picked().has(id); }

  toggle(id: string): void {
    if (this.isMember(id)) return;
    this.picked.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else if (next.size < COLLECTION_ADD_MAX) next.add(id);
      return next;
    });
    if (this.store.dialogError()) this.store.clearDialogError();
  }

  badge(file: DocumentSummary): DocumentBadge { return documentBadge(file.mediaType, file.filename); }

  meta(file: DocumentSummary): string {
    return this.isMember(file.id) ? 'Already in this collection' : `${documentTypeName(file.mediaType)} · ${formatDocumentSize(file.byteCount)}`;
  }

  /** Files that aren't Ready yet can still be added; chats use them once they are. */
  pill(file: DocumentSummary) { return documentStatusPill(file.status); }

  cancel(): void {
    if (this.store.saving()) return;
    this.closed.emit();
  }

  async add(): Promise<void> {
    const collection = this.collection;
    const ids = [...this.picked()];
    if (!collection || !ids.length || this.store.saving()) return;
    if (await this.store.addDocuments(collection.id, ids)) { this.added.emit(ids.length); this.closed.emit(); }
  }
}

/** Files on their way out can't join a collection (the server would refuse the whole add). */
function usable(items: ReadonlyArray<DocumentSummary>): ReadonlyArray<DocumentSummary> {
  return items.filter((item) => item.status !== 'deleting');
}
