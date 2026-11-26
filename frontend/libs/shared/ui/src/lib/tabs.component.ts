import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';

export interface AuraTab {
  readonly id: string;
  readonly label: string;
  readonly count?: number;
  readonly disabled?: boolean;
  /** Route tab: renders a link (`<nav>` + aria-current) instead of an in-page ARIA tab. */
  readonly route?: string;
  /** Route tabs only: match the route exactly (default false, so sub-pages keep the tab current). */
  readonly exact?: boolean;
  /** Short explanation, shown as a tooltip and read after the label. */
  readonly hint?: string;
}

/**
 * Tab strip. Two modes, picked from the data:
 * - route tabs (every tab has `route`): a `<nav>` of links for page groupings such as
 *   Library › Files / Research / Made by Aura. The router decides the current tab.
 * - in-page tabs: an ARIA tablist with roving focus; bind `activeId` and `(activeChange)`, and
 *   give the panel `id="{panelId}-{tabId}"`, `role="tabpanel"`, `aria-labelledby="{panelId}-tab-{tabId}"`.
 * Scrolls horizontally on narrow screens.
 */
@Component({
  selector: 'aura-tabs',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isRouteMode) {
      <nav class="tabs" [attr.aria-label]="label">
        @for (tab of tabs; track tab.id) {
          @if (tab.disabled) {
            <span class="tab is-disabled" aria-disabled="true" [attr.title]="tab.hint || null">
              <ng-container *ngTemplateOutlet="routeTabBody; context: { $implicit: tab }"></ng-container>
            </span>
          } @else {
            <a class="tab" [routerLink]="tab.route" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: !!tab.exact }" ariaCurrentWhenActive="page" [attr.title]="tab.hint || null">
              <ng-container *ngTemplateOutlet="routeTabBody; context: { $implicit: tab }"></ng-container>
            </a>
          }
        }
      </nav>
      <ng-template #routeTabBody let-tab>
        <span>{{ tab.label }}</span>
        @if (tab.count !== undefined && tab.count !== null) { <span class="tab-count" aria-hidden="true">{{ tab.count > 99 ? '99+' : tab.count }}</span><span class="sr-only">, {{ tab.count }}</span> }
        @if (tab.hint) { <span class="sr-only">, {{ tab.hint }}</span> }
      </ng-template>
    } @else {
      <div class="tabs" role="tablist" [attr.aria-label]="label" (keydown)="handleKeydown($event)">
        @for (tab of tabs; track tab.id) {
          <button class="tab" type="button" role="tab" [id]="tabId(tab.id)" [attr.aria-selected]="tab.id === activeId" [attr.aria-controls]="panelId + '-' + tab.id" [attr.tabindex]="tab.id === focusableId ? 0 : -1" [attr.title]="tab.hint || null" [disabled]="tab.disabled" [class.is-active]="tab.id === activeId" (click)="select(tab.id)">
            <span>{{ tab.label }}</span>
            @if (tab.count !== undefined && tab.count !== null) { <span class="tab-count" aria-hidden="true">{{ tab.count > 99 ? '99+' : tab.count }}</span><span class="sr-only">, {{ tab.count }}</span> }
          </button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tabs { align-items: stretch; border-bottom: 1px solid var(--border); display: flex; gap: 4px; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; -webkit-overflow-scrolling: touch; }
    .tab { align-items: center; background: none; border: 0; border-bottom: 2px solid transparent; color: var(--text-muted); cursor: pointer; display: inline-flex; flex: 0 0 auto; font: inherit; font-size: .875rem; font-weight: 500; gap: 6px; margin-bottom: -1px; min-height: 40px; padding: 0 14px; text-decoration: none; white-space: nowrap; }
    .tab:hover { color: var(--text); }
    .tab.is-active { border-bottom-color: var(--accent); color: var(--text); font-weight: 600; }
    .tab:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; border-radius: var(--r-sm) var(--r-sm) 0 0; }
    .tab:disabled, .tab.is-disabled { cursor: not-allowed; opacity: .55; pointer-events: none; }
    .tab-count { align-items: center; background: var(--surface-sunken); border-radius: 999px; color: var(--text-muted); display: inline-flex; font-size: .75rem; font-weight: 600; height: 20px; justify-content: center; min-width: 20px; padding: 0 6px; }
    .tab.is-active .tab-count { background: var(--accent-subtle); color: var(--accent-text); }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (pointer: coarse) { .tab { min-height: 44px; } }
    @media (forced-colors: active) { .tab.is-active { border-bottom-color: Highlight; } }
  `],
})
export class TabsComponent {
  @Input() tabs: ReadonlyArray<AuraTab> = [];
  @Input() activeId = '';
  @Input() label = 'Sections';
  @Input() panelId = 'tab-panel';
  @Output() readonly activeChange = new EventEmitter<string>();

  get isRouteMode(): boolean { return this.tabs.length > 0 && this.tabs.every((tab) => !!tab.route); }

  /** Tab that takes Tab-key focus: the active tab when it is enabled, else the first enabled tab. */
  get focusableId(): string {
    const enabled = this.tabs.filter((tab) => !tab.disabled);
    return (enabled.find((tab) => tab.id === this.activeId) ?? enabled[0])?.id ?? '';
  }

  tabId(id: string): string { return `${this.panelId}-tab-${id}`; }

  select(id: string): void { if (this.tabs.some((tab) => tab.id === id && !tab.disabled)) this.activeChange.emit(id); }

  handleKeydown(event: KeyboardEvent): void {
    const enabled = this.tabs.filter((tab) => !tab.disabled);
    if (!enabled.length) return;
    const currentIndex = Math.max(0, enabled.findIndex((tab) => tab.id === this.focusableId));
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % enabled.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = enabled.length - 1;
    else return;
    event.preventDefault();
    const next = enabled[nextIndex];
    this.select(next.id);
    queueMicrotask(() => document.getElementById(this.tabId(next.id))?.focus());
  }
}
