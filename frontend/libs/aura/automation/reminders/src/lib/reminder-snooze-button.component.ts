import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import type { Reminder } from '@aura/aura-api-client';
import { ButtonComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuTriggerDirective } from '@aura/shared/ui';
import { ReminderActions } from './reminder-actions';
import { ReminderSnoozeDialogComponent } from './reminder-snooze-dialog.component';
import { snoozeOptions, type SnoozeOption, type SnoozeOptionId } from './reminder-snooze';

/**
 * Snooze for one reminder (REM-08): In 1 hour / Tonight / Tomorrow morning / Pick a date and time….
 * `variant="button"` renders a "Snooze" button with its own menu and picker (drawer, Today card).
 * `variant="menu-items"` renders only the items, to place inside another `aura-menu`; the menu
 * closes when an item is chosen, so "Pick a date and time…" emits `customRequested` and the
 * parent opens `aura-reminder-snooze-dialog` itself.
 */
@Component({
  selector: 'aura-reminder-snooze-button',
  standalone: true,
  imports: [ButtonComponent, MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuLabelComponent, ReminderSnoozeDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (variant === 'menu-items') {
      <aura-menu-label>Snooze until</aura-menu-label>
      @for (option of options(); track option.id) {
        <button auraMenuItem type="button" [icon]="option.id === 'custom' ? 'calendar' : 'clock'" (triggered)="choose(option)">
          <span class="row"><span>{{ option.label }}</span>@if (option.hint) { <span class="hint">{{ option.hint }}</span> }</span>
        </button>
      }
    } @else {
      <button auraButton type="button" icon="clock" [size]="size" [busy]="snoozing()" [disabled]="disabled || snoozing()"
        [auraMenuTriggerFor]="menu" [attr.aria-label]="'Snooze: ' + reminder.content">{{ snoozing() ? 'Snoozing…' : 'Snooze' }}</button>
      <!-- Items render through the menu-items variant so CdkMenuItem finds its CdkMenu parent. -->
      <ng-template #menu><aura-menu><aura-reminder-snooze-button variant="menu-items" [reminder]="reminder" (customRequested)="picking.set(true)" (snoozed)="snoozed.emit($event)" /></aura-menu></ng-template>
      <aura-reminder-snooze-dialog [open]="picking()" [busy]="snoozing()" (picked)="pickCustom($event)" (closed)="picking.set(false)" />
    }
  `,
  styles: [`
    :host { display: contents; }
    .row { align-items: baseline; display: flex; gap: var(--space-3); justify-content: space-between; width: 100%; }
    .hint { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; white-space: nowrap; }
  `],
})
export class ReminderSnoozeButtonComponent {
  private readonly actions = inject(ReminderActions);
  @Input({ required: true }) reminder!: Reminder;
  @Input() variant: 'button' | 'menu-items' = 'button';
  @Input() size: 'md' | 'sm' = 'md';
  @Input() disabled = false;
  /** Emitted (menu-items variant) when "Pick a date and time…" is chosen. */
  @Output() readonly customRequested = new EventEmitter<void>();
  /** Emitted after a successful snooze with the updated reminder. */
  @Output() readonly snoozed = new EventEmitter<Reminder>();
  readonly picking = signal(false);
  readonly options = signal<ReadonlyArray<SnoozeOption>>(snoozeOptions(new Date()));

  snoozing(): boolean { return this.actions.isSnoozing(this.reminder.id); }

  choose(option: SnoozeOption): void {
    if (option.at) { void this.run(option.at, option.id); return; }
    if (this.variant === 'menu-items') this.customRequested.emit();
    else this.picking.set(true);
  }

  async pickCustom(at: Date): Promise<void> {
    if (await this.run(at)) this.picking.set(false);
  }

  private async run(at: Date, option?: SnoozeOptionId): Promise<boolean> {
    const updated = await this.actions.snooze(this.reminder, at, option);
    if (updated) this.snoozed.emit(updated);
    return Boolean(updated);
  }
}
