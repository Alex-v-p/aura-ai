import { ChangeDetectionStrategy, Component, Input, booleanAttribute, signal } from '@angular/core';
import { AURA_ICONS, IconComponent, type AuraIconName } from './icon.component';
import { ButtonComponent } from './button.component';

export type StatePanelTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type StatePanelMode = 'static' | 'status' | 'alert';
export type StatePanelLayout = 'inline' | 'centered';

/** Accepts a Lucide name from AURA_ICONS; any other string (old text glyphs like "!") is ignored. */
export type StateIconInput = AuraIconName | (string & {}) | null | undefined;

export const TONE_ICONS: Record<StatePanelTone, AuraIconName> = {
  neutral: 'info',
  info: 'info',
  success: 'circle-check',
  warning: 'triangle-alert',
  danger: 'circle-alert',
};

export function isAuraIconName(value: unknown): value is AuraIconName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AURA_ICONS, value);
}

/** The icon to draw: the given Lucide name, else the tone's default. */
export function resolveStateIcon(icon: StateIconInput, tone: StatePanelTone): AuraIconName {
  return isAuraIconName(icon) ? icon : TONE_ICONS[tone];
}

/**
 * A support reference safe to show: control characters removed, whitespace collapsed,
 * capped at 240 characters. Callers must still pass a reference code, never a stack trace.
 */
export function sanitizeReference(value: string | null | undefined): string {
  const printable = Array.from(value ?? '', (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  }).join('');
  const text = printable.replace(/\s+/g, ' ').trim();
  return text.length > 240 ? `${text.slice(0, 239)}…` : text;
}

/** Deterministic per-instance ids (stable across SSR and hydration, unlike Math.random). */
let nextStatePanelId = 0;

/**
 * Product-neutral empty, error, permission and recovery presentation.
 * `inline` is the banner look (tone surface, 20px icon); `centered` is the empty-state card
 * (dashed border, 48px icon tile). Projected content becomes the actions row; an element with
 * the `stateBadge` attribute is placed above the title.
 */
@Component({
  selector: 'aura-state-panel',
  standalone: true,
  imports: [IconComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static title="…" from becoming a host tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <section
      [class]="'state-panel tone-' + tone + ' layout-' + layout + ' border-' + border + (compact ? ' is-compact' : '')"
      [attr.role]="mode === 'static' ? null : mode"
      [attr.aria-live]="mode === 'static' ? null : (mode === 'alert' ? 'assertive' : 'polite')"
      [attr.aria-atomic]="mode === 'static' ? null : 'true'"
      [attr.aria-labelledby]="title ? headingId : null">
      <div class="state-icon">
        <aura-icon [name]="resolvedIcon" [size]="layout === 'centered' ? 24 : (compact ? 16 : 20)" />
      </div>
      <div class="state-copy">
        <ng-content select="[stateBadge]" />
        @if (title) {
          @if (headingLevel === 3) { <h3 class="state-title" [id]="headingId">{{ title }}</h3> }
          @else { <h2 class="state-title" [id]="headingId">{{ title }}</h2> }
        }
        @if (message) { <p class="state-message">{{ message }}</p> }
        <div class="state-actions"><ng-content /></div>
        @if (reference) {
          <details class="state-details">
            <summary>Details</summary>
            <div class="details-body">
              <p class="details-label">Share this reference if you contact support.</p>
              <div class="details-row">
                <code class="details-ref">{{ reference }}</code>
                <button auraButton type="button" variant="ghost" size="sm" icon="copy" (click)="copy()">Copy</button>
              </div>
              <span class="details-live" role="status">{{ copyStatus() }}</span>
            </div>
          </details>
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .state-panel { align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-sizing: border-box; color: var(--text); display: flex; gap: 12px; padding: 14px 16px; }
    .state-icon { color: var(--text-muted); display: flex; flex: 0 0 auto; margin-top: 1px; }
    .state-copy { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
    .state-title { color: inherit; font: var(--text-label); font-size: .9375rem; margin: 0; }
    .state-message { color: var(--text-muted); font: var(--text-body); font-size: .875rem; margin: 2px 0 0; }
    .state-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .state-actions:empty { display: none; }

    .tone-info, .tone-success, .tone-warning, .tone-danger { border-color: transparent; }
    .tone-info { background: var(--info-surface); color: var(--info-text); }
    .tone-success { background: var(--success-surface); color: var(--success-text); }
    .tone-warning { background: var(--warning-surface); color: var(--warning-text); }
    .tone-danger { background: var(--danger-surface); color: var(--danger-text); }
    .tone-info .state-icon, .tone-success .state-icon, .tone-warning .state-icon, .tone-danger .state-icon,
    .tone-info .state-message, .tone-success .state-message, .tone-warning .state-message, .tone-danger .state-message { color: inherit; }

    .is-compact { gap: 8px; padding: 10px 12px; }
    .is-compact .state-title { font: var(--text-label); }
    .is-compact .state-message { font: var(--text-meta); }
    .is-compact .state-actions { margin-top: 8px; }

    .layout-centered { align-items: center; background: var(--surface); border: 1px dashed var(--border); color: var(--text); flex-direction: column; gap: 10px; padding: 40px 24px; text-align: center; }
    .layout-centered.border-solid { border-style: solid; }
    .layout-centered .state-copy { align-items: center; }
    .layout-centered .state-icon { align-items: center; background: var(--surface-sunken); border-radius: 14px; color: var(--text-muted); height: 48px; justify-content: center; margin: 0; width: 48px; }
    .layout-centered.tone-info .state-icon { background: var(--accent-subtle); color: var(--accent-text); }
    .layout-centered.tone-success .state-icon { background: var(--success-surface); color: var(--success-text); }
    .layout-centered.tone-warning .state-icon { background: var(--warning-surface); color: var(--warning-text); }
    .layout-centered.tone-danger .state-icon { background: var(--danger-surface); color: var(--danger-text); }
    .layout-centered .state-title { font: var(--text-card-title); }
    .layout-centered .state-message { color: var(--text-muted); font-size: .875rem; margin-top: 6px; max-width: 42ch; }
    .layout-centered .state-actions { justify-content: center; margin-top: 14px; }

    .state-details { margin-top: 10px; }
    .state-details summary { border-radius: var(--r-sm); cursor: pointer; display: inline-flex; font: var(--text-label); font-size: .8125rem; align-items: center; min-height: 24px; padding: 0 4px; margin-left: -4px; text-decoration: underline; }
    .state-details summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .details-body { margin-top: 6px; }
    .details-label { font: var(--text-meta); margin: 0 0 4px; }
    .details-row { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .layout-centered .details-row { justify-content: center; }
    .details-ref { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-sm); color: var(--text); font-family: var(--font-mono); font-size: .8125rem; overflow-wrap: anywhere; padding: 4px 8px; }
    .details-live { font: var(--text-meta); min-height: 1em; }
    @media (pointer: coarse) { .state-details summary { min-height: 44px; } }
    @media (forced-colors: active) { .state-panel { border: 1px solid CanvasText; } }
  `],
})
export class StatePanelComponent {
  @Input() title = '';
  @Input() message = '';
  /** Lucide icon name; other strings (legacy glyphs) fall back to the tone's icon. */
  @Input() icon: StateIconInput = '';
  @Input() tone: StatePanelTone = 'neutral';
  @Input() mode: StatePanelMode = 'static';
  @Input() layout: StatePanelLayout = 'inline';
  /** Centered layout only: dashed (empty) or solid (permission, unavailable). */
  @Input() border: 'dashed' | 'solid' = 'dashed';
  @Input({ transform: booleanAttribute }) compact = false;
  @Input() headingLevel: 2 | 3 = 2;
  /** Sanitized support reference shown under a "Details" disclosure. Never a stack trace. */
  @Input() details = '';
  @Input() headingId = `state-panel-${nextStatePanelId++}`;

  readonly copyStatus = signal('');

  get resolvedIcon(): AuraIconName { return resolveStateIcon(this.icon, this.tone); }
  get reference(): string { return sanitizeReference(this.details); }

  async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.reference);
      this.copyStatus.set('Copied');
    } catch {
      this.copyStatus.set("Couldn't copy. Select the text and copy it instead.");
    }
  }
}
