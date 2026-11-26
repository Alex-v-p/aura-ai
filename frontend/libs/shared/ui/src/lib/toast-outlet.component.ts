import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { IconComponent } from './icon.component';
import { AuraToastService, type AuraToast } from './toast.service';

/**
 * Renders AuraToastService toasts. Place once in the app shell. Bottom right on desktop,
 * full width with 16px gutters at 760px and below (above the safe area). Each toast is
 * announced once: politely, or assertively for danger. Escape dismisses the focused toast;
 * hover or focus pauses its timer.
 */
@Component({
  selector: 'aura-toast-outlet',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sr-only" aria-live="polite" aria-atomic="true">{{ politeText() }}</div>
    <div class="sr-only" aria-live="assertive" aria-atomic="true">{{ assertiveText() }}</div>
    @if (service.toasts().length) {
      <section class="stack" aria-label="Notifications">
        @for (toast of service.toasts(); track toast.id) {
          <div [class]="'toast tone-' + toast.tone" [attr.data-toast-id]="toast.id" tabindex="-1"
            (mouseenter)="setHover(toast, true)" (mouseleave)="setHover(toast, false)"
            (focusin)="setFocus(toast, true)" (focusout)="onFocusOut(toast, $event)"
            (keydown.escape)="onEscape(toast, $event)">
            <p class="message">{{ toast.message }}</p>
            @if (toast.actionLabel) {
              <button class="action" type="button" (click)="service.runAction(toast.id)">{{ toast.actionLabel }}</button>
            }
            <button class="close" type="button" aria-label="Dismiss" (click)="service.dismiss(toast.id)">
              <aura-icon name="x" [size]="16" />
            </button>
          </div>
        }
      </section>
    }
  `,
  styles: [`
    :host { display: contents; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: fixed; white-space: nowrap; width: 1px; }
    .stack { align-items: flex-end; bottom: 24px; display: flex; flex-direction: column; gap: 8px; pointer-events: none; position: fixed; right: 24px; width: min(380px, calc(100vw - 48px)); z-index: 1000; }
    .toast { align-items: flex-start; background: var(--text); border-radius: var(--r-md); box-shadow: var(--shadow-md); box-sizing: border-box; color: var(--canvas); display: flex; font: var(--text-body); font-size: .875rem; gap: 8px; padding: 10px 8px 10px 16px; pointer-events: auto; width: 100%; animation: toast-in .18s ease-out; }
    .tone-success { background: var(--success-surface); border: 1px solid var(--success-text); color: var(--success-text); }
    .tone-danger { background: var(--danger-surface); border: 1px solid var(--danger-text); color: var(--danger-text); }
    .message { -webkit-box-orient: vertical; display: -webkit-box; flex: 1 1 auto; -webkit-line-clamp: 2; margin: 0; min-width: 0; overflow: hidden; overflow-wrap: anywhere; padding-top: 5px; }
    .action, .close { background: none; border: 0; border-radius: var(--r-sm); color: inherit; cursor: pointer; flex: 0 0 auto; font: inherit; }
    .action { font-weight: 700; min-height: 32px; padding: 4px 8px; text-decoration: underline; white-space: nowrap; }
    .close { align-items: center; display: inline-flex; height: 32px; justify-content: center; width: 32px; }
    .action:hover, .close:hover { background: color-mix(in srgb, currentColor 14%, transparent); }
    .action:focus-visible, .close:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
    @keyframes toast-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
    @media (max-width: 760px) {
      .stack { align-items: stretch; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); left: 16px; right: 16px; width: auto; }
      .toast { align-items: center; padding: 4px 4px 4px 16px; }
      .message { padding-top: 0; }
    }
    @media (pointer: coarse) { .action { min-height: 44px; } .close { height: 44px; width: 44px; } }
    @media (prefers-reduced-motion: reduce) { .toast { animation: none; } }
    @media (forced-colors: active) { .toast { border: 1px solid CanvasText; } }
  `],
})
export class ToastOutletComponent {
  protected readonly service = inject(AuraToastService);
  protected readonly politeText = signal('');
  protected readonly assertiveText = signal('');
  private readonly seen = new Set<string>();
  private readonly hovered = new Set<string>();
  private readonly focused = new Set<string>();

  constructor() {
    effect(() => {
      const list = this.service.toasts();
      const ids = new Set(list.map((t) => t.id));
      for (const toast of list) {
        if (this.seen.has(toast.id)) continue;
        this.seen.add(toast.id);
        const text = toast.actionLabel ? `${toast.message} (${toast.actionLabel} available)` : toast.message;
        (toast.tone === 'danger' ? this.assertiveText : this.politeText).set(text);
      }
      for (const id of [...this.seen]) if (!ids.has(id)) { this.seen.delete(id); this.hovered.delete(id); this.focused.delete(id); }
    });
  }

  protected setHover(toast: AuraToast, on: boolean): void { this.toggle(this.hovered, toast.id, on); }
  protected setFocus(toast: AuraToast, on: boolean): void { this.toggle(this.focused, toast.id, on); }

  protected onFocusOut(toast: AuraToast, event: FocusEvent): void {
    const current = event.currentTarget as HTMLElement | null;
    if (current && event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return;
    this.setFocus(toast, false);
  }

  protected onEscape(toast: AuraToast, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.service.dismiss(toast.id);
  }

  private toggle(set: Set<string>, id: string, on: boolean): void {
    if (on) set.add(id); else set.delete(id);
    if (this.hovered.has(id) || this.focused.has(id)) this.service.pause(id); else this.service.resume(id);
  }
}
