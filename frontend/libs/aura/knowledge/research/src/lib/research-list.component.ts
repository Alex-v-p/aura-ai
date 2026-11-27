import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent } from '@aura/shared/ui';
import type { ResearchSummary } from '@aura/aura-api-client';
import { ResearchStopDialogComponent } from './research-dialogs.component';
import { ResearchListRowComponent } from './research-list-row.component';
import { ResearchStore, type ResearchCancelTarget } from './research-store';

export const RESEARCH_EMPTY_MESSAGE = 'Ask a question above. Aura searches the web, reads the best sources and writes a short report with links. It usually takes 2 to 15 minutes.';

/** "Your research" (RES-05) on /research: rows with status, running progress (RES-06) and row actions. */
@Component({
  selector: 'aura-research-list',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, ResearchListRowComponent, ResearchStopDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="yours" aria-labelledby="research-yours-h">
      <div class="sec-h">
        <h2 id="research-yours-h">Your research</h2>
        @if (items().length) { <a class="tasks" routerLink="/tasks">See in Tasks</a> }
      </div>

      @if (listError() && items().length) {
        <aura-error-state compact [headingLevel]="3" title="We couldn't load your research" message="Aura can't reach the research service. Nothing was lost." (retry)="store.load()" />
      }

      @if (items().length) {
        <div class="list" role="list" aria-labelledby="research-yours-h">
          @for (item of items(); track item.id) {
            <aura-research-list-row [item]="item" [detail]="store.rowDetails()[item.id]" [selected]="item.id === selectedId" [now]="now()" (stop)="openStop($event)" />
          }
        </div>
        @if (store.hasMore()) {
          <button auraButton class="older" type="button" variant="ghost" size="sm" [busy]="store.loadingMore()" [disabled]="store.loadingMore()" (click)="store.loadMore()">Show older research</button>
        }
      } @else if (listError()) {
        <aura-error-state [headingLevel]="3" title="We couldn't load your research" message="Aura can't reach the research service. Nothing was lost." (retry)="store.load()" />
      } @else if (!store.listLoaded()) {
        <div class="list skeleton"><aura-loading-state label="Loading your research" skeleton="row" [count]="3" /></div>
      } @else {
        <aura-empty-state icon="search" [headingLevel]="3" title="No research yet" [message]="emptyMessage">
          <div class="how">
            <div class="how-card"><p class="how-t">1 · Ask</p><p class="how-s">One clear question works best.</p></div>
            <div class="how-card"><p class="how-t">2 · Aura reads</p><p class="how-s">You see each step while it works.</p></div>
            <div class="how-card"><p class="how-t">3 · You get a report</p><p class="how-s">Saved to Made by Aura, with sources.</p></div>
          </div>
        </aura-empty-state>
      }
    </section>
    <aura-research-stop-dialog [target]="stopTarget()" [sourceCount]="stopSourceCount()" (closed)="stopTarget.set(null)" />
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .yours { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .sec-h { align-items: center; display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; }
    .sec-h h2 { font: var(--text-section); font-size: 1.125rem; margin: 0; }
    .tasks { align-items: center; border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; font: var(--text-meta); min-height: 24px; padding: 0 4px; }
    .tasks:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
    .list > aura-research-list-row:first-child { border-top: 0; }
    .skeleton { padding: 8px 16px; }
    .older { align-self: flex-start; }
    .how { display: grid; gap: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 8px; max-width: 640px; text-align: left; width: 100%; }
    .how-card { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); padding: 14px; }
    .how-t { font: var(--text-label); margin: 0; }
    .how-s { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; }
    @media (pointer: coarse) { .tasks { min-height: 44px; } }
    @media (max-width: 760px) { .how { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ResearchListComponent {
  @Input() selectedId: string | null = null;

  readonly store = inject(ResearchStore);
  readonly emptyMessage = RESEARCH_EMPTY_MESSAGE;
  readonly items = computed<ReadonlyArray<ResearchSummary>>(() => this.store.activeItems());
  readonly listError = computed(() => this.store.errorFor('list'));
  readonly stopTarget = signal<ResearchCancelTarget | null>(null);
  readonly stopSourceCount = computed(() => { const target = this.stopTarget(); return target ? this.store.rowDetails()[target.id]?.sourceCount ?? null : null; });
  /** Clock for "started 3 minutes ago"; ticks every 30 seconds. */
  readonly now = signal(new Date());

  constructor() {
    const timer = setInterval(() => this.now.set(new Date()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  openStop(item: ResearchSummary): void {
    if (item.capabilities.canCancel) this.stopTarget.set(item);
  }
}
