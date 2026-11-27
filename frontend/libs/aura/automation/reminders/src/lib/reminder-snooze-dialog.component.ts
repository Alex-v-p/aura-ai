import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent } from '@aura/shared/ui';
import { localDateValue, localTimeValue } from './reminder-format';

/** "Pick a date and time…" for snooze: a small date + time picker in an `aura-dialog`. */
@Component({
  selector: 'aura-reminder-snooze-dialog',
  standalone: true,
  imports: [FormsModule, DialogComponent, FieldComponent, AuraInputDirective, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" title="Snooze until" size="sm" (closed)="closed.emit()">
      <form class="picker" novalidate (ngSubmit)="submit()" [attr.id]="formId">
        <aura-field label="Date" [for]="formId + '-date'">
          <input auraInput [id]="formId + '-date'" name="date" type="date" required [min]="minDate" [(ngModel)]="date" (ngModelChange)="error.set(null)" />
        </aura-field>
        <aura-field label="Time" [for]="formId + '-time'" [error]="error()">
          <input auraInput [id]="formId + '-time'" name="time" type="time" required [(ngModel)]="time" (ngModelChange)="error.set(null)" />
        </aura-field>
      </form>
      <div dialogActions>
        <button auraButton variant="ghost" type="button" (click)="closed.emit()">Cancel</button>
        <button auraButton variant="primary" type="submit" [attr.form]="formId" [busy]="busy">Snooze</button>
      </div>
    </aura-dialog>
  `,
  styles: [`.picker { display: flex; flex-wrap: wrap; gap: var(--space-3); } .picker > aura-field { flex: 1 1 150px; min-width: 0; }`],
})
export class ReminderSnoozeDialogComponent implements OnChanges {
  private static next = 0;
  readonly formId = `reminder-snooze-${++ReminderSnoozeDialogComponent.next}`;
  @Input() open = false;
  @Input() busy = false;
  /** Prefill (defaults to tomorrow at the current time). */
  @Input() initial: Date | null = null;
  @Output() readonly picked = new EventEmitter<Date>();
  @Output() readonly closed = new EventEmitter<void>();
  readonly error = signal<string | null>(null);
  date = '';
  time = '';
  minDate = localDateValue(new Date());

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open) {
      const start = this.initial ?? new Date(Date.now() + 24 * 60 * 60 * 1000);
      this.date = localDateValue(start); this.time = localTimeValue(start); this.minDate = localDateValue(new Date()); this.error.set(null);
    }
  }

  submit(): void {
    const at = new Date(`${this.date}T${this.time}`);
    if (!this.date || !this.time || Number.isNaN(at.getTime())) { this.error.set('Pick a date and a time.'); return; }
    if (at.getTime() <= Date.now()) { this.error.set('Pick a time in the future.'); return; }
    this.picked.emit(at);
  }
}
