import { ChangeDetectionStrategy, Component, Input, booleanAttribute, numberAttribute } from '@angular/core';

export type AuraPillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

/** Status label: `<aura-pill tone="success">Active</aura-pill>`. The text carries the meaning, not the color. */
@Component({
  selector: 'aura-pill',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': '"tone-" + tone', '[class.dot]': 'dot' },
  template: '<ng-content />',
  styles: [`
    :host { align-items: center; border-radius: 999px; box-sizing: border-box; display: inline-flex; flex: 0 0 auto; font: var(--text-nav-section); gap: 6px; height: 24px; max-width: 100%; overflow: hidden; padding: 0 10px; text-overflow: ellipsis; vertical-align: middle; white-space: nowrap; }
    :host(.dot)::before { background: currentColor; border-radius: 999px; content: ''; flex: 0 0 6px; height: 6px; width: 6px; }
    :host(.tone-neutral) { background: var(--surface-sunken); color: var(--text-muted); }
    :host(.tone-info) { background: var(--info-surface); color: var(--info-text); }
    :host(.tone-success) { background: var(--success-surface); color: var(--success-text); }
    :host(.tone-warning) { background: var(--warning-surface); color: var(--warning-text); }
    :host(.tone-danger) { background: var(--danger-surface); color: var(--danger-text); }
    :host(.tone-accent) { background: var(--accent-subtle); color: var(--accent-text); }
    @media (forced-colors: active) { :host { border: 1px solid CanvasText; } }
  `],
})
export class PillComponent {
  @Input() tone: AuraPillTone = 'neutral';
  @Input({ transform: booleanAttribute }) dot = true;
}

/**
 * Count or "NEW" marker: `<aura-badge [count]="3" />`, `<aura-badge kind="new" />`.
 * Decorative (aria-hidden) unless `label` is given, which is read instead (e.g. "3 unread").
 */
@Component({
  selector: 'aura-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': '"kind-" + kind', '[attr.aria-hidden]': 'label ? null : "true"' },
  template: `<span [attr.aria-hidden]="label ? 'true' : null">{{ text }}</span>@if (label) { <span class="sr-only">{{ label }}</span> }`,
  styles: [`
    :host { align-items: center; border-radius: 999px; box-sizing: border-box; display: inline-flex; flex: 0 0 auto; font-variant-numeric: tabular-nums; justify-content: center; vertical-align: middle; white-space: nowrap; }
    :host(.kind-count) { background: var(--accent); color: var(--on-accent); font: 700 .75rem/1 var(--font-sans); height: 20px; min-width: 20px; padding: 0 6px; }
    :host(.kind-new) { background: var(--info-surface); color: var(--info-text); font: 700 .6875rem/1 var(--font-sans); height: 20px; letter-spacing: .03em; padding: 0 7px; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (forced-colors: active) { :host { border: 1px solid CanvasText; } }
  `],
})
export class BadgeComponent {
  @Input({ transform: numberAttribute }) count = 0;
  @Input({ transform: numberAttribute }) max = 99;
  @Input() kind: 'count' | 'new' = 'count';
  /** Screen-reader text; without it the badge is hidden from assistive tech. */
  @Input() label?: string | null;

  get text(): string {
    if (this.kind === 'new') return 'NEW';
    return this.count > this.max ? `${this.max}+` : String(this.count);
  }
}
