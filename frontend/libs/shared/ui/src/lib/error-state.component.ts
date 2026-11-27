import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute } from '@angular/core';
import { ButtonComponent } from './button.component';
import { StatePanelComponent } from './state-panel.component';

/**
 * Error kept next to the thing that failed: what happened, what's safe, what to do.
 * `details` is a sanitized support reference (never a stack trace) behind "Details".
 * `compact` is the small inline banner. Projected content adds extra actions after "Try again".
 */
@Component({
  selector: 'aura-error-state',
  standalone: true,
  imports: [StatePanelComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static title="…" from becoming a host tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <aura-state-panel tone="danger" mode="alert" icon="circle-alert" [title]="title" [message]="message"
      [details]="details" [compact]="compact" [headingLevel]="headingLevel">
      @if (retryable) {
        <button auraButton type="button" variant="secondary" size="sm" icon="refresh" (click)="retry.emit()">{{ retryLabel }}</button>
      }
      <ng-content />
    </aura-state-panel>
  `,
  styles: [':host { display: block; min-width: 0; }'],
})
export class ErrorStateComponent {
  @Input() title = 'Something went wrong';
  @Input() message = '';
  @Input() details = '';
  @Input() retryLabel = 'Try again';
  @Input({ transform: booleanAttribute }) retryable = true;
  @Input({ transform: booleanAttribute }) compact = false;
  @Input() headingLevel: 2 | 3 = 2;
  @Output() readonly retry = new EventEmitter<void>();
}
