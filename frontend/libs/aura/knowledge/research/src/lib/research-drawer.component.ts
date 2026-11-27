import { ChangeDetectionStrategy, Component, ElementRef, Input, OnChanges, SimpleChanges, computed, effect, inject, signal, untracked } from '@angular/core';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { DrawerComponent, ErrorStateComponent, LoadingStateComponent } from '@aura/shared/ui';
import { ResearchAccessSignedOutComponent, ResearchNoAccessComponent, ResearchNotFoundComponent } from './research-access.component';
import { ResearchActions } from './research-actions';
import { ResearchDeletedComponent } from './research-deleted.component';
import { ResearchDeleteDialogComponent, ResearchStopDialogComponent } from './research-dialogs.component';
import { ResearchReportComponent } from './research-report.component';
import { ResearchRunningComponent } from './research-running.component';
import { ResearchStore, type ResearchCancelTarget } from './research-store';
import { isActiveResearch } from './research-view';

export type ResearchDrawerView = 'none' | 'loading' | 'error' | 'not-found' | 'no-access' | 'signed-out' | 'deleted' | 'running' | 'report';

/**
 * The report drawer for /research/:id (RES-07..11): loading, error, access states, the running
 * view, the report and the deleted state. Owns the stop and delete confirmations and opens the
 * Keep going panel or the delete confirmation when a list row asked for it.
 */
@Component({
  selector: 'aura-research-drawer',
  standalone: true,
  imports: [
    DrawerComponent, LoadingStateComponent, ErrorStateComponent, ResearchRunningComponent, ResearchReportComponent, ResearchDeletedComponent,
    ResearchAccessSignedOutComponent, ResearchNotFoundComponent, ResearchNoAccessComponent, ResearchStopDialogComponent, ResearchDeleteDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-drawer [open]="!!id()" [title]="title()" (closed)="actions.close()">
      @switch (view()) {
        @case ('loading') { <aura-loading-state label="Loading research" skeleton="text" [count]="4" /> }
        @case ('error') {
          <aura-error-state title="This research didn't load" message="Aura couldn't reach the research service." [headingLevel]="3" (retry)="retry()" />
        }
        @case ('not-found') { <aura-research-not-found /> }
        @case ('no-access') { <aura-research-no-access /> }
        @case ('signed-out') { <aura-research-signed-out context="drawer" /> }
        @case ('deleted') { @if (tombstone(); as t) { <aura-research-deleted [detail]="t" /> } }
        @case ('running') { @if (active(); as d) { <aura-research-running [detail]="d" (stop)="openStop()" /> } }
        @case ('report') {
          @if (active(); as d) {
            <aura-research-report [detail]="d" [maximum]="maximum()" [keepGoingOpen]="keepGoingOpen()"
              (keepGoingOpenChange)="setKeepGoing($event)" (delete)="deleteOpen.set(true)" />
          }
        }
      }
    </aura-drawer>
    <aura-research-stop-dialog [target]="stopTarget()" [sourceCount]="active()?.sourceCount ?? null" (closed)="stopTarget.set(null)" />
    <aura-research-delete-dialog [open]="deleteOpen()" (closed)="deleteOpen.set(false)" />
  `,
  styles: [':host { display: contents; }'],
})
export class ResearchDrawerComponent implements OnChanges {
  readonly store = inject(ResearchStore);
  readonly actions = inject(ResearchActions);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The `:id` route param; the drawer is open while it is set. */
  @Input() researchId: string | null = null;

  readonly id = signal<string | null>(null);
  readonly keepGoingOpen = signal(false);
  readonly deleteOpen = signal(false);
  readonly stopTarget = signal<ResearchCancelTarget | null>(null);

  /** The selected research, only once it is the one in the route. */
  private readonly current = computed(() => { const detail = this.store.selected(); return detail && detail.id === this.id() ? detail : null; });
  readonly active = computed<ActiveResearchDetail | null>(() => { const detail = this.current(); return isActiveResearch(detail) ? detail : null; });
  readonly tombstone = computed(() => { const detail = this.current(); return detail && !isActiveResearch(detail) ? detail : null; });
  readonly view = computed<ResearchDrawerView>(() => {
    if (!this.id()) return 'none';
    if (this.store.signedOut()) return this.store.lastAuthStatus() === 403 ? 'no-access' : 'signed-out';
    const detail = this.current();
    if (detail) return !isActiveResearch(detail) ? 'deleted' : detail.outcome === null ? 'running' : 'report';
    if (this.store.errorFor('detail')) {
      const status = this.store.detailErrorStatus();
      // 403 on one research: no access to it (the session and the list stay).
      return status === 404 ? 'not-found' : status === 403 ? 'no-access' : 'error';
    }
    return 'loading';
  });
  readonly title = computed(() => this.view() === 'report' ? 'Report' : 'Research');
  readonly maximum = computed<ResearchBudget | null>(() => {
    const detail = this.active();
    return detail ? this.store.settings()?.presets.find((preset) => preset.mode === detail.mode)?.maximum ?? null : null;
  });

  /** A list row's "Keep going (once)" or "Delete" continues here once the research has loaded. */
  private readonly pendingEffect = effect(() => {
    const detail = this.active();
    if (!detail) return;
    untracked(() => {
      if (this.store.consumePendingAction(detail.id, 'extend') && detail.capabilities.canExtend && !detail.extensionAccepted) this.keepGoingOpen.set(true);
      if (this.store.consumePendingAction(detail.id, 'delete') && detail.capabilities.canDelete) this.deleteOpen.set(true);
    });
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['researchId'] || this.researchId === this.id()) return;
    this.id.set(this.researchId);
    this.keepGoingOpen.set(false);
    this.deleteOpen.set(false);
    this.stopTarget.set(null);
  }

  retry(): void { const id = this.id(); if (id) void this.store.loadDetail(id); }

  openStop(): void { const detail = this.active(); if (detail?.capabilities.canCancel) this.stopTarget.set(detail); }

  /** Closing the Keep going panel returns focus to the research question. */
  setKeepGoing(open: boolean): void {
    this.keepGoingOpen.set(open);
    if (!open) queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('.question')?.focus());
  }
}
