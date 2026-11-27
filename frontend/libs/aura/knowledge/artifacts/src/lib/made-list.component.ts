import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import {
  ButtonComponent,
  ChipComponent,
  EmptyStateComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
  TruncateComponent,
} from '@aura/shared/ui';
import type { GeneratedArtifactSummary } from '@aura/aura-api-client';
import { ArtifactsStore, type ArtifactTimeFilter, type ArtifactTypeFilter } from './artifacts-store';
import { KIND_FILTERS, TIME_FILTERS, deletedCardLabel, friendlyDate, isDeleted, kindLabel, madeFrom } from './artifacts-view';

export const MADE_EMPTY_TITLE = 'Things Aura makes for you show up here';
export const MADE_EMPTY_MESSAGE = 'Reports from research, notes and data from chats. Start a research to get your first report.';
export const MADE_FILTERED_MESSAGE = 'Try another type or a longer time range.';
export const MADE_ERROR_TITLE = "We couldn't load what Aura made";
export const MADE_ERROR_MESSAGE = 'Nothing was lost. Try again in a moment.';

/** One card's display data, worked out once per render. */
interface MadeCard {
  readonly id: string;
  readonly deleted: boolean;
  readonly kind: string;
  readonly title: string;
  readonly from: string | null;
  readonly status: string | null;
  readonly date: string;
}

/**
 * Made by Aura card grid (MADE-01) with the Type / Updated chips (MADE-02). Filters run on the
 * loaded cards only, so with more pages on the server a notice offers Load more. Coming back
 * from the drawer (the page is recreated per route) puts focus back on the card it opened from.
 */
@Component({
  selector: 'aura-made-list',
  standalone: true,
  imports: [RouterLink, ButtonComponent, ChipComponent, EmptyStateComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (firstLoad()) {
      <div class="grid" aria-busy="true">
        @for (skeleton of skeletons; track skeleton) { <aura-skeleton variant="card" /> }
      </div>
      <span class="sr-only" role="status">Loading what Aura made</span>
    } @else if (showEmpty()) {
      <aura-empty-state icon="sparkles" [title]="emptyTitle" [message]="emptyMessage">
        <a auraButton variant="primary" routerLink="/research">Start research</a>
      </aura-empty-state>
    } @else {
      @if (hasItems()) {
        <div class="filters">
          <div class="filter-group" role="group" aria-labelledby="made-type-label">
            <span id="made-type-label" class="filter-label">Type</span>
            @for (filter of kindFilters; track filter.value) {
              <button auraChip [selected]="store.typeFilter() === filter.value" (click)="setType(filter.value)">{{ filter.label }}</button>
            }
          </div>
          <div class="filter-group" role="group" aria-labelledby="made-time-label">
            <span id="made-time-label" class="filter-label">Updated</span>
            @for (filter of timeFilters; track filter.value) {
              <button auraChip [selected]="store.timeFilter() === filter.value" (click)="setTime(filter.value)">{{ filter.label }}</button>
            }
          </div>
        </div>
      }

      @if (store.error()) {
        <aura-status-message tone="danger" live="assertive" [title]="errorTitle">
          <p class="banner-text">{{ errorMessage }}</p>
          <div class="banner-actions">
            <button auraButton type="button" size="sm" variant="secondary" [busy]="store.loading() || store.loadingMore()"
              [attr.aria-disabled]="store.loading() || store.loadingMore() ? 'true' : null" (click)="retry()">Try again</button>
          </div>
        </aura-status-message>
      }

      @if (showLoadedNotice()) {
        <aura-status-message tone="info" [title]="loadedNoticeTitle()">
          <p class="banner-text">Older items may match too.</p>
          <div class="banner-actions">
            <button auraButton type="button" size="sm" variant="secondary" [busy]="store.loadingMore()"
              [attr.aria-disabled]="store.loadingMore() ? 'true' : null" (click)="loadMore()">{{ store.loadingMore() ? 'Loading…' : 'Load more' }}</button>
          </div>
        </aura-status-message>
      }

      @if (showFilteredEmpty()) {
        <aura-empty-state filtered [message]="filteredMessage" (clearFilters)="clearFilters()" />
      } @else if (hasItems()) {
        <section class="grid" aria-label="Things Aura made">
          @for (card of cards(); track card.id) {
            <a class="card" [class.deleted]="card.deleted" [class.selected]="isOpen(card.id)" [attr.aria-current]="isOpen(card.id) ? 'true' : null"
              [attr.data-card-id]="card.id" [routerLink]="['/artifacts', card.id]">
              <span class="kind">{{ card.kind }}</span>
              <aura-truncate class="title" [text]="card.title" [lines]="2" />
              <span class="meta">
                @if (card.status) { <span><aura-pill tone="neutral">{{ card.status }}</aura-pill></span> }
                @else if (card.from) { <span>{{ card.from }}</span> }
                <span>{{ card.date }}</span>
              </span>
            </a>
          }
        </section>
      }

      @if (showMore()) {
        <div class="more">
          <span class="count">Showing {{ store.items().length }}</span>
          <button auraButton type="button" variant="ghost" size="sm" [busy]="store.loadingMore()"
            [attr.aria-disabled]="store.loadingMore() ? 'true' : null" (click)="loadMore()">{{ store.loadingMore() ? 'Loading…' : 'Show more' }}</button>
        </div>
      }
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 16px; min-width: 0; }

    .filters { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
    .filter-group { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
    .filter-label { color: var(--text-muted); font-size: .8125rem; font-weight: 600; min-width: 64px; }

    .banner-text { margin: 0; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }

    .grid { display: grid; gap: 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); min-width: 0; }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      box-sizing: border-box;
      color: var(--text);
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-height: 150px;
      min-width: 0;
      padding: 16px;
      text-decoration: none;
      transition: border-color .15s, box-shadow .15s;
    }
    .card:hover { border-color: var(--control-border); box-shadow: var(--shadow-sm); }
    .card:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .card.selected { background: var(--accent-subtle); border: 2px solid var(--accent); padding: 15px; }
    .card.deleted { background: var(--surface-subtle); border-style: dashed; }
    .card.deleted .title { color: var(--text-muted); }

    .kind { color: var(--text-muted); font-size: .75rem; font-weight: 700; }
    .title { font-size: .9375rem; font-weight: 650; line-height: 1.35; }
    .meta { color: var(--text-muted); display: flex; flex-direction: column; font-size: .8125rem; gap: 2px; margin-top: auto; min-width: 0; overflow-wrap: anywhere; }

    .more { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; }
    .count { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; }

    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }

    @media (max-width: 760px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .filter-label { min-width: 0; width: 100%; }
    }

    @media (prefers-reduced-motion: reduce) { .card { transition: none; } }
    @media (forced-colors: active) { .card.selected { outline: 2px solid Highlight; } }
  `],
})
export class MadeListComponent {
  readonly store = inject(ArtifactsStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly kindFilters = KIND_FILTERS;
  readonly timeFilters = TIME_FILTERS;
  readonly emptyTitle = MADE_EMPTY_TITLE;
  readonly emptyMessage = MADE_EMPTY_MESSAGE;
  readonly filteredMessage = MADE_FILTERED_MESSAGE;
  readonly errorTitle = MADE_ERROR_TITLE;
  readonly errorMessage = MADE_ERROR_MESSAGE;
  readonly skeletons = [0, 1, 2, 3];

  /** The item open in the drawer: the route's :id, or the loaded detail. */
  private readonly routeId = toSignal(this.route.paramMap.pipe(map((params) => params.get('id'))), { initialValue: null });
  readonly openId = computed(() => this.routeId() ?? this.store.selected()?.id ?? null);

  readonly hasItems = computed(() => this.store.items().length > 0);
  readonly firstLoad = computed(() => this.store.loading() && !this.hasItems());
  readonly showEmpty = computed(() => !this.hasItems() && !this.store.loading() && !this.store.error() && this.store.listLoaded());
  readonly showFilteredEmpty = computed(() => this.hasItems() && this.store.filteredItems().length === 0);
  readonly showLoadedNotice = computed(() => this.hasItems() && this.store.filtersActive() && !!this.store.page().nextCursor);
  readonly showMore = computed(() => this.hasItems() && !this.store.filtersActive() && !!this.store.page().nextCursor);
  readonly loadedNoticeTitle = computed(() => `Showing matches from the ${this.store.items().length} loaded items`);

  readonly cards = computed<ReadonlyArray<MadeCard>>(() => {
    const now = new Date();
    return this.store.filteredItems().map((item) => toCard(item, now));
  });

  /** Card to focus once it renders: set only when this visit is the return from that card's drawer. */
  private pendingFocus: string | null = this.returningFrom();

  constructor() {
    afterRenderEffect(() => {
      const cards = this.cards();
      const open = this.openId();
      const settled = this.store.listLoaded() && !this.store.loading();
      const id = this.pendingFocus;
      if (!id) return;
      if (open) { this.pendingFocus = null; return; }
      if (cards.some((card) => card.id === id)) {
        const target = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('a[data-card-id]')).find((element) => element.dataset['cardId'] === id);
        if (target) { target.focus(); this.pendingFocus = null; return; }
      }
      if (settled) this.pendingFocus = null;
    });
  }

  isOpen(id: string): boolean { return this.openId() === id; }

  setType(value: ArtifactTypeFilter): void { this.store.setTypeFilter(value); }
  setTime(value: ArtifactTimeFilter): void { this.store.setTimeFilter(value); }
  clearFilters(): void { this.store.clearFilters(); }
  loadMore(): void { void this.store.loadMore(); }

  /** After a failed next page the cards stay; Try again asks for that page again. */
  retry(): void {
    if (this.hasItems() && this.store.page().nextCursor) void this.store.loadMore();
    else void this.store.load();
  }

  /** The id of the drawer this navigation came back from, when it is the last opened card. */
  private returningFrom(): string | null {
    const last = this.store.lastOpenedId();
    if (!last || this.routeId()) return null;
    const previous = this.router.currentNavigation()?.previousNavigation?.finalUrl ?? null;
    if (!previous) return null;
    const drawerUrl = this.router.serializeUrl(this.router.createUrlTree(['/artifacts', last]));
    return this.router.serializeUrl(previous).split(/[?#]/)[0] === drawerUrl ? last : null;
  }
}

function toCard(item: GeneratedArtifactSummary, now: Date): MadeCard {
  const date = friendlyDate(item.updatedAt, now);
  if (isDeleted(item)) {
    return { id: item.id, deleted: true, kind: 'Deleted item', title: 'Deleted item', from: null, status: deletedCardLabel(item.contentState), date };
  }
  const from = madeFrom(item);
  return { id: item.id, deleted: false, kind: kindLabel(item.kind), title: item.title, from: from ? `Made from ${from.label}` : null, status: null, date };
}
