import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, computed, inject, signal } from '@angular/core';
import { AuraToastService, ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';
import { CalendarStore } from './calendar-store';
import { calendarErrorCopy } from './calendar-connection-view';

/**
 * CONN-07: "Disconnect Google Calendar?" confirmation. Owns the disconnect call so the card menu
 * (/integrations) and the calendar page share one flow: Disconnecting… (locked, Escape ignored),
 * an inline error with Try again, a "Calendar disconnected." toast on success. When Google can't
 * confirm yet (status revocation_uncertain) the dialog closes and the page shows CONN-08.
 */
@Component({
  selector: 'aura-calendar-disconnect-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" title="Disconnect Google Calendar?" size="sm" role="alertdialog" [dismissible]="!busy()" (closed)="cancel()">
      <div class="disconnect-body">
        <p>Aura will stop reading your calendar. This is what changes:</p>
        <ul>
          <li>Today's schedule will be empty.</li>
          <li>Briefings that use your calendar will skip it.</li>
          <li>Your calendar choices and the events Aura saved for this session are cleared.</li>
        </ul>
        <p class="aura-muted">Nothing changes in Google Calendar. You can connect again any time.</p>
        @if (errorCopy(); as copy) {
          <aura-status-message class="recovery" tone="danger" live="assertive" [title]="copy.title">{{ copy.message }}</aura-status-message>
        }
        @if (busy()) { <p class="sr-only" role="status">Disconnecting…</p> }
      </div>
      <div dialogActions>
        <button id="cancel-disconnect" auraButton type="button" (click)="cancel()" [disabled]="busy()">Cancel</button>
        <button id="confirm-disconnect" auraButton variant="danger" type="button" (click)="confirm()" [busy]="busy()" [disabled]="busy()">{{ busy() ? 'Disconnecting…' : (failed() ? 'Try again' : 'Disconnect') }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .disconnect-body { display: flex; flex-direction: column; gap: 12px; }
    .disconnect-body p { margin: 0; }
    ul { display: flex; flex-direction: column; gap: 4px; margin: 0; padding-left: 20px; }
  `],
})
export class CalendarDisconnectDialogComponent {
  private readonly store = inject(CalendarStore);
  private readonly toast = inject(AuraToastService);

  @Input({ transform: booleanAttribute }) open = false;
  /** Cancel, Escape or the close button (never while disconnecting). */
  @Output() readonly closed = new EventEmitter<void>();
  /** Fired after a finished disconnect; the value is the connection status that came back. */
  @Output() readonly disconnected = new EventEmitter<string>();

  readonly busy = signal(false);
  readonly failed = signal(false);
  readonly errorCopy = computed(() => {
    const error = this.store.error();
    return this.failed() && error ? calendarErrorCopy('disconnect', error) : null;
  });

  cancel(): void {
    if (this.busy()) return;
    this.failed.set(false);
    this.closed.emit();
  }

  async confirm(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.failed.set(false);
    const ok = await this.store.disconnect();
    this.busy.set(false);
    if (!ok) { this.failed.set(true); return; }
    const status = this.store.connection()?.status ?? 'disconnected';
    if (status !== 'revocation_uncertain') this.toast.show({ message: 'Calendar disconnected.', tone: 'success' });
    this.disconnected.emit(status);
  }
}
