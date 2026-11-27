import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CardComponent, ErrorStateComponent, LoadingStateComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';
import type { TodayRunningItem, TodaySectionStatus } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';

const VISIBLE_ROWS = 3;

/**
 * "Running now" (TODAY-12): background tasks and research. Hidden when nothing runs.
 * At most 3 rows, then "N more running" and See all tasks. Failed and done rows (kept by the
 * data side for 1 hour) show See why / Open report.
 */
@Component({
  selector: 'aura-today-running',
  standalone: true,
  imports: [RouterLink, CardComponent, ErrorStateComponent, LoadingStateComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[hidden]': 'isHidden' },
  template: `
    @if (!isHidden) {
      <aura-card variant="flat" padding="sm">
        <section class="sec side run" aria-labelledby="today-running-h">
          <h2 id="today-running-h" class="card-title">Running now</h2>
          @if (status === 'loading') {
            <aura-loading-state label="Loading running tasks" skeleton="line" [count]="2" />
          } @else if (status === 'error') {
            <aura-error-state compact [headingLevel]="3" title="We couldn't load running tasks" message="They keep running in the background." (retry)="retry.emit()" />
          } @else {
            <ul class="rows" role="list">
              @for (item of shown; track item.id) {
                <li class="row">
                  <div class="row-main">
                    <a class="t-link aura-truncate" [routerLink]="item.href" [attr.title]="item.title">{{ item.title }}</a>
                    <aura-pill [tone]="tone(item)">{{ label(item) }}</aura-pill>
                  </div>
                  @if (item.state === 'failed') {
                    @if (item.reason) { <p class="s">{{ item.reason }}</p> }
                    <a class="inline-link" [routerLink]="item.href" [attr.aria-label]="'See why: ' + item.title">See why</a>
                  } @else if (item.state === 'done') {
                    <a class="inline-link" [routerLink]="item.href" [attr.aria-label]="(item.kind === 'research' ? 'Open report: ' : 'Open: ') + item.title">{{ item.kind === 'research' ? 'Open report' : 'Open' }}</a>
                  }
                </li>
              }
            </ul>
            @if (more > 0) { <p class="s">{{ more }} more running</p> }
          }
          <a class="sec-link" routerLink="/tasks">See all tasks</a>
        </section>
      </aura-card>
    }
  `,
  styles: [TODAY_CARD_STYLES, `
    .run { gap: var(--space-2); }
    .card-title { font: var(--text-card-title); margin: 0; }
    .rows { display: flex; flex-direction: column; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .row-main { align-items: center; display: flex; gap: var(--space-2); justify-content: space-between; min-width: 0; }
    .row-main .t-link { flex: 1 1 auto; font: var(--text-meta); font-weight: 500; min-width: 0; }
  `],
})
export class TodayRunningComponent {
  @Input() status: TodaySectionStatus = 'loading';
  /** Running, queued, waiting and recently finished items, most relevant first. */
  @Input() items: readonly TodayRunningItem[] = [];
  /** All items (may exceed `items.length`). */
  @Input() total = 0;
  @Output() readonly retry = new EventEmitter<void>();

  get isHidden(): boolean { return this.status === 'ready' && this.items.length === 0; }
  get shown(): readonly TodayRunningItem[] { return this.items.slice(0, VISIBLE_ROWS); }
  get more(): number { return Math.max(this.total, this.items.length) - this.shown.length; }

  label(item: TodayRunningItem): string {
    switch (item.state) {
      case 'queued': return 'Waiting to start';
      case 'needs-you': return 'Needs you';
      case 'failed': return 'Failed';
      case 'done': return 'Done';
      default: return item.progressLabel || 'Running';
    }
  }

  tone(item: TodayRunningItem): AuraPillTone {
    switch (item.state) {
      case 'needs-you': return 'warning';
      case 'failed': return 'danger';
      case 'done': return 'success';
      case 'queued': return 'neutral';
      default: return 'info';
    }
  }
}
