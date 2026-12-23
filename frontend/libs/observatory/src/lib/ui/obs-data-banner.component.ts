import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { formatClockTime, formatRelativeTime } from './obs-format';

/** `stale`: the numbers are old. `disconnected`: live updates stopped. `partial`: some parts failed to refresh. */
export type ObsDataBannerKind = 'stale' | 'disconnected' | 'partial';

export interface ObsDataBannerCopy {
  readonly title: string;
  readonly message: string;
  readonly canReconnect: boolean;
}

/** Wording for the banner (OBS-H-21, boards W2ObsHCantCheck and W2ObsHStatesHealth3). */
export function obsDataBannerCopy(
  kind: ObsDataBannerKind,
  lastGoodAt: string | null,
  failedParts: readonly string[] = [],
  now: number = Date.now(),
): ObsDataBannerCopy {
  const from = lastGoodAt ? `, from ${formatClockTime(lastGoodAt, now)}` : '';
  switch (kind) {
    case 'disconnected':
      return {
        title: `Showing the last known numbers${from}`,
        message: lastGoodAt
          ? `Live updates stopped ${formatRelativeTime(lastGoodAt, now)}, so everything below may be out of date.`
          : 'Live updates stopped, so everything below may be out of date.',
        canReconnect: true,
      };
    case 'partial': {
      const parts = failedParts.filter((part) => part.trim().length > 0);
      return {
        title: "Some numbers couldn't be refreshed",
        message: parts.length
          ? `${parts.join(', ')} ${parts.length === 1 ? 'shows its' : 'show their'} last known numbers${from}. Everything else is up to date.`
          : `Some parts show their last known numbers${from}. Everything else is up to date.`,
        canReconnect: false,
      };
    }
    case 'stale':
    default:
      return {
        title: `Showing the last known numbers${from}`,
        message: "We couldn't get fresh numbers, so everything below may be out of date.",
        canReconnect: false,
      };
  }
}

/**
 * Shared "old data" banner for any page (OBS-H-21). Pages place it above their content and
 * wire the actions: (reconnect) → ObservatoryStore.reconnectLive(), (retry) → reload.
 * `<obs-data-banner kind="disconnected" [lastGoodAt]="at" (reconnect)="…" (retry)="…" />`.
 * Renders nothing when `kind` is null.
 */
@Component({
  selector: 'obs-data-banner',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (copy; as text) {
      <aura-status-message tone="warning" icon="triangle-alert" [title]="text.title">
        <p class="msg">{{ text.message }}</p>
        <div class="acts">
          @if (text.canReconnect) {
            <button auraButton type="button" size="sm" [busy]="reconnecting" [disabled]="reconnecting"
              (click)="reconnect.emit()">{{ reconnecting ? 'Reconnecting…' : 'Reconnect live updates' }}</button>
          }
          <button auraButton type="button" size="sm" [variant]="text.canReconnect ? 'ghost' : 'secondary'"
            [busy]="retrying" [disabled]="retrying" (click)="retry.emit()">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
        </div>
      </aura-status-message>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .msg { margin: 0; }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  `],
})
export class ObsDataBannerComponent {
  @Input() kind: ObsDataBannerKind | null = null;
  /** When the shown numbers were last good (ISO instant). */
  @Input() lastGoodAt: string | null = null;
  /** Plain names of the parts that failed to refresh (partial only), e.g. ['Runs', 'Parts of Aura']. */
  @Input() failedParts: readonly string[] = [];
  @Input() reconnecting = false;
  @Input() retrying = false;
  @Output() readonly reconnect = new EventEmitter<void>();
  @Output() readonly retry = new EventEmitter<void>();

  get copy(): ObsDataBannerCopy | null {
    return this.kind ? obsDataBannerCopy(this.kind, this.lastGoodAt, this.failedParts) : null;
  }
}
