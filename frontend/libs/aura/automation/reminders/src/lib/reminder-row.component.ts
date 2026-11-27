import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Reminder } from '@aura/aura-api-client';
import { IconButtonComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, PillComponent } from '@aura/shared/ui';
import { ReminderActions } from './reminder-actions';
import { dateTimeLabel, relativePast, timeLabel } from './reminder-format';
import type { ReminderRouteAction } from './reminder-hub';
import { ReminderSnoozeButtonComponent } from './reminder-snooze-button.component';
import { ReminderSnoozeDialogComponent } from './reminder-snooze-dialog.component';
import { ReminderStore } from './reminder-store';

/** One-off reminder in the Upcoming agenda: Mark-done checkbox, link to the drawer, "Due" pill, … menu (REM-10). */
@Component({
  selector: 'aura-reminder-row',
  standalone: true,
  imports: [RouterLink, IconButtonComponent, MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuSeparatorComponent, PillComponent, ReminderSnoozeButtonComponent, ReminderSnoozeDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './reminder-row.css',
  template: `
    <div class="row" [class.pending]="busy()" [class.done]="pendingDone()">
      <label class="check" title="Mark done">
        <input type="checkbox" [checked]="pendingDone()" [attr.aria-disabled]="busy() || pendingDone() ? 'true' : null" [attr.aria-label]="'Mark done: ' + reminder.content" (click)="onCheck($event)" />
      </label>
      <a class="main" [id]="'reminder-' + reminder.id" [routerLink]="['/reminders', reminder.id]" [state]="{ returnFocusRequested: true, returnFocusId: 'reminder-' + reminder.id }" [title]="reminder.content" (click)="opened.emit('reminder-' + reminder.id)">
        <span class="title">{{ reminder.content }}</span>
        <span class="meta">
          @if (actions.isSnoozing(reminder.id)) { Snoozing… }
          @else { {{ when() }}@if (late()) { · <span class="late">{{ late() }}</span> } }
        </span>
      </a>
      @if (reminder.status === 'fired') { <aura-pill class="status" tone="warning">Due</aura-pill> }
      <button auraIconButton type="button" icon="ellipsis" [attr.aria-label]="'More options for ' + reminder.content" [disabled]="pendingDone()" [auraMenuTriggerFor]="menu"></button>
    </div>
    <ng-template #menu>
      <aura-menu>
        <button auraMenuItem type="button" icon="check" [disabled]="busy()" (triggered)="markDone()">Mark done</button>
        <button auraMenuItem type="button" icon="pencil" (triggered)="openWith('edit')">Edit</button>
        <button auraMenuItem type="button" icon="clock" [disabled]="busy()" [auraMenuTriggerFor]="snooze">Snooze</button>
        <aura-menu-separator />
        <button auraMenuItem type="button" icon="trash" tone="danger" (triggered)="openWith('delete')">Delete reminder…</button>
      </aura-menu>
      <ng-template #snooze>
        <aura-menu><aura-reminder-snooze-button variant="menu-items" [reminder]="reminder" (customRequested)="picking.set(true)" /></aura-menu>
      </ng-template>
    </ng-template>
    <aura-reminder-snooze-dialog [open]="picking()" [busy]="actions.isSnoozing(reminder.id)" (picked)="snoozeTo($event)" (closed)="picking.set(false)" />
  `,
})
export class ReminderRowComponent {
  readonly actions = inject(ReminderActions);
  private readonly store = inject(ReminderStore);
  @Input({ required: true }) reminder!: Reminder;
  /** Today / Tomorrow rows show only the time; later groups show the date too. */
  @Input() showDate = false;
  @Input() now: Date = new Date();
  /** Row opened (drawer link clicked); carries the focus-return id. */
  @Output() readonly opened = new EventEmitter<string>();
  /** Edit / Delete open FR-B's drawer with `?action=`. */
  @Output() readonly action = new EventEmitter<{ readonly reminder: Reminder; readonly action: ReminderRouteAction }>();
  readonly picking = signal(false);

  busy(): boolean { return this.store.isBusy(this.reminder.id) || this.actions.isSnoozing(this.reminder.id); }
  pendingDone(): boolean { return this.actions.isPendingDone(this.reminder.id); }
  when(): string { return this.showDate ? dateTimeLabel(this.reminder.dueAt) : timeLabel(this.reminder.dueAt); }
  late(): string { return new Date(this.reminder.dueAt).getTime() < this.now.getTime() ? relativePast(this.reminder.dueAt, this.now) : ''; }
  markDone(): void { void this.actions.markDone(this.reminder); }
  /** aria-disabled (not disabled) keeps focus on the checkbox while it waits; clicks are ignored then. */
  onCheck(event: Event): void {
    if (this.busy() || this.pendingDone()) { event.preventDefault(); return; }
    this.markDone();
  }
  openWith(action: ReminderRouteAction): void { this.action.emit({ reminder: this.reminder, action }); }
  async snoozeTo(at: Date): Promise<void> { if (await this.actions.snooze(this.reminder, at)) this.picking.set(false); }
}
