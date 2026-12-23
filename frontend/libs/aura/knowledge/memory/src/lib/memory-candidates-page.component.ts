import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { MemoryCandidateEdit, MemoryCandidateSummary } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from '@aura/aura/interaction/personas';
import {
  AuraToastService, ButtonComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, LoadMoreComponent, NoPermissionComponent,
  PageComponent, PageHeaderComponent, SkeletonComponent, StatePanelComponent, StatusMessageComponent, type AuraTab,
} from '@aura/shared/ui';
import { MemoryStore } from './memory-store';
import { MemoryReviewBulkBarComponent, MemoryReviewBulkOutcomeComponent } from './memory-review-bulk-bar.component';
import { MemoryReviewBulkService, needsAttention, outcomeToast, type BulkDecision } from './memory-review-bulk';
import { MemoryReviewDetailComponent, type ReviewActionError } from './memory-review-detail.component';
import type { ReviewAgentOption } from './memory-review-edit-form.component';
import { actionErrorMessage, DEFAULT_REJECT_REASON, isIncompleteSuggestion, nextSuggestionId, positionText, memoryScopeQuery, scopeLabel, sessionIssue } from './memory-review-labels';
import { MemoryReviewListComponent } from './memory-review-list.component';
import { MemoryReviewService } from './memory-review-service';
import { MemorySavedSubnavComponent } from './memory-saved-subnav.component';
import { memoryCurrentReturnPath, memorySignInUrl } from './memory-sign-in';

type ReviewView = 'session' | 'forbidden' | 'loading' | 'error' | 'empty' | 'ready';

/** /memory/candidates: Memory › To review (MEM-18 to MEM-23), selected suggestion in `?selected=:id`. */
@Component({
  selector: 'aura-memory-candidates-page',
  standalone: true,
  imports: [
    ButtonComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, LoadMoreComponent, MemoryReviewBulkBarComponent,
    MemoryReviewBulkOutcomeComponent, MemoryReviewDetailComponent, MemoryReviewListComponent, MemorySavedSubnavComponent, NoPermissionComponent, PageComponent,
    PageHeaderComponent, RouterLink, SkeletonComponent, StatePanelComponent, StatusMessageComponent,
  ],
  providers: [MemoryReviewBulkService, MemoryReviewService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="view() === 'session' ? noTabs : hubTabs" tabsLabel="Assistants" activeTab="memory" />

      @switch (view()) {
        @case ('session') {
          <div class="state-wrap">
            <aura-state-panel layout="centered" border="solid" tone="info" icon="lock" mode="status" title="Your session ended" message="Sign in again to review suggestions. Nothing was kept or removed.">
              <a auraButton variant="primary" size="sm" [href]="signInHref()">Sign in again</a>
            </aura-state-panel>
          </div>
        }
        @case ('forbidden') {
          <aura-no-permission action="review memory suggestions" message="Only the owner of this Aura can keep or remove suggestions.">
            <a auraButton variant="secondary" size="sm" routerLink="/today">Back to Today</a>
          </aura-no-permission>
        }
        @default {
          <aura-memory-saved-subnav active="review" [reviewCount]="subnavCount()" [reviewCountMore]="hasMore()" [reviewCountUnavailable]="store.candidateListLoadFailed()" />

          <div class="layout" [class.has-selection]="!!selectedId()">
            <section class="list-col" aria-labelledby="review-list-h">
              <h2 id="review-list-h" class="sr-only" tabindex="-1">Suggestions to review</h2>
              <p class="sr-only" role="status">{{ view() === 'loading' ? 'Loading suggestions' : '' }}</p>
              <!-- Outside the list branches so a partial result still shows when the queue empties. -->
              <aura-memory-review-bulk-outcome [outcome]="bulk.outcome()" [disabled]="busy()" (retry)="retryFailed()" (dismiss)="bulk.dismissOutcome()" />
              @switch (view()) {
                @case ('loading') {
                  <div class="skeleton-list" aria-busy="true" aria-hidden="true">@for (row of skeletonRows; track row) { <aura-skeleton variant="row" /> }</div>
                }
                @case ('error') {
                  <aura-status-message tone="danger" live="assertive" title="Your review queue is unavailable">
                    <p class="banner-text">We couldn't load your suggestions. Nothing was kept or removed.</p>
                    <button auraButton type="button" variant="secondary" size="sm" icon="refresh" [busy]="store.loading()" (click)="retryList()">Try again</button>
                  </aura-status-message>
                }
                @case ('empty') {
                  <aura-empty-state icon="inbox" title="Nothing to review" message="Suggestions from your chats wait here when Aura isn't sure or something is personal.">
                    <a auraButton variant="secondary" size="sm" routerLink="/memory">See saved memories</a>
                  </aura-empty-state>
                }
                @default {
                  <aura-memory-review-bulk-bar [count]="selectedItems().length" [progress]="bulk.progress()" [disabled]="busy()"
                    (keep)="keepSelected()" (reject)="askRejectSelected()" (clear)="bulk.clear()" (stop)="bulk.stop()" />
                  <aura-memory-review-list [items]="store.candidates()" [selectedId]="selectedId()" [selection]="bulk.selection()" [hasMore]="hasMore()"
                    [disabled]="bulk.running()" (toggled)="toggle($event)" (selectAll)="selectAll()" (clearAll)="bulk.clear()" />
                  @if (loadMoreError(); as message) {
                    <aura-status-message tone="danger" title="Couldn't load more"><p class="banner-text">{{ message }}</p></aura-status-message>
                  }
                  @if (hasMore()) {
                    <aura-load-more [shown]="store.candidates().length" [hasMore]="hasMore()" [loading]="store.candidateLoadingMore()" itemLabel="suggestions" (loadMore)="loadMore()" />
                  }
                }
              }
            </section>

            <section class="detail-col" aria-label="Suggestion details">
              @if (!selectedId()) {
                <aura-empty-state icon="list-checks" title="Select a suggestion" message="See where it came from, then keep it or let it go." />
              } @else if (store.candidateDetailLoading()) {
                <div class="detail-loading">
                  <p class="meta" role="status">Loading details</p>
                  <div class="detail-loading" aria-busy="true" aria-hidden="true"><aura-skeleton variant="line" width="40%" /><aura-skeleton variant="text" [count]="3" /></div>
                </div>
              } @else if (store.candidateDetailError()) {
                <aura-error-state title="Suggestion details are unavailable" message="Nothing was kept or removed." (retry)="retryDetail()" />
                <button auraButton type="button" variant="ghost" size="sm" icon="arrow-left" (click)="close()">Back to To review</button>
              } @else if (store.candidate(); as candidate) {
                @if (candidate.state === 'review') {
                  <aura-memory-review-detail [candidate]="candidate" [position]="position()" [saving]="busy()" [error]="actionError()"
                    [related]="review.related()" [agentOptions]="agentOptions()" [whoText]="whoText()"
                    (kept)="keep($event)" (rejected)="reject($event)" (skipped)="skip()" (closed)="close()" />
                } @else {
                  <aura-empty-state icon="circle-check" title="Already decided" message="This suggestion isn't waiting for you anymore.">
                    <button auraButton type="button" variant="secondary" size="sm" (click)="close()">Back to To review</button>
                  </aura-empty-state>
                }
              }
            </section>
          </div>

          <aura-dialog [open]="confirmReject()" [title]="rejectTitle()"
            description="They leave To review and Aura won't save them. The reason sent is 'Not worth keeping'." size="sm" (closed)="confirmReject.set(false)">
            <div dialogActions>
              <button auraButton type="button" variant="secondary" (click)="confirmReject.set(false)">Cancel</button>
              <button auraButton type="button" variant="danger" (click)="confirmRejectSelected()">Don't keep {{ selectedItems().length }}</button>
            </div>
          </aura-dialog>
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .layout { align-items: start; display: grid; gap: var(--space-6); grid-template-columns: minmax(0, 1fr) minmax(0, 400px); }
    .list-col { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .detail-col { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); min-width: 0; padding: var(--space-6); position: sticky; top: var(--space-4); }
    .skeleton-list { display: flex; flex-direction: column; gap: var(--space-2); }
    .detail-loading { display: flex; flex-direction: column; gap: var(--space-3); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .banner-text { margin: 0 0 var(--space-2); }
    .state-wrap { display: flex; flex-direction: column; gap: var(--space-2); }
    @media (max-width: 1000px) { .layout { grid-template-columns: minmax(0, 1fr) minmax(0, 340px); } }
    @media (max-width: 760px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .layout.has-selection .list-col { display: none; }
      .layout:not(.has-selection) .detail-col { display: none; }
      .detail-col { border: 0; padding: 0; position: static; }
    }
  `],
})
export class MemoryCandidatesPageComponent {
  readonly store = inject(MemoryStore);
  readonly agents = inject(AgentStore);
  readonly bulk = inject(MemoryReviewBulkService);
  readonly review = inject(MemoryReviewService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;
  readonly noTabs: ReadonlyArray<AuraTab> = [];
  readonly skeletonRows = [0, 1, 2, 3];

  readonly selectedId = signal<string | null>(null);
  readonly actionError = signal<ReviewActionError | null>(null);
  readonly loadMoreError = signal<string | null>(null);
  readonly confirmReject = signal(false);
  private focusAfterOpen = false;
  @ViewChild(MemoryReviewBulkBarComponent) private bar?: MemoryReviewBulkBarComponent;
  @ViewChild(MemoryReviewBulkOutcomeComponent) private outcomeBanner?: MemoryReviewBulkOutcomeComponent;

  readonly issue = computed(() => sessionIssue(this.store.candidateListLoadFailed(), this.store.lastErrorStatus()));
  readonly view = computed<ReviewView>(() => {
    const issue = this.issue();
    if (issue === 'session' || issue === 'forbidden') return issue;
    if (issue === 'error') return 'error';
    if (this.store.loading() && this.store.candidates().length === 0) return 'loading';
    return this.store.candidates().length === 0 ? 'empty' : 'ready';
  });
  readonly hasMore = computed(() => this.store.candidateNextCursor() !== null);
  /** Count on the "To review" chip; hidden while loading or when the queue failed (the banner says so). */
  readonly subnavCount = computed(() => this.view() === 'ready' ? this.store.candidates().length : null);
  readonly selectedItems = computed(() => { const chosen = this.bulk.selection(); return this.store.candidates().filter((item) => chosen.has(item.id)); });
  readonly agentOptions = computed<ReadonlyArray<ReviewAgentOption>>(() => this.agents.activeAgents().map((agent) => ({ id: agent.id, name: agent.displayName })));
  readonly position = computed(() => {
    const id = this.store.candidate()?.id;
    const items = this.store.candidates();
    return id ? positionText(items.findIndex((item) => item.id === id), items.length, this.hasMore()) : '';
  });
  readonly whoText = computed(() => scopeLabel(this.store.candidate()?.scope ?? null, (id) => this.agents.find(id)?.displayName ?? null));
  readonly rejectTitle = computed(() => { const n = this.selectedItems().length; return `Don't keep ${n} ${n === 1 ? 'suggestion' : 'suggestions'}?`; });
  readonly busy = computed(() => this.store.saving() || this.bulk.running());

  constructor() {
    effect(() => { if (this.store.resetEpoch() > 0) untracked(() => { this.bulk.reset(); this.actionError.set(null); this.confirmReject.set(false); }); });
    effect(() => { this.store.candidateQueueGeneration(); untracked(() => { this.actionError.set(null); this.loadMoreError.set(null); }); });
    effect(() => {
      const candidate = this.store.candidate();
      untracked(() => void this.review.loadRelated(candidate?.relatedMemoryId ?? null, candidate?.scope ?? null));
    });
    void this.store.loadCandidates();
    const subscription = this.route.queryParamMap.subscribe((params) => {
      const id = params.get('selected') ?? params.get('candidateId');
      this.selectedId.set(id);
      this.actionError.set(null);
      if (id && this.store.candidate()?.id !== id) void this.store.loadCandidate(id).then(() => this.focusDetail());
      else if (!id) { this.store.clearCandidateDetail(); this.focusDetail(false); }
    });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }

  async keep(edit: MemoryCandidateEdit | undefined): Promise<void> {
    const candidate = this.store.candidate();
    if (!candidate || this.busy()) return;
    const next = nextSuggestionId(this.store.candidates().map((item) => item.id), candidate.id);
    this.actionError.set(null);
    if (await this.store.approveCandidate(edit)) {
      const memoryId = this.store.candidate()?.memoryId ?? null;
      // Core has no way to un-approve, so the toast offers the new memory instead of Undo.
      const queryParams = memoryScopeQuery(this.store.candidate()?.scope ?? edit?.scope ?? candidate.scope);
      this.toast.show({ message: edit ? 'Kept with your edits.' : 'Saved to memory.', tone: 'success', ...(memoryId ? { actionLabel: 'View', action: () => void this.router.navigate(['/memory', memoryId], { queryParams }) } : {}) });
      this.bulk.toggle(candidate.id, false);
      this.open(next);
    } else if (this.issue() === 'none' || this.issue() === 'error') {
      this.actionError.set({ kind: edit ? 'edit' : 'keep', message: actionErrorMessage(this.store.lastErrorStatus()) });
    }
  }

  async reject(reason: string): Promise<void> {
    const candidate = this.store.candidate();
    if (!candidate || this.busy()) return;
    const next = nextSuggestionId(this.store.candidates().map((item) => item.id), candidate.id);
    this.actionError.set(null);
    let ok: boolean;
    if (isIncompleteSuggestion(candidate)) {
      ok = await this.rejectIncomplete(candidate.id, candidate.version, reason);
    } else {
      ok = await this.store.rejectCandidate(reason);
      if (!ok && (this.issue() === 'none' || this.issue() === 'error')) this.actionError.set({ kind: 'reject', message: actionErrorMessage(this.store.lastErrorStatus()) });
    }
    if (!ok) return;
    this.toast.show({ message: 'Not kept.', tone: 'neutral' });
    this.bulk.toggle(candidate.id, false);
    this.open(next);
  }

  skip(): void {
    const current = this.selectedId();
    const ids = this.store.candidates().map((item) => item.id);
    const index = current ? ids.indexOf(current) : -1;
    const rest = ids.filter((id) => id !== current);
    this.open(rest.length ? (index >= 0 && index < rest.length ? rest[index] : rest[0]) : null);
  }

  close(): void { this.open(null); }

  async retryList(): Promise<void> {
    await this.store.loadCandidates();
    const id = this.selectedId();
    if (id) await this.store.loadCandidate(id);
  }

  retryDetail(): void { const id = this.selectedId(); if (id) void this.store.loadCandidate(id); }

  async loadMore(): Promise<void> {
    this.loadMoreError.set(null);
    await this.store.loadMoreCandidates();
    if (this.store.lastErrorStatus() !== null && this.issue() === 'none') this.loadMoreError.set("We couldn't load more suggestions. Try again.");
  }

  toggle(event: { readonly id: string; readonly on: boolean }): void { this.bulk.toggle(event.id, event.on); }
  selectAll(): void { this.bulk.selectAll(this.store.candidates().map((item) => item.id)); }

  keepSelected(): void { if (!this.busy()) void this.runBulk(this.selectedItems(), 'keep'); }
  askRejectSelected(): void { if (!this.busy() && this.selectedItems().length) this.confirmReject.set(true); }
  confirmRejectSelected(): void { this.confirmReject.set(false); if (!this.busy()) void this.runBulk(this.selectedItems(), 'reject'); }

  /** Retries from the failed items themselves (fresh versions), even if their page is no longer in the list. */
  async retryFailed(): Promise<void> {
    const outcome = this.bulk.outcome();
    if (!outcome || this.busy()) return;
    void this.runBulk(await this.bulk.failedForRetry(), outcome.decision);
  }

  /** Login route that comes back to this page (and its `?selected=`) afterwards. */
  signInHref(): string { return memorySignInUrl(memoryCurrentReturnPath()); }

  private async runBulk(items: ReadonlyArray<MemoryCandidateSummary>, decision: BulkDecision): Promise<void> {
    const epoch = this.store.resetEpoch();
    const pending = this.bulk.run(items, decision, decision === 'reject' ? DEFAULT_REJECT_REASON : undefined);
    // The pressed button is replaced by the progress bar; Stop takes focus.
    setTimeout(() => this.bar?.focusStop(), 0);
    const outcome = await pending;
    if (this.store.resetEpoch() !== epoch) {
      // The session was reset mid-run: drop this run's result. Without a 401/403 it's a new session, so load its queue.
      const status = this.store.lastErrorStatus();
      if (status !== 401 && status !== 403) void this.store.loadCandidates();
      return;
    }
    if (!outcome) return;
    if (outcome.authStatus) { this.store.reportAuthFailure({ status: outcome.authStatus }); return; }
    this.toast.show({ message: outcomeToast(outcome), tone: needsAttention(outcome) ? 'neutral' : 'success' });
    // Drop decided items in place instead of reloading page 1, so loaded pages, the detail panel and focus stay.
    const gone = new Set([...outcome.succeeded, ...outcome.skipped.filter((item) => item.decided).map((item) => item.id)]);
    this.store.candidates.update((list) => list.filter((item) => !gone.has(item.id)));
    const selected = this.selectedId();
    if (selected && gone.has(selected)) this.open(null, false);
    if (this.store.candidates().length === 0 && this.hasMore()) await this.store.loadCandidates();
    setTimeout(() => { if (this.bulk.outcome()) this.outcomeBanner?.focus(); else this.focusListOrEmpty(); }, 0);
  }

  private async rejectIncomplete(id: string, version: number, reason: string): Promise<boolean> {
    try {
      await this.review.rejectDirect({ id, version }, reason);
      return true;
    } catch (error: unknown) {
      const status = (error as { readonly status?: unknown } | null)?.status;
      if (status === 401 || status === 403) { this.store.reportAuthFailure(error); return false; }
      this.actionError.set({ kind: 'reject', message: actionErrorMessage(typeof status === 'number' ? status : null) });
      return false;
    }
  }

  /** Keep, Don't keep, Skip and Close move on from inside the details; focus follows so keyboard users don't land on the page top. */
  private open(id: string | null, moveFocus = true): void {
    this.focusAfterOpen = moveFocus;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { selected: id, candidateId: null }, queryParamsHandling: 'merge' });
  }

  /** After details open: focus the heading (always on phones, where the list is hidden). After Close: back to the list. */
  private focusDetail(opened = true): void {
    const narrow = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;
    const wanted = this.focusAfterOpen || (opened && narrow);
    this.focusAfterOpen = false;
    if (!wanted) return;
    setTimeout(() => {
      if (opened) this.host.nativeElement.querySelector<HTMLElement>('aura-memory-review-detail h2')?.focus();
      else this.focusListOrEmpty();
    }, 0);
  }

  /** The first row, else the empty state's heading when the queue is empty. */
  private focusListOrEmpty(): void {
    const root = this.host.nativeElement;
    const target = root.querySelector<HTMLElement>('aura-memory-review-list .title') ?? root.querySelector<HTMLElement>('.list-col aura-empty-state h2, .list-col aura-empty-state h3');
    if (!target) return;
    if (!target.matches('a, button') && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus();
  }
}
