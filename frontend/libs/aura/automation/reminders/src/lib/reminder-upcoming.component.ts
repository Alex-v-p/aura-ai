import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import type { Reminder } from '@aura/aura-api-client';
import { ButtonComponent, ChipComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, SkeletonComponent } from '@aura/shared/ui';
import { agendaItemId, buildAgenda, lastAgendaDate } from './reminder-agenda';
import type { ReminderComposerPrefill } from './reminder-composer.component';
import { dateLabel } from './reminder-format';
import type { ReminderRouteAction, ReminderSeriesRouteAction } from './reminder-hub';
import type { ReminderSeries } from './reminder-models';
import { ReminderRowComponent } from './reminder-row.component';
import { ReminderSeriesRowComponent } from './reminder-series-row.component';
import { ReminderStore } from './reminder-store';

/** Next Friday at 09:00, for the empty-state example chip. */
export function exampleReminder(now = new Date()): ReminderComposerPrefill {
  const days = ((5 - now.getDay() + 7) % 7) || 7;
  return { content: 'Call the landlord', at: new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0, 0, 0) };
}

/** Reminders › Upcoming (REM-01): day groups mixing one-off and repeating rows. */
@Component({
  selector: 'aura-reminder-upcoming',
  standalone: true,
  imports: [ButtonComponent, ChipComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, SkeletonComponent, ReminderRowComponent, ReminderSeriesRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.loading() && groups().length === 0) {
      <div class="groups" aria-busy="true">
        <div class="group"><aura-skeleton variant="line" width="180px" /><aura-loading-state label="Loading reminders…" skeleton="row" [count]="3" /></div>
        <div class="group" aria-hidden="true"><aura-skeleton variant="line" width="140px" /><aura-skeleton variant="row" [count]="2" /></div>
      </div>
    } @else if (signedOut) {
      <p class="signed-out">Your reminders will show here once you are signed in.</p>
    } @else if (groups().length === 0 && !store.hasLoaded() && store.notice()) {
      <p class="signed-out">Your reminders will show here once Aura can reach them.</p>
    } @else if (groups().length === 0) {
      <aura-empty-state icon="bell" title="No reminders yet" message="Aura can nudge you at the right time, once or on a schedule.">
        <div class="empty-actions">
          <button auraChip type="button" icon="sparkles" (click)="newReminder.emit(example)">Try: Call the landlord on Friday at 09:00</button>
          <button auraButton variant="primary" icon="plus" type="button" (click)="newReminder.emit(null)">New reminder</button>
        </div>
      </aura-empty-state>
    } @else {
      <div class="groups">
        @for (group of groups(); track group.key) {
          <section class="group" [attr.aria-labelledby]="'agenda-' + group.key">
            <h3 class="day" [id]="'agenda-' + group.key">{{ group.label }}</h3>
            <ul class="list" role="list">
              @for (item of group.items; track itemId(item)) {
                <li>
                  @if (item.kind === 'series') {
                    <aura-reminder-series-row [series]="item.series" [showDate]="group.key === 'week' || group.key === 'later'" [now]="now()" (opened)="opened.emit($event)" (action)="seriesAction.emit($event)" />
                  } @else {
                    <aura-reminder-row [reminder]="item.reminder" [showDate]="group.key === 'week' || group.key === 'later'" [now]="now()" (opened)="opened.emit($event)" (action)="reminderAction.emit($event)" />
                  }
                </li>
              }
            </ul>
          </section>
        }
        @if (store.loadMoreError() === 'upcoming' || store.loadMoreError() === 'series') {
          <aura-error-state compact title="More reminders could not be loaded" message="The ones above are fine." [headingLevel]="3" (retry)="loadMore()" />
        }
        @if (hasMore()) {
          <div class="more">
            <span class="meta">{{ lastDate() ? 'Showing reminders up to ' + lastDate() : '' }}</span>
            <button auraButton size="sm" type="button" [busy]="store.loadingMore()" [attr.aria-disabled]="store.loadingMore() ? 'true' : null" (click)="loadMore()">{{ store.loadingMore() ? 'Loading…' : 'Load more upcoming' }}</button>
          </div>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .groups { display: flex; flex-direction: column; gap: var(--space-6); }
    .group { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .day { color: var(--text-muted); font: var(--text-label); font-size: .8125rem; font-weight: 700; margin: 0; }
    .list { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .list > li + li { border-top: 1px solid var(--border); }
    .more { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .meta, .signed-out { color: var(--text-muted); font: var(--text-meta); }
    .signed-out { margin: 0; padding: var(--space-6) 0; }
    .empty-actions { align-items: center; display: flex; flex-direction: column; gap: var(--space-3); }
    .empty-actions [auraChip] { max-width: 100%; white-space: normal; height: auto; min-height: 32px; }
  `],
})
export class ReminderUpcomingComponent {
  readonly store = inject(ReminderStore);
  /** 401/403: the list is cleared and says why. */
  @Input() signedOut = false;
  @Output() readonly newReminder = new EventEmitter<ReminderComposerPrefill | null>();
  @Output() readonly opened = new EventEmitter<string>();
  @Output() readonly reminderAction = new EventEmitter<{ readonly reminder: Reminder; readonly action: ReminderRouteAction }>();
  @Output() readonly seriesAction = new EventEmitter<{ readonly series: ReminderSeries; readonly action: ReminderSeriesRouteAction }>();
  readonly example = exampleReminder();
  readonly now = signal(new Date());
  readonly groups = computed(() => buildAgenda(this.store.upcoming().items, this.store.series().items, this.now()));
  /**
   * "Showing reminders up to …": while Upcoming has more pages, only the loaded one-off reminders
   * are complete up to their last due date (repeating rows may point further ahead).
   */
  readonly lastDate = computed(() => {
    const upcoming = this.store.upcoming();
    const items = upcoming.items;
    const last = upcoming.nextCursor && items.length ? items.map((item) => item.dueAt).sort()[items.length - 1] : lastAgendaDate(this.groups());
    return last ? dateLabel(last) : '';
  });
  readonly hasMore = computed(() => Boolean(this.store.upcoming().nextCursor || this.store.series().nextCursor));
  readonly itemId = agendaItemId;

  constructor() {
    // Keep "Today", "3 hours ago" and the Due state honest while the page stays open.
    const timer = setInterval(() => this.now.set(new Date()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** "Load more upcoming" fetches the next page of reminders and of repeating reminders. */
  async loadMore(): Promise<void> {
    if (this.store.upcoming().nextCursor) await this.store.loadMore('upcoming');
    if (this.store.series().nextCursor && this.store.loadMoreError() === null) await this.store.loadMoreSeries();
  }
}
