import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, computed, inject } from '@angular/core';
import { ButtonComponent, ChipComponent, IconComponent, SkeletonComponent } from '@aura/shared/ui';
import { DocumentCollectionsStore } from './document-collections-store';

let nextBarId = 0;

/**
 * The "Collections" group under the Files search: toggle chips ("All files" + one per collection with its
 * file count) and "New collection". Shows skeleton chips while the first load runs, an inline error with
 * "Try again", and a short hint when there are no collections yet. The parent owns the selection (URL).
 */
@Component({
  selector: 'aura-document-collections-bar',
  standalone: true,
  imports: [ButtonComponent, ChipComponent, IconComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar" role="group" [attr.aria-labelledby]="labelId" [attr.aria-busy]="showSkeleton() ? 'true' : null">
      <span class="label" [id]="labelId">Collections</span>
      @if (showSkeleton()) {
        <span class="sr-only" role="status">Loading your collections</span>
        <div class="chips" aria-hidden="true">
          @for (width of skeletonWidths; track $index) { <aura-skeleton class="chip-sk" variant="block" [width]="width" height="32px" /> }
        </div>
      } @else if (showChips()) {
        <div class="chips">
          <button auraChip type="button" data-collection-chip="all" [selected]="!selectedId" (click)="choose(null)">All files</button>
          @for (collection of store.collections(); track collection.id) {
            <button auraChip type="button" class="coll" [attr.data-collection-chip]="collection.id" [attr.title]="collection.name" [attr.aria-label]="chipName(collection.name, collection.documentCount)" [selected]="selectedId === collection.id" (click)="choose(collection.id)">
              <span class="name" aria-hidden="true">{{ collection.name }}</span><span class="n num" aria-hidden="true">{{ collection.documentCount }}</span>
            </button>
          }
        </div>
      } @else if (showHint()) {
        <p class="hint">Group files that belong together, then find them in one click or ask Aura about them in one chat.</p>
      }
      @if (store.error(); as error) {
        <!-- The store's text already covers the signed-out and no-permission cases. -->
        <p class="err" role="alert"><aura-icon name="circle-alert" [size]="16" />{{ error }}</p>
        <button auraButton type="button" variant="secondary" size="sm" icon="refresh" [busy]="store.loading()" (click)="retry()">Try again</button>
      }
      <button auraButton type="button" class="new" variant="ghost" size="sm" icon="plus" (click)="createRequested.emit()">New collection</button>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .bar { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); min-width: 0; }
    .label { color: var(--text-muted); font: var(--text-label); font-size: .8125rem; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); min-width: 0; max-width: 100%; }
    .chip-sk { border-radius: 999px; overflow: hidden; }
    .chips button.coll { max-width: min(240px, 100%); min-width: 0; }
    .name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .n { color: var(--text-muted); font-size: .75rem; font-weight: 600; }
    .chips button.on .n { color: inherit; opacity: .8; }
    .hint { color: var(--text-muted); font: var(--text-meta); margin: 0; max-width: 46ch; }
    .err { align-items: center; color: var(--danger-text); display: flex; font: var(--text-meta); gap: var(--space-1); margin: 0; }
    .err aura-icon { flex: 0 0 auto; }
  `],
})
export class DocumentCollectionsBarComponent {
  readonly store = inject(DocumentCollectionsStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The collection shown (from the `collection` query param); null is "All files". */
  @Input() selectedId: string | null = null;
  /** A chip was pressed: null for "All files". */
  @Output() readonly selected = new EventEmitter<string | null>();
  @Output() readonly createRequested = new EventEmitter<void>();

  readonly labelId = `collections-label-${nextBarId++}`;
  readonly skeletonWidths = ['96px', '148px', '112px', '124px'];

  /** First load still running (or not started): skeleton chips. */
  readonly showSkeleton = computed(() => !this.store.loaded() && !this.store.error());
  readonly showChips = computed(() => this.store.loaded() && this.store.collections().length > 0);
  readonly showHint = computed(() => this.store.loaded() && this.store.collections().length === 0);

  choose(id: string | null): void {
    if (id === this.selectedId) return;
    this.selected.emit(id);
  }

  retry(): void { void this.store.load(); }

  /** Accessible name: the full (untruncated) name, a separator and the count, e.g. "Home renovation, 3 files". */
  chipName(name: string, count: number): string { return `${name}, ${count} ${count === 1 ? 'file' : 'files'}`; }

  /** Puts focus on a chip (null: "All files"), e.g. after the shown collection was deleted. */
  focusChip(id: string | null): void {
    const key = id ?? 'all';
    const chip = Array.from(this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button[data-collection-chip]')).find((button) => button.dataset['collectionChip'] === key);
    chip?.focus();
  }
}
