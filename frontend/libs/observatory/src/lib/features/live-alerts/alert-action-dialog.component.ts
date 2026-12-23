import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import type { AlertAcknowledgementReason } from '@aura/observatory-api-client';
import { ButtonComponent, DialogComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ACK_REASONS, ackReasonLabel, type AlertRow } from './live-alerts.view-model';

export interface AlertAction {
  readonly kind: 'acknowledge' | 'pause';
  readonly row: AlertRow;
  /** The reason picked last time for this alert (kept after Cancel or an error). */
  readonly reason?: AlertAcknowledgementReason;
}

export interface AlertActionDone {
  readonly kind: AlertAction['kind'];
  readonly row: AlertRow;
  readonly reason: AlertAcknowledgementReason;
}

/**
 * Confirm dialogs 1 and 2 of OBS-M-17: acknowledge with a reason picker, and pause (suppress).
 * Busy locks both buttons and the dialog; an error stays inside it with the choice kept.
 */
@Component({
  selector: 'obs-alert-action-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog
      size="sm"
      [open]="!!current()"
      [title]="title()"
      [description]="description()"
      [dismissible]="!busy()"
      (closed)="cancel()"
    >
      @if (current()?.kind === 'acknowledge') {
        <fieldset class="reasons" [disabled]="busy()">
          <legend>Why?</legend>
          @for (option of reasons; track option.value) {
            <label class="reason" [class.on]="reason() === option.value">
              <input
                type="radio"
                name="obs-ack-reason"
                [value]="option.value"
                [checked]="reason() === option.value"
                (change)="reason.set(option.value)"
              />
              <span>
                <span class="reason-label">{{ option.label }}</span>
                <span class="reason-hint">{{ option.hint }}</span>
              </span>
            </label>
          }
        </fieldset>
        <p class="note">The alert stays in the list and still recovers by itself.</p>
      } @else if (current()?.kind === 'pause') {
        <p class="note">
          Aura keeps recording it, so the numbers stay complete. Clear the pause any time in
          More › Alerts and dashboards › Quiet periods.
        </p>
      }
      @if (error(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busy()" (click)="cancel()">Cancel</button>
        <button auraButton type="button" variant="primary" [busy]="busy()" [disabled]="busy()" (click)="confirm()">
          {{ confirmLabel() }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .reasons { border: 0; display: grid; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    legend { font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .reason {
      align-items: flex-start; border: 1px solid var(--border); border-radius: var(--r-sm); cursor: pointer;
      display: flex; gap: var(--space-3); min-height: 44px; padding: var(--space-2) var(--space-3);
    }
    .reason.on { background: var(--accent-subtle); border-color: var(--accent); }
    .reason input { accent-color: var(--accent); height: 18px; margin: 3px 0 0; width: 18px; }
    .reason:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }
    .reason-label { display: block; font: var(--text-label); }
    .reason-hint { color: var(--text-muted); display: block; font: var(--text-meta); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; }
    .error { background: var(--danger-surface); border-radius: var(--r-sm); color: var(--danger-text); font: var(--text-meta); margin: var(--space-3) 0 0; padding: var(--space-2) var(--space-3); }
    @media (forced-colors: active) { .reason.on { border: 2px solid Highlight; } }
  `],
})
export class ObsAlertActionDialogComponent {
  private readonly store = inject(OperationsWorkspaceStore);

  // Decorator inputs/outputs (not input()/output()): the vitest JIT setup only sees decorator metadata.
  readonly current = signal<AlertAction | null>(null);
  @Input() set action(value: AlertAction | null) { this.current.set(value); }
  /** Emits the reason picked so far (acknowledge) so the page can keep it. */
  @Output() readonly closed = new EventEmitter<AlertAcknowledgementReason | null>();
  @Output() readonly done = new EventEmitter<AlertActionDone>();

  readonly reasons = ACK_REASONS;
  readonly reason = signal<AlertAcknowledgementReason>('investigating');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly title = computed(() => {
    const action = this.current();
    if (!action) return '';
    return action.kind === 'acknowledge' ? `Acknowledge "${action.row.name}"?` : `Pause "${action.row.name}"?`;
  });
  readonly description = computed(() => {
    const action = this.current();
    if (!action) return null;
    return action.kind === 'acknowledge'
      ? "This tells Aura you've seen it. It doesn't fix anything."
      : "You won't be warned when this alert fires again, until you clear the pause.";
  });
  readonly confirmLabel = computed(() => {
    const acknowledge = this.current()?.kind === 'acknowledge';
    if (this.busy()) return acknowledge ? 'Acknowledging…' : 'Pausing…';
    if (this.error()) return 'Try again';
    return acknowledge ? 'Acknowledge' : 'Pause alert';
  });

  constructor() {
    effect(() => {
      const action = this.current();
      untracked(() => {
        this.error.set(null);
        this.busy.set(false);
        if (action) this.reason.set(action.reason ?? 'investigating');
      });
    });
  }

  cancel(): void {
    if (this.busy()) return;
    this.closed.emit(this.current()?.kind === 'acknowledge' ? this.reason() : null);
  }

  async confirm(): Promise<void> {
    const action = this.current();
    if (!action || this.busy()) return;
    const reason = this.reason();
    // The store ignores a command while another one is saving; say so instead of a false success.
    if (this.store.busyAction()) {
      this.error.set('Another change is still saving. Try again in a moment.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      if (action.kind === 'acknowledge') await this.store.acknowledge(action.row.instance, reason);
      else await this.store.suppress(action.row.instance);
      this.busy.set(false);
      this.done.emit({ kind: action.kind, row: action.row, reason });
    } catch {
      this.busy.set(false);
      this.error.set(action.kind === 'acknowledge'
        ? `Couldn't acknowledge. Your reason "${ackReasonLabel(reason)}" is kept. Try again.`
        : "Couldn't pause the alert. Nothing was changed. Try again.");
    }
  }
}
