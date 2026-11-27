import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';

/**
 * Confirm dialog for More › Alerts and dashboards actions (OBS-M-17: clear pause, delete note).
 * The parent owns `open`, `busy` and `error`. While busy the buttons lock and the dialog can't be
 * closed; an error stays inside the dialog. Body text goes in as content.
 */
@Component({
  selector: 'obs-alerts-confirm-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="openState()" [title]="titleState()" size="sm" role="alertdialog" [dismissible]="!busyState()" (closed)="cancelled.emit()">
      <div class="body">
        <ng-content />
        @if (errorState(); as message) {
          <aura-status-message tone="danger" [title]="errorTitleState()" live="assertive">{{ message }}</aura-status-message>
        }
        <p class="sr-only" role="status" aria-live="polite">{{ busyState() ? 'Working…' : '' }}</p>
      </div>
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busyState()" (click)="cancelled.emit()">Cancel</button>
        <button auraButton type="button" [variant]="toneState()" [busy]="busyState()" [disabled]="busyState()" (click)="confirmed.emit()">
          {{ busyState() ? busyLabelState() : confirmLabelState() }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .body { display: flex; flex-direction: column; gap: var(--space-3); }
    .body ::ng-deep p { margin: 0; }
  `],
})
export class ObsAlertsConfirmDialogComponent {
  // Decorator inputs/outputs (not input()/output()): the vitest JIT setup only sees decorator metadata.
  readonly openState = signal(false);
  readonly titleState = signal('');
  readonly confirmLabelState = signal('');
  readonly busyLabelState = signal('Working…');
  readonly toneState = signal<'primary' | 'danger'>('primary');
  readonly busyState = signal(false);
  readonly errorState = signal<string | null>(null);
  readonly errorTitleState = signal('That didn\'t work');
  @Input() set open(value: boolean) { this.openState.set(value); }
  @Input({ required: true }) set title(value: string) { this.titleState.set(value); }
  @Input({ required: true }) set confirmLabel(value: string) { this.confirmLabelState.set(value); }
  @Input() set busyLabel(value: string) { this.busyLabelState.set(value); }
  @Input() set tone(value: 'primary' | 'danger') { this.toneState.set(value); }
  @Input() set busy(value: boolean) { this.busyState.set(value); }
  @Input() set error(value: string | null) { this.errorState.set(value); }
  @Input() set errorTitle(value: string) { this.errorTitleState.set(value); }
  @Output() readonly confirmed = new EventEmitter<void>();
  @Output() readonly cancelled = new EventEmitter<void>();
}
