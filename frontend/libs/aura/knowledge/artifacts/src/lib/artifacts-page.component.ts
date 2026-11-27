import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ButtonComponent,
  DrawerComponent,
  ErrorStateComponent,
  PageComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '@aura/shared/ui';
import type { DeletedGeneratedArtifactTombstone } from '@aura/aura-api-client';
import { ArtifactsStore } from './artifacts-store';
import { LIBRARY_DESCRIPTION, LIBRARY_TABS, MADE_INTRO, isDeleted } from './artifacts-view';
import { MadeListComponent } from './made-list.component';
import { MadeDetailComponent } from './made-detail.component';
import { MadeDeleteDialogComponent } from './made-delete-dialog.component';
import { MadeTombstoneComponent } from './made-tombstone.component';
import { MadeAccessStateComponent } from './made-access-state.component';

/**
 * Library › Made by Aura (/artifacts, /artifacts/:id). The list is the page; the `:id` route opens
 * the item in a drawer beside it. Both routes create this component, so list state lives in the store.
 */
@Component({
  selector: 'aura-artifacts-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    DrawerComponent,
    ErrorStateComponent,
    PageComponent,
    PageHeaderComponent,
    SkeletonComponent,
    MadeListComponent,
    MadeDetailComponent,
    MadeDeleteDialogComponent,
    MadeTombstoneComponent,
    MadeAccessStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header title="Library" [description]="description" [tabs]="tabs" tabsLabel="Library sections" activeTab="made" headingId="library-heading">
        <a auraButton [variant]="headerPrimary() ? 'primary' : 'secondary'" routerLink="/research">New research</a>
      </aura-page-header>

      @if (store.signedOut()) {
        <aura-made-access-state kind="signed-out" />
      } @else {
        <p class="intro">{{ intro }}</p>
        <aura-made-list />
      }

      <aura-drawer [open]="!!selectedId() && !store.signedOut()" [title]="drawerTitle()" headingId="made-drawer-heading" width="440px" (closed)="closeDrawer()">
        @if (store.notFound()) {
          <aura-made-access-state kind="not-found" />
        } @else if (store.noAccess()) {
          <aura-made-access-state kind="no-access" />
        } @else if (store.detailError() && !store.selected()) {
          <aura-error-state compact [headingLevel]="3" title="Details are unavailable" message="Aura couldn't load this item." (retry)="retryDetail()" />
        } @else if (store.detailLoading() && !store.selected()) {
          <div class="detail-skeleton" aria-busy="true">
            <aura-skeleton width="20%" />
            <aura-skeleton width="85%" height="18px" />
            <aura-skeleton variant="block" height="120px" />
            <span class="sr-only" role="status">Loading details</span>
          </div>
        } @else if (active(); as detail) {
          <aura-made-detail [detail]="detail" (deleteRequested)="openDelete()" />
        } @else if (tombstone(); as detail) {
          <aura-made-tombstone [detail]="detail" />
        }
      </aura-drawer>

      @if (active(); as detail) {
        <aura-made-delete-dialog [open]="deleteOpen()" [detail]="detail" (closed)="closeDelete()" />
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .intro { color: var(--text-muted); margin: 0; max-width: 65ch; }
    .detail-skeleton { display: flex; flex-direction: column; gap: var(--space-3); }
  `],
})
export class ArtifactsPageComponent implements OnDestroy {
  readonly store = inject(ArtifactsStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly tabs = LIBRARY_TABS;
  readonly description = LIBRARY_DESCRIPTION;
  readonly intro = MADE_INTRO;
  readonly selectedId = signal<string | null>(null);
  readonly deleteOpen = signal(false);

  readonly tombstone = computed<DeletedGeneratedArtifactTombstone | null>(() => {
    const detail = this.store.selected();
    return detail && isDeleted(detail) ? detail : null;
  });
  readonly active = computed(() => {
    const detail = this.store.selected();
    return detail && !isDeleted(detail) ? detail : null;
  });
  readonly drawerTitle = computed(() => this.active()?.title ?? (this.tombstone() ? 'Deleted item' : 'Made by Aura'));
  /** In the can't-confirm state, Check again is the only primary action (coverage MADE-07 note). */
  readonly headerPrimary = computed(() => this.store.selected()?.contentState !== 'cleanup_unknown');

  private readonly subscription = this.route.paramMap.subscribe((params) => {
    const id = params.get('id');
    this.selectedId.set(id);
    this.deleteOpen.set(false);
    void this.store.ensureList();
    if (id) void this.store.loadDetail(id);
    else this.store.clearSelection();
  });

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
    this.store.clearRouteState();
  }

  closeDrawer(): void { void this.router.navigate(['/artifacts']); }

  retryDetail(): void { const id = this.selectedId(); if (id) void this.store.loadDetail(id); }

  openDelete(): void { this.deleteOpen.set(true); }

  closeDelete(): void { this.deleteOpen.set(false); }
}
