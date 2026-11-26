import { ChangeDetectionStrategy, Component, OnDestroy, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuraToastService, ButtonComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { ResearchAccessSignedOutComponent } from './research-access.component';
import { ResearchActions } from './research-actions';
import { ResearchDraftStore } from './research-draft';
import { ResearchDrawerComponent } from './research-drawer.component';
import { ResearchListComponent } from './research-list.component';
import { ResearchStartComponent } from './research-start.component';
import { ResearchStore } from './research-store';
import { LIBRARY_TABS } from './research-view';

/**
 * Library › Research (/research and /research/:id). Thin shell: page header with the Library
 * tabs, the start box, the list, and the report drawer driven by the `:id` route param.
 */
@Component({
  selector: 'aura-research-page',
  standalone: true,
  imports: [PageComponent, PageHeaderComponent, ButtonComponent, ResearchStartComponent, ResearchListComponent, ResearchDrawerComponent, ResearchAccessSignedOutComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header title="Library" description="Your files, research reports and things Aura made for you." [tabs]="tabs" tabsLabel="Library sections">
        <button auraButton type="button" variant="secondary" icon="plus" (click)="actions.newResearch()">New research</button>
      </aura-page-header>
      @if (store.signedOut() && !selectedId()) {
        <aura-research-signed-out context="page" />
      } @else {
        <aura-research-start />
        <aura-research-list [selectedId]="selectedId()" />
      }
      <aura-research-drawer [researchId]="selectedId()" />
    </aura-page>
  `,
})
export class ResearchPageComponent implements OnDestroy {
  readonly store = inject(ResearchStore);
  readonly actions = inject(ResearchActions);
  private readonly draft = inject(ResearchDraftStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  readonly tabs = LIBRARY_TABS;
  readonly selectedId = signal<string | null>(null);

  private readonly subscription = this.route.paramMap.subscribe((params) => {
    const id = params.get('id');
    this.selectedId.set(id);
    if (!this.store.listLoaded() && !this.store.loading()) void this.store.load();
    if (!this.store.settings() && !this.store.settingsLoading()) void this.store.loadSettings();
    if (id) {
      if (this.store.consumeAdmissionHandoff(id)) {
        this.toast.show({ message: 'Research started.', actionLabel: 'See in Tasks', action: () => void this.router.navigate(['/tasks']) });
      }
      if (this.store.selectedId() !== id || !this.store.selected()) void this.store.loadDetail(id);
    } else {
      this.store.clearAdmissionHandoff();
      if (this.store.selectedId()) this.store.clearSelection();
    }
  });

  /** A session reset (sign-out, 401/403) or an accepted start drops the draft. */
  private readonly initialEpoch = this.store.resetEpoch();
  private readonly resetEffect = effect(() => { if (this.store.resetEpoch() !== this.initialEpoch) this.draft.reset(); });

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
    this.resetEffect.destroy();
    // Moving between /research and /research/:id recreates this component; keep the list and the
    // draft then. Leaving Research clears everything that was loaded or typed here.
    if (!this.staysInResearch()) {
      this.store.clearRouteState();
      this.draft.reset();
    }
  }

  private staysInResearch(): boolean {
    const navigation = this.router.currentNavigation();
    const target = navigation?.finalUrl ?? navigation?.extractedUrl;
    if (!target) return false;
    const first = target.root.children['primary']?.segments[0]?.path;
    return first === 'research';
  }
}
