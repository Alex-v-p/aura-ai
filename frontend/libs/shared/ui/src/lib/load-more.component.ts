import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute } from '@angular/core';
import { ButtonComponent } from './button.component';

/** "Showing 50 of 120 items" with a "Load more" button for paged lists. */
@Component({
  selector: 'aura-load-more',
  standalone: true,
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="load-more">
      <span class="count" aria-live="polite" aria-atomic="true">{{ countText }}</span>
      @if (hasMore) {
        <button auraButton type="button" variant="secondary" size="sm" [busy]="loading"
          [attr.aria-disabled]="loading ? 'true' : null" (click)="request()">{{ loading ? 'Loading…' : 'Load more' }}</button>
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .load-more { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; padding: 12px 0; }
    .count { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; }
  `],
})
export class LoadMoreComponent {
  @Input() shown = 0;
  @Input() total: number | null = null;
  @Input({ transform: booleanAttribute }) loading = false;
  @Input({ transform: booleanAttribute }) hasMore = false;
  @Input() itemLabel = 'items';
  @Output() readonly loadMore = new EventEmitter<void>();

  get countText(): string {
    const fmt = (n: number) => n.toLocaleString('en');
    return this.total === null || this.total === undefined
      ? `Showing ${fmt(this.shown)} ${this.itemLabel}`
      : `Showing ${fmt(this.shown)} of ${fmt(this.total)} ${this.itemLabel}`;
  }

  request(): void { if (!this.loading) this.loadMore.emit(); }
}
