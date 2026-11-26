import { A11yModule } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject } from '@angular/core';
import { IconButtonComponent } from './button.component';

let nextDrawerId = 0;

/**
 * Focus-managed side panel; a full-width sheet at 760px and below. The parent owns `open`.
 * `<aura-drawer [open]="o" title="Details" (closed)="o = false">Body<div drawerFooter>…buttons…</div></aura-drawer>`.
 */
@Component({
  selector: 'aura-drawer',
  standalone: true,
  imports: [A11yModule, IconButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static value off the host so it is not a tooltip over the whole component.
  host: { '[attr.title]': 'null' },
  template: `
    @if (open) {
      <div class="drawer-scrim" aria-hidden="true" (click)="closed.emit()"></div>
      <aside class="drawer" role="dialog" aria-modal="true" [style.width]="width" [attr.aria-labelledby]="headingId"
        [attr.aria-describedby]="description ? headingId + '-description' : null" (keydown.escape)="onEscape($event)"
        cdkTrapFocus cdkTrapFocusAutoCapture>
        <header class="drawer-header">
          <div class="heading">
            <h2 [id]="headingId">{{ title }}</h2>
            @if (description) { <p class="description" [id]="headingId + '-description'">{{ description }}</p> }
          </div>
          <button auraIconButton type="button" icon="x" aria-label="Close" (click)="closed.emit()"></button>
        </header>
        <div class="drawer-content"><ng-content /></div>
        <div class="drawer-footer"><ng-content select="[drawerFooter]" /></div>
      </aside>
    }
  `,
  styles: [`
    :host { display: contents; }
    .drawer-scrim { background: var(--scrim); inset: 0; position: fixed; z-index: 40; }
    .drawer { background: var(--surface-raised); border-left: 1px solid var(--border); box-shadow: var(--shadow-md); box-sizing: border-box; color: var(--text); display: flex; flex-direction: column; height: 100dvh; max-width: 92vw; position: fixed; right: 0; top: 0; z-index: 41; }
    .drawer-header { align-items: flex-start; border-bottom: 1px solid var(--border); display: flex; gap: 12px; justify-content: space-between; padding: 16px 16px 16px 20px; }
    .heading { min-width: 0; padding-top: 6px; }
    h2 { font: var(--text-card-title); font-size: 1.0625rem; margin: 0; overflow-wrap: anywhere; }
    .description { color: var(--text-muted); font: var(--text-meta); margin: 4px 0 0; }
    .drawer-content { display: flex; flex: 1 1 auto; flex-direction: column; gap: 16px; min-height: 0; overflow: auto; padding: 20px; }
    .drawer-footer { border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; padding: 16px 20px; }
    .drawer-footer:empty { display: none; }
    .drawer-footer ::ng-deep [drawerFooter] { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; width: 100%; }
    @media (max-width: 760px) { .drawer { border-left: 0; max-width: none; width: 100% !important; } }
    @media (prefers-reduced-motion: no-preference) {
      .drawer { animation: aura-drawer-in .2s ease-out; }
      @keyframes aura-drawer-in { from { transform: translateX(24px); opacity: 0; } }
    }
    @media (forced-colors: active) { .drawer { border-left-color: CanvasText; } }
  `],
})
export class DrawerComponent implements OnChanges, OnDestroy {
  private readonly document = inject(DOCUMENT);
  private opener: HTMLElement | null = null;

  @Input() open = false;
  @Input() title = 'Details';
  @Input() description?: string | null;
  /** CSS width on wide screens; capped at 92vw, full width at 760px and below. */
  @Input() width = '420px';
  @Input() headingId = `aura-drawer-${nextDrawerId++}`;
  @Output() readonly closed = new EventEmitter<void>();

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['open']) return;
    if (this.open) {
      const active = this.document.activeElement as HTMLElement | null;
      this.opener = active && typeof active.focus === 'function' ? active : null;
    } else if (!changes['open'].firstChange) this.restoreFocus();
  }

  ngOnDestroy(): void { if (this.open) this.restoreFocus(); }

  onEscape(event: Event): void {
    event.stopPropagation();
    this.closed.emit();
  }

  private restoreFocus(): void {
    const opener = this.opener;
    this.opener = null;
    if (opener?.isConnected) queueMicrotask(() => opener.focus());
  }
}
