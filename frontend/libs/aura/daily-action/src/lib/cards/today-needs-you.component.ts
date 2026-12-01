import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent, type AuraIconName } from '@aura/shared/ui';
import { TODAY_SECTION_LIMIT, type TodayApprovalItem, type TodayMemorySuggestion, type TodaySectionStatus, type TodayUpdateItem } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';
import { TodayMemorySuggestionComponent } from './today-memory-suggestion.component';

type Row =
  | { readonly type: 'approval'; readonly item: TodayApprovalItem }
  | { readonly type: 'memory'; readonly item: TodayMemorySuggestion };

/**
 * "Needs you" (TODAY-03, TODAY-04, TODAY-05): approvals decided inline, memory suggestions,
 * then the lighter "Updates · N unread" group. At most 5 rows; "Showing 5 of N" + Open inbox.
 *
 * Approve opens an inline review ("If you approve, Aura will:"), emitting `(inspect)` when the
 * review is not loaded; "Yes, approve" is the only primary button. Decline sends at once.
 */
@Component({
  selector: 'aura-today-needs-you',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent, TodayMemorySuggestionComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="sec" aria-labelledby="today-needs-you-h">
      <div class="sec-h">
        <h2 id="today-needs-you-h">Needs you</h2>
        <a class="sec-link" routerLink="/approvals">Open inbox</a>
      </div>

      @if (approvalsStatus === 'loading' && updatesStatus === 'loading') {
        <aura-loading-state label="Loading what needs you" skeleton="row" [count]="3" />
      } @else {
        @if (approvalsStatus === 'error') {
          <aura-error-state compact [headingLevel]="3" title="We couldn't load what needs you" message="Nothing was approved or declined." (retry)="retryApprovals.emit()" />
        }
        @if (isEmpty) {
          <aura-empty-state icon="circle-check" [headingLevel]="3" title="Nothing needs you" message="When Aura needs a yes or no, it shows up here." />
        } @else if (rows.length || shownUpdates.length || updatesStatus !== 'ready' || approvalsStatus === 'loading') {
          <ul class="list" role="list">
            @if (approvalsStatus === 'loading') {
              <li class="li"><aura-loading-state class="grow" label="Loading requests" skeleton="row" [count]="2" /></li>
            }
            @for (row of rows; track row.type + row.item.id) {
              @if (row.type === 'approval') {
                <li class="li top">
                  <span class="ico warn"><aura-icon [name]="row.item.expired ? 'clock' : 'shield-check'" [size]="16" /></span>
                  <div class="grow">
                    <p class="t">
                      @if (row.item.expired) { <aura-pill tone="neutral">Expired</aura-pill> }
                      {{ row.item.title }}
                    </p>
                    @if (row.item.expired) {
                      <p class="s">{{ row.item.expiredLabel || 'Expired · nothing was done' }}</p>
                    } @else {
                      <p class="s">{{ row.item.summary }}@if (row.item.expiresLabel) { · {{ row.item.expiresLabel }} }</p>
                    }
                    @if (row.item.expired) {
                      <div class="actions">
                        <button auraButton type="button" size="sm" (click)="dismiss.emit(row.item.id)">Dismiss</button>
                        <a class="inline-link" [routerLink]="row.item.href">Open in Inbox</a>
                      </div>
                    } @else if (!row.item.canDecide) {
                      <p class="s owner-only">Only the owner can decide this.</p>
                      <div class="actions"><a class="inline-link" [routerLink]="row.item.href">See what it will do</a></div>
                    } @else if (row.item.decision === 'unknown') {
                      <div class="notice" role="alert">
                        <p class="t">We're not sure your decision went through</p>
                        <p class="s">Check again before deciding, so it isn't sent twice.</p>
                      </div>
                      <div class="actions">
                        <button auraButton type="button" size="sm" icon="refresh" (click)="checkAgain.emit(row.item.id)">Check again</button>
                        <a class="inline-link" [routerLink]="row.item.href">Open in Inbox</a>
                      </div>
                    } @else if (row.item.decision === 'changed') {
                      <div class="notice" role="status">
                        <p class="t">This request changed somewhere else</p>
                        <p class="s">We refreshed it. Look at it again before deciding.</p>
                      </div>
                      <div class="actions"><a class="inline-link" [routerLink]="row.item.href">See what it will do</a></div>
                    } @else if (isReviewing(row.item)) {
                      <div class="review" [attr.aria-busy]="row.item.review.status === 'loading' ? 'true' : null">
                        @if (row.item.review.status === 'ready') {
                          <p class="t review-h" [id]="'review-' + row.item.id">If you approve, Aura will:</p>
                          <ul class="steps" [attr.aria-labelledby]="'review-' + row.item.id">
                            @for (step of row.item.review.steps; track $index) { <li>{{ step }}</li> }
                          </ul>
                          @if (row.item.review.note) { <p class="s">{{ row.item.review.note }}</p> }
                        } @else if (row.item.review.status === 'error') {
                          <p class="err" role="alert">We couldn't check what this will do. Nothing was approved.</p>
                        } @else {
                          <aura-loading-state label="Checking what it will do" skeleton="text" [count]="2" />
                        }
                      </div>
                      @if (row.item.decision === 'failed') { <p class="err" role="alert">We couldn't send your decision. Nothing changed. Try again.</p> }
                      <div class="actions">
                        @if (row.item.review.status === 'error') {
                          <button auraButton type="button" size="sm" icon="refresh" (click)="inspect.emit(row.item.id)">Try again</button>
                        } @else {
                          <button auraButton type="button" size="sm" variant="primary"
                            [disabled]="row.item.review.status !== 'ready' || row.item.decision === 'sending' || offline"
                            [busy]="row.item.decision === 'sending'" [attr.title]="offline ? offlineReason : null"
                            (click)="approve.emit(row.item.id)">{{ row.item.decision === 'sending' ? 'Approving…' : 'Yes, approve' }}</button>
                        }
                        <button auraButton type="button" size="sm" variant="ghost" [disabled]="row.item.decision === 'sending'" (click)="closeReview(row.item.id)">Cancel</button>
                        @if (row.item.decision !== 'sending') { <a class="inline-link" [routerLink]="row.item.href">Open in Inbox</a> }
                      </div>
                    } @else {
                      @if (row.item.decision === 'failed') { <p class="err" role="alert">We couldn't send your decision. Nothing changed. Try again.</p> }
                      <div class="actions">
                        <button auraButton type="button" size="sm" [disabled]="row.item.decision === 'sending' || offline" [attr.title]="offline ? offlineReason : null" (click)="openReview(row.item)">Approve</button>
                        <button auraButton type="button" size="sm" [disabled]="row.item.decision === 'sending' || offline" [attr.title]="offline ? offlineReason : null"
                          [busy]="row.item.decision === 'sending' && row.item.pendingDecision === 'decline'" (click)="decline.emit(row.item.id)">{{ row.item.decision === 'sending' && row.item.pendingDecision === 'decline' ? 'Declining…' : 'Decline' }}</button>
                        <a class="inline-link" [routerLink]="row.item.href">See what it will do</a>
                      </div>
                    }
                  </div>
                </li>
              } @else {
                <li class="li top"><aura-today-memory-suggestion class="grow" [suggestion]="row.item" [offline]="offline"
                  (remember)="remember.emit($event)" (dontRemember)="dontRemember.emit($event)" /></li>
              }
            }

            @if (updatesStatus === 'error') {
              <li class="li"><aura-error-state class="grow" compact [headingLevel]="3" title="We couldn't load your unread updates" message="Your reminders and briefings still arrive." (retry)="retryUpdates.emit()" /></li>
            } @else if (updatesStatus === 'loading') {
              <li class="li"><aura-loading-state class="grow" label="Loading updates" skeleton="line" [count]="1" /></li>
            } @else if (shownUpdates.length) {
              <li class="li group"><p class="group-label">Updates · {{ updatesTotal || updates.length }} unread</p></li>
              @for (update of shownUpdates; track update.id) {
                <li class="li update">
                  <span class="ico info"><aura-icon [name]="updateIcon(update)" [size]="16" /></span>
                  <div class="grow">
                    <a class="t-link" [routerLink]="update.href">{{ update.title }}</a>
                    <p class="s">{{ update.meta }}</p>
                    @if (update.markReadState === 'error') { <p class="err" role="alert">Couldn't mark as read. Try again.</p> }
                  </div>
                  <button auraButton type="button" size="sm" variant="ghost" [busy]="update.markReadState === 'sending'"
                    [disabled]="update.markReadState === 'sending' || offline" [attr.title]="offline ? offlineReason : null"
                    [attr.aria-label]="'Mark as read: ' + update.title" (click)="markRead.emit(update.id)">Mark as read</button>
                </li>
              }
            }
          </ul>
          @if (hiddenCount > 0) {
            <p class="overflow s">Showing {{ shownCount }} of {{ totalCount }} · the rest are in your inbox <a class="sec-link" routerLink="/approvals">Open inbox</a></p>
          }
        }
      }
    </section>
  `,
  styles: [TODAY_CARD_STYLES, `
    .review { background: var(--surface-subtle); border-radius: var(--r-sm); margin-top: var(--space-2); padding: var(--space-3); }
    .review-h { margin-bottom: var(--space-1); }
    .steps { color: var(--text); font: var(--text-body); font-size: .875rem; margin: 0 0 var(--space-1); padding-left: 20px; }
    .steps li + li { margin-top: 2px; }
    .notice { background: var(--warning-surface); border-radius: var(--r-sm); margin-top: var(--space-2); padding: var(--space-2) var(--space-3); }
    .notice .t, .notice .s { color: var(--warning-text); }
    .owner-only { margin-top: var(--space-1); }
    .update .t-link { font-weight: 500; }
    .overflow { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    aura-pill { margin-right: var(--space-1); }
  `],
})
export class TodayNeedsYouComponent {
  @Input() approvalsStatus: TodaySectionStatus = 'loading';
  /** Pending approvals, soonest-expiring first. */
  @Input() approvals: readonly TodayApprovalItem[] = [];
  /** All pending approvals (may exceed `approvals.length`). */
  @Input() approvalsTotal = 0;
  @Input() memorySuggestions: readonly TodayMemorySuggestion[] = [];
  @Input() updatesStatus: TodaySectionStatus = 'loading';
  @Input() updates: readonly TodayUpdateItem[] = [];
  /** All unread updates (may exceed `updates.length`). */
  @Input() updatesTotal = 0;
  @Input({ transform: booleanAttribute }) offline = false;

  /** Approve pressed and the review is not loaded: load the approval detail. */
  @Output() readonly inspect = new EventEmitter<string>();
  /** "Yes, approve". */
  @Output() readonly approve = new EventEmitter<string>();
  @Output() readonly decline = new EventEmitter<string>();
  /** Outcome unknown: re-read the approval's status. */
  @Output() readonly checkAgain = new EventEmitter<string>();
  /** Expired request: remove it from Today. */
  @Output() readonly dismiss = new EventEmitter<string>();
  @Output() readonly markRead = new EventEmitter<string>();
  @Output() readonly remember = new EventEmitter<string>();
  @Output() readonly dontRemember = new EventEmitter<string>();
  @Output() readonly retryApprovals = new EventEmitter<void>();
  @Output() readonly retryUpdates = new EventEmitter<void>();

  protected readonly offlineReason = "You're offline";
  private readonly reviewing = signal<ReadonlySet<string>>(new Set());

  get rows(): Row[] {
    const approvals = this.approvalsStatus === 'ready' ? this.approvals : [];
    const all: Row[] = [
      ...approvals.map((item) => ({ type: 'approval' as const, item })),
      ...this.memorySuggestions.map((item) => ({ type: 'memory' as const, item })),
    ];
    return all.slice(0, TODAY_SECTION_LIMIT);
  }

  get shownUpdates(): readonly TodayUpdateItem[] {
    if (this.updatesStatus !== 'ready') return [];
    return this.updates.slice(0, Math.max(0, TODAY_SECTION_LIMIT - this.rows.length));
  }

  get shownCount(): number { return this.rows.length + this.shownUpdates.length; }

  get totalCount(): number {
    const approvals = this.approvalsStatus === 'ready' ? Math.max(this.approvalsTotal, this.approvals.length) : 0;
    const updates = this.updatesStatus === 'ready' ? Math.max(this.updatesTotal, this.updates.length) : 0;
    return approvals + this.memorySuggestions.length + updates;
  }

  get hiddenCount(): number { return this.totalCount - this.shownCount; }

  /** Both sources loaded (or one failed) and nothing to show. */
  get isEmpty(): boolean {
    if (this.approvalsStatus === 'loading' || this.updatesStatus === 'loading') return false;
    if (this.approvalsStatus === 'error' || this.updatesStatus === 'error') return false;
    return this.totalCount === 0;
  }

  isReviewing(item: TodayApprovalItem): boolean { return this.reviewing().has(item.id) || item.decision === 'sending' && item.pendingDecision !== 'decline'; }

  openReview(item: TodayApprovalItem): void {
    this.reviewing.update((set) => new Set(set).add(item.id));
    if (item.review.status === 'idle' || item.review.status === 'error') this.inspect.emit(item.id);
  }

  closeReview(id: string): void {
    this.reviewing.update((set) => { const next = new Set(set); next.delete(id); return next; });
  }

  updateIcon(update: TodayUpdateItem): AuraIconName {
    return update.kind === 'briefing' ? 'file-text' : update.kind === 'reminder' ? 'bell' : 'info';
  }
}
