import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnChanges, ViewChild, effect, inject, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsPartDetailPanelComponent } from './part-detail-panel.component';
import { ObsPartsCatalogueComponent } from './parts-catalogue.component';

/**
 * More › Parts of Aura › one part (OBS-M-04, OBS-M-05), route /more/parts/:componentId/:componentVersion.
 * Desktop: the list stays next to the detail panel. Phone: the detail fills the screen with a
 * "Parts of Aura" back link.
 */
@Component({
  selector: 'obs-part-detail-page',
  standalone: true,
  imports: [RouterLink, IconComponent, PageComponent, PageHeaderComponent, ObsPartDetailPanelComponent, ObsPartsCatalogueComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <a class="back" routerLink="/more/parts"><aura-icon name="arrow-left" [size]="16" />Parts of Aura</a>
      <aura-page-header title="Parts of Aura" [description]="summaryLine()" />
      <div class="layout">
        <aside class="side" aria-label="All parts of Aura">
          <obs-parts-catalogue [compact]="true" [activeId]="componentId" idPrefix="parts-side" />
        </aside>
        <obs-part-detail-panel #panel [componentId]="componentId" [componentVersion]="componentVersion" />
      </div>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .back { align-items: center; align-self: flex-start; color: var(--text-muted); display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 24px; text-decoration: none; }
    .back:hover { color: var(--text); text-decoration: underline; }
    .layout { align-items: start; display: grid; gap: var(--space-6); grid-template-columns: minmax(16rem, 22rem) minmax(0, 1fr); }
    .side { min-width: 0; }
    @media (max-width: 1000px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .side { display: none; }
    }
  `],
})
export class ObsPartDetailPageComponent implements OnChanges {
  /** Route params (withComponentInputBinding). Decorator inputs: the vitest JIT renderer only binds those. */
  @Input() componentId = '';
  @Input() componentVersion = '';
  @ViewChild('panel') private panel?: ObsPartDetailPanelComponent;

  readonly store = inject(ObservatoryStore);
  private readonly refresh = inject(ObsRefreshService);
  private lastRevision: number | null = null;
  private openSequence = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.store.closeComponent());
    effect(() => {
      const revision = this.refresh.revision();
      untracked(() => {
        if (this.lastRevision === null) { this.lastRevision = revision; return; }
        if (revision === this.lastRevision) return;
        this.lastRevision = revision;
        void Promise.allSettled([this.store.load(), this.open(false)]).then(() => this.refresh.settled());
      });
    });
  }

  ngOnChanges(): void {
    if (this.componentId && this.componentVersion) void this.open(true);
  }

  summaryLine(): string {
    const parts = this.store.components();
    if (!parts.length) return '';
    const trouble = parts.filter((part) => part.health.errorRate !== null && part.health.errorRate > 0.1).length;
    return `${parts.length} ${parts.length === 1 ? 'part' : 'parts'} · ${trouble} having trouble`;
  }

  private async open(focus: boolean): Promise<void> {
    const sequence = ++this.openSequence;
    const id = this.componentId;
    const version = this.componentVersion;
    if (!this.store.componentHealthById()[id] && !this.store.isComponentHealthLoading(id)) void this.store.componentHealth(id);
    await this.store.openComponent(id, version);
    if (!focus || sequence !== this.openSequence) return;
    const selected = this.store.selectedComponent();
    if (selected?.componentId === id && selected.componentVersion === version && selected.state !== 'loading') {
      setTimeout(() => this.panel?.focusHeading(), 0);
    }
  }
}
