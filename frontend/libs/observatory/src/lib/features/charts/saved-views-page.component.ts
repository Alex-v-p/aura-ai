import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  AuraPreferencesService,
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingStateComponent,
  PageComponent,
  PageHeaderComponent,
  StatusMessageComponent,
  TableBoxComponent,
  TruncateComponent,
} from '@aura/shared/ui';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ObsSaveViewDialogComponent } from './save-view-dialog.component';
import { ObsCleanupConfirmDialogComponent } from '../storage/cleanup-confirm-dialog.component';
import { deleteViewConfirm, savedViewRows, type SavedViewRow } from './saved-views-model';

const DASHBOARDS_ROUTE = '/more/alerts/dashboards';

/** Saved views (OBS-M-10). Was: saved queries in Operations. Delete asks first; rename isn't supported yet. */
@Component({
  selector: 'obs-saved-views-page',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, PageComponent, PageHeaderComponent,
    StatusMessageComponent, TableBoxComponent, TruncateComponent, ObsSaveViewDialogComponent, ObsCleanupConfirmDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <aura-page-header eyebrow="Activity charts" title="Saved views" description="Charts you saved to reuse. Each one can become a panel on a dashboard.">
        <a auraButton routerLink="/more/charts" icon="arrow-left">Back to Activity charts</a>
        <button auraButton variant="primary" type="button" icon="plus" (click)="dialogOpen.set(true)">New saved view</button>
      </aura-page-header>

      @if (store.state() === 'loading' && !loaded()) {
        <aura-loading-state label="Loading saved views" skeleton="row" [count]="4" />
      } @else if (!loaded()) {
        <aura-error-state title="We couldn't load your saved views" [message]="loadError()" (retry)="store.refresh()" />
      } @else {
        @if (staleNotice()) {
          <aura-status-message tone="warning" title="Showing the last list we loaded">{{ staleNotice() }}</aura-status-message>
        }
        @if (rows().length) {
          <aura-table-box label="Saved views" maxHeight="560px">
            <table class="aura-table">
              <caption class="sr-only">Saved views, newest first</caption>
              <thead>
                <tr><th scope="col">Name</th><th scope="col">Measures</th><th scope="col">Period</th><th scope="col">Saved</th><th scope="col"><span class="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                @for (row of rows(); track row.key) {
                  <tr>
                    <th scope="row" class="name"><aura-truncate [text]="row.name" /></th>
                    <td>{{ row.measures }}</td>
                    <td>{{ row.period }}</td>
                    <td class="nowrap">{{ row.saved }}</td>
                    <td class="r">
                      <span class="actions">
                        <a auraButton size="sm" variant="ghost" [routerLink]="dashboardsRoute" [queryParams]="dashboardQuery(row)"
                          [attr.aria-label]="'Use in a dashboard: ' + row.name">Use in a dashboard</a>
                        <button auraButton size="sm" variant="ghost" type="button" icon="trash" [disabled]="!!store.busyAction()"
                          [attr.aria-label]="'Delete: ' + row.name" (click)="askDelete(row)">Delete</button>
                      </span>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </aura-table-box>
          <p class="foot">{{ countText() }} Saved views can't be renamed yet.</p>
        } @else {
          <aura-empty-state icon="star" title="No saved views yet" message="Save a chart in Activity charts to reuse it or put it on a dashboard.">
            <a auraButton routerLink="/more/charts">Open Activity charts</a>
          </aura-empty-state>
        }

        <details class="advanced" [open]="showTechnical()">
          <summary>Advanced</summary>
          <p class="hint">Each save creates a new version. A dashboard panel keeps the exact version it was made with.</p>
          @for (row of rows(); track row.key) { <p class="mono">{{ row.technical }}</p> }
        </details>
      }
    </aura-page>

    <obs-save-view-dialog [open]="dialogOpen()" (closed)="dialogOpen.set(false)" (saved)="onSaved($event)" />
    @if (deleting(); as row) {
      <obs-cleanup-confirm-dialog [open]="true" [config]="deleteConfig(row.name)" [busy]="deleteBusy()" [error]="deleteError()"
        (closed)="closeDelete()" (confirmed)="confirmDelete(row)" />
    }
  `,
  styles: [`
    :host { display: block; }
    .name { max-width: 28rem; min-width: 12rem; }
    .nowrap { white-space: nowrap; }
    .actions { display: inline-flex; flex-wrap: nowrap; gap: var(--space-1); }
    .foot { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-4); }
    .advanced summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .hint { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; }
    .mono { font-family: var(--font-mono); font-size: 13px; margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    @media (pointer: coarse) { .advanced summary { align-items: center; display: flex; min-height: 44px; } }
  `],
})
export class ObsSavedViewsPageComponent {
  readonly store = inject(OperationsWorkspaceStore);
  private readonly refresh = inject(ObsRefreshService);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  private readonly preferences = inject(AuraPreferencesService);
  readonly dashboardsRoute = DASHBOARDS_ROUTE;
  readonly dialogOpen = signal(false);
  readonly deleting = signal<SavedViewRow | null>(null);
  readonly deleteBusy = signal(false);
  readonly deleteError = signal<string | null>(null);

  readonly loaded = computed(() => this.store.data().queries !== null);
  readonly rows = computed(() => savedViewRows(this.store.data().queries?.items ?? []));
  readonly countText = computed(() => { const count = this.rows().length; return count === 1 ? '1 saved view.' : `${count} saved views.`; });
  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly loadError = computed(() => this.store.state() === 'unavailable'
    ? "The Observatory isn't answering right now. Try again in a moment."
    : 'The list could not be read. Try again.');
  readonly staleNotice = computed(() => {
    const state = this.store.state();
    if (state === 'stale' || state === 'error') return "We couldn't refresh the list. Try again in a moment.";
    if (state === 'disconnected') return 'Live updates are paused. Refresh to see new saved views.';
    return null;
  });

  constructor() {
    // The app-wide operations store: hold its live updates while this page is open.
    this.store.retainLive();
    if (this.store.data().queries === null && this.store.state() !== 'loading') this.store.refresh();
    inject(DestroyRef).onDestroy(() => this.store.releaseLive());

    let lastRevision = this.refresh.revision();
    effect(() => {
      const revision = this.refresh.revision();
      if (revision === lastRevision) return;
      lastRevision = revision;
      untracked(() => this.store.refresh());
    });
    let previous = untracked(() => this.store.state());
    effect(() => {
      const state = this.store.state();
      untracked(() => {
        if (previous === 'loading' && state !== 'loading') this.refresh.settled(this.store.lastFetchedAt() ?? undefined);
        previous = state;
      });
    });
  }

  deleteConfig(name: string) { return deleteViewConfirm(name); }

  askDelete(row: SavedViewRow): void { this.deleteError.set(null); this.deleting.set(row); }

  closeDelete(): void { if (!this.deleteBusy()) { this.deleting.set(null); this.deleteError.set(null); } }

  async confirmDelete(row: SavedViewRow): Promise<void> {
    const query = this.store.data().queries?.items.find((item) => item.queryId === row.queryId && item.queryVersion === row.queryVersion);
    if (!query || this.deleteBusy()) return;
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    try {
      await this.store.deleteSavedQuery(query);
      this.deleteBusy.set(false);
      this.deleting.set(null);
      this.toast.show({ message: `Deleted "${row.name}".`, tone: 'success' });
    } catch {
      this.deleteBusy.set(false);
      this.deleteError.set("The Observatory didn't answer, or another change is still saving. Nothing was deleted. Try again in a moment.");
    }
  }

  dashboardQuery(row: SavedViewRow): Record<string, string> { return { view: row.queryId, version: row.queryVersion }; }

  onSaved(name: string): void {
    this.dialogOpen.set(false);
    this.toast.show({ message: `Saved "${name}".`, tone: 'success', actionLabel: 'Use in a dashboard', action: () => void this.router.navigate([DASHBOARDS_ROUTE]) });
  }
}
