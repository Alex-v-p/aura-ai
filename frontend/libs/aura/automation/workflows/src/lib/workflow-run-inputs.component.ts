import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, FieldComponent } from '@aura/shared/ui';
import type { WorkflowInputFieldDefinition } from '@aura/aura-api-client';
import { answerTypeLabel, editorIds, inputNameFromQuestion, inputQuestion, type WorkflowProblem } from './workflow-editor-copy';

/**
 * Run inputs (WF-10): the questions Aura asks each time the workflow runs. The backend stores
 * identifier names, so the question text is turned into a name as it is typed (letters,
 * numbers and spaces) and shown back as a question.
 */
@Component({
  selector: 'aura-workflow-run-inputs',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="aura-card inputs" aria-labelledby="wf-inputs-title">
      <div class="head">
        <h2 id="wf-inputs-title">Run inputs</h2>
        @if (!readonlyValue()) { <button auraButton variant="ghost" size="sm" icon="plus" type="button" (click)="add()">Add input</button> }
      </div>
      @if (!fieldsValue().length) {
        <p class="muted">{{ readonlyValue() ? 'This workflow asks nothing when it runs.' : 'No questions yet. Add one if a step needs something from you each time it runs, like a date or a few notes.' }}</p>
      } @else if (readonlyValue()) {
        <p class="muted">Things Aura asks you for each time this workflow runs.</p>
        <ul class="read-list">
          @for (field of fieldsValue(); track $index) { <li>{{ question(field.name) }} · {{ typeLabel(field.valueType) }}</li> }
        </ul>
      } @else {
        <p class="muted">Things Aura asks you for each time this workflow runs.</p>
        @for (field of fieldsValue(); track $index; let i = $index) {
          <div class="row">
            <aura-field label="Question to ask" [for]="ids.inputName(i)" [error]="errorFor(ids.inputName(i))" help="Letters, numbers and spaces.">
              <input auraInput [id]="ids.inputName(i)" maxlength="32" autocomplete="off" [value]="shownQuestion(i, field.name)" (input)="rename(i, eventValue($event))" (blur)="settle(i)" />
            </aura-field>
            <aura-field label="Answer type" [for]="ids.inputType(i)" [error]="errorFor(ids.inputType(i))">
              <select auraInput [id]="ids.inputType(i)" (change)="retype(i, eventValue($event))">
                <option value="bounded_text" [selected]="field.valueType === 'bounded_text'">Short text</option>
                <option value="instant" [selected]="field.valueType === 'instant'">Date and time</option>
              </select>
            </aura-field>
            <button auraButton variant="ghost" size="sm" type="button" class="remove" [attr.aria-label]="'Remove input ' + question(field.name)" (click)="removeAt(i)">Remove</button>
          </div>
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .inputs { display: flex; flex-direction: column; gap: 6px; }
    .head { align-items: center; display: flex; gap: 12px; justify-content: space-between; }
    h2 { font: var(--text-section); margin: 0; }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0 0 6px; }
    .row { align-items: start; border-top: 1px solid var(--border); display: grid; gap: 12px; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) auto; padding: 12px 0; }
    .row:first-of-type { border-top: 0; }
    .remove { margin-top: 28px; }
    .read-list { margin: 0; padding-left: 20px; }
    @media (max-width: 760px) { .row { grid-template-columns: minmax(0, 1fr); } .remove { justify-self: start; margin-top: 0; } }
  `],
})
export class WorkflowRunInputsComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly fieldsValue = signal<ReadonlyArray<WorkflowInputFieldDefinition>>(undefined as unknown as ReadonlyArray<WorkflowInputFieldDefinition>);
  @Input({ required: true }) set fields(value: ReadonlyArray<WorkflowInputFieldDefinition>) { this.fieldsValue.set(value); }
  readonly problemsValue = signal<ReadonlyArray<WorkflowProblem>>([]);
  @Input() set problems(value: ReadonlyArray<WorkflowProblem>) { this.problemsValue.set(value); }
  readonly readonlyValue = signal<boolean>(false);
  @Input() set readonly(value: boolean) { this.readonlyValue.set(value); }
  @Output() readonly changed = new EventEmitter<ReadonlyArray<WorkflowInputFieldDefinition>>();
  /** Fired when a question a step uses is removed, so the parent can say which step needs it. */
  @Output() readonly removed = new EventEmitter<{ readonly index: number; readonly field: WorkflowInputFieldDefinition }>();

  readonly ids = editorIds;
  /** Text as typed, while the field has focus (the stored name can't hold punctuation). */
  private readonly typed = signal<Readonly<Record<number, string>>>({});
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor() { inject(DestroyRef).onDestroy(() => { this.timers.forEach((timer) => clearTimeout(timer)); this.timers.clear(); }); }

  question(name: string): string { return inputQuestion(name); }
  typeLabel(type: WorkflowInputFieldDefinition['valueType']): string { const label = answerTypeLabel(type); return label[0].toUpperCase() + label.slice(1); }
  shownQuestion(index: number, name: string): string { return this.typed()[index] ?? inputQuestion(name); }
  errorFor(id: string): string | null { return this.problemsValue().find((problem) => problem.targetId === id)?.message ?? null; }

  /** Adds a short-text question, or a date-and-time one when asked (from a Wait until step). */
  add(valueType: WorkflowInputFieldDefinition['valueType'] = 'bounded_text'): void {
    const fields = this.fieldsValue();
    const base = valueType === 'instant' ? 'When' : 'Question';
    let n = fields.length + 1; let name = `${base}_${n}`;
    while (fields.some((field) => field.name === name)) { n += 1; name = `${base}_${n}`; }
    this.changed.emit([...fields, { name, valueType }]);
    const index = fields.length;
    const timer = setTimeout(() => { this.timers.delete(timer); this.host.nativeElement.querySelector<HTMLInputElement>(`#${editorIds.inputName(index)}`)?.select(); }, 0);
    this.timers.add(timer);
  }

  rename(index: number, value: string): void {
    this.typed.update((current) => ({ ...current, [index]: value }));
    const fields = [...this.fieldsValue()]; const current = fields[index]; if (!current) return;
    fields[index] = { ...current, name: inputNameFromQuestion(value) };
    this.changed.emit(fields);
  }

  settle(index: number): void { this.typed.update((current) => { const next = { ...current }; delete next[index]; return next; }); }

  retype(index: number, valueType: string): void {
    const fields = [...this.fieldsValue()]; const current = fields[index]; if (!current) return;
    fields[index] = { ...current, valueType: valueType === 'instant' ? 'instant' : 'bounded_text' };
    this.changed.emit(fields);
  }

  removeAt(index: number): void {
    const field = this.fieldsValue()[index]; if (!field) return;
    this.typed.set({});
    this.changed.emit(this.fieldsValue().filter((_, position) => position !== index));
    this.removed.emit({ index, field });
  }

  eventValue(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value; }
}
