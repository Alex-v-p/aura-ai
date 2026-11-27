import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AgentStore, isBuiltInAuraAgent, type AgentReference } from '@aura/aura/interaction/agents';
import { ConversationStore } from '@aura/aura/interaction/conversations';
import { AuraToastService, ButtonComponent, ChipComponent, IconComponent, LoadingStateComponent, PageComponent } from '@aura/shared/ui';
import { TODAY_TOAST, TODAY_UNDO_MS, formatTodayTime, type TodayAskError, type TodayAskRequest, type TodayLiveState as CardLiveState, type TodayReminderItem, type TodaySnoozeRequest } from './cards/today-card-models';
import { TodayAskComponent } from './cards/today-ask.component';
import { TodayBriefingComponent } from './cards/today-briefing.component';
import { TodayLiveStatusComponent } from './cards/today-live-status.component';
import { TodayNeedsYouComponent } from './cards/today-needs-you.component';
import { TodayPickUpComponent } from './cards/today-pick-up.component';
import { TodayRemindersComponent } from './cards/today-reminders.component';
import { TodayRunningComponent } from './cards/today-running.component';
import { TodayScheduleComponent } from './cards/today-schedule.component';
import {
  todayDateLabel,
  todayEventsLeft,
  todayGreeting,
  todayScheduleDateLabel,
  todaySummaryLine,
  toTodayApprovalItem,
  toTodayBriefing,
  toTodayLiveState,
  toTodayMemoryItem,
  toTodayRecentItems,
  toTodayReminderItem,
  toTodayRunningItem,
  toTodayScheduleEvents,
  toTodayUpdateItem,
} from './daily-action-aggregation';
import { TodayDataService } from './data/today-data.service';

/** Live updates must be gone this long before the 'Reconnecting…' strip shows (TODAY-13). */
export const TODAY_RECONNECT_GRACE_MS = 5000;

/** The caught-up suggestions (W2TodayCaughtUp). 'fill' puts the text in the ask box. */
export interface TodayCaughtUpSuggestion { readonly label: string; readonly fill?: string; readonly route?: string }
export const TODAY_CAUGHT_UP_SUGGESTIONS: ReadonlyArray<TodayCaughtUpSuggestion> = [
  { label: 'Plan my week', fill: 'Plan my week' },
  { label: 'Set a reminder', route: '/reminders' },
  { label: 'Start research', route: '/research' },
  { label: 'Add a file', route: '/documents' },
];

/**
 * Today (TODAY-01, 13, 14, 15): greeting, summary line and ask box, then Needs you, Reminders and
 * Pick up where you left off, with Schedule, Morning briefing and Running now in the side column.
 * Data comes from `TodayDataService`; the cards in `cards/` are presentational.
 */
@Component({
  selector: 'aura-daily-action-page',
  standalone: true,
  imports: [
    RouterLink, PageComponent, ButtonComponent, ChipComponent, IconComponent, LoadingStateComponent,
    TodayAskComponent, TodayBriefingComponent, TodayLiveStatusComponent, TodayNeedsYouComponent, TodayPickUpComponent, TodayRemindersComponent, TodayRunningComponent, TodayScheduleComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `daily-action` is the hook the e2e and Storybook a11y specs scope to.
  host: { class: 'daily-action' },
  template: `
    <aura-page>
      @switch (access()) {
        @case ('checking') {
          <div class="gate" aria-busy="true">
            <h1 class="sr-only">Today</h1>
            <aura-loading-state label="Checking your session…" skeleton="text" [count]="2" />
          </div>
        }
        @case ('signed-out') {
          <section class="gate aura-card" aria-labelledby="today-gate-h">
            <span class="gate-ico"><aura-icon name="lock" [size]="20" /></span>
            <h1 id="today-gate-h">Your session ended</h1>
            <p class="gate-text">Sign in again to see your Today. Nothing was changed.</p>
            <p class="gate-text">Your reminders, decisions and chats are private to you.</p>
            <div class="gate-actions">
              <button auraButton type="button" variant="primary" icon="user" (click)="signIn()">Sign in again</button>
            </div>
            <p class="gate-hint">You'll come back to this page after signing in.</p>
          </section>
        }
        @case ('signed-in') {
          <aura-today-live-status [state]="liveState()" [loadedAtLabel]="loadedAtLabel()" (retry)="retryLive()" />

          <header class="hello">
            <p class="date">{{ dateLabel() }}</p>
            <h1 id="today-heading">{{ greeting() }}</h1>
            <p class="summary" aria-live="polite">{{ summary() }}</p>
          </header>

          <aura-today-ask #askBox [busy]="askBusy()" [error]="askError()" [offline]="offline()" (ask)="ask($event)" />

          <div class="today-grid">
            <div class="main-col">
              @if (caughtUp()) {
                <section class="caught-up aura-card" aria-labelledby="today-caught-up-h">
                  <h2 id="today-caught-up-h">You're all caught up</h2>
                  <p class="caught-up-text">Nothing needs you, no reminders are due and nothing is running. Pick up a recent chat below, or try one of these:</p>
                  <div class="chips">
                    @for (suggestion of suggestions; track suggestion.label) {
                      <button auraChip type="button" (click)="useSuggestion(suggestion, askBox)">{{ suggestion.label }}</button>
                    }
                  </div>
                </section>
              } @else {
                <aura-today-needs-you
                  [approvalsStatus]="data.approvalsState().status"
                  [approvals]="approvalItems()"
                  [approvalsTotal]="approvalItems().length"
                  [memorySuggestions]="memoryItems()"
                  [updatesStatus]="data.updatesState().status"
                  [updates]="updateItems()"
                  [updatesTotal]="updatesTotal()"
                  [offline]="offline()"
                  (inspect)="inspect($event)"
                  (approve)="approve($event)"
                  (decline)="decline($event)"
                  (checkAgain)="checkAgain()"
                  (dismiss)="dismissApproval($event)"
                  (markRead)="markRead($event)"
                  (remember)="remember($event)"
                  (dontRemember)="dontRemember($event)"
                  (retryApprovals)="data.approvalsState().retry()"
                  (retryUpdates)="data.updatesState().retry()" />
              }

              <aura-today-reminders
                [status]="data.remindersState().status"
                [stale]="data.remindersState().stale"
                [dueToday]="dueToday()"
                [dueTodayTotal]="dueTodayTotal()"
                [laterStatus]="data.remindersState().status"
                [later]="later()"
                [laterTotal]="laterTotal()"
                [canSnooze]="data.canSnooze()"
                [offline]="offline()"
                [now]="now()"
                (complete)="complete($event)"
                (snooze)="snooze($event)"
                (refreshItem)="refreshReminder($event)"
                (retry)="data.remindersState().retry()"
                (retryLater)="data.remindersState().retry()" />

              <aura-today-pick-up
                [status]="data.pickUpState().status"
                [items]="recentItems()"
                (retry)="data.pickUpState().retry()"
                (newChat)="newChat()" />
            </div>

            <aside class="side-col" aria-label="Your day">
              <aura-today-schedule
                [status]="scheduleStatus()"
                [dateLabel]="scheduleDate()"
                [events]="scheduleEvents()"
                (retry)="data.scheduleState().retry()" />
              <aura-today-briefing
                [status]="data.briefingState().status"
                [briefing]="briefing()"
                (retry)="data.briefingState().retry()" />
              <aura-today-running
                [status]="data.runningState().status"
                [items]="runningItems()"
                [total]="runningTotal()"
                (retry)="data.runningState().retry()" />
            </aside>
          </div>
        }
        @default {
          <section class="gate aura-card" aria-labelledby="today-gate-h">
            <span class="gate-ico warn"><aura-icon name="shield-check" [size]="20" /></span>
            <h1 id="today-gate-h">Today isn't available right now</h1>
            <p class="gate-text">You're signed in, but Aura couldn't open your private space. You don't need to sign in again.</p>
            <div class="gate-actions">
              <a auraButton routerLink="/settings" icon="settings">Open settings</a>
              <button auraButton type="button" variant="ghost" icon="plus" (click)="newChat()">Start a new chat instead</button>
            </div>
            <details class="gate-advanced">
              <summary>Advanced</summary>
              <p>Your session is active, but your private workspace refused access ({{ access() === 'forbidden' ? '403' : 'session check failed' }}). This is not something a retry fixes. If it keeps happening, check Settings › Advanced.</p>
            </details>
          </section>
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; min-width: 0; width: 100%; }

    .hello { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .date { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .hello h1 { color: var(--text); font: var(--text-page-title); letter-spacing: -.01em; margin: 0; overflow-wrap: anywhere; }
    .summary { color: var(--text-muted); margin: 0; max-width: 65ch; overflow-wrap: anywhere; }

    .today-grid { align-items: start; display: grid; gap: var(--space-6); grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); min-width: 0; }
    .main-col, .side-col { display: flex; flex-direction: column; gap: var(--space-8); min-width: 0; }
    .side-col { gap: var(--space-4); }

    .caught-up { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .caught-up h2 { font: var(--text-card-title); margin: 0; }
    .caught-up-text { color: var(--text-muted); margin: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }

    .gate { align-self: center; box-sizing: border-box; display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-8); max-width: 560px; min-width: 0; width: 100%; }
    .gate h1 { color: var(--text); font: var(--text-section); margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    .gate-ico { align-items: center; background: var(--accent-subtle); border-radius: var(--r-md); color: var(--accent-text); display: inline-flex; height: 40px; justify-content: center; width: 40px; }
    .gate-ico.warn { background: var(--warning-surface); color: var(--warning-text); }
    .gate-text { color: var(--text-muted); margin: 0; }
    .gate-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .gate-hint { color: var(--text-muted); font: var(--text-meta); margin: var(--space-1) 0 0; }
    .gate-advanced { color: var(--text-muted); font: var(--text-meta); margin-top: var(--space-3); }
    .gate-advanced summary { cursor: pointer; display: inline-flex; font-weight: 600; min-height: 24px; align-items: center; }
    .gate-advanced summary:focus-visible { border-radius: 4px; outline: 2px solid var(--focus); outline-offset: 2px; }
    .gate-advanced p { margin: var(--space-2) 0 0; }

    @media (max-width: 760px) {
      .today-grid { grid-template-columns: minmax(0, 1fr); }
      .main-col { gap: var(--space-6); }
      .hello h1 { font-size: 1.5rem; }
      .gate { margin-top: var(--space-4); }
      .gate-advanced summary { min-height: 44px; }
    }
  `],
})
export class DailyActionPageComponent implements OnInit {
  readonly data = inject(TodayDataService);
  private readonly conversations = inject(ConversationStore);
  private readonly agents = inject(AgentStore);
  private readonly router = inject(Router);
  private readonly toasts = inject(AuraToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly suggestions = TODAY_CAUGHT_UP_SUGGESTIONS;
  readonly now = computed(() => this.data.now());
  readonly greeting = computed(() => todayGreeting(this.now()));
  readonly dateLabel = computed(() => todayDateLabel(this.now()));
  readonly access = computed(() => this.data.access());
  readonly offline = computed(() => this.data.live() === 'offline');

  // ---- Summary line --------------------------------------------------------
  readonly openApprovals = computed(() => this.data.approvalsState().status === 'ready' ? this.data.approvals().filter((approval) => !approval.expired).length : 0);
  readonly memoryCount = computed(() => this.data.memoryState().status === 'ready' ? this.data.memorySuggestions().length : 0);
  readonly summary = computed(() => {
    if (this.data.approvalsState().status === 'loading' && this.data.memoryState().status === 'loading') return 'Getting your day ready…';
    return todaySummaryLine(this.openApprovals(), this.memoryCount(), todayEventsLeft(this.data.schedule(), this.now()));
  });

  // ---- Needs you -----------------------------------------------------------
  private readonly pendingDecisions = signal<Readonly<Record<string, 'approve' | 'decline'>>>({});
  readonly approvalItems = computed(() => {
    const pending = this.pendingDecisions();
    return this.data.approvals().map((approval) => toTodayApprovalItem(approval, this.now(), pending[approval.id] ?? null));
  });
  readonly updateItems = computed(() => this.data.updates().map((update) => toTodayUpdateItem(update, this.now())));
  readonly memoryItems = computed(() => this.data.memoryState().status === 'ready' ? this.data.memorySuggestions().map(toTodayMemoryItem) : []);
  readonly updatesTotal = computed(() => this.data.needsYou().unreadCount);

  // ---- Reminders -----------------------------------------------------------
  private readonly snoozeStates = signal<Readonly<Record<string, TodayReminderItem['snoozeState']>>>({});
  readonly dueToday = computed(() => this.data.reminders().today.map((row) => toTodayReminderItem(row, this.now(), this.snoozeStates()[row.key] ?? 'idle')));
  readonly later = computed(() => this.data.reminders().later.map((row) => toTodayReminderItem(row, this.now(), this.snoozeStates()[row.key] ?? 'idle')));
  readonly dueTodayTotal = computed(() => this.data.reminders().today.length + this.data.reminders().moreToday);
  readonly laterTotal = computed(() => this.data.reminders().later.length + this.data.reminders().moreLater);

  // ---- Pick up, side column ------------------------------------------------
  readonly recentItems = computed(() => toTodayRecentItems(this.data.pickUp(), this.now()));
  readonly scheduleStatus = computed(() => this.data.schedule().available ? this.data.schedule().status : 'disconnected');
  readonly scheduleDate = computed(() => todayScheduleDateLabel(this.data.schedule()));
  readonly scheduleEvents = computed(() => toTodayScheduleEvents(this.data.schedule()));
  readonly briefing = computed(() => toTodayBriefing(this.data.briefing(), this.now()));
  readonly runningItems = computed(() => this.data.running().items.map(toTodayRunningItem));
  readonly runningTotal = computed(() => this.data.running().items.length + this.data.running().moreRunning);

  /** Nothing needs you, nothing is due today and nothing runs: the W2TodayCaughtUp state. */
  readonly caughtUp = computed(() => {
    const ready = [this.data.approvalsState(), this.data.updatesState(), this.data.memoryState(), this.data.remindersState(), this.data.runningState()].every((state) => state.status === 'ready');
    return ready && !this.data.approvals().length && !this.data.updates().length && !this.memoryItems().length && !this.data.reminders().today.length && !this.data.running().items.length;
  });

  // ---- Live strip (TODAY-13) -------------------------------------------------
  private readonly reconnectShown = signal(false);
  readonly liveState = computed<CardLiveState>(() => {
    const state = toTodayLiveState(this.data.live());
    return state === 'reconnecting' && !this.reconnectShown() ? 'connected' : state;
  });
  readonly loadedAtLabel = computed(() => formatTodayTime(this.now()));

  // ---- Ask box (TODAY-02) ----------------------------------------------------
  readonly askBusy = signal(false);
  readonly askError = signal<TodayAskError>(null);

  constructor() {
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
      const reconnecting = this.data.live() === 'reconnecting';
      untracked(() => {
        if (!reconnecting) { if (graceTimer) clearTimeout(graceTimer); graceTimer = null; this.reconnectShown.set(false); return; }
        if (!graceTimer && !this.reconnectShown()) graceTimer = setTimeout(() => { graceTimer = null; this.reconnectShown.set(true); }, TODAY_RECONNECT_GRACE_MS);
      });
    });
    let stripVisible = false;
    effect(() => {
      const visible = this.liveState() !== 'connected';
      untracked(() => {
        if (stripVisible && !visible) this.toasts.show({ message: TODAY_TOAST.backOnline, tone: 'success' });
        stripVisible = visible;
      });
    });
    inject(DestroyRef).onDestroy(() => { if (graceTimer) clearTimeout(graceTimer); this.data.stop(); });
  }

  ngOnInit(): void { this.data.start(); }

  // ---- Page actions ----------------------------------------------------------
  signIn(): void { this.conversations.login(); }
  newChat(): void { this.conversations.create(); void this.router.navigateByUrl('/conversation'); }
  retryLive(): void { this.data.retryLive(); }

  async ask(request: TodayAskRequest): Promise<void> {
    if (this.askBusy()) return;
    this.askError.set(null);
    if (this.offline()) { this.askError.set('offline'); return; }
    if (request.research) {
      // The research page owns depth and budget; it reads the question from navigation state.
      void this.router.navigate(['/research'], { state: { question: request.text } });
      return;
    }
    if (request.files.length) {
      // Files need the chat's own upload flow, so the question waits in a new chat's composer.
      this.conversations.create();
      this.conversations.updateDraft(request.text);
      void this.router.navigateByUrl('/conversation');
      this.toasts.show({ message: 'Your question is in a new chat. Add your files there with Add files, then send.' });
      return;
    }
    this.askBusy.set(true);
    const starting = this.toasts.show({ message: TODAY_TOAST.startingChat });
    try {
      // Today has no chat composer, which is what normally supplies Aura's current revision to a new
      // chat; without it the store refuses to send. Resolve it here and hand it over explicitly.
      const agent = await this.defaultAgent();
      if (!agent) throw new Error('The built-in Aura assistant is unavailable.');
      await this.conversations.startWithPrompt(request.text, { agent });
      const id = this.conversations.selectedId();
      void this.router.navigateByUrl(id.startsWith('draft-') ? '/conversation' : `/conversation/${id}`);
    } catch {
      starting.dismiss();
      this.askError.set(this.offline() ? 'offline' : 'failed');
    } finally {
      this.askBusy.set(false);
    }
  }

  /** The built-in Aura assistant's current revision, loading the assistant list when it isn't there yet. */
  private async defaultAgent(): Promise<AgentReference | null> {
    const current = (): AgentReference | null => {
      const aura = this.agents.activeAgents().find(isBuiltInAuraAgent);
      return aura?.revisions.find((revision) => revision.revisionId === aura.currentRevisionId) ?? null;
    };
    if (!current()) await this.agents.load();
    return current();
  }

  useSuggestion(suggestion: TodayCaughtUpSuggestion, ask: TodayAskComponent): void {
    if (suggestion.route) { void this.router.navigateByUrl(suggestion.route); return; }
    ask.text.set(suggestion.fill ?? suggestion.label);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLTextAreaElement>('aura-today-ask textarea')?.focus());
  }

  inspect(id: string): void { void this.data.inspect(id); }
  checkAgain(): void { void this.data.checkAgain(); }
  dismissApproval(id: string): void { this.data.dismissApproval(id); }

  approve(id: string): Promise<void> { return this.decide(id, 'approve'); }
  decline(id: string): Promise<void> { return this.decide(id, 'decline'); }

  async markRead(id: string): Promise<void> {
    try {
      await this.data.markRead(id);
      this.toasts.show({ message: TODAY_TOAST.markedRead, actionLabel: 'Open updates', action: () => void this.router.navigateByUrl('/notifications') });
    } catch { /* The row shows "Couldn't mark as read." */ }
  }

  /**
   * The cards already ran the 5 second Undo window before emitting, so these save straight away.
   * A failure comes back on the row (the memory error line, or the reminder's doneError).
   */
  remember(id: string): void { this.data.remember(id).catch(() => undefined); }
  dontRemember(id: string): void { this.data.dontRemember(id).catch(() => undefined); }
  complete(key: string): void { this.data.complete(key).catch(() => undefined); }
  refreshReminder(key: string): void { void this.data.refreshReminder(key); }

  /**
   * Snooze saves at once (RemindersApi.snooze), then the toast offers Undo, which snoozes back to
   * the original time. Same rule as the Reminders page: Undo is only offered while that original
   * time is still ahead. For a reminder that is already overdue (the usual thing to snooze) the
   * toast just confirms the new time, since moving it back would put it straight into the past.
   * The time is checked again when Undo runs, in case it passed while the toast was showing.
   */
  async snooze(request: TodaySnoozeRequest): Promise<void> {
    const row = [...this.data.reminders().today, ...this.data.reminders().later].find((item) => item.key === request.id);
    const undoTo = row ? row.snoozedFrom ?? row.dueAt : null;
    this.setSnoozeState(request.id, 'saving');
    try {
      await this.data.snooze(request.id, request.until);
      this.setSnoozeState(request.id, 'idle');
    } catch {
      this.setSnoozeState(request.id, 'error');
      return;
    }
    const message = TODAY_TOAST.snoozed(request.option, new Date(request.until));
    if (undoTo === null || !isAhead(undoTo)) { this.toasts.show({ message, tone: 'success' }); return; }
    this.toasts.show({
      message,
      tone: 'success',
      durationMs: TODAY_UNDO_MS,
      actionLabel: 'Undo',
      action: () => { void this.undoSnooze(request.id, undoTo, request.until); },
    });
  }

  /**
   * Undo has its own outcome: a failure leaves the snoozed time in place, so the row goes back to
   * normal (not the snooze error, whose Try again would snooze forward again) and a toast says so,
   * with Try again for the undo itself.
   */
  private async undoSnooze(key: string, undoTo: string, snoozedUntil: string): Promise<void> {
    if (!isAhead(undoTo)) {
      this.toasts.show({ message: `It can't move back to ${formatTodayTime(new Date(undoTo))}: that time has passed.`, tone: 'danger' });
      return;
    }
    this.setSnoozeState(key, 'saving');
    try {
      await this.data.snooze(key, undoTo);
      this.setSnoozeState(key, 'idle');
    } catch {
      this.setSnoozeState(key, 'idle');
      this.toasts.show({
        message: `Couldn't undo the snooze. It's due at ${formatTodayTime(new Date(snoozedUntil))}.`,
        tone: 'danger',
        actionLabel: 'Try again',
        action: () => { void this.undoSnooze(key, undoTo, snoozedUntil); },
      });
    }
  }

  private setSnoozeState(key: string, state: TodayReminderItem['snoozeState']): void {
    this.snoozeStates.update((current) => ({ ...current, [key]: state }));
  }

  private async decide(id: string, decision: 'approve' | 'decline'): Promise<void> {
    const subject = this.data.approvals().find((approval) => approval.id === id)?.title ?? 'This request';
    this.pendingDecisions.update((current) => ({ ...current, [id]: decision }));
    try {
      await (decision === 'approve' ? this.data.approve(id) : this.data.decline(id));
      this.toasts.show({
        message: decision === 'approve' ? TODAY_TOAST.approved(subject) : TODAY_TOAST.declined(subject),
        tone: 'success',
        actionLabel: 'View',
        action: () => void this.router.navigateByUrl(`/approvals/${id}`),
      });
    } catch { /* The card shows the outcome (unknown, changed, failed or expired). */ } finally {
      this.pendingDecisions.update((current) => { const next = { ...current }; delete next[id]; return next; });
    }
  }
}

/** True while `iso` is still in the future (the Undo-a-snooze rule, as on the Reminders page). */
function isAhead(iso: string): boolean {
  return Date.parse(iso) > Date.now();
}
