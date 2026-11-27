import { ChangeDetectionStrategy, Component, ElementRef, Input, afterEveryRender, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ButtonComponent, IconComponent, PageComponent, PageHeaderComponent, TabsComponent, type AuraTab } from '@aura/shared/ui';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from '@aura/aura/interaction/personas';

export type AssistantSection = 'basics' | 'tools' | 'memory' | 'history';

const SECTIONS: ReadonlyArray<AuraTab> = [
  { id: 'basics', label: 'Basics' },
  { id: 'tools', label: 'What it can use' },
  { id: 'memory', label: 'What it remembers' },
  { id: 'history', label: 'History' },
];

/**
 * Section tab to focus once a frame renders it. Moving between sections from the tab strip can
 * replace the routed page (and this frame), which would drop focus on <body>; the next frame picks
 * it up. aura-tabs activates on arrow keys (no manual-activation option), so each arrow navigates.
 */
let pendingTabFocus: { id: string; at: number } | null = null;
const PENDING_FOCUS_MS = 4000;

/**
 * Shared frame for every assistant sub-page (/agents/:id, /agents/:id/tools, /agents/:id/memory,
 * /agents/:id#versions): Assistants hub header + tabs, "All assistants" back link, the assistant's
 * title row (projected `[assistantTitle]` and `[assistantActions]`), an optional `[assistantNotice]`
 * (e.g. the turn-off confirm panel, shown between the title row and the section tabs), the section
 * tab strip, and the section panel (default content).
 *
 * With an `agentId` the hub header also offers "New assistant" (not on /agents/new itself).
 *
 * On phones (<= 760px) the section tabs scroll sideways in place and the actions wrap under the title.
 */
@Component({
  selector: 'aura-assistant-frame',
  standalone: true,
  imports: [ButtonComponent, IconComponent, PageComponent, PageHeaderComponent, RouterLink, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="hubTabs" tabsLabel="Assistants" activeTab="agents">
        @if (agentId) { <a auraButton icon="plus" routerLink="/agents/new">New assistant</a> }
      </aura-page-header>
      <div class="assistant-head">
        <a class="crumb" routerLink="/agents"><aura-icon name="chevron-left" [size]="16" />All assistants</a>
        <div class="assistant-title-row">
          <div class="assistant-title"><ng-content select="[assistantTitle]" /></div>
          <div class="assistant-actions"><ng-content select="[assistantActions]" /></div>
        </div>
        <div class="assistant-notice"><ng-content select="[assistantNotice]" /></div>
        @if (tabbed) {
          <aura-tabs [tabs]="sections" [label]="sectionsLabel || 'Assistant sections'" [activeId]="active" panelId="assistant-section" (activeChange)="go($event)" />
        }
      </div>
      <!-- One default slot (never inside @if/@else) so the projected panel content is never re-parented. -->
      <section class="assistant-panel" [attr.id]="tabbed ? 'assistant-section-' + active : null" [attr.role]="tabbed ? 'tabpanel' : null"
        [attr.aria-labelledby]="tabbed ? 'assistant-section-tab-' + active : null">
        <ng-content />
      </section>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .assistant-head { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .crumb { align-items: center; align-self: flex-start; border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; font: var(--text-meta); font-weight: 600; gap: 6px; min-height: 24px; text-decoration: none; }
    .crumb:hover { color: var(--accent-hover); text-decoration: underline; }
    .assistant-title-row { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); justify-content: space-between; min-width: 0; }
    .assistant-title { flex: 1 1 18rem; min-width: 0; }
    .assistant-actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .assistant-actions:empty, .assistant-notice:empty { display: none; }
    .assistant-notice { min-width: 0; }
    .assistant-panel { display: block; min-width: 0; }
    @media (max-width: 760px) {
      .assistant-title { flex-basis: 100%; }
    }
  `],
})
export class AssistantFrameComponent {
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @Input() agentId = '';
  @Input() active: AssistantSection = 'basics';
  @Input() sectionsLabel = '';
  /** Hide the section tabs (not found, no permission, signed out). */
  @Input() showSections = true;
  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;
  readonly sections = SECTIONS;

  get tabbed(): boolean { return this.showSections && Boolean(this.agentId); }

  constructor() {
    afterEveryRender(() => this.restoreTabFocus());
  }

  go(id: string): void {
    if (id === this.active || !this.agentId) return;
    const strip = this.host.nativeElement.querySelector('[role="tablist"]');
    if (strip?.contains(document.activeElement)) pendingTabFocus = { id, at: Date.now() };
    const base = ['/agents', this.agentId];
    if (id === 'tools') void this.router.navigate([...base, 'tools']);
    else if (id === 'memory') void this.router.navigate([...base, 'memory']);
    else if (id === 'history') void this.router.navigate(base, { fragment: 'versions' });
    else void this.router.navigate(base);
  }

  private restoreTabFocus(): void {
    const pending = pendingTabFocus;
    if (!pending) return;
    if (Date.now() - pending.at > PENDING_FOCUS_MS) { pendingTabFocus = null; return; }
    if (pending.id !== this.active) return;
    const tab = this.host.nativeElement.querySelector<HTMLElement>(`#assistant-section-tab-${pending.id}`);
    if (!tab) return; // tabs not rendered yet (e.g. loading); try after the next render
    pendingTabFocus = null;
    if (document.activeElement !== tab) tab.focus();
  }
}
