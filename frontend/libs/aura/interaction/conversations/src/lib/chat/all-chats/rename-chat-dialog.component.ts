import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent } from '@aura/shared/ui';
import { CHAT_TITLE_COUNTER_FROM, CHAT_TITLE_MAX } from './chat-list-groups';

/**
 * "Rename chat" dialog. The parent owns `open`, `saving` and `error`; the typed name is kept when
 * saving fails. Enter saves, Escape cancels.
 */
@Component({
  selector: 'aura-rename-chat-dialog',
  standalone: true,
  imports: [DialogComponent, FieldComponent, AuraInputDirective, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" title="Rename chat" size="sm" [dismissible]="!saving" (closed)="cancel()">
      <form id="rename-chat-form" class="form" (submit)="submit($event)" novalidate>
        <aura-field label="Chat name" for="rename-chat-title" [help]="counterText()" [error]="error || localError()">
          <input auraInput id="rename-chat-title" type="text" autocomplete="off" [attr.maxlength]="max"
            [value]="value()" [attr.aria-busy]="saving ? 'true' : null" (input)="onInput($event)" />
        </aura-field>
      </form>
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="saving" (click)="cancel()">Cancel</button>
        <button auraButton type="submit" form="rename-chat-form" variant="primary" [busy]="saving">{{ saving ? 'Saving…' : 'Save' }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [':host { display: contents; } .form { margin: 0; }'],
})
export class RenameChatDialogComponent implements OnChanges {
  @Input({ transform: booleanAttribute }) open = false;
  /** The chat's current name; copied into the field each time the dialog opens. */
  @Input() title = '';
  @Input({ transform: booleanAttribute }) saving = false;
  @Input() error: string | null = null;
  @Output() readonly save = new EventEmitter<string>();
  @Output() readonly closed = new EventEmitter<void>();

  readonly max = CHAT_TITLE_MAX;
  readonly value = signal('');
  readonly localError = signal<string | null>(null);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open) { this.value.set(this.title); this.localError.set(null); }
  }

  counterText(): string | null {
    const length = this.value().length;
    return length >= CHAT_TITLE_COUNTER_FROM ? `${length} / ${CHAT_TITLE_MAX}` : null;
  }

  onInput(event: Event): void {
    this.value.set((event.target as HTMLInputElement).value);
    if (this.localError()) this.localError.set(null);
  }

  submit(event: Event): void {
    event.preventDefault();
    if (this.saving) return;
    const title = this.value().trim();
    if (!title) { this.localError.set('Give the chat a name.'); return; }
    this.save.emit(title.slice(0, CHAT_TITLE_MAX));
  }

  cancel(): void { if (!this.saving) this.closed.emit(); }
}
