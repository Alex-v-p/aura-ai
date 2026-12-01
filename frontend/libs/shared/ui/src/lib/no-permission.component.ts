import { ChangeDetectionStrategy, Component, Input, booleanAttribute } from '@angular/core';
import { StatePanelComponent } from './state-panel.component';

export const NO_PERMISSION_MESSAGE = 'Only the owner of this Aura can do this.';
export const NEEDS_APPROVAL_MESSAGE = 'Aura will ask the owner before doing this.';

/**
 * Names the action the person can't take, never the policy. No retry button. With
 * `needsApproval` it says the owner will be asked instead. Project a way back, if any.
 */
@Component({
  selector: 'aura-no-permission',
  standalone: true,
  imports: [StatePanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.is-compact]': 'compact' },
  template: `
    <aura-state-panel icon="lock" tone="neutral" border="solid" [layout]="compact ? 'inline' : 'centered'"
      [compact]="compact" [title]="title" [message]="resolvedMessage" [headingLevel]="headingLevel">
      @if (needsApproval) { <span stateBadge class="pill">Needs approval</span> }
      <ng-content />
    </aura-state-panel>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .pill { align-items: center; align-self: center; background: var(--warning-surface); border-radius: 999px; color: var(--warning-text); display: inline-flex; font: var(--text-nav-section); gap: 6px; height: 24px; margin-bottom: 8px; padding: 0 10px; white-space: nowrap; }
    .pill::before { background: currentColor; border-radius: 999px; content: ''; height: 6px; width: 6px; }
    :host(.is-compact) .pill { align-self: flex-start; margin-bottom: 6px; }
  `],
})
export class NoPermissionComponent {
  /** What the person tried to do, e.g. "connect a calendar". */
  @Input({ required: true }) action!: string;
  @Input() message = NO_PERMISSION_MESSAGE;
  @Input({ transform: booleanAttribute }) needsApproval = false;
  @Input({ transform: booleanAttribute }) compact = false;
  @Input() headingLevel: 2 | 3 = 2;

  get title(): string { return `You can't ${this.action ?? ''}`.trim(); }
  get resolvedMessage(): string { return this.needsApproval ? NEEDS_APPROVAL_MESSAGE : this.message; }
}
