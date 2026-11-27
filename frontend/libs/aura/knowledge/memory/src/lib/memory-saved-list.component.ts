import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import type { MemorySummary } from '@aura/aura-api-client';
import { ErrorStateComponent, IconComponent, LoadMoreComponent } from '@aura/shared/ui';
import type { MemoryRowAction } from './memory-saved-filters';
import { MemorySavedRowComponent } from './memory-saved-row.component';

export interface SavedRowEvent { readonly memory: MemorySummary; readonly action: MemoryRowAction }

/**
 * The Saved results: "Select all shown", then (when any) a Pinned section with its own card and an
 * "Other memories" heading above the rest; otherwise the one list without headings. Each list has
 * its own Load more. The page owns loading, selection and actions.
 */
@Component({
  selector: 'aura-memory-saved-list',
  standalone: true,
  imports: [ErrorStateComponent, IconComponent, LoadMoreComponent, MemorySavedRowComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="select-all">
      <label class="hit">
        <input type="checkbox" class="cb" [checked]="allChecked()" [indeterminate]="someChecked()" [disabled]="disabledSig()" #all (change)="toggleAll.emit(all.checked)" />
        <span>Select all shown</span>
      </label>
    </div>
    @if (allChecked() && anyMore()) {
      <p class="note">Only the memories shown are selected. Load more to add the rest.</p>
    }

    @if (pinnedSig().length > 0) {
      <section class="group" aria-labelledby="memory-pinned-heading">
        <h2 class="group-h" id="memory-pinned-heading"><aura-icon name="pin" [size]="16" /> Pinned <span class="n" aria-hidden="true">{{ pinnedSig().length }}{{ pinnedHasMore ? '+' : '' }}</span><span class="sr-only">({{ pinnedSig().length }}{{ pinnedHasMore ? ' or more' : '' }})</span></h2>
        <ng-container *ngTemplateOutlet="list; context: { $implicit: pinnedSig(), busy: pinnedLoading }" />
        @if (loadMoreError === 'pinned') {
          <aura-error-state [compact]="true" [headingLevel]="3" title="We couldn't load more pinned memories" message="The ones above are still here." (retry)="loadMorePinned.emit()" />
        }
        @if (pinnedHasMore) {
          <aura-load-more [shown]="pinnedSig().length" [hasMore]="pinnedHasMore" [loading]="pinnedLoading" itemLabel="pinned memories" (loadMore)="loadMorePinned.emit()" />
        }
      </section>
      @if (itemsSig().length > 0) {
        <section class="group" aria-labelledby="memory-other-heading">
          <h2 class="group-h" id="memory-other-heading">Other memories</h2>
          <ng-container *ngTemplateOutlet="list; context: { $implicit: itemsSig(), busy: loading }" />
        </section>
      }
    } @else {
      <ng-container *ngTemplateOutlet="list; context: { $implicit: itemsSig(), busy: loading }" />
    }
    @if (loadMoreError === 'other') {
      <aura-error-state [compact]="true" [headingLevel]="2" title="We couldn't load more memories" message="The ones above are still here." (retry)="loadMore.emit()" />
    }
    @if (itemsSig().length > 0 || hasMore) {
      <aura-load-more [shown]="itemsSig().length" [hasMore]="hasMore" [loading]="loading" itemLabel="memories" (loadMore)="loadMore.emit()" />
    }

    <ng-template #list let-rows let-busy="busy">
      <ul class="list" role="list" [attr.aria-busy]="busy ? 'true' : null">
        @for (memory of rows; track memory.id) {
          <li><aura-memory-saved-row [memory]="memory" [agentName]="agentName(memory)" [selected]="memory.id === selectedId" [openQuery]="openQuery(memory)"
            [busy]="pinning.has(memory.id)" [pinLocked]="disabledSig()" [checked]="selectionSig().has(memory.id)" [checkDisabled]="disabledSig()"
            (action)="rowAction.emit({ memory, action: $event })" (checkedChange)="toggled.emit({ id: memory.id, on: $event })" /></li>
        }
      </ul>
    </ng-template>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .select-all { align-items: center; display: flex; min-height: 32px; padding-left: 8px; }
    .hit { align-items: center; cursor: pointer; display: inline-flex; font: var(--text-meta); gap: 8px; min-height: 32px; }
    .hit span { color: var(--text-muted); }
    .cb { accent-color: var(--accent); cursor: pointer; height: 18px; margin: 0 7px; width: 18px; }
    .cb:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .cb:disabled { cursor: default; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .group { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .group + .group { margin-top: 8px; }
    .group-h { align-items: center; color: var(--text-muted); display: flex; font: var(--text-label); gap: 6px; margin: 0; }
    .n { background: var(--surface-subtle); border-radius: 999px; font: var(--text-meta); font-variant-numeric: tabular-nums; padding: 0 8px; }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; overflow: hidden; padding: 0; }
    .list li + li { border-top: 1px solid var(--border); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .select-all { padding-left: 2px; }
      .hit { min-height: 44px; }
      .cb { margin: 0 13px; }
    }
  `],
})
export class MemorySavedListComponent {
  readonly itemsSig = signal<ReadonlyArray<MemorySummary>>([]);
  readonly pinnedSig = signal<ReadonlyArray<MemorySummary>>([]);
  readonly selectionSig = signal<ReadonlySet<string>>(new Set());
  readonly disabledSig = signal(false);
  readonly hasMoreSig = signal(false);
  readonly pinnedHasMoreSig = signal(false);
  /** Unpinned memories (or every match when the Pinned filter is on). */
  @Input() set items(value: ReadonlyArray<MemorySummary>) { this.itemsSig.set(value); }
  @Input() set pinned(value: ReadonlyArray<MemorySummary>) { this.pinnedSig.set(value); }
  @Input() set selection(value: ReadonlySet<string>) { this.selectionSig.set(value); }
  /** While a bulk run is going, checkboxes can't change. */
  @Input() set disabled(value: boolean) { this.disabledSig.set(value); }
  @Input() set hasMore(value: boolean) { this.hasMoreSig.set(value); }
  get hasMore(): boolean { return this.hasMoreSig(); }
  @Input() set pinnedHasMore(value: boolean) { this.pinnedHasMoreSig.set(value); }
  get pinnedHasMore(): boolean { return this.pinnedHasMoreSig(); }
  /** The main list is loading (first page or Load more). */
  @Input() loading = false;
  /** The Pinned section's Load more is in flight. */
  @Input() pinnedLoading = false;
  /** Which list's Load more failed, so its error and Try again show under that list. */
  @Input() loadMoreError: 'pinned' | 'other' | null = null;
  /** The memory open in the drawer. */
  @Input() selectedId: string | null = null;
  @Input() pinning: ReadonlySet<string> = new Set();
  @Input() openQuery: (memory: MemorySummary) => Record<string, string> = () => ({});
  @Input() agentName: (memory: MemorySummary) => string | null = () => null;
  @Output() readonly rowAction = new EventEmitter<SavedRowEvent>();
  @Output() readonly toggled = new EventEmitter<{ readonly id: string; readonly on: boolean }>();
  /** true = select every memory shown, false = clear them. */
  @Output() readonly toggleAll = new EventEmitter<boolean>();
  @Output() readonly loadMore = new EventEmitter<void>();
  @Output() readonly loadMorePinned = new EventEmitter<void>();

  readonly shownIds = computed(() => [...this.pinnedSig(), ...this.itemsSig()].map((item) => item.id));
  private readonly checkedCount = computed(() => { const chosen = this.selectionSig(); return this.shownIds().filter((id) => chosen.has(id)).length; });
  readonly allChecked = computed(() => this.shownIds().length > 0 && this.checkedCount() === this.shownIds().length);
  readonly someChecked = computed(() => this.checkedCount() > 0 && !this.allChecked());
  readonly anyMore = computed(() => this.hasMoreSig() || this.pinnedHasMoreSig());
}
