import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import type { AnnotationTargetType } from '@aura/observatory-api-client';
import {
  AuraInputDirective, AuraToastService, ButtonComponent, CardComponent, FieldComponent, SegmentedComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import {
  hasNoteErrors, NOTE_MAX_LENGTH, NOTE_TARGETS, noteTarget, noteTypeSupported, validateNoteDraft,
  type NoteDraftErrors, type NoteSubjectOption,
} from './alerts-view-models';

const NO_ERRORS: NoteDraftErrors = { subject: null, version: null, text: null };
type NoteSubjects = Readonly<Record<AnnotationTargetType, ReadonlyArray<NoteSubjectOption>>>;
const NO_SUBJECTS: NoteSubjects = { run: [], deployment: [], experiment: [], regression: [], incident: [] };

/**
 * "Add a note" (OBS-M-18). A plain "What is it about? / Which one?" picker replaces the raw
 * target type, ID and version; the exact ID and version stay editable under Advanced.
 */
@Component({
  selector: 'obs-note-form',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, SegmentedComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <h2 class="title" id="note-form-title" tabindex="-1">Add a note</h2>
      <p class="lead">Write down what you found, so you remember next time. Notes stay in the Observatory.</p>
      <form class="form" (submit)="save($event)" novalidate aria-labelledby="note-form-title">
        @if (requestError()) {
          <aura-status-message tone="danger" title="Couldn't save the note" live="assertive">
            Your note is still here. Try again in a moment.
          </aura-status-message>
        }
        <div class="type-field">
          <span class="type-label" aria-hidden="true">What is it about?</span>
          <aura-segmented
            label="What is it about?"
            name="note-target-type"
            [options]="typeOptions"
            [value]="type()"
            (valueChange)="chooseType($event)"
          />
        </div>
        @if (!supported()) {
          <aura-status-message tone="info">
            The Observatory can only save notes about incidents for now. Notes about {{ pluralNoun() }} need backend work.
          </aura-status-message>
        }
        <aura-field [label]="target().question" for="note-subject" [error]="shown().subject"
          [help]="options().length ? 'Most recent first.' : 'Nothing to choose from here. Paste its ID under Advanced.'">
          <select auraInput id="note-subject" name="subject" [disabled]="busy() || !options().length" (change)="chooseSubject(value($event))">
            <option value="" [selected]="!subjectId()">Choose {{ target().choice.toLowerCase() }}</option>
            @for (option of options(); track option.id) {
              <option [value]="option.id" [selected]="option.id === subjectId()">{{ option.label }}</option>
            }
          </select>
        </aura-field>
        <details class="advanced" [open]="advancedOpen()" (toggle)="advancedOpen.set(isOpen($event))">
          <summary>Advanced</summary>
          <div class="advanced-fields">
            <aura-field label="Exact ID" for="note-target-id" help="Filled in from your choice above.">
              <input auraInput id="note-target-id" name="targetId" autocomplete="off" maxlength="128"
                [value]="targetId()" [disabled]="busy()" (input)="targetId.set(value($event))" />
            </aura-field>
            <aura-field label="Version" for="note-target-version" [error]="shown().version">
              <input auraInput id="note-target-version" name="targetVersion" autocomplete="off" maxlength="64"
                [value]="targetVersion()" [disabled]="busy()" (input)="targetVersion.set(value($event))" />
            </aura-field>
          </div>
        </details>
        <aura-field label="Note" for="note-text" [error]="shown().text" [help]="counter()">
          <textarea auraInput id="note-text" name="text" rows="5" [attr.maxlength]="max"
            [value]="text()" [disabled]="busy()" (input)="text.set(value($event))"></textarea>
        </aura-field>
        <div class="actions">
          <button auraButton type="submit" variant="primary" [busy]="busy()" [disabled]="busy()">
            {{ busy() ? 'Saving…' : 'Save note' }}
          </button>
        </div>
      </form>
    </aura-card>
  `,
  styles: [`
    .title { font: var(--text-card-title); margin: 0; }
    .title:focus { outline: none; }
    .lead { color: var(--text-muted); margin: var(--space-1) 0 var(--space-4); }
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .type-field { display: flex; flex-direction: column; gap: var(--space-2); }
    .type-label { color: var(--text); font: var(--text-label); }
    .advanced summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced-fields { display: grid; gap: var(--space-3); grid-template-columns: repeat(2, minmax(0, 1fr)); margin-top: var(--space-3); }
    .actions { display: flex; justify-content: flex-end; }
    @media (max-width: 560px) { .advanced-fields { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsNoteFormComponent {
  private readonly store = inject(OperationsWorkspaceStore);
  private readonly toast = inject(AuraToastService);
  /** Pickable subjects per type (from `noteSubjectOptions`). */
  // Decorator input (not input()): the vitest JIT setup only sees decorator metadata.
  readonly subjectsState = signal<NoteSubjects>(NO_SUBJECTS);
  @Input({ required: true }) set subjects(value: NoteSubjects) { this.subjectsState.set(value); }

  readonly max = NOTE_MAX_LENGTH;
  readonly typeOptions = NOTE_TARGETS.map((target) => ({ value: target.type, label: target.choice }));
  readonly type = signal<AnnotationTargetType>('run');
  readonly subjectId = signal('');
  readonly targetId = signal('');
  readonly targetVersion = signal('');
  readonly text = signal('');
  readonly advancedOpen = signal(false);
  readonly busy = signal(false);
  readonly requestError = signal(false);
  private readonly submitted = signal(false);

  readonly target = computed(() => noteTarget(this.type()));
  readonly supported = computed(() => noteTypeSupported(this.type()));
  readonly pluralNoun = computed(() => {
    const noun = this.target().noun.toLowerCase();
    return noun === 'quality drop' ? 'quality drops' : `${noun}s`;
  });
  readonly options = computed(() => this.subjectsState()[this.type()] ?? []);
  readonly errors = computed(() => validateNoteDraft(this.targetId(), this.targetVersion(), this.text()));
  readonly shown = computed(() => (this.submitted() ? this.errors() : NO_ERRORS));
  readonly counter = computed(() => `${this.text().trim().length.toLocaleString('en-GB')} / ${NOTE_MAX_LENGTH.toLocaleString('en-GB')}`);

  value(event: Event): string { return (event.target as HTMLInputElement).value; }
  isOpen(event: Event): boolean { return (event.target as HTMLDetailsElement).open; }

  chooseType(value: string): void {
    const next = NOTE_TARGETS.find((item) => item.type === value)?.type;
    if (!next || next === this.type()) return;
    this.type.set(next);
    this.subjectId.set(''); this.targetId.set(''); this.targetVersion.set('');
    if (!this.options().length) this.advancedOpen.set(true);
  }

  chooseSubject(id: string): void {
    this.subjectId.set(id);
    const option = this.options().find((item) => item.id === id);
    this.targetId.set(option?.id ?? '');
    this.targetVersion.set(option?.version ?? '');
    if (option && !option.version) this.advancedOpen.set(true);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.submitted.set(true);
    this.requestError.set(false);
    const errors = this.errors();
    if (hasNoteErrors(errors)) {
      if (errors.version || (errors.subject && !this.options().length)) this.advancedOpen.set(true);
      const first = errors.subject ? (this.options().length ? 'note-subject' : 'note-target-id') : errors.version ? 'note-target-version' : 'note-text';
      queueMicrotask(() => document.getElementById(first)?.focus());
      return;
    }
    this.busy.set(true);
    try {
      await this.store.createAnnotation(this.type(), this.targetId(), this.targetVersion(), this.text());
      this.text.set('');
      this.submitted.set(false);
      this.toast.show({ message: 'Note saved.', tone: 'success' });
    } catch {
      this.requestError.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
