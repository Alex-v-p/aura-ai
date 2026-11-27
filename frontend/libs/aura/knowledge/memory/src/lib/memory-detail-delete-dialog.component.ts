import { ChangeDetectionStrategy, Component, computed, effect, EventEmitter, Input, Output, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import { isDeleteWord, shortText } from './memory-detail-words';

/** MEM-15: type DELETE to delete permanently, with "Archive it instead" for second thoughts. */
@Component({
  selector: 'aura-memory-detail-delete-dialog',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="openValue()" title="Delete this memory permanently?" size="sm" role="alertdialog" [dismissible]="!savingValue()" (closed)="cancelled.emit()">
      @if (errorValue()) {
        <aura-status-message tone="danger" title="Couldn't delete it" live="assertive">Nothing was deleted. Try again.</aura-status-message>
      }
      <p class="body">"{{ short() }}" and its history will be deleted. Assistants can't use it again. This can't be undone.</p>
      @if (canArchiveValue()) {
        <p class="alt">Might you want it later? <button class="link" type="button" [disabled]="savingValue()" (click)="archiveInstead.emit()">Archive it instead.</button></p>
      }
      <form (submit)="submit($event)">
        <aura-field label="Type DELETE to confirm" for="memory-delete-word">
          <input auraInput id="memory-delete-word" name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" [value]="word()" (input)="word.set(value($event))" />
        </aura-field>
      </form>
      <div dialogActions>
        <button auraButton type="button" [disabled]="savingValue()" (click)="cancelled.emit()">Cancel</button>
        <button auraButton variant="danger" type="button" [busy]="savingValue()" [disabled]="savingValue() || !ready()" (click)="confirm.emit()">{{ savingValue() ? 'Deleting…' : errorValue() ? 'Try again' : 'Delete permanently' }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .body, .alt { margin: 0 0 var(--space-3); overflow-wrap: anywhere; }
    .alt { color: var(--text-muted); font: var(--text-meta); }
    .link { background: none; border: 0; color: var(--accent-text); cursor: pointer; font: inherit; font-weight: 600; min-height: 24px; padding: 0; text-decoration: underline; text-underline-offset: 3px; }
    .link:hover { color: var(--accent-hover); }
    aura-status-message { margin-bottom: var(--space-3); }
  `],
})
export class MemoryDetailDeleteDialogComponent {
  readonly openValue = signal<boolean>(false);
  @Input() set open(value: boolean) { this.openValue.set(value); }
  readonly textValue = signal<string>('');
  @Input() set text(value: string) { this.textValue.set(value); }
  readonly savingValue = signal<boolean>(false);
  @Input() set saving(value: boolean) { this.savingValue.set(value); }
  readonly errorValue = signal<boolean>(false);
  @Input() set error(value: boolean) { this.errorValue.set(value); }
  readonly canArchiveValue = signal<boolean>(true);
  @Input() set canArchive(value: boolean) { this.canArchiveValue.set(value); }
  @Output() readonly confirm = new EventEmitter<void>();
  @Output() readonly cancelled = new EventEmitter<void>();
  @Output() readonly archiveInstead = new EventEmitter<void>();
  readonly word = signal('');
  readonly ready = computed(() => isDeleteWord(this.word()));
  readonly short = computed(() => shortText(this.textValue(), 80));

  constructor() {
    // Start empty each time it opens.
    effect(() => { if (this.openValue()) this.word.set(''); });
  }
  submit(event: Event): void { event.preventDefault(); if (this.ready() && !this.savingValue()) this.confirm.emit(); }
  value(event: Event): string { return (event.target as HTMLInputElement).value; }
}
