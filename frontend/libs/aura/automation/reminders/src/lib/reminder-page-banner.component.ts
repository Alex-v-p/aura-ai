import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Output, computed, inject, signal } from '@angular/core';
import { ButtonComponent, NoPermissionComponent, StatusMessageComponent } from '@aura/shared/ui';
import { signInAgain } from './reminder-hub';
import { ReminderStore } from './reminder-store';

export type ReminderBannerKind = 'signed-out' | 'no-permission' | 'unavailable' | 'notice' | null;

/** Which page banner (REM-18) applies to the store state. */
export function bannerKind(errorStatus: number | null, notice: string | null, online: boolean): ReminderBannerKind {
  if (errorStatus === 401) return 'signed-out';
  if (errorStatus === 403) return 'no-permission';
  if (!notice) return null;
  // Offline and 503 read the same (test plan step 88): the reminders are safe, try again.
  if (!online || errorStatus === 0 || errorStatus === null || errorStatus >= 500) return 'unavailable';
  return 'notice';
}

/** The one banner slot under the Reminders page header: session ended, no access, offline, unavailable. */
@Component({
  selector: 'aura-reminder-page-banner',
  standalone: true,
  imports: [ButtonComponent, NoPermissionComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (kind()) {
      @case ('signed-out') {
        <aura-status-message tone="warning" title="Your session ended" live="assertive">
          Sign in again to see your reminders. Nothing was changed.
          <div class="actions"><button auraButton size="sm" variant="primary" type="button" (click)="signIn()">Sign in again</button></div>
        </aura-status-message>
      }
      @case ('no-permission') {
        <aura-no-permission compact action="see these reminders" message="Ask the owner of this Aura to give you access." />
      }
      @case ('unavailable') {
        <aura-status-message tone="danger" title="Reminders are temporarily unavailable" live="assertive">
          Your reminders are safe. Aura will still remind you on time.
          <div class="actions"><button auraButton size="sm" type="button" (click)="retry.emit()">Try again</button><button auraButton size="sm" variant="ghost" type="button" (click)="store.clearNotice()">Dismiss</button></div>
          @if (hasRows()) { <p class="kept">Showing what was loaded before the problem.</p> }
        </aura-status-message>
      }
      @case ('notice') {
        <aura-status-message tone="warning" [title]="store.notice() ?? ''" live="polite">
          <div class="actions"><button auraButton size="sm" type="button" (click)="retry.emit()">Refresh</button><button auraButton size="sm" variant="ghost" type="button" (click)="store.clearNotice()">Dismiss</button></div>
        </aura-status-message>
      }
    }
  `,
  styles: [`:host { display: block; } :host:empty { display: none; } .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); } .kept { color: inherit; font: var(--text-meta); margin: var(--space-2) 0 0; }`],
})
export class ReminderPageBannerComponent {
  readonly store = inject(ReminderStore);
  /** Try again / Refresh: the host reloads the list. */
  @Output() readonly retry = new EventEmitter<void>();
  private readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  readonly hasRows = computed(() => this.store.upcoming().items.length + this.store.history().items.length + this.store.series().items.length > 0);
  readonly kind = computed(() => bannerKind(this.store.errorStatus(), this.store.notice(), this.online()));

  constructor() {
    if (typeof window === 'undefined') return;
    const update = (): void => this.online.set(navigator.onLine !== false);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    inject(DestroyRef).onDestroy(() => { window.removeEventListener('online', update); window.removeEventListener('offline', update); });
  }

  signIn(): void { signInAgain(); }
}
