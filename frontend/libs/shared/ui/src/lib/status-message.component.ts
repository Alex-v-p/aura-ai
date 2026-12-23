import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, signal } from '@angular/core';
import { IconComponent, type AuraIconName } from './icon.component';
import { IconButtonComponent } from './button.component';
import { resolveStateIcon, type StateIconInput } from './state-panel.component';

export type StatusTone = 'info' | 'success' | 'warning' | 'danger';
export type StatusLive = 'polite' | 'assertive' | 'off';

/**
 * Inline banner: tone surface, 20px icon, optional bold title. Projected content is the body
 * text and any action. `live` picks the announcement: polite → role=status, assertive →
 * role=alert, off → no role. When dismissible it hides itself and emits `dismissed`.
 */
@Component({
  selector: 'aura-status-message',
  standalone: true,
  imports: [IconComponent, IconButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static title="…" from becoming a host tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    @if (!hidden()) {
      <div [class]="'status status-' + tone" [attr.role]="role">
        <aura-icon class="status-icon" [name]="resolvedIcon" [size]="20" />
        <div class="status-body">
          @if (title) { <strong class="status-title">{{ title }}</strong> }
          <div class="status-content"><ng-content /></div>
        </div>
        @if (dismissible) {
          <button auraIconButton class="status-dismiss" type="button" icon="x" aria-label="Dismiss" size="sm" (click)="dismiss()"></button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .status { align-items: flex-start; border-radius: var(--r-md); box-sizing: border-box; display: flex; font: var(--text-body); font-size: .875rem; gap: 12px; padding: 14px 16px; }
    .status-icon { margin-top: 1px; }
    .status-body { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .status-title { display: block; font-weight: 650; }
    .status-content:empty { display: none; }
    .status .status-dismiss { color: inherit; margin: -6px -8px -6px 0; }
    .status .status-dismiss:hover { background: color-mix(in srgb, currentColor 12%, transparent); color: inherit; }
    .status-info { background: var(--info-surface); color: var(--info-text); }
    .status-success { background: var(--success-surface); color: var(--success-text); }
    .status-warning { background: var(--warning-surface); color: var(--warning-text); }
    .status-danger { background: var(--danger-surface); color: var(--danger-text); }
    @media (forced-colors: active) { .status { border: 1px solid CanvasText; } }
  `],
})
export class StatusMessageComponent {
  @Input() tone: StatusTone = 'info';
  /** Lucide icon name; other strings (legacy glyphs) fall back to the tone's icon. */
  @Input() icon: StateIconInput = '';
  @Input() title = '';
  @Input({ transform: booleanAttribute }) dismissible = false;
  @Input() live: StatusLive = 'polite';
  @Output() readonly dismissed = new EventEmitter<void>();

  readonly hidden = signal(false);

  get resolvedIcon(): AuraIconName { return resolveStateIcon(this.icon, this.tone); }
  get role(): 'status' | 'alert' | null { return this.live === 'off' ? null : (this.live === 'assertive' ? 'alert' : 'status'); }

  dismiss(): void {
    this.hidden.set(true);
    this.dismissed.emit();
  }
}
