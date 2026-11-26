import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute } from '@angular/core';
import type { AuraIconName } from './icon.component';
import { ButtonComponent } from './button.component';
import { StatePanelComponent } from './state-panel.component';

export const FILTERED_EMPTY_TITLE = 'Nothing matches these filters';
export const FILTERED_EMPTY_MESSAGE = 'Try fewer filters, or clear them to see everything.';

/**
 * Empty list or page: says what belongs here and how to start. Project the one primary
 * action. With `filtered`, it explains the filters hide everything and offers "Clear filters".
 * Never uses an error tone.
 */
@Component({
  selector: 'aura-empty-state',
  standalone: true,
  imports: [StatePanelComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static title="…" from becoming a host tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <aura-state-panel layout="centered" tone="info" [icon]="filtered && icon === 'inbox' ? 'filter' : icon"
      [title]="resolvedTitle" [message]="resolvedMessage" [headingLevel]="headingLevel">
      <ng-content />
      @if (filtered) {
        <button auraButton type="button" variant="secondary" icon="x" (click)="clearFilters.emit()">Clear filters</button>
      }
    </aura-state-panel>
  `,
  styles: [':host { display: block; min-width: 0; }'],
})
export class EmptyStateComponent {
  @Input() icon: AuraIconName = 'inbox';
  @Input() title = '';
  @Input() message = '';
  @Input({ transform: booleanAttribute }) filtered = false;
  @Input() headingLevel: 2 | 3 = 2;
  @Output() readonly clearFilters = new EventEmitter<void>();

  get resolvedTitle(): string { return this.title || (this.filtered ? FILTERED_EMPTY_TITLE : ''); }
  get resolvedMessage(): string {
    if (this.message) return this.message;
    return this.filtered && !this.title ? FILTERED_EMPTY_MESSAGE : '';
  }
}
