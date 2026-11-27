import { ChangeDetectionStrategy, Component, computed, EventEmitter, inject, Input, Output, signal } from '@angular/core';
import type { MemoryKind, MemoryRevision } from '@aura/aura-api-client';
import { AuraPreferencesService, ButtonComponent, FieldComponent, IconComponent, AuraInputDirective, StatusMessageComponent } from '@aura/shared/ui';
import { MEMORY_CONTENT_MAX_LENGTH } from './memory-add-support';
import { MEMORY_EDIT_DEFAULT_REASON } from './memory-edit-support';
import {
  CONFIDENCE_OPTIONS, confidenceWord, FADE_OPTIONS, fadeWord, IMPORTANCE_OPTIONS, importanceWord, KIND_OPTIONS, kindWord, percent, withCurrent,
} from './memory-detail-words';

export interface MemoryCorrectDraft {
  readonly content: string;
  readonly reason: string;
  readonly kind: MemoryKind;
  readonly confidence: number;
  readonly importance: number;
  readonly halfLifeDays: number;
}

export function correctDraftFrom(revision: MemoryRevision): MemoryCorrectDraft {
  return { content: revision.content, reason: '', kind: revision.kind, confidence: revision.confidence, importance: revision.importance, halfLifeDays: revision.halfLifeDays };
}

/** True when the text or a setting differs from the revision (the reason alone is not a change). */
export function correctDraftChanged(draft: MemoryCorrectDraft, revision: MemoryRevision): boolean {
  return draft.content.trim() !== revision.content.trim() || draft.kind !== revision.kind || draft.confidence !== revision.confidence
    || draft.importance !== revision.importance || draft.halfLifeDays !== revision.halfLifeDays;
}

/** Required decorator inputs are set before the first render. */
function unset<T>(): T { return undefined as unknown as T; }

let nextId = 0;

/**
 * MEM-09: edit a memory in place. The detail shows this form where the memory text was. The parent
 * owns the draft so it survives a reload after a conflict. Ctrl/Cmd+Enter saves; the parent handles Escape.
 */
@Component({
  selector: 'aura-memory-detail-correct',
  standalone: true,
  imports: [ButtonComponent, FieldComponent, IconComponent, AuraInputDirective, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="correct" (submit)="submit($event)" novalidate [attr.aria-labelledby]="ids + '-title'">
      <h3 class="sr-only" [id]="ids + '-title'">Edit memory</h3>
      @if (errorValue(); as message) {
        <aura-status-message tone="danger" title="Couldn't save your changes" live="assertive">
          {{ message }}
          @if (conflictValue()) { <button auraButton size="sm" type="button" icon="refresh" (click)="reloadLatest.emit()">Load the latest version</button> }
        </aura-status-message>
      }
      <aura-field label="Memory" [for]="ids + '-content'" [error]="contentError()">
        <textarea auraInput [id]="ids + '-content'" name="content" rows="4" [attr.maxlength]="maxLength" [value]="draftValue().content"
          (input)="patch({ content: value($event) })" (keydown)="saveShortcut($event)"></textarea>
      </aura-field>
      <aura-field label="Why is this changing?" [for]="ids + '-reason'" [help]="reasonHelp" optional>
        <textarea auraInput [id]="ids + '-reason'" name="reason" rows="2" maxlength="1000" [value]="draftValue().reason"
          (input)="patch({ reason: value($event) })" (keydown)="saveShortcut($event)"></textarea>
      </aura-field>
      <details class="advanced">
        <summary><aura-icon name="chevron-right" [size]="16" />Advanced</summary>
        <div class="grid">
          <aura-field label="Type" [for]="ids + '-kind'">
            <select auraInput [id]="ids + '-kind'" name="kind" [value]="draftValue().kind" (change)="patch({ kind: kindValue($event) })">
              @for (option of kindOptions(); track option.value) { <option [value]="option.value" [selected]="option.value === draftValue().kind">{{ option.label }}</option> }
            </select>
          </aura-field>
          @if (technical()) {
            <aura-field label="How sure (0 to 1)" [for]="ids + '-confidence'">
              <input auraInput [id]="ids + '-confidence'" name="confidence" type="number" min="0" max="1" step="0.01" [value]="draftValue().confidence" (change)="patchNumber('confidence', $event, 0, 1)" />
            </aura-field>
            <aura-field label="Importance (0 to 1)" [for]="ids + '-importance'">
              <input auraInput [id]="ids + '-importance'" name="importance" type="number" min="0" max="1" step="0.01" [value]="draftValue().importance" (change)="patchNumber('importance', $event, 0, 1)" />
            </aura-field>
            <aura-field label="Fades after (days)" [for]="ids + '-fade'">
              <input auraInput [id]="ids + '-fade'" name="halfLife" type="number" min="0.25" max="3650" step="0.25" [value]="draftValue().halfLifeDays" (change)="patchNumber('halfLifeDays', $event, 0.25, 3650)" />
            </aura-field>
          } @else {
            <aura-field label="How sure" [for]="ids + '-confidence'">
              <select auraInput [id]="ids + '-confidence'" name="confidence" (change)="patch({ confidence: numberValue($event) })">
                @for (option of confidenceOptions(); track option.value) { <option [value]="option.value" [selected]="option.value === draftValue().confidence">{{ option.label }}</option> }
              </select>
            </aura-field>
            <aura-field label="Importance" [for]="ids + '-importance'">
              <select auraInput [id]="ids + '-importance'" name="importance" (change)="patch({ importance: numberValue($event) })">
                @for (option of importanceOptions(); track option.value) { <option [value]="option.value" [selected]="option.value === draftValue().importance">{{ option.label }}</option> }
              </select>
            </aura-field>
            <aura-field label="Fades after" [for]="ids + '-fade'">
              <select auraInput [id]="ids + '-fade'" name="halfLife" (change)="patch({ halfLifeDays: numberValue($event) })">
                @for (option of fadeOptions(); track option.value) { <option [value]="option.value" [selected]="option.value === draftValue().halfLifeDays">{{ option.label }}</option> }
              </select>
            </aura-field>
          }
        </div>
      </details>
      <div class="actions">
        <button auraButton type="button" [disabled]="savingValue()" (click)="cancelled.emit()">Cancel</button>
        <button auraButton variant="primary" type="submit" [busy]="savingValue()" [disabled]="savingValue()">{{ savingValue() ? 'Saving…' : errorValue() ? 'Try again' : 'Save' }}</button>
      </div>
    </form>
  `,
  styles: [`
    :host { display: block; }
    .correct { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-4); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    textarea { min-height: 72px; resize: vertical; max-height: 320px; }
    /* Grows with the text where the browser supports it (rows="4" elsewhere). */
    textarea[name="content"] { field-sizing: content; min-height: 6.5em; }
    .advanced summary { align-items: center; border-radius: var(--r-sm); color: var(--text); cursor: pointer; display: inline-flex; font: var(--text-label); gap: var(--space-1); list-style: none; min-height: 32px; }
    .advanced summary::-webkit-details-marker { display: none; }
    .advanced[open] summary aura-icon { transform: rotate(90deg); }
    .grid { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); padding-top: var(--space-3); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; }
    @media (max-width: 480px) { .actions { flex-direction: column-reverse; } .actions button { width: 100%; } }
  `],
})
export class MemoryDetailCorrectComponent {
  readonly draftValue = signal<MemoryCorrectDraft>(unset<MemoryCorrectDraft>());
  @Input({ required: true }) set draft(value: MemoryCorrectDraft) { this.draftValue.set(value); }
  @Output() readonly draftChange = new EventEmitter<MemoryCorrectDraft>();
  readonly savingValue = signal<boolean>(false);
  @Input() set saving(value: boolean) { this.savingValue.set(value); }
  readonly errorValue = signal<string | null>(null);
  @Input() set error(value: string | null) { this.errorValue.set(value); }
  readonly conflictValue = signal<boolean>(false);
  @Input() set conflict(value: boolean) { this.conflictValue.set(value); }
  @Output() readonly save = new EventEmitter<MemoryCorrectDraft>();
  @Output() readonly cancelled = new EventEmitter<void>();
  @Output() readonly reloadLatest = new EventEmitter<void>();
  readonly ids = `memory-correct-${nextId++}`;
  readonly maxLength = MEMORY_CONTENT_MAX_LENGTH;
  readonly reasonHelp = `Kept in History. Leave it empty and History says "${MEMORY_EDIT_DEFAULT_REASON}".`;
  readonly technical = inject(AuraPreferencesService).showTechnicalDetails;
  private readonly attempted = signal(false);

  readonly kindOptions = computed(() => this.draftValue().kind === 'system' ? [...KIND_OPTIONS, { value: 'system' as const, label: kindWord('system') }] : KIND_OPTIONS);
  readonly confidenceOptions = computed(() => withCurrent(CONFIDENCE_OPTIONS, this.draftValue().confidence, (value) => `${confidenceWord(value)}, ${percent(value)}`));
  readonly importanceOptions = computed(() => withCurrent(IMPORTANCE_OPTIONS, this.draftValue().importance, (value) => `${importanceWord(value)}, ${value.toFixed(2)}`));
  readonly fadeOptions = computed(() => withCurrent(FADE_OPTIONS, this.draftValue().halfLifeDays, fadeWord));
  readonly contentError = computed(() => this.attempted() && !this.draftValue().content.trim() ? 'Write what Aura should remember.' : null);

  submit(event: Event): void {
    event.preventDefault();
    this.attempted.set(true);
    const draft = this.draftValue();
    if (this.savingValue() || !draft.content.trim()) return;
    this.save.emit(draft);
  }
  /** Ctrl+Enter (Cmd+Enter on a Mac) saves from either text box. */
  saveShortcut(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) this.submit(event);
  }
  patch(change: Partial<MemoryCorrectDraft>): void { this.draftValue.update((draft) => ({ ...draft, ...change })); this.draftChange.emit(this.draftValue()); }
  patchNumber(key: 'confidence' | 'importance' | 'halfLifeDays', event: Event, min: number, max: number): void {
    const raw = this.value(event);
    const parsed = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(parsed)) return;
    this.patch({ [key]: Math.min(max, Math.max(min, parsed)) });
  }
  value(event: Event): string { return (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value; }
  numberValue(event: Event): number { return Number(this.value(event)); }
  kindValue(event: Event): MemoryKind { const value = this.value(event); return (KIND_OPTIONS.find((option) => option.value === value)?.value ?? 'system'); }
}
