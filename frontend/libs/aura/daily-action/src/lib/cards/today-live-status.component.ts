import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { TodayLiveState } from './today-card-models';

/**
 * Live updates strip (TODAY-13), shown once per page above the greeting. The data side should
 * report 'reconnecting' only after 5 seconds without a connection, and show the "Back online"
 * toast (TODAY_TOAST.backOnline) only if the strip was visible.
 */
@Component({
  selector: 'aura-today-live-status',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (state) {
      @case ('reconnecting') {
        <aura-status-message tone="info" icon="loader">Reconnecting… New requests may take a moment to show.</aura-status-message>
      }
      @case ('paused') {
        <aura-status-message tone="warning">
          <span class="line">Live updates are paused. Today won't refresh by itself.
            <button auraButton type="button" size="sm" icon="refresh" (click)="retry.emit()">Retry live updates</button></span>
        </aura-status-message>
      }
      @case ('offline') {
        <aura-status-message tone="warning" icon="circle-alert">You're offline.@if (loadedAtLabel) { Today shows what was loaded at {{ loadedAtLabel }}. }</aura-status-message>
      }
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    :host:empty { display: none; }
    .line { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: space-between; }
  `],
})
export class TodayLiveStatusComponent {
  @Input() state: TodayLiveState = 'connected';
  /** Offline only: e.g. '14:05'. */
  @Input() loadedAtLabel: string | null = null;
  @Output() readonly retry = new EventEmitter<void>();
}
