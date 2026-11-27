import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Reminder } from '@aura/aura-api-client';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, PillComponent } from '@aura/shared/ui';
import { dateTimeLabel, daysFrom, timeLabel } from './reminder-format';
import { ReminderStore } from './reminder-store';

/** "Done Wed 25 Nov, 17:40 · was due 17:30" / "Deleted Tue 24 Nov, 09:12 · was due Tue 24 Nov, 10:00". */
export function historyLine(reminder: Reminder): string {
  const done = reminder.status === 'completed';
  const at = (done ? reminder.completedAt : reminder.canceledAt) ?? reminder.updatedAt;
  const due = daysFrom(new Date(reminder.dueAt), new Date(at)) === 0 ? timeLabel(reminder.dueAt) : dateTimeLabel(reminder.dueAt);
  return `${done ? 'Done' : 'Deleted'} ${dateTimeLabel(at)} · was due ${due}`;
}

/** Reminders › History (REM-02): done and deleted reminders, newest first; rows open the read-only drawer. */
@Component({
  selector: 'aura-reminder-history',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './reminder-row.css',
  template: `
    @if (store.loading() && store.history().items.length === 0) {
      <aura-loading-state label="Loading history…" skeleton="row" [count]="5" />
    } @else if (signedOut) {
      <p class="signed-out">Your reminders will show here once you are signed in.</p>
    } @else if (store.history().items.length === 0) {
      <aura-empty-state icon="history" title="Nothing here yet" message="Done and deleted reminders show up here." />
    } @else {
      <p class="intro">Done and deleted reminders, newest first. Open one to see the details.</p>
      <ul class="list" role="list">
        @for (reminder of store.history().items; track reminder.id) {
          <li>
            <div class="row">
              <a class="main" [id]="'reminder-' + reminder.id" [routerLink]="['/reminders', reminder.id]" [queryParams]="{ view: 'history' }" [state]="{ returnFocusRequested: true, returnFocusId: 'reminder-' + reminder.id }" [title]="reminder.content" (click)="opened.emit('reminder-' + reminder.id)">
                <span class="title">{{ reminder.content }}</span>
                <span class="meta">{{ line(reminder) }}</span>
              </a>
              <aura-pill class="status" [tone]="reminder.status === 'completed' ? 'success' : 'neutral'">{{ reminder.status === 'completed' ? 'Done' : 'Deleted' }}</aura-pill>
            </div>
          </li>
        }
      </ul>
      @if (store.loadMoreError() === 'history') {
        <aura-error-state compact title="More reminders could not be loaded" message="The ones above are fine." [headingLevel]="3" (retry)="store.loadMore('history')" />
      }
      <div class="more">
        <span class="meta">Showing {{ store.history().items.length }} {{ store.history().items.length === 1 ? 'reminder' : 'reminders' }}</span>
        @if (store.history().nextCursor) {
          <button auraButton size="sm" type="button" [busy]="store.loadingMore()" [attr.aria-disabled]="store.loadingMore() ? 'true' : null" (click)="store.loadMore('history')">{{ store.loadingMore() ? 'Loading…' : 'Load older history' }}</button>
        }
      </div>
    }
  `,
  styles: [`
    .intro { color: var(--text-muted); font: var(--text-meta); margin: 0 0 var(--space-2); }
    .list { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .list > li + li { border-top: 1px solid var(--border); }
    .row { padding-left: var(--space-3); }
    .more { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; padding-top: var(--space-3); }
    .signed-out { color: var(--text-muted); font: var(--text-meta); margin: 0; padding: var(--space-6) 0; }
  `],
})
export class ReminderHistoryComponent {
  readonly store = inject(ReminderStore);
  @Input() signedOut = false;
  @Output() readonly opened = new EventEmitter<string>();
  readonly line = historyLine;
}
