import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, computed, effect, signal } from '@angular/core';
import { ButtonComponent, DialogComponent } from '@aura/shared/ui';
import { forgetDialogWords } from './memory-saved-bulk';

/** Confirms Forget for the selected memories, with Turn off instead for second thoughts. Focus starts on Cancel. */
@Component({
  selector: 'aura-memory-saved-forget-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="openValue()" [title]="words().title" size="sm" role="alertdialog" (closed)="cancelled.emit()">
      <p class="body">{{ words().body }}</p>
      <div dialogActions>
        <button auraButton type="button" #cancelButton (click)="cancelled.emit()">Cancel</button>
        <button auraButton type="button" (click)="turnOffInstead.emit()">Turn off instead</button>
        <button auraButton type="button" variant="danger" (click)="confirm.emit()">{{ words().confirm }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`.body { margin: 0; overflow-wrap: anywhere; }`],
})
export class MemorySavedForgetDialogComponent {
  readonly openValue = signal(false);
  @Input() set open(value: boolean) { this.openValue.set(value); }
  readonly countValue = signal(0);
  @Input() set count(value: number) { this.countValue.set(value); }
  @Output() readonly confirm = new EventEmitter<void>();
  @Output() readonly turnOffInstead = new EventEmitter<void>();
  @Output() readonly cancelled = new EventEmitter<void>();
  @ViewChild('cancelButton', { read: ElementRef }) private cancelButton?: ElementRef<HTMLButtonElement>;

  readonly words = computed(() => forgetDialogWords(this.countValue()));

  constructor() {
    // The native dialog focuses its first control (Close); the safe choice, Cancel, takes focus instead.
    effect(() => { if (this.openValue()) setTimeout(() => this.cancelButton?.nativeElement.focus(), 0); });
  }
}
