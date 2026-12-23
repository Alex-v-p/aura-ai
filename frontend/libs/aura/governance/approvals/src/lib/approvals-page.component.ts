import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, HostListener, Injector, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuraPreferencesService, AuraToastService, ButtonComponent, ChipComponent, DrawerComponent, EmptyStateComponent, IconButtonComponent, IconComponent, LoadMoreComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective, NoPermissionComponent, PageComponent, PageHeaderComponent, PillComponent, SkeletonComponent, StatusMessageComponent, type AuraIconName, type AuraPillTone } from '@aura/shared/ui';
import { ApprovalStore } from './approval-store';
import { approvalActionLabel, approvalLeadCopy, approvalOriginLabel, isReminderCommandProposal, isWorkflowApprovalDetail, reminderCommandConsequence, workflowApprovalProposal, type ApprovalDetail, type ApprovalProposal, type ApprovalSummary, type ApprovalView, type ReminderCommandProposalDetail, type ReminderProposalDetail, type WorkflowApprovalProposal } from './approval-models';
import { ApprovalRequestDetailComponent } from './approval-request-detail.component';
import { decisionNote, decisionToast, groupDecided, outcomeLabel, panelLabel, requestLead, requestMeta, requestTitle, sortWaiting, statusPill, type DecisionAction } from './approval-presentation';
import { INBOX_DESCRIPTION, INBOX_TABS_LABEL, INBOX_TITLE, InboxHubTabs } from './inbox-hub-tabs';

type ReturnFocusState = { readonly returnFocusRequested?: boolean; readonly returnFocusId?: string | null; readonly focusDecision?: DecisionAction | null };
function boundedFocusId(value: unknown): string | null { return typeof value === 'string' && value.startsWith('approval-') && value.length <= 160 && /^[A-Za-z0-9_-]+$/.test(value) ? value : null; }
function boundedRequestId(value: unknown): string | null { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null; }
function boundedDecision(value: unknown): DecisionAction | null { return value === 'approve' || value === 'reject' ? value : null; }

interface RequestRow {
  readonly approval: ApprovalSummary;
  readonly title: string;
  readonly meta: string;
  readonly pill: { readonly label: string; readonly tone: AuraPillTone };
  readonly outcome: string | null;
  readonly icon: AuraIconName;
  readonly tone: 'warn' | 'ok' | 'bad' | 'neutral';
}

/**
 * Inbox › Needs you (/approvals, /approvals/:id). The list shows Waiting (expiring soonest first)
 * or Decided (grouped by day); a request opens in a side panel (full-screen sheet on phones) over
 * the list. Decisions need the reviewed detail (ApprovalStore.canDecide), so the row menu's
 * Approve…/Decline… open the panel with that button focused. Boards: W2InboxNeedsYou*,
 * W2InboxDecided*, W2InboxWorkflowStep*, W2InboxStates*, W2InboxMenus, W2InboxNotFound.
 */
@Component({
  selector: 'aura-approvals-page',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, ApprovalRequestDetailComponent, ButtonComponent, ChipComponent, DrawerComponent, EmptyStateComponent, IconButtonComponent, IconComponent, LoadMoreComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective, NoPermissionComponent, PageComponent, PageHeaderComponent, PillComponent, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page class="approvals-page">
      <aura-page-header [title]="INBOX_TITLE" [description]="INBOX_DESCRIPTION" [tabs]="hub.tabs()" [tabsLabel]="INBOX_TABS_LABEL" headingId="approvals-heading" />

      @if (pageBlock(); as block) {
        @if (block === 'signed-out') {
          <aura-status-message tone="warning" live="assertive" title="Your session ended">
            <p class="banner-text">Sign in again to see your requests. Nothing was changed.</p>
            <div class="banner-actions"><button auraButton variant="primary" type="button" (click)="signIn()">Sign in again</button></div>
          </aura-status-message>
        } @else {
          <aura-no-permission action="see this inbox" message="Only the account owner can see and decide what assistants are waiting on." />
        }
      } @else {
        @if (listNotice(); as notice) {
          <aura-status-message [tone]="notice.tone" live="assertive" [title]="notice.title">
            @if (notice.text) { <p class="banner-text">{{ notice.text }}</p> }
            <div class="banner-actions">
              @if (store.connectionState() === 'unavailable') { <button auraButton size="sm" type="button" (click)="store.retryConnection()">Retry live updates</button> }
              @else if (store.retryAvailable()) { <button auraButton size="sm" type="button" (click)="store.retry()">Try again</button> }
              <button auraButton size="sm" variant="ghost" type="button" (click)="store.clearNotice()">Dismiss</button>
            </div>
          </aura-status-message>
        } @else if (store.connectionState() === 'unavailable' && !store.notice()) {
          <aura-status-message tone="info" title="Live updates are paused">
            <p class="banner-text">New requests may not show up here until you retry. You can still review and decide on what's listed.</p>
            <div class="banner-actions"><button auraButton size="sm" type="button" (click)="store.retryConnection()">Retry live updates</button></div>
          </aura-status-message>
        }

        <div class="toolbar">
          <div class="chips" role="group" aria-label="Show requests">
            <button auraChip data-approvals-focus-fallback [selected]="store.view() === 'pending'" (click)="showView('pending')">Waiting @if (waitingCount(); as count) { <span class="num">{{ count }}</span> }</button>
            <button auraChip [selected]="store.view() === 'history'" (click)="showView('history')">Decided</button>
          </div>
          <span class="sort-hint">{{ store.view() === 'pending' ? 'Expiring soonest first' : 'Newest first' }}</span>
        </div>

        @if (store.loading() && store.collection().items.length === 0) {
          <aura-loading-state skeleton="row" [count]="3" [label]="store.view() === 'pending' ? 'Loading waiting requests…' : 'Loading past decisions…'" />
        } @else if (store.loadedView() !== store.view()) {
          <aura-status-message tone="danger" live="assertive" [title]="store.view() === 'pending' ? 'Waiting requests are unavailable' : 'Past decisions are unavailable'">
            <p class="banner-text">{{ store.view() === 'pending' ? "We couldn't load them just now. Older results aren't shown in their place." : "We couldn't load your history just now." }}</p>
            <div class="banner-actions"><button auraButton size="sm" type="button" (click)="store.refresh()">Try again</button></div>
          </aura-status-message>
        } @else if (store.collection().items.length === 0) {
          @if (store.view() === 'pending') {
            <aura-empty-state icon="circle-check" title="Nothing needs you" message="When an assistant wants to do something that needs your OK, it waits here.">
              <button auraButton variant="ghost" type="button" (click)="showView('history')">See past decisions</button>
            </aura-empty-state>
          } @else if (store.collection().nextCursor) {
            <aura-empty-state icon="history" title="Still checking older history" message="Nothing decided turned up in the latest requests. Older ones may still be there.">
              <button auraButton type="button" [busy]="store.loadingMore()" [attr.aria-disabled]="store.loadingMore() ? 'true' : null" (click)="loadMore()">{{ store.loadingMore() ? 'Checking older history…' : 'Continue checking' }}</button>
            </aura-empty-state>
          } @else {
            <aura-empty-state icon="history" title="No decisions yet" message="Approved, declined and expired requests stay here." />
          }
        } @else if (store.view() === 'pending') {
          <ul class="request-list" aria-label="Waiting requests">
            @for (row of waitingRows(); track row.approval.id) { <ng-container *ngTemplateOutlet="rowTemplate; context: { $implicit: row }" /> }
          </ul>
          @if (store.collection().nextCursor) { <aura-load-more [shown]="store.collection().items.length" [hasMore]="true" [loading]="store.loadingMore()" itemLabel="waiting requests" (loadMore)="loadMore()" /> }
        } @else {
          @for (group of decidedGroups(); track group.label) {
            <section class="day-group" [attr.aria-labelledby]="'approvals-day-' + $index">
              <h2 class="day-heading" [id]="'approvals-day-' + $index">{{ group.label }}</h2>
              <ul class="request-list" [attr.aria-label]="'Decided ' + group.label.toLowerCase()">
                @for (row of group.rows; track row.approval.id) { <ng-container *ngTemplateOutlet="rowTemplate; context: { $implicit: row }" /> }
              </ul>
            </section>
          }
          @if (store.collection().nextCursor) { <aura-load-more [shown]="store.collection().items.length" [hasMore]="true" [loading]="store.loadingMore()" itemLabel="decisions" (loadMore)="loadMore()" /> }
        }
      }

      <ng-template #rowTemplate let-row>
        <li class="request-row" [class.is-selected]="selectedId() === row.approval.id">
          <span class="row-icon" [class]="'row-icon tone-' + row.tone" aria-hidden="true"><aura-icon [name]="row.icon" [size]="18" /></span>
          <a class="row-link" [id]="'approval-' + row.approval.id" [routerLink]="['/approvals', row.approval.id]" [state]="openState(row.approval)">
            <span class="row-title" [title]="row.title">{{ row.title }}</span>
            <span class="row-meta">{{ row.meta }}</span>
            <span class="row-status-inline"><aura-pill [tone]="row.pill.tone">{{ row.pill.label }}</aura-pill>@if (row.outcome) { <span class="row-outcome-inline">{{ row.outcome }}</span> }</span>
          </a>
          @if (row.outcome) { <span class="row-outcome">@if (row.approval.status === 'approved') { Result: }<b>{{ row.outcome }}</b></span> }
          <aura-pill class="row-pill" [tone]="row.pill.tone">{{ row.pill.label }}</aura-pill>
          <button auraIconButton class="row-more" type="button" icon="ellipsis" size="sm" [attr.aria-label]="'More actions for ' + row.title" [auraMenuTriggerFor]="rowMenu" [auraMenuTriggerData]="{ $implicit: row }"></button>
        </li>
      </ng-template>

      <ng-template #rowMenu let-row>
        <aura-menu class="row-menu" [attr.aria-label]="'Actions for ' + row.title">
          <button auraMenuItem icon="eye" (triggered)="openRequest(row.approval)">See details</button>
          @if (row.approval.status === 'pending') {
            <button auraMenuItem icon="check" (triggered)="openRequest(row.approval, 'approve')">Approve…</button>
            <button auraMenuItem icon="x" (triggered)="openRequest(row.approval, 'reject')">Decline…</button>
            <aura-menu-separator />
            <aura-menu-label class="menu-note">Approve and Decline open the details first, so you see what will happen before you decide.</aura-menu-label>
          } @else if (isWorkflow(row.approval)) {
            <a auraMenuItem icon="workflow" [routerLink]="workflowRoute(row.approval)">Open workflow run</a>
          } @else {
            <a auraMenuItem icon="message-circle" [routerLink]="['/conversation', row.approval.conversationId]">Open the chat it came from</a>
          }
        </aura-menu>
      </ng-template>

      <aura-drawer [open]="selectedId() !== null" [title]="drawerTitle()" [description]="drawerDescription()" headingId="approval-detail-heading" width="480px" (closed)="closeDetail()">
        <div id="approval-detail-panel" class="detail-panel" tabindex="-1">
          <p class="panel-label">{{ panelLabelText() }}</p>
          @if (detailNotice(); as notice) {
            <aura-status-message [tone]="notice.tone" live="assertive" [title]="notice.title">
              @if (notice.text) { <p class="banner-text">{{ notice.text }}</p> }
              <div class="banner-actions">
                @if (notice.action === 'refresh') { <button auraButton size="sm" type="button" (click)="retryDetailRecovery()">Refresh</button> }
                @else if (notice.action === 'live') { <button auraButton size="sm" type="button" (click)="store.retryConnection()">Retry live updates</button> }
                <button auraButton size="sm" variant="ghost" type="button" (click)="store.clearNotice()">Dismiss</button>
              </div>
            </aura-status-message>
          }
          @if (store.detailLoading() && !store.selected()) {
            <div class="detail-loading" aria-busy="true">
              <p class="sr-only" role="status">Loading request…</p>
              <aura-skeleton variant="line" width="40%" />
              <aura-skeleton variant="text" [count]="2" />
              <aura-skeleton variant="block" height="120px" />
              <p class="muted-text" aria-hidden="true">Loading request…</p>
            </div>
          } @else if (detailNotFound()) {
            <aura-empty-state icon="search" title="We can't find this request" message="It may have been deleted, or the link is wrong." [headingLevel]="3">
              <button auraButton type="button" (click)="closeDetail()">Back to Needs you</button>
            </aura-empty-state>
          } @else if (store.detailError()) {
            <aura-status-message tone="danger" live="assertive" title="Request details are unavailable">
              <p class="banner-text">{{ store.errorStatus() === 409 ? 'This request changed somewhere else. Try again to see its latest status.' : "We couldn't load this request. Nothing has been decided." }}</p>
              <div class="banner-actions"><button auraButton size="sm" type="button" (click)="retryDetail()">Try again</button></div>
            </aura-status-message>
          } @else if (store.selected(); as approval) {
            <aura-approval-request-detail [approval]="approval" [now]="now()" [advancedOpen]="preferences.showTechnicalDetails()" (leave)="leaveDetail()" />
          }
        </div>
        @if (decisionFooter(); as footer) {
          <div drawerFooter class="decision-footer">
            @if (footer.kind === 'decide') {
              <div class="decision-buttons">
                <button auraButton id="approval-approve-button" variant="primary" icon="check" type="button" [busy]="busyAction() === 'approve'" [disabled]="isSaving()" (click)="approve(footer.approval)">{{ isSaving() ? 'Saving…' : 'Approve' }}</button>
                <button auraButton id="approval-decline-button" type="button" [busy]="busyAction() === 'reject'" [disabled]="isSaving()" (click)="reject(footer.approval)">{{ isSaving() ? 'Saving…' : 'Decline' }}</button>
              </div>
              <p class="decision-note">{{ footer.note }}</p>
            } @else {
              <p class="decision-note" role="status">We're not sure your decision went through. Refresh to check before deciding again.</p>
              <div class="decision-buttons"><button auraButton icon="refresh" type="button" (click)="retryDetailRecovery()">Refresh</button></div>
            }
          </div>
        }
      </aura-drawer>
    </aura-page>
  `,
  styles: [`
    :host { display: flex; flex: 1; min-width: 0; }
    .approvals-page { flex: 1 1 auto; }
    .banner-text { margin: 2px 0 0; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .toolbar { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .chips .num { font-variant-numeric: tabular-nums; font-weight: 600; }
    .sort-hint { color: var(--text-muted); font: var(--text-meta); }
    .day-group { display: flex; flex-direction: column; gap: var(--space-2); }
    .day-group + .day-group { margin-top: var(--space-2); }
    .day-heading { color: var(--text-muted); font: var(--text-meta); font-weight: 650; margin: 0; }
    .request-list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; overflow: hidden; padding: 0; }
    .request-row { align-items: center; display: flex; gap: var(--space-3); min-height: 64px; padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4); position: relative; }
    .request-row + .request-row { border-top: 1px solid var(--border); }
    .request-row:hover { background: var(--surface-subtle); }
    .request-row.is-selected { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    .row-icon { align-items: center; background: var(--surface-sunken); border-radius: var(--r-sm); color: var(--text-muted); display: inline-flex; flex: 0 0 36px; height: 36px; justify-content: center; width: 36px; }
    .row-icon.tone-warn { background: var(--warning-surface); color: var(--warning-text); }
    .row-icon.tone-ok { background: var(--success-surface); color: var(--success-text); }
    .row-icon.tone-bad { background: var(--danger-surface); color: var(--danger-text); }
    .row-link { border-radius: 4px; color: var(--text); display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; text-decoration: none; }
    .row-link::after { content: ''; inset: 0; position: absolute; }
    .row-link:focus-visible { outline: none; }
    .row-link:focus-visible::after { border-radius: var(--r-sm); outline: 2px solid var(--focus); outline-offset: -2px; }
    /* The whole row shows the ring (shared --focus token), so it stays visible at phone width. */
    @supports selector(:has(*)) {
      .row-link:focus-visible::after { outline: none; }
      .request-row:has(.row-link:focus-visible) { background: var(--surface-subtle); outline: 2px solid var(--focus); outline-offset: -2px; z-index: 1; }
    }
    .row-title { font: var(--text-label); font-size: .9375rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row-meta { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .row-status-inline { align-items: center; display: none; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-1); }
    .row-outcome-inline { color: var(--text-muted); font: var(--text-meta); }
    .row-outcome { color: var(--text-muted); flex: 0 0 auto; font: var(--text-meta); white-space: nowrap; }
    .row-outcome b { color: var(--text); font-weight: 600; }
    .row-pill { flex: 0 0 auto; }
    .row-more { position: relative; z-index: 1; }
    .menu-note { color: var(--text-muted); font: var(--text-meta); max-width: 260px; padding: 4px 10px 6px; white-space: normal; }
    .detail-panel { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; outline: none; }
    .detail-panel:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
    .panel-label { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .05em; margin: 0; text-transform: uppercase; }
    .detail-loading { display: flex; flex-direction: column; gap: var(--space-3); }
    .muted-text { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .decision-footer { flex-direction: column; }
    .decision-buttons { display: flex; gap: var(--space-2); width: 100%; }
    .decision-buttons > button { flex: 1 1 0; }
    .decision-note { color: var(--text-muted); font: var(--text-meta); margin: 0; width: 100%; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .request-row { align-items: flex-start; padding: var(--space-3); }
      .row-pill, .row-outcome { display: none; }
      .row-status-inline { display: flex; }
      .row-title { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
      .request-row.is-selected { background: transparent; box-shadow: none; }
      .decision-buttons > button { min-height: 44px; }
    }
  `],
})
export class ApprovalsPageComponent {
  readonly store = inject(ApprovalStore);
  readonly hub = inject(InboxHubTabs);
  readonly preferences = inject(AuraPreferencesService);
  readonly INBOX_TITLE = INBOX_TITLE;
  readonly INBOX_DESCRIPTION = INBOX_DESCRIPTION;
  readonly INBOX_TABS_LABEL = INBOX_TABS_LABEL;
  readonly selectedId = signal<string | null>(null);
  readonly decisionInFlight = signal<string | null>(null);
  readonly busyAction = signal<DecisionAction | null>(null);
  /** Clock for relative times ("expires in 2 hours"), refreshed every minute. */
  readonly now = signal(Date.now());
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(AuraToastService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private returnFocusState = this.readReturnFocusState();
  private pendingDecisionFocus: DecisionAction | null = null;
  private routeGeneration = 0;
  private readonly initialResetEpoch = this.store.resetEpoch();
  private readonly resetWatcher = effect(() => {
    const resetEpoch = this.store.resetEpoch();
    if (resetEpoch === this.initialResetEpoch || !this.selectedId() || !this.route.snapshot.paramMap.get('id')) return;
    this.routeGeneration += 1;
    this.decisionInFlight.set(null);
    this.busyAction.set(null);
    this.changeDetector.detectChanges();
    const signInReturnId = boundedRequestId(this.selectedId());
    this.selectedId.set(null);
    this.returnFocusState = { returnFocusRequested: false, returnFocusId: null };
    // Keep the session reset, but remember the open request so Sign in again comes back to it.
    void this.router.navigate(['/approvals'], { replaceUrl: true, state: { ...this.returnFocusState, signInReturnId } });
  });
  /** The request that was open when the session ended (INBOX-07 401), for the sign-in return. */
  private signInReturnId = boundedRequestId(this.readNavigationState()?.['signInReturnId']);

  /** A 401 or 403 replaces the whole list: signed out, or not allowed. */
  readonly pageBlock = computed<'signed-out' | 'forbidden' | null>(() => {
    if (this.selectedId() || !this.store.notice()) return null;
    const status = this.store.errorStatus();
    return status === 401 ? 'signed-out' : status === 403 ? 'forbidden' : null;
  });
  readonly waitingCount = computed(() => (this.store.pendingCountExact() && this.store.pendingCount() > 0 ? this.store.pendingCount() : null));
  readonly waitingRows = computed(() => sortWaiting(this.store.collection().items.filter((item) => item.status === 'pending')).map((item) => this.rowFor(item)));
  readonly decidedGroups = computed(() => groupDecided(this.store.collection().items.filter((item) => item.status !== 'pending'), this.now()).map((group) => ({ label: group.label, rows: group.items.map((item) => this.rowFor(item)) })));
  readonly listNotice = computed<{ tone: 'warning' | 'danger'; title: string; text: string } | null>(() => {
    const notice = this.store.notice();
    if (this.selectedId() || !notice || this.pageBlock()) return null;
    // The list error state already explains a failed load; don't repeat it in a banner.
    if (!this.store.loading() && this.store.loadedView() !== this.store.view()) return null;
    if (this.store.connectionState() === 'unavailable') return { tone: 'warning', title: 'Live updates stopped', text: "New requests may not show up here until you retry." };
    if (notice.startsWith('Pending approval count')) return { tone: 'warning', title: "We couldn't count your waiting requests", text: 'The list may be incomplete. Try again in a moment.' };
    if (notice.startsWith('More approvals')) return { tone: 'warning', title: "We couldn't load more requests", text: 'What is listed is still correct. Try again in a moment.' };
    return { tone: this.store.errorStatus() !== null ? 'danger' : 'warning', title: notice, text: '' };
  });
  readonly detailNotFound = computed(() => this.store.detailError() !== null && this.store.errorStatus() === 404);
  readonly detailNotice = computed<{ tone: 'warning' | 'danger'; title: string; text: string; action: 'refresh' | 'live' | null } | null>(() => {
    const notice = this.store.notice();
    if (!this.selectedId() || !notice || this.store.detailError()) return null;
    const selected = this.store.selected();
    if (this.store.decisionConfirmationRequired() && selected?.status === 'pending') return { tone: 'warning', title: "We're not sure your decision went through", text: 'Refresh to check before deciding again.', action: 'refresh' };
    if (this.store.errorStatus() === 409) return { tone: 'warning', title: 'This request changed somewhere else', text: "It was decided in another tab or device. We've shown its latest status.", action: 'refresh' };
    if (this.store.connectionState() === 'unavailable') return { tone: 'warning', title: 'Live updates stopped', text: 'New requests may not show up until you retry.', action: 'live' };
    return { tone: 'warning', title: notice, text: '', action: this.store.retryAvailable() ? 'refresh' : null };
  });
  readonly drawerTitle = computed(() => { const selected = this.store.selected(); return selected && selected.id === this.selectedId() && !this.store.detailError() ? requestTitle(selected) : 'Request'; });
  readonly drawerDescription = computed(() => { const selected = this.store.selected(); return selected && selected.id === this.selectedId() && !this.store.detailError() ? requestLead(selected, this.now()) : null; });
  readonly panelLabelText = computed(() => panelLabel(this.store.detailError() ? null : this.store.selected()));
  readonly isSaving = computed(() => this.store.saving() || this.decisionInFlight() !== null);
  readonly decisionFooter = computed<{ kind: 'decide'; approval: ApprovalDetail; note: string } | { kind: 'confirm' } | null>(() => {
    const selected = this.store.selected();
    if (!selected || selected.id !== this.selectedId() || selected.status !== 'pending' || this.store.detailError()) return null;
    if (this.store.canDecide(selected)) return { kind: 'decide', approval: selected, note: decisionNote(selected) };
    // While the "We're not sure" notice shows, its Refresh is the only one; the footer takes over once it is dismissed.
    return this.store.decisionConfirmationRequired() && !this.detailNotice() ? { kind: 'confirm' } : null;
  });

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
    this.route.paramMap.subscribe((params) => {
      const id = params.get('id');
      const previous = this.selectedId();
      if (id !== previous) {
        this.routeGeneration += 1; this.decisionInFlight.set(null); this.busyAction.set(null);
        const fresh = this.readReturnFocusState();
        if (fresh.returnFocusId) this.returnFocusState = fresh;
        this.pendingDecisionFocus = fresh.focusDecision ?? null;
      }
      this.selectedId.set(id);
      if (id) void this.openRoute(id, previous !== null && previous !== id);
      else { this.returnFocusState = this.readReturnFocusState(); this.signInReturnId = boundedRequestId(this.readNavigationState()?.['signInReturnId']); this.store.clearDetail(); if (this.returnFocusState.returnFocusRequested) this.scheduleReturnFocus(); }
    });
  }

  /** Router state for a row link, so Close returns focus to that row. */
  openState(approval: ApprovalSummary): ReturnFocusState { return { returnFocusRequested: true, returnFocusId: `approval-${approval.id}` }; }
  /** Opens a request; `focusDecision` (from the row menu) focuses Approve or Decline once it loads. */
  openRequest(approval: ApprovalSummary, focusDecision: DecisionAction | null = null): void {
    if (approval.id === this.selectedId()) {
      // Already open: the URL doesn't change, so focus the requested button (or the panel) here.
      const selected = this.store.selected();
      if (focusDecision && selected?.id === approval.id && this.store.canDecide(selected)) this.focusElement(focusDecision === 'approve' ? 'approval-approve-button' : 'approval-decline-button');
      else this.focusDetailPanel();
      return;
    }
    this.returnFocusState = { returnFocusRequested: true, returnFocusId: `approval-${approval.id}`, focusDecision };
    void this.router.navigate(['/approvals', approval.id], { state: this.returnFocusState });
  }
  inspect(approval: ApprovalSummary, event?: Event): void { const returnFocusId = boundedFocusId((event?.currentTarget as HTMLElement | null)?.id) ?? `approval-${approval.id}`; this.returnFocusState = { returnFocusRequested: true, returnFocusId }; void this.router.navigate(['/approvals', approval.id], { state: this.returnFocusState }); }
  closeDetail(): void { this.routeGeneration += 1; this.decisionInFlight.set(null); this.busyAction.set(null); this.changeDetector.detectChanges(); this.store.clearDetail(); this.selectedId.set(null); void this.router.navigate(['/approvals'], { state: { returnFocusRequested: true, returnFocusId: this.returnFocusState.returnFocusId ?? null } satisfies ReturnFocusState }); }
  /** Following the chat or workflow link leaves the page; drop the detail like Close does. */
  leaveDetail(): void { this.routeGeneration += 1; this.decisionInFlight.set(null); this.busyAction.set(null); this.store.clearDetail(); }
  retryDetail(): void { const id = this.selectedId(); if (id) void this.store.inspect(id); }
  retryDetailRecovery(): void { if (!this.selectedId()) return; const reconciliation = this.store.retry(); this.focusDetailPanel(); void reconciliation.finally(() => this.focusDetailPanel()); }
  async approve(approval: ApprovalDetail): Promise<void> { await this.runDecision(approval, 'approve', () => this.store.approve(approval)); }
  async reject(approval: ApprovalDetail): Promise<void> { await this.runDecision(approval, 'reject', () => this.store.reject(approval)); }
  async showView(view: ApprovalView): Promise<void> { await this.store.setView(view); }
  async loadMore(): Promise<void> { if (!this.store.loadingMore()) await this.store.loadMore(); }
  signIn(): void {
    if (typeof window === 'undefined') return;
    const returnTo = this.signInReturnId ? `/approvals/${this.signInReturnId}` : `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }

  // Compatibility helpers (older templates and stories call these).
  statusLabel(status: ApprovalSummary['status']): string { return this.store.statusLabel(status); }
  executionLabel(status: ApprovalSummary['executionStatus']): string { return this.store.executionLabel(status); }
  actionLabel(approval: ApprovalSummary | ApprovalDetail): string { return approvalActionLabel(approval); }
  leadCopy(approval: ApprovalSummary): string { return approvalLeadCopy(approval); }
  isWorkflow(approval: ApprovalSummary | ApprovalDetail): boolean { return 'origin' in approval && approval.origin === 'manual_workflow_instance'; }
  originLabel(approval: ApprovalSummary | ApprovalDetail): string { return approvalOriginLabel(approval); }
  workflowProposal(approval: ApprovalDetail): WorkflowApprovalProposal | null { return workflowApprovalProposal(approval); }
  workflowRoute(approval: ApprovalSummary | ApprovalDetail): ReadonlyArray<string> { return 'workflowId' in approval && 'workflowInstanceId' in approval ? ['/workflows', approval.workflowId, 'instances', approval.workflowInstanceId] : ['/workflows']; }
  reminderProposal(approval: ApprovalDetail): ReminderProposalDetail | ReminderCommandProposalDetail | null { return isWorkflowApprovalDetail(approval) ? null : approval.proposal; }
  isReminderProposal(proposal: ApprovalProposal): proposal is ReminderProposalDetail | ReminderCommandProposalDetail { return !('workflowDisplayName' in proposal); }
  isCommandProposal(proposal: ApprovalProposal): proposal is ReminderCommandProposalDetail { return isReminderCommandProposal(proposal); }
  commandSummary(_approval: ApprovalDetail, proposal: ReminderCommandProposalDetail): string { return proposal.summary; }
  commandConsequence(proposal: ReminderCommandProposalDetail): string { return reminderCommandConsequence(proposal); }
  formatDate(value: string | null | undefined): string { return value ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value)) : 'Unknown time'; }
  isTerminal(approval: ApprovalSummary): boolean { return approval.status !== 'pending'; }

  private rowFor(approval: ApprovalSummary): RequestRow {
    const pill = statusPill(approval);
    const failed = approval.status === 'approved' && approval.executionStatus === 'failed';
    const icon: AuraIconName = approval.status === 'pending' ? (this.isWorkflow(approval) ? 'workflow' : 'bell')
      : failed ? 'circle-alert' : approval.status === 'approved' ? 'circle-check' : approval.status === 'expired' ? 'clock' : 'circle-x';
    const tone: RequestRow['tone'] = approval.status === 'pending' || approval.status === 'expired' ? 'warn' : failed ? 'bad' : approval.status === 'approved' ? 'ok' : 'neutral';
    return { approval, title: requestTitle(approval), meta: requestMeta(approval, this.now()), pill, outcome: outcomeLabel(approval), icon, tone };
  }

  private async runDecision(approval: ApprovalDetail, action: DecisionAction, decision: () => Promise<boolean>): Promise<void> {
    const routeId = this.selectedId();
    if (routeId !== approval.id || this.decisionInFlight() !== null) return;
    const routeGeneration = this.routeGeneration;
    this.decisionInFlight.set(approval.id);
    this.busyAction.set(action);
    this.changeDetector.detectChanges();
    let reconciled = false;
    try { reconciled = await decision(); }
    finally { if (routeGeneration === this.routeGeneration && this.selectedId() === approval.id && this.decisionInFlight() === approval.id) { this.decisionInFlight.set(null); this.busyAction.set(null); this.changeDetector.detectChanges(); } }
    if (routeGeneration !== this.routeGeneration || this.selectedId() !== approval.id) return;
    const latest = this.store.selected();
    const decided = reconciled || (latest?.id === approval.id && latest.status !== 'pending' && this.store.errorStatus() === null && !this.store.decisionConfirmationRequired());
    if (!decided) return;
    this.announceDecision(approval, action);
    this.openNextWaiting(approval.id);
  }

  /** INBOX-08: a 5s toast with "See decided"; decisions are final, so no Undo. */
  private announceDecision(approval: ApprovalDetail, action: DecisionAction): void {
    const router = this.router;
    const store = this.store;
    this.toast.show({ message: decisionToast(approval, action), tone: 'success', actionLabel: 'See decided', action: () => { void router.navigate(['/approvals']).then(() => store.setView('history')); } });
  }

  /** After a decision the next waiting request opens; with nothing left the panel closes. */
  private openNextWaiting(decidedId: string): void {
    const next = sortWaiting(this.store.pendingCollection().items.filter((item) => item.id !== decidedId && item.status === 'pending'))[0];
    if (!next) { this.returnFocusState = { returnFocusRequested: true, returnFocusId: null }; this.closeDetail(); return; }
    this.returnFocusState = { returnFocusRequested: true, returnFocusId: `approval-${next.id}` };
    void this.router.navigate(['/approvals', next.id], { state: this.returnFocusState });
  }

  private async openRoute(id: string, focusPanel: boolean): Promise<void> {
    const focusDecision = this.pendingDecisionFocus;
    this.pendingDecisionFocus = null;
    const detail = await this.store.inspect(id);
    if (focusDecision) this.forgetDecisionFocus();
    if (!detail || this.selectedId() !== id) return;
    if (focusDecision && this.store.canDecide(detail)) this.focusElement(focusDecision === 'approve' ? 'approval-approve-button' : 'approval-decline-button');
    else if (focusPanel) this.focusDetailPanel();
  }
  /** Drops the one-time focusDecision from history.state so Reload or Back doesn't focus Approve again. */
  private forgetDecisionFocus(): void {
    if (typeof history === 'undefined') return;
    const state = history.state as Record<string, unknown> | null;
    if (!state || state['focusDecision'] === undefined || state['focusDecision'] === null) return;
    try { history.replaceState({ ...state, focusDecision: null }, ''); } catch { /* history unavailable: nothing to forget */ }
  }
  private focusElement(id: string): void { afterNextRender(() => { if (typeof document === 'undefined') return; (document.getElementById(id) as HTMLElement | null)?.focus(); }, { injector: this.injector }); }
  private focusDetailPanel(): void { afterNextRender(() => { if (typeof document === 'undefined' || !this.selectedId()) return; (document.getElementById('approval-detail-panel') as HTMLElement | null)?.focus(); }, { injector: this.injector }); }
  private scheduleReturnFocus(): void {
    afterNextRender(() => {
      if (typeof document === 'undefined') return;
      const target = (this.returnFocusState.returnFocusId ? document.getElementById(this.returnFocusState.returnFocusId) : null) ?? document.querySelector<HTMLElement>('[data-approvals-focus-fallback]');
      (target as HTMLElement | null)?.focus();
    }, { injector: this.injector });
  }
  private readNavigationState(): Record<string, unknown> | null { return (this.router.getCurrentNavigation()?.extras.state ?? (typeof history !== 'undefined' ? history.state : null)) as Record<string, unknown> | null; }
  private readReturnFocusState(): ReturnFocusState { const state = this.readNavigationState(); return { returnFocusRequested: state?.['returnFocusRequested'] === true, returnFocusId: boundedFocusId(state?.['returnFocusId']), focusDecision: boundedDecision(state?.['focusDecision']) }; }
  @HostListener('document:keydown.escape') onEscape(): void { if (this.selectedId()) this.closeDetail(); }
}
