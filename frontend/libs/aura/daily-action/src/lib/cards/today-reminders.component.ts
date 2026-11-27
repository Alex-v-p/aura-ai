import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnDestroy, Output, booleanAttribute, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraToastService, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, MenuComponent,
  MenuItemComponent, MenuLabelComponent, MenuTriggerDirective, PillComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import {
  TODAY_SECTION_LIMIT, todaySnoozeChoices, type TodayReminderItem, type TodaySectionStatus, type TodaySnoozeChoice,
  type TodaySnoozeOption, type TodaySnoozeRequest,
} from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';
import { TodayDeferredActions } from './today-deferred-actions';

let nextId = 0;

/**
 * Reminders due today and the Later list (TODAY-06, TODAY-07, TODAY-08).
 * Ticking a row strikes it through and shows "Done: …" with Undo for 5 seconds; `(complete)` is
 * emitted only after that. Snooze (hidden when `canSnooze` is false) opens a menu with In 1 hour,
 * Tonight and Tomorrow morning and emits `(snooze)` at once. Later rows can be ticked, not snoozed.
 */
@Component({
  selector: 'aura-today-reminders',
  standalone: true,
  imports: [
    NgTemplateOutlet, RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, MenuComponent,
    MenuItemComponent, MenuLabelComponent, MenuTriggerDirective, PillComponent, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="sec" aria-labelledby="today-reminders-h">
      <div class="sec-h">
        <h2 id="today-reminders-h">Reminders</h2>
        <a class="sec-link" routerLink="/reminders">All reminders</a>
      </div>

      @if (status === 'loading') {
        <aura-loading-state label="Loading your reminders" skeleton="row" [count]="3" />
      } @else if (status === 'error') {
        <aura-error-state compact [headingLevel]="3" title="We couldn't load your reminders" message="They are safe and will still go off on time." (retry)="retry.emit()" />
      } @else {
        @if (stale) {
          <aura-status-message tone="warning">Reminders may be out of date while Aura reconnects.</aura-status-message>
        }
        @if (!shownDue.length) {
          <aura-empty-state icon="bell" [headingLevel]="3" title="Nothing due today" message="Your next reminder will show up here.">
            <a auraButton size="sm" icon="plus" routerLink="/reminders">Add a reminder</a>
          </aura-empty-state>
        }
        <ul class="list" role="list">
          @for (row of shownDue; track row.id) {
            <ng-container *ngTemplateOutlet="reminderRow; context: { $implicit: row, snoozable: canSnooze }" />
          }
          @if (moreDue > 0) {
            <li class="li"><p class="s grow">{{ moreDue }} more due today</p><a class="sec-link" routerLink="/reminders">All reminders</a></li>
          }

          @if (laterStatus === 'loading') {
            <li class="li"><aura-loading-state class="grow" label="Loading upcoming reminders" skeleton="line" [count]="1" /></li>
          } @else if (laterStatus === 'error') {
            <li class="li"><p class="err grow" role="alert">We couldn't load upcoming reminders.</p>
              <button auraButton type="button" size="sm" icon="refresh" (click)="retryLater.emit()">Try again</button></li>
          } @else if (!later.length) {
            <li class="li"><p class="s grow">Nothing else this week.</p><a class="sec-link" routerLink="/reminders">Add a reminder</a></li>
          } @else if (!laterOpen()) {
            <li class="li"><p class="s grow">Later this week: {{ laterCount }} more</p>
              <button auraButton type="button" size="sm" variant="ghost" aria-expanded="false" [attr.aria-controls]="laterId" (click)="laterOpen.set(true)">Show</button></li>
          } @else {
            <li class="li group" [id]="laterId"><p class="group-label">Later this week</p></li>
            @for (row of shownLater; track row.id) {
              <ng-container *ngTemplateOutlet="reminderRow; context: { $implicit: row, snoozable: false }" />
            }
            <li class="li">
              <p class="s grow">@if (moreLater > 0) { {{ moreLater }} more this week }</p>
              <button auraButton type="button" size="sm" variant="ghost" aria-expanded="true" [attr.aria-controls]="laterId" (click)="laterOpen.set(false)">Hide</button>
              <a class="sec-link" routerLink="/reminders">View schedule</a>
            </li>
          }
        </ul>
      }
    </section>

    <ng-template #reminderRow let-row let-snoozable="snoozable">
      <li class="li" [class.done]="isTicked(row)">
        <label class="cb">
          <input type="checkbox" [checked]="isTicked(row)" [disabled]="offline || isCommitting(row)"
            [attr.title]="offline ? offlineReason : null" [attr.aria-label]="'Mark done: ' + row.title" (change)="toggle(row, $event)" />
        </label>
        <div class="grow">
          <a class="t-link aura-truncate" [routerLink]="row.href" [attr.title]="row.title">{{ row.title }}</a>
          <p class="s">{{ meta(row) }}</p>
          @if (doneErrorText(row); as text) {
            <div class="row-error" role="alert">
              <p class="err">{{ text }}</p>
              @if (row.doneError === 'failed') {
                <button auraButton type="button" size="sm" variant="ghost" (click)="commitNow(row)">Try again</button>
              } @else {
                <button auraButton type="button" size="sm" variant="ghost" icon="refresh" (click)="refreshItem.emit(row.id)">Refresh</button>
              }
            </div>
          }
          @if (snoozable && row.snoozeState === 'error') {
            <div class="row-error" role="alert">
              <p class="err">Couldn't snooze.@if (row.dueTimeLabel) { It is still due at {{ row.dueTimeLabel }}. } @else { Nothing changed. }</p>
              <button auraButton type="button" size="sm" variant="ghost" (click)="retrySnooze(row)">Try again</button>
            </div>
          }
        </div>
        @if (row.dueNow) { <aura-pill tone="warning">Due now</aura-pill> }
        @if (snoozable && !isTicked(row)) {
          <button auraButton type="button" size="sm" variant="ghost" class="snooze"
            [auraMenuTriggerFor]="snoozeMenu" [auraMenuTriggerData]="{ $implicit: row }"
            [busy]="row.snoozeState === 'saving'" [disabled]="row.snoozeState === 'saving' || offline"
            [attr.title]="offline ? offlineReason : null" [attr.aria-label]="(row.snoozeState === 'saving' ? 'Snoozing ' : 'Snooze ') + row.title">
            {{ row.snoozeState === 'saving' ? 'Snoozing…' : 'Snooze' }}
          </button>
        }
      </li>
    </ng-template>

    <ng-template #snoozeMenu let-row>
      <aura-menu [attr.aria-label]="'Snooze ' + row.title">
        <aura-menu-label>Snooze until</aura-menu-label>
        @for (choice of choices(); track choice.option) {
          <button auraMenuItem type="button" icon="clock" (triggered)="pickSnooze(row, choice)">
            <span class="opt"><span>{{ choice.label }}</span>{{ ' ' }}<span class="opt-time">{{ choice.timeLabel }}</span></span>
          </button>
        }
      </aura-menu>
    </ng-template>
  `,
  styles: [TODAY_CARD_STYLES, `
    .row-error { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-1); }
    .opt { align-items: center; display: flex; gap: var(--space-4); justify-content: space-between; width: 100%; }
    .opt-time { color: var(--text-muted); font-variant-numeric: tabular-nums; }
    aura-empty-state { margin-bottom: var(--space-1); }
  `],
})
export class TodayRemindersComponent implements OnDestroy {
  @Input() status: TodaySectionStatus = 'loading';
  /** Older data shown while Aura reconnects. */
  @Input({ transform: booleanAttribute }) stale = false;
  /** Due today (overdue first, then by time). The card shows at most 5. */
  @Input() dueToday: readonly TodayReminderItem[] = [];
  /** All due today (may exceed `dueToday.length`). */
  @Input() dueTodayTotal = 0;
  @Input() laterStatus: TodaySectionStatus = 'loading';
  /** Later days this week. The card shows at most 5 when expanded. */
  @Input() later: readonly TodayReminderItem[] = [];
  @Input() laterTotal = 0;
  /** False when the reminders API has no snooze: the Snooze buttons are hidden. */
  @Input({ transform: booleanAttribute }) canSnooze = false;
  @Input({ transform: booleanAttribute }) offline = false;
  /** Clock for the snooze times (tests); defaults to the current time when the menu opens. */
  @Input() now: Date | null = null;

  /** Emitted with the reminder id when the Undo window closed without Undo. */
  @Output() readonly complete = new EventEmitter<string>();
  @Output() readonly snooze = new EventEmitter<TodaySnoozeRequest>();
  /** Reload one reminder after a 409 or unknown outcome. */
  @Output() readonly refreshItem = new EventEmitter<string>();
  @Output() readonly retry = new EventEmitter<void>();
  @Output() readonly retryLater = new EventEmitter<void>();

  protected readonly offlineReason = "You're offline";
  protected readonly laterId = `today-later-${++nextId}`;
  readonly laterOpen = signal(false);
  private readonly deferred = new TodayDeferredActions(inject(AuraToastService));
  private readonly lastSnooze = new Map<string, TodaySnoozeOption>();

  get shownDue(): readonly TodayReminderItem[] { return this.dueToday.slice(0, TODAY_SECTION_LIMIT); }
  get moreDue(): number { return Math.max(this.dueTodayTotal, this.dueToday.length) - this.shownDue.length; }
  get laterCount(): number { return Math.max(this.laterTotal, this.later.length); }
  get shownLater(): readonly TodayReminderItem[] { return this.later.slice(0, TODAY_SECTION_LIMIT); }
  get moreLater(): number { return this.laterCount - this.shownLater.length; }

  choices(): TodaySnoozeChoice[] { return todaySnoozeChoices(this.now ?? new Date()); }

  meta(row: TodayReminderItem): string {
    const parts = [row.dueLabel];
    if (row.snoozedFromLabel) parts.push(`Snoozed, was ${row.snoozedFromLabel}`);
    if (row.repeatsLabel) parts.push(row.repeatsLabel);
    return parts.join(' · ');
  }

  /** Struck through during the Undo window and while the data side saves it. */
  isTicked(row: TodayReminderItem): boolean {
    const state = this.deferred.state(row.id);
    if (state === 'window') return true;
    if (state === 'committed') {
      if (row.doneError) { queueMicrotask(() => this.deferred.settle(row.id)); return false; }
      return true;
    }
    return false;
  }

  isCommitting(row: TodayReminderItem): boolean { return this.deferred.state(row.id) === 'committed' && !row.doneError; }

  doneErrorText(row: TodayReminderItem): string | null {
    if (this.isTicked(row)) return null;
    switch (row.doneError) {
      case 'changed': return 'This reminder changed somewhere else. Refresh to see the latest, then try again.';
      case 'unknown': return "We're not sure this was saved. Refresh before trying again.";
      case 'failed': return "Couldn't mark this done. Nothing changed.";
      default: return null;
    }
  }

  toggle(row: TodayReminderItem, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    if (!checked) { this.deferred.cancel(row.id); return; }
    const message = row.repeatsLabel && row.nextOccurrenceLabel ? `Done for today. Next: ${row.nextOccurrenceLabel}.` : `Done: "${row.title}".`;
    this.deferred.start(row.id, message, () => this.complete.emit(row.id));
  }

  /** Try again after a plain failure (with the same Undo window). */
  commitNow(row: TodayReminderItem): void {
    this.deferred.start(row.id, `Done: "${row.title}".`, () => this.complete.emit(row.id));
  }

  pickSnooze(row: TodayReminderItem, choice: TodaySnoozeChoice): void {
    this.lastSnooze.set(row.id, choice.option);
    this.snooze.emit({ id: row.id, option: choice.option, until: choice.until });
  }

  retrySnooze(row: TodayReminderItem): void {
    const option = this.lastSnooze.get(row.id) ?? 'in-1-hour';
    const choice = this.choices().find((c) => c.option === option) ?? this.choices()[0];
    this.pickSnooze(row, choice);
  }

  ngOnDestroy(): void { this.deferred.flush(); }
}
