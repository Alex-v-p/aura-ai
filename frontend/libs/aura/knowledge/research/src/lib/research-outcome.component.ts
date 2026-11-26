import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, inject, signal } from '@angular/core';
import type { ActiveResearchDetail } from '@aura/aura-api-client';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ResearchActions } from './research-actions';
import { researchReason, type ResearchReason } from './research-view';

/**
 * Outcome banner for partly done / didn't finish / stopped (RES-10 copy, RES-14). All copy comes
 * from researchReason(); nothing renders for running or finished research. "Try again" is a new
 * research with the same question (there is no retry endpoint).
 */
@Component({
  selector: 'aura-research-outcome',
  standalone: true,
  imports: [StatusMessageComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (reason(); as r) {
      <div class="outcome" [attr.data-reason]="r.kind">
        <aura-status-message [tone]="r.tone" [title]="r.heading" [live]="r.tone === 'danger' ? 'assertive' : 'polite'">
          <p class="message">{{ r.message }}</p>
          @if (r.keepGoing || r.tryAgain || r.startNew) {
            <div class="actions">
              @if (r.keepGoing) { <button auraButton type="button" variant="secondary" size="sm" (click)="keepGoing.emit()">Keep going (once)</button> }
              @if (r.tryAgain) { <button auraButton type="button" variant="primary" size="sm" (click)="tryAgain()">Try again</button> }
              @if (r.startNew) { <button auraButton type="button" variant="ghost" size="sm" (click)="actions.startNew()">Start new research</button> }
            </div>
          }
        </aura-status-message>
        @if (r.kind === 'search_unreachable' || r.kind === 'other') {
          <p class="note">Try again starts a new research with the same question and settings. This one stays in your list until you delete it.</p>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    :host:empty { display: none; }
    .outcome { display: flex; flex-direction: column; gap: var(--space-2); }
    .message { margin: var(--space-1) 0 0; overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class ResearchOutcomeComponent implements OnChanges {
  protected readonly actions = inject(ResearchActions);
  @Input({ required: true }) detail!: ActiveResearchDetail;
  /** "Keep going (once)" was pressed; the drawer opens its Keep going panel. */
  @Output() readonly keepGoing = new EventEmitter<void>();

  protected readonly reason = signal<ResearchReason | null>(null);

  ngOnChanges(): void { this.reason.set(this.detail ? researchReason(this.detail) : null); }

  tryAgain(): void { void this.actions.tryAgain(this.detail); }
}
