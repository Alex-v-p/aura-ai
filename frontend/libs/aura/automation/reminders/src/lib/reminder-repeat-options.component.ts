import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { AuraInputDirective, FieldComponent, IconComponent } from '@aura/shared/ui';
import { Repeat } from 'lucide';
import { REPEAT_OPTIONS, WEEKDAYS, intervalUnit, repeatSummary, type RepeatDraft, type RepeatEndMode, type RepeatKind, type RepeatProblem } from './reminder-recurrence';

/** Repeat section of the reminder composer (REM-04): select, every N, day toggles, Ends, summary. */
@Component({
  selector: 'aura-reminder-repeat-options',
  standalone: true,
  imports: [FieldComponent, AuraInputDirective, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-field label="Repeat" [for]="idPrefix + '-repeat'">
      <select auraInput [id]="idPrefix + '-repeat'" [value]="draft.kind" [disabled]="disabled" (change)="setKind(valueOf($event))">
        @for (option of repeatOptions; track option.value) { <option [value]="option.value" [selected]="option.value === draft.kind">{{ option.label }}</option> }
      </select>
    </aura-field>
    @if (draft.kind !== 'none') {
      <div class="repeat-box" role="group" [attr.aria-label]="'Repeat details'">
        @if (draft.kind === 'daily' || draft.kind === 'weekly' || draft.kind === 'monthly') {
          <div class="inline-field">
            <label [for]="idPrefix + '-interval'">Every</label>
            <input auraInput class="narrow" [id]="idPrefix + '-interval'" type="number" min="1" max="365" inputmode="numeric" [value]="draft.interval ?? ''" [disabled]="disabled"
              [attr.aria-invalid]="bad('interval') ? 'true' : null" [attr.aria-describedby]="bad('interval') ? idPrefix + '-repeat-error' : null"
              (input)="patch({ interval: num(valueOf($event)) })" />
            <span>{{ unit() }}</span>
          </div>
          @if (bad('interval')) { <p class="error" [id]="idPrefix + '-repeat-error'">{{ problemMessage() }}</p> }
        }
        @if (draft.kind === 'weekday' || draft.kind === 'weekly') {
          <div class="days-field">
            <span class="label" [id]="idPrefix + '-days-label'">On</span>
            <div class="days" role="group" [attr.aria-labelledby]="idPrefix + '-days-label'" [class.bad]="bad('weekdays')">
              @for (day of weekdays; track day.value) {
                <button type="button" [class.on]="draft.weekdays.includes(day.value)" [attr.aria-pressed]="draft.weekdays.includes(day.value)" [attr.aria-label]="day.name" [disabled]="disabled" (click)="toggleDay(day.value)">{{ day.short }}</button>
              }
            </div>
            @if (bad('weekdays')) { <p class="error" [id]="idPrefix + '-repeat-error'" role="alert">{{ problemMessage() }}</p> }
          </div>
        }
        @if (draft.kind === 'monthly') {
          <div class="inline-field">
            <label [for]="idPrefix + '-month-day'">On day</label>
            <input auraInput class="narrow" [id]="idPrefix + '-month-day'" type="number" min="1" max="31" inputmode="numeric" [value]="draft.monthDay ?? ''" [disabled]="disabled"
              [attr.aria-invalid]="bad('monthDay') ? 'true' : null" [attr.aria-describedby]="idPrefix + '-month-help'" (input)="patch({ monthDay: num(valueOf($event)) })" />
            <span>of the month</span>
          </div>
          <p class="help" [id]="idPrefix + '-month-help'">In shorter months it falls on the last day.</p>
          @if (bad('monthDay')) { <p class="error" role="alert">{{ problemMessage() }}</p> }
        }
        <fieldset class="ends" [disabled]="disabled">
          <legend>Ends</legend>
          <label class="opt"><input type="radio" [name]="idPrefix + '-ends'" value="never" [checked]="draft.endMode === 'never'" (change)="setEnd('never')" /> Never</label>
          <label class="opt"><input type="radio" [name]="idPrefix + '-ends'" value="date" [checked]="draft.endMode === 'date'" (change)="setEnd('date')" /> On a date
            <input auraInput class="date" type="date" aria-label="End date" [id]="idPrefix + '-end-date'" [value]="draft.endDate" [min]="startDate" [disabled]="draft.endMode !== 'date'"
              [attr.aria-invalid]="bad('endDate') ? 'true' : null" (input)="patch({ endDate: valueOf($event) })" /></label>
          <label class="opt"><input type="radio" [name]="idPrefix + '-ends'" value="count" [checked]="draft.endMode === 'count'" (change)="setEnd('count')" /> After
            <input auraInput class="narrow" type="number" min="1" inputmode="numeric" aria-label="Number of times" [id]="idPrefix + '-end-count'" [value]="draft.endCount ?? ''" [disabled]="draft.endMode !== 'count'"
              [attr.aria-invalid]="bad('endCount') ? 'true' : null" (input)="patch({ endCount: num(valueOf($event)) })" /> times</label>
          @if (bad('endDate') || bad('endCount')) { <p class="error" role="alert">{{ problemMessage() }}</p> }
        </fieldset>
      </div>
      @if (summary()) { <p class="summary" aria-live="polite"><aura-icon [icon]="repeatIcon" [size]="18" />{{ summary() }}</p> }
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .repeat-box { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
    .inline-field, .opt { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-body); font-size: .875rem; gap: var(--space-2) 10px; min-height: 40px; }
    .inline-field label, .label, legend { font: var(--text-label); }
    .narrow { width: 5.5rem; }
    .date { width: auto; max-width: 11rem; }
    .days-field { display: flex; flex-direction: column; gap: var(--space-2); }
    .days { display: flex; flex-wrap: wrap; gap: var(--space-1); }
    .days button { background: var(--surface); border: 1px solid var(--control-border); border-radius: 999px; color: var(--text); cursor: pointer; font: var(--text-label); font-size: .8125rem; height: 40px; width: 40px; }
    .days button.on { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
    .days.bad button { border-color: var(--danger); }
    .days button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .days button:disabled { cursor: not-allowed; opacity: .6; }
    .ends { border: 0; display: flex; flex-direction: column; margin: 0; min-width: 0; padding: 0; }
    legend { margin-bottom: 2px; padding: 0; }
    .opt input[type=radio] { accent-color: var(--accent); height: 18px; margin: 0; width: 18px; }
    .help { color: var(--text-muted); font: var(--text-meta); margin: calc(var(--space-2) * -1) 0 0; }
    .error { color: var(--danger-text); font: var(--text-meta); margin: 0; }
    .summary { align-items: flex-start; background: var(--surface-subtle); border-radius: var(--r-sm); display: flex; font: var(--text-body); font-size: .875rem; gap: 10px; margin: 0; padding: var(--space-3) 14px; }
    .summary aura-icon { color: var(--accent-text); margin-top: 1px; }
    @media (pointer: coarse) { .days button { height: 44px; width: 44px; } }
  `],
})
export class ReminderRepeatOptionsComponent {
  @Input({ required: true }) draft!: RepeatDraft;
  @Input() startDate = '';
  @Input() time = '';
  @Input() problem: RepeatProblem | null = null;
  @Input() disabled = false;
  @Input() idPrefix = 'reminder';
  @Output() readonly draftChange = new EventEmitter<RepeatDraft>();
  readonly repeatOptions = REPEAT_OPTIONS;
  readonly weekdays = WEEKDAYS;
  readonly repeatIcon = Repeat;

  bad(field: RepeatProblem['field']): boolean { return this.problem?.field === field; }
  problemMessage(): string { return this.problem?.message ?? ''; }
  unit(): string { return intervalUnit(this.draft.kind, this.draft.interval); }
  summary(): string { return repeatSummary(this.draft, this.startDate, this.time); }
  num(value: string): number | null { return value === '' ? null : Number(value); }
  patch(change: Partial<RepeatDraft>): void { this.draftChange.emit({ ...this.draft, ...change }); }
  valueOf(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement).value; }
  setKind(kind: string): void { if (REPEAT_OPTIONS.some((option) => option.value === kind)) this.patch({ kind: kind as RepeatKind }); }
  setEnd(endMode: RepeatEndMode): void { this.patch({ endMode }); }
  toggleDay(day: number): void {
    const has = this.draft.weekdays.includes(day);
    this.patch({ weekdays: has ? this.draft.weekdays.filter((item) => item !== day) : [...this.draft.weekdays, day] });
  }
}
