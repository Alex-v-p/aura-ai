import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  AuraInputDirective,
  LoadMoreComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { componentCatalogueViewFor } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { ObsPartsListComponent } from './parts-list.component';
import { PARTS_PAGE_SIZE, PART_FILTERS, filterLabel, filterParts, partKpis, type PartFilter } from './parts-view';

/**
 * The catalogue body (OBS-M-02, OBS-M-03): health summary, search and "Show" filter, the list
 * with "Show more". `compact` is the side list next to a part's detail panel.
 */
@Component({
  selector: 'obs-parts-catalogue',
  standalone: true,
  imports: [
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldComponent,
    AuraInputDirective,
    LoadMoreComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsStatTileComponent,
    ObsPartsListComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (view()) {
      @case ('loading') {
        <div class="loading" role="status" aria-label="Loading parts of Aura">
          @if (!compact) { <aura-skeleton variant="block" [count]="1" height="88px" /> }
          <aura-skeleton variant="row" [count]="compact ? 5 : 6" />
        </div>
      }
      @case ('error') {
        <aura-error-state
          title="We couldn't load the parts of Aura"
          message="The Observatory can't reach its data right now. Nothing was lost."
          [compact]="compact"
          (retry)="retry()"
        />
      }
      @case ('empty') {
        <aura-empty-state
          icon="list-checks"
          title="No parts recorded yet"
          message="Parts show up here once Aura describes them or uses them. Chat with Aura for a bit, then refresh."
        >
          <button auraButton type="button" icon="refresh" (click)="retry()">Refresh</button>
        </aura-empty-state>
      }
      @default {
        @if (stale()) {
          <aura-status-message tone="warning" title="Showing the last list we could load">
            Some parts couldn't be refreshed, so their numbers may be old.
            <button auraButton type="button" size="sm" variant="ghost" (click)="retry()">Try again</button>
          </aura-status-message>
        }
        @if (!compact) {
          <div class="kpis" role="list" aria-label="Parts by health">
            @for (kpi of kpis(); track kpi.key) {
              <obs-stat-tile role="listitem" [label]="kpi.label" [value]="kpi.count.toString()" [tone]="kpi.count ? kpi.tone : 'neutral'" />
            }
          </div>
        }
        <div class="filters" role="search" aria-label="Find parts of Aura" [class.single]="compact">
          <aura-field label="Search" [for]="idPrefix + '-search'" [hideLabel]="compact">
            <input
              auraInput
              type="search"
              [id]="idPrefix + '-search'"
              [value]="search()"
              placeholder="Name or version"
              (input)="setSearch($event)"
            />
          </aura-field>
          @if (!compact) {
            <aura-field label="Show" [for]="idPrefix + '-filter'">
              <select auraInput [id]="idPrefix + '-filter'" [value]="filter()" (change)="setFilter($event)">
                @for (option of filters; track option.value) { <option [value]="option.value">{{ option.label }}</option> }
              </select>
            </aura-field>
          }
          @if (search() || filter() !== 'all') {
            <button auraButton type="button" variant="ghost" size="sm" class="clear" (click)="clear()">Clear</button>
          }
        </div>
        <p class="count" role="status">
          Showing {{ visible().length }} of {{ all().length }}@if (filter() !== 'all') { · {{ filterName() }} }
        </p>
        @if (!matches().length) {
          <aura-empty-state
            icon="search"
            [headingLevel]="compact ? 3 : 2"
            [title]="noMatchTitle()"
            message='Try part of a name, like "calendar", or a version number.'
          >
            <button auraButton type="button" (click)="clear()">Clear search and filter</button>
          </aura-empty-state>
        } @else {
          <obs-parts-list [parts]="visible()" [compact]="compact" [activeId]="activeId" />
          @if (matches().length > visible().length) {
            <aura-load-more [shown]="visible().length" [total]="matches().length" [hasMore]="true" itemLabel="parts" (loadMore)="shown.set(shown() + pageSize)" />
          }
        }
      }
    }
  `,
  styles: [`
    :host { display: grid; gap: var(--space-4); min-width: 0; }
    .loading { display: grid; gap: var(--space-4); }
    .kpis { display: grid; gap: var(--space-3); grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .filters { align-items: end; display: grid; gap: var(--space-3); grid-template-columns: minmax(12rem, 1fr) minmax(10rem, 16rem) auto; }
    .filters.single { grid-template-columns: minmax(0, 1fr) auto; }
    .clear { margin-bottom: 4px; }
    .count { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (max-width: 1000px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (max-width: 760px) {
      .filters { grid-template-columns: minmax(0, 1fr); }
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `],
})
export class ObsPartsCatalogueComponent {
  // Decorator inputs (not input()): the vitest JIT renderer only binds decorator metadata.
  @Input() compact = false;
  @Input() activeId: string | null = null;
  @Input() idPrefix = 'parts';
  /** Search text from the link (`/more/parts?search=`); typing reports back through searchChange. */
  @Input() set initialSearch(value: string | null | undefined) {
    const text = value ?? '';
    if (text === this.search()) return;
    this.search.set(text);
    this.shown.set(PARTS_PAGE_SIZE);
  }
  @Output() readonly searchChange = new EventEmitter<string>();

  readonly store = inject(ObservatoryStore);
  readonly filters = PART_FILTERS;
  readonly pageSize = PARTS_PAGE_SIZE;
  readonly search = signal('');
  readonly filter = signal<PartFilter>('all');
  readonly shown = signal(PARTS_PAGE_SIZE);

  readonly all = computed(() => this.store.components());
  readonly stale = computed(() => this.store.resourceState('components') === 'stale');
  readonly view = computed(() => componentCatalogueViewFor(this.store.resourceState('components'), this.all().length));
  readonly kpis = computed(() => partKpis(this.all(), this.stale()));
  readonly matches = computed(() => filterParts(this.all(), this.search(), this.filter()));
  readonly visible = computed(() => this.matches().slice(0, this.shown()));
  readonly filterName = computed(() => filterLabel(this.filter()));
  readonly noMatchTitle = computed(() => (this.search().trim() ? `No parts match "${this.search().trim()}"` : 'No parts match this filter'));

  setSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
    this.shown.set(PARTS_PAGE_SIZE);
    this.searchChange.emit(this.search());
  }

  setFilter(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as PartFilter;
    this.filter.set(PART_FILTERS.some((item) => item.value === value) ? value : 'all');
    this.shown.set(PARTS_PAGE_SIZE);
  }

  clear(): void {
    this.search.set('');
    this.filter.set('all');
    this.shown.set(PARTS_PAGE_SIZE);
    this.searchChange.emit('');
  }

  retry(): void {
    void this.store.load();
  }
}
