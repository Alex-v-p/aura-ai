import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { TabsComponent, type AuraTab } from './tabs.component';

let nextId = 0;

/**
 * Page title row (28/700 h1, optional eyebrow + description, actions on the right) with an
 * optional tab strip under it. Project the page actions as content (one primary at most).
 * Route tabs (`route` set) are links; otherwise bind `activeTab` / `(tabChange)`.
 */
@Component({
  selector: 'aura-page-header',
  standalone: true,
  imports: [TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static `title="..."` from also becoming a native tooltip on the host.
  host: { '[attr.title]': 'null' },
  template: `
    <header class="page-header">
      <div class="title-row">
        <div class="page-copy">
          @if (eyebrow) { <p class="eyebrow">{{ eyebrow }}</p> }
          <h1 [id]="headingId">{{ title }}</h1>
          @if (description) { <p class="description">{{ description }}</p> }
        </div>
        <div class="page-actions"><ng-content /></div>
      </div>
      @if (tabs.length) {
        <aura-tabs [tabs]="tabs" [label]="tabsLabel || title + ' sections'" [activeId]="activeTab" [panelId]="panelId" (activeChange)="tabChange.emit($event)" />
      }
    </header>
  `,
  styles: [`
    :host { display: block; }
    .page-header { display: flex; flex-direction: column; gap: 16px; }
    .title-row { align-items: flex-end; display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; }
    .page-copy { min-width: 0; flex: 1 1 20rem; }
    .eyebrow { color: var(--text-muted); font: var(--text-meta); margin: 0 0 4px; }
    h1 { color: var(--text); font: var(--text-page-title); letter-spacing: -.01em; margin: 0; overflow-wrap: anywhere; }
    .description { color: var(--text-muted); margin: 4px 0 0; max-width: 65ch; }
    .page-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .page-actions:empty { display: none; }
    @media (max-width: 760px) { h1 { font-size: 1.5rem; } }
  `],
})
export class PageHeaderComponent {
  @Input() eyebrow = '';
  @Input() title = '';
  @Input() description = '';
  @Input() headingId = `page-title-${nextId++}`;
  @Input() tabs: ReadonlyArray<AuraTab> = [];
  @Input() tabsLabel = '';
  @Input() activeTab = '';
  @Input() panelId = 'page-tab-panel';
  @Output() readonly tabChange = new EventEmitter<string>();
}
