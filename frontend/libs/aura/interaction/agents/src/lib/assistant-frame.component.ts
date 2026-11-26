import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IconComponent, PageComponent, PageHeaderComponent, TabsComponent, type AuraTab } from '@aura/shared/ui';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from '@aura/aura/interaction/personas';

export type AssistantSection = 'basics' | 'tools' | 'memory' | 'history';

const SECTIONS: ReadonlyArray<AuraTab> = [
  { id: 'basics', label: 'Basics' },
  { id: 'tools', label: 'What it can use' },
  { id: 'memory', label: 'What it remembers' },
  { id: 'history', label: 'History' },
];

/**
 * Shared frame for every assistant sub-page (/agents/:id, /agents/:id/tools, /agents/:id/memory,
 * /agents/:id#versions): Assistants hub header + tabs, "All assistants" back link, the assistant's
 * title row (projected `[assistantTitle]` and `[assistantActions]`), the section tab strip, and the
 * section panel (default content).
 */
@Component({
  selector: 'aura-assistant-frame',
  standalone: true,
  imports: [IconComponent, PageComponent, PageHeaderComponent, RouterLink, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="hubTabs" tabsLabel="Assistants" activeTab="agents" />
      <a class="crumb" routerLink="/agents"><aura-icon name="chevron-left" [size]="16" />All assistants</a>
      <div class="assistant-title-row">
        <div class="assistant-title"><ng-content select="[assistantTitle]" /></div>
        <div class="assistant-actions"><ng-content select="[assistantActions]" /></div>
      </div>
      @if (showSections && agentId) {
        <aura-tabs [tabs]="sections" [label]="sectionsLabel || 'Assistant sections'" [activeId]="active" panelId="assistant-section" (activeChange)="go($event)" />
        <section class="assistant-panel" [id]="'assistant-section-' + active" role="tabpanel" [attr.aria-labelledby]="'assistant-section-tab-' + active">
          <ng-content />
        </section>
      } @else {
        <section class="assistant-panel"><ng-content /></section>
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .crumb { align-items: center; align-self: flex-start; color: var(--accent-text); display: inline-flex; font: var(--text-meta); font-weight: 600; gap: 6px; min-height: 24px; text-decoration: none; }
    .crumb:hover { text-decoration: underline; }
    .assistant-title-row { align-items: center; display: flex; flex-wrap: wrap; gap: 12px 16px; justify-content: space-between; }
    .assistant-title { flex: 1 1 18rem; min-width: 0; }
    .assistant-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .assistant-actions:empty { display: none; }
    .assistant-panel { display: block; min-width: 0; }
  `],
})
export class AssistantFrameComponent {
  private readonly router = inject(Router);
  @Input() agentId = '';
  @Input() active: AssistantSection = 'basics';
  @Input() sectionsLabel = '';
  /** Hide the section tabs (loading, not found, no permission). */
  @Input() showSections = true;
  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;
  readonly sections = SECTIONS;

  go(id: string): void {
    if (id === this.active || !this.agentId) return;
    const base = ['/agents', this.agentId];
    if (id === 'tools') void this.router.navigate([...base, 'tools']);
    else if (id === 'memory') void this.router.navigate([...base, 'memory']);
    else if (id === 'history') void this.router.navigate(base, { fragment: 'versions' });
    else void this.router.navigate(base);
  }
}
