import { ChangeDetectionStrategy, Component, computed, EventEmitter, Input, Output, signal } from '@angular/core';
import type { MemoryLifecycleStatus } from '@aura/aura-api-client';
import { ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';
import { statusDialogCopy, type MemoryStatusTarget } from './memory-detail-words';

/** MEM-12 / MEM-13: short confirm for Turn off, Turn back on (Bring back) and Archive. */
@Component({
  selector: 'aura-memory-detail-status-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="openValue()" [title]="copy().title" size="sm" [dismissible]="!savingValue()" (closed)="cancelled.emit()">
      @if (errorValue()) {
        <aura-status-message tone="danger" [title]="copy().errorTitle" live="assertive">{{ copy().errorBody }}</aura-status-message>
      }
      <p class="body">{{ copy().body }}</p>
      @if (targetValue() !== 'archived') { <p class="meta">Used by: {{ usedBy() }}</p> }
      <div dialogActions>
        <button auraButton type="button" [disabled]="savingValue()" (click)="cancelled.emit()">Cancel</button>
        <button auraButton variant="primary" type="button" [busy]="savingValue()" [disabled]="savingValue()" (click)="confirm.emit()">{{ savingValue() ? copy().busy : errorValue() ? 'Try again' : copy().confirm }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .body { margin: 0; overflow-wrap: anywhere; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; }
    aura-status-message { margin-bottom: var(--space-3); }
  `],
})
export class MemoryDetailStatusDialogComponent {
  readonly openValue = signal<boolean>(false);
  @Input() set open(value: boolean) { this.openValue.set(value); }
  readonly targetValue = signal<MemoryStatusTarget>('disabled');
  @Input() set target(value: MemoryStatusTarget) { this.targetValue.set(value); }
  readonly fromValue = signal<MemoryLifecycleStatus>('active');
  @Input() set from(value: MemoryLifecycleStatus) { this.fromValue.set(value); }
  readonly textValue = signal<string>('');
  @Input() set text(value: string) { this.textValue.set(value); }
  readonly scopeLabelValue = signal<string>('');
  @Input() set scopeLabel(value: string) { this.scopeLabelValue.set(value); }
  readonly savingValue = signal<boolean>(false);
  @Input() set saving(value: boolean) { this.savingValue.set(value); }
  readonly errorValue = signal<boolean>(false);
  @Input() set error(value: boolean) { this.errorValue.set(value); }
  @Output() readonly confirm = new EventEmitter<void>();
  @Output() readonly cancelled = new EventEmitter<void>();
  readonly copy = computed(() => statusDialogCopy(this.targetValue(), this.textValue(), this.fromValue()));
  readonly usedBy = computed(() => { const label = this.scopeLabelValue(); return label ? label.charAt(0).toLowerCase() + label.slice(1) : ''; });
}
