import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, ViewChild, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Location } from '@angular/common';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import {
  AuraInputDirective, AuraToastService, BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent,
  IconButtonComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective,
  NotOwnerPageComponent, PillComponent, StatePanelComponent, StatusMessageComponent, TruncateComponent,
} from '@aura/shared/ui';
import { filter, map } from 'rxjs';
import { AllChatsPageComponent } from './chat/all-chats/all-chats-page.component';
import { askAboutDroppedNotice, askAboutNotice, clearAskAboutHistoryState, keepAskAboutDocumentsListed, parseAskAboutState, type AskAboutHandoff } from './chat/ask-about-handoff';
import { ChatComposerComponent } from './chat/composer/chat-composer.component';
import { ChatDetailsDrawerComponent } from './chat/details/chat-details-drawer.component';
import { RunDetailsDialogComponent } from './chat/details/run-details-dialog.component';
import { NewChatWelcomeComponent } from './chat/new-chat/new-chat-welcome.component';
import { ChatThreadComponent } from './chat/thread/chat-thread.component';
import { ConversationAttachmentStore } from './conversation-attachments';
import { ConversationStore } from './conversation-store';

/** The notice the app shell shows after a chat link answered 404 (app.component.ts `syncConversationRoute`). */
export const CHAT_NOT_FOUND_ROUTE_NOTICE = 'That conversation is no longer available. Your current draft is still here.';
export const CHAT_RENAME_MAX = 255;

/** Which full-page state the chat route shows. `chat` is the normal thread + composer. */
export type ChatPageState = 'all-chats' | 'loading' | 'sign-in' | 'session-ended' | 'forbidden' | 'error' | 'not-found' | 'chat';

export function chatPageState(input: {
  readonly view: string | null;
  readonly authState: string;
  readonly hadSession: boolean;
  readonly notFound: boolean;
}): ChatPageState {
  if (input.view === 'all') return 'all-chats';
  switch (input.authState) {
    case 'loading': return 'loading';
    case 'unauthenticated': return input.hadSession ? 'session-ended' : 'sign-in';
    case 'forbidden': return 'forbidden';
    case 'error': return 'error';
  }
  return input.notFound ? 'not-found' : 'chat';
}

/** Rename validation: trimmed, required, at most 255 characters. Returns the error text or null. */
export function chatRenameError(value: string): string | null {
  const title = value.trim();
  if (!title) return 'Give the chat a name.';
  if (title.length > CHAT_RENAME_MAX) return `Keep the name under ${CHAT_RENAME_MAX + 1} characters.`;
  return null;
}

/**
 * Where focus goes when a dialog closes: the first candidate that is still on the page, shown and focusable.
 * A menu item or a button inside a hidden pane can open a dialog and be gone by the time it closes.
 */
export function visibleFocusTarget(...candidates: ReadonlyArray<HTMLElement | null | undefined>): HTMLElement | null {
  const isVisibleFocusable = (element: HTMLElement | null | undefined): element is HTMLElement => {
    if (!element || !element.isConnected || element.hidden || element.hasAttribute('disabled') || element.getAttribute('aria-hidden') === 'true' || element.tabIndex < 0) return false;
    if (typeof window === 'undefined') return true;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse';
  };
  return candidates.find(isVisibleFocusable) ?? null;
}

/** The app shell's phone menu button: the last place focus can go when nothing in the chat is left to take it. */
export const SHELL_NAVIGATION_TRIGGER = '[aria-label="Open menu"]';

/**
 * Set once an owner session has been seen in this tab. A later sign-out is then an expired session
 * ("Your session ended"); a cold visit without one gets the plain "Sign in" card instead.
 */
let ownerSessionSeen = false;
/** The last run-inspector request this tab has answered, so re-creating the page never reopens it. */
let handledInspectorRequest = 0;
/** The last navigation whose "Ask about this collection" handoff was applied, so it is applied once. */
let handledAskAboutNavigation = -1;

/** Test seam: forget the tab-wide flags above. */
export function resetChatPanelTabState(): void { ownerSessionSeen = false; handledInspectorRequest = 0; handledAskAboutNavigation = -1; }

/**
 * The chat route (`/conversation`, `/conversation/:id`, and the All chats view at `?view=all`).
 * A thin composition: the header, the page states and the banners live here; the thread, the composer,
 * the new-chat welcome, the details drawer and the run details dialog are their own components.
 */
@Component({
  selector: 'aura-conversation-panel',
  standalone: true,
  imports: [
    RouterLink, AllChatsPageComponent, ChatThreadComponent, ChatComposerComponent, NewChatWelcomeComponent, ChatDetailsDrawerComponent,
    RunDetailsDialogComponent, ButtonComponent, IconButtonComponent, MenuTriggerDirective, MenuComponent, MenuItemComponent,
    MenuSeparatorComponent, PillComponent, BadgeComponent, TruncateComponent, FieldComponent, AuraInputDirective, StatusMessageComponent,
    LoadingStateComponent, ErrorStateComponent, EmptyStateComponent, StatePanelComponent, NotOwnerPageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (pageState()) {
      @case ('all-chats') {
        <aura-all-chats />
      }
      @case ('loading') {
        <div class="page-state">
          <h1 class="sr-only">Chat</h1>
          <aura-loading-state label="Opening your chats…" skeleton="text" [count]="3" />
        </div>
      }
      @case ('sign-in') {
        <div class="page-state centered">
          <h1 class="sr-only">Chat</h1>
          <aura-state-panel layout="centered" border="solid" icon="lock" title="Sign in to continue"
            message="Your chats are private. Sign in to see them and keep chatting.">
            <button auraButton variant="primary" type="button" (click)="signIn()">Sign in</button>
          </aura-state-panel>
        </div>
      }
      @case ('session-ended') {
        <div class="page-state centered">
          <h1 class="sr-only">Chat</h1>
          <aura-state-panel layout="centered" border="solid" icon="lock" title="Your session ended"
            message="Sign in again to see your chats. Nothing was changed." mode="status">
            <button auraButton variant="primary" type="button" (click)="signIn()">Sign in again</button>
            <p class="state-note">You'll come back to this page after signing in.</p>
          </aura-state-panel>
        </div>
      }
      @case ('forbidden') {
        <aura-not-owner-page [accountName]="store.accountName() ?? ''" [busy]="signingOut()" (signOut)="signOut()" />
      }
      @case ('error') {
        <div class="page-state centered">
          <h1 class="sr-only">Chat</h1>
          <aura-error-state title="We couldn't load Aura"
            message="Aura can't reach its server right now. Your draft is still here. Try again when you're ready."
            (retry)="store.load()" />
        </div>
      }
      @case ('not-found') {
        <div class="page-state centered">
          <h1 class="sr-only">Chat</h1>
          <aura-empty-state icon="search" title="We can't find this chat"
            message="It may have been deleted, or the link is wrong. Archived chats are under All chats with &quot;Show archived&quot; on.">
            <div class="state-actions">
              <a auraButton variant="primary" routerLink="/conversation" [queryParams]="{ view: 'all' }" icon="arrow-left">Back to Chats</a>
              <button auraButton type="button" icon="plus" (click)="newChat()">New chat</button>
            </div>
          </aura-empty-state>
        </div>
      }
      @case ('chat') {
        <section class="chat" [attr.aria-labelledby]="showWelcome() ? null : 'chat-title'">
          @if (!isDraft()) {
            <header class="chat-header">
              <button auraIconButton type="button" class="back" icon="arrow-left" aria-label="Back to Chats" title="Back to Chats" (click)="goBack()"></button>
              @if (renaming()) {
                <form class="rename" (submit)="saveRename($event)" (keydown.escape)="cancelRename(); $event.stopPropagation()">
                  <aura-field label="Chat name" for="chat-rename" [hideLabel]="true" [error]="renameError()" help="Enter saves · Esc cancels">
                    <input #renameInput auraInput id="chat-rename" type="text" autocomplete="off" [maxLength]="renameMax"
                      [value]="renameValue()" [attr.aria-busy]="renameSaving() ? 'true' : null"
                      (input)="onRenameInput($event)" />
                  </aura-field>
                  <button auraButton type="submit" size="sm" variant="primary" [busy]="renameSaving()">{{ renameSaving() ? 'Saving…' : 'Save' }}</button>
                  <button auraButton type="button" size="sm" variant="ghost" [disabled]="renameSaving()" (click)="cancelRename()">Cancel</button>
                </form>
                <h1 id="chat-title" class="sr-only">{{ selected().title }}</h1>
              } @else {
                <h1 id="chat-title" class="title"><aura-truncate [text]="selected().title" /></h1>
                <div class="pills">
                  @if (assistantOff()) {
                    <aura-pill tone="warning">{{ assistantName() }} is off</aura-pill>
                  } @else {
                    <aura-pill class="assistant" tone="accent" [dot]="false">{{ assistantName() }}</aura-pill>
                  }
                  @if (pinned()) { <aura-pill tone="neutral" [dot]="false"><span class="sr-only">This chat is </span>Pinned</aura-pill> }
                  @if (archived()) { <aura-pill tone="neutral" [dot]="false">Archived</aura-pill> }
                </div>
              }
              <span class="spacer"></span>
              <button auraIconButton type="button" icon="info" aria-label="Chat details" title="Chat details"
                [attr.aria-pressed]="detailsOpen()" [class.pressed]="detailsOpen()" (click)="toggleDetails()"></button>
              <button #menuButton auraIconButton type="button" icon="ellipsis" aria-label="Chat menu" title="Chat menu" [auraMenuTriggerFor]="chatMenu"></button>
              <ng-template #chatMenu>
                <aura-menu aria-label="Chat menu">
                  @if (archived()) {
                    <button auraMenuItem icon="undo" (triggered)="restore()">Restore</button>
                  } @else {
                    <button auraMenuItem icon="pencil" (triggered)="startRename()">Rename</button>
                  }
                  @if (!archived()) {
                    <button auraMenuItem icon="pin" (triggered)="togglePin()">
                      @if (pinned()) { Unpin } @else { Pin to top <aura-badge kind="new" label="New" /> }
                    </button>
                  }
                  @if (!archived()) {
                    <button auraMenuItem icon="archive" (triggered)="archive()">Archive</button>
                  }
                  <aura-menu-separator />
                  <button auraMenuItem icon="list-checks" (triggered)="openRunDetails(latestRunId())">
                    <span class="menu-two-line">Details (advanced)<span class="menu-hint">{{ archived() ? 'Read-only: no stop or retry' : 'Answers, models and tool activity' }}</span></span>
                  </button>
                </aura-menu>
              </ng-template>
            </header>
          } @else if (!showWelcome()) {
            <h1 id="chat-title" class="sr-only">New chat</h1>
          }

          @if (!online()) {
            <div class="strip">
              <aura-status-message tone="warning" icon="triangle-alert" title="You're offline." live="assertive">
                Your draft is still here and stays in this browser. We'll reconnect automatically.
              </aura-status-message>
            </div>
          }

          @if (archived()) {
            <div class="strip">
              <aura-status-message tone="info" icon="archive" title="This chat is archived.">
                It's read-only until you restore it. It's hidden from your recent chats.
                <span class="banner-action">
                  <button auraButton type="button" size="sm" [busy]="restoring()" (click)="restore()">{{ restoring() ? 'Restoring…' : 'Restore chat' }}</button>
                </span>
              </aura-status-message>
            </div>
          } @else if (assistantOff()) {
            <div class="strip">
              <aura-status-message tone="warning" [title]="assistantName() + ' is turned off.'">
                Pick another assistant to keep chatting. Your earlier answers stay here.
                <span class="banner-action">
                  <button auraButton type="button" size="sm" (click)="pickAnotherAssistant()">Pick another assistant</button>
                  @if (store.selectedAgent().profileId; as profileId) {
                    <a auraButton size="sm" variant="ghost" [routerLink]="['/agents', profileId]">Turn it on in Assistants</a>
                  }
                </span>
              </aura-status-message>
            </div>
          }

          @if (showWelcome()) {
            <div class="welcome-scroll">
              <aura-new-chat-welcome>
                <aura-chat-composer [autofocus]="true" [showOptions]="false" [sendBlockedReason]="sendBlockedReason()" />
              </aura-new-chat-welcome>
            </div>
          } @else {
            <aura-chat-thread class="thread" (openRunDetails)="openRunDetails($event)" />
            <aura-chat-composer class="composer" [sendBlockedReason]="sendBlockedReason()" />
          }
        </section>

        <aura-chat-details-drawer [open]="detailsOpen()" (closed)="detailsOpen.set(false)" />
        <aura-run-details-dialog [open]="runDetailsOpen()" [runId]="runDetailsId()" (closed)="closeRunDetails()" />
      }
    }
  `,
  styles: [`
    :host {
      display: flex;
      flex-direction: column;
      height: 100dvh;
      min-height: 0;
      min-width: 0;
      background: var(--canvas);
      color: var(--text);
    }

    /* Full-page states (signed out, error, not found) */
    .page-state { flex: 1 1 auto; overflow-y: auto; padding: var(--space-12) var(--gutter); }
    .page-state.centered { display: flex; align-items: center; justify-content: center; }
    .page-state.centered > * { width: 100%; max-width: 520px; }
    .state-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: center; }
    .state-note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; flex-basis: 100%; }

    /* The chat itself: header, strips, thread (scrolls), composer */
    .chat { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; min-width: 0; }

    .chat-header {
      align-items: center;
      border-bottom: 1px solid var(--border);
      box-sizing: border-box;
      display: flex;
      flex: 0 0 auto;
      gap: var(--space-2);
      min-height: var(--topbar-height);
      padding: var(--space-2) var(--space-6);
    }
    .chat-header .back { display: none; }
    .title { flex: 0 1 auto; font: var(--text-card-title); margin: 0; min-width: 0; }
    .pills { align-items: center; display: flex; flex: 0 1 auto; gap: var(--space-2); min-width: 0; overflow: hidden; }
    .pills aura-pill { flex: 0 0 auto; white-space: nowrap; }
    .spacer { flex: 1 1 auto; }
    .chat-header .pressed { background: var(--surface-sunken); }

    .rename { align-items: flex-start; display: flex; flex: 1 1 auto; flex-wrap: wrap; gap: var(--space-2); min-width: 0; }
    .rename aura-field { flex: 1 1 240px; min-width: 0; max-width: 480px; }
    .rename button { margin-top: 4px; }

    .menu-two-line { display: flex; flex-direction: column; }
    .menu-hint { color: var(--text-muted); font: var(--text-meta); }

    .strip { flex: 0 0 auto; margin: var(--space-3) auto 0; max-width: 808px; padding: 0 var(--space-6); width: 100%; box-sizing: border-box; }
    .banner-action { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }

    .thread { flex: 1 1 auto; min-height: 0; }
    .composer { flex: 0 0 auto; }
    .welcome-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; }

    /* Phone: the chat fills the screen under the shell's top bar, with Back to Chats in its header. */
    @media (max-width: 760px) {
      :host { height: calc(100dvh - var(--topbar-height)); }
      .chat-header { padding: var(--space-1) var(--space-2); gap: var(--space-1); }
      .chat-header .back { display: inline-flex; }
      .title { font: var(--text-label); font-size: 15px; }
      .pills { display: none; }
      .strip { padding: 0 var(--space-4); }
      .page-state { padding: var(--space-8) var(--space-4); }
    }
  `],
})
export class ConversationPanelComponent {
  readonly store = inject(ConversationStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly toasts = inject(AuraToastService);
  private readonly injector = inject(Injector);

  @ViewChild(ChatComposerComponent) private composer?: ChatComposerComponent;
  @ViewChild('renameInput') private renameInput?: ElementRef<HTMLInputElement>;
  @ViewChild('menuButton', { read: ElementRef }) private menuButton?: ElementRef<HTMLElement>;

  readonly renameMax = CHAT_RENAME_MAX;
  readonly view = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('view'))), { initialValue: null });
  private readonly hadSession = signal(ownerSessionSeen);
  readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  readonly signingOut = signal(false);

  readonly selected = computed(() => this.store.selected());
  readonly isDraft = computed(() => this.selected().id.startsWith('draft-'));
  readonly archived = computed(() => Boolean(this.selected().archivedAt));
  readonly pinned = computed(() => Boolean(this.selected().pinned));
  readonly showWelcome = computed(() => this.isDraft() && this.selected().turns.length === 0);
  readonly assistantName = computed(() => this.store.selectedAgent().displayName || 'Aura');
  readonly assistantOff = computed(() => !this.isDraft() && this.store.selectedAgent().status === 'disabled');
  readonly notFound = computed(() => this.store.notice() === CHAT_NOT_FOUND_ROUTE_NOTICE);
  readonly pageState = computed(() => chatPageState({ view: this.view(), authState: this.store.authState(), hadSession: this.hadSession(), notFound: this.notFound() }));
  readonly sendBlockedReason = computed(() => {
    if (!this.online()) return 'You can send once you\'re back online.';
    if (this.assistantOff()) return 'Send is off until you pick an assistant that\'s turned on.';
    return null;
  });

  readonly detailsOpen = signal(false);
  readonly runDetailsOpen = signal(false);
  readonly runDetailsId = signal<string | null>(null);
  readonly renaming = signal(false);
  readonly renameValue = signal('');
  readonly renameError = signal<string | null>(null);
  readonly renameSaving = signal(false);
  readonly restoring = signal(false);

  private requestedBranchId: string | null = null;
  private lastRoutedConversationId: string | null = null;
  private lastBranchUrlId: string | null = null;
  /** What had focus when run details opened, so closing the dialog can put it back (or somewhere visible). */
  private runDetailsOpener: HTMLElement | null = null;

  constructor() {
    effect(() => {
      if (this.store.authState() !== 'authenticated') return;
      ownerSessionSeen = true;
      this.hadSession.set(true);
    });
    // Leaving a chat closes its overlays and any half-done rename.
    effect(() => {
      this.store.selectedId();
      untracked(() => { this.renaming.set(false); this.renameError.set(null); this.detailsOpen.set(false); });
    });
    effect(() => {
      const request = this.store.runInspectorRequested();
      if (request <= handledInspectorRequest) return;
      handledInspectorRequest = request;
      const focusId = untracked(() => this.store.runInspectorFocusId());
      queueMicrotask(() => this.openRunDetails(focusId ?? this.latestRunId()));
    });
    this.watchConnection();
    this.keepBranchInUrl();
    this.recoverOrphanedEdits();
    this.watchAskAboutHandoff();
  }

  latestRunId(): string | null { return this.selected().currentRun?.id ?? this.selected().runs.at(-1)?.id ?? null; }

  // Header and menu --------------------------------------------------------------------------

  toggleDetails(): void { this.detailsOpen.update((open) => !open); }

  openRunDetails(runId: string | null): void {
    if (!this.runDetailsOpen() && typeof document !== 'undefined') {
      this.runDetailsOpener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    }
    this.detailsOpen.set(false);
    this.runDetailsId.set(runId);
    this.runDetailsOpen.set(true);
  }

  /**
   * The dialog puts focus back on whatever opened it when it can. When that is gone or hidden (a closed menu item,
   * a pane hidden on a phone), focus goes to the chat menu button, then to the shell's menu button, never to nowhere.
   */
  closeRunDetails(): void {
    this.runDetailsOpen.set(false);
    const opener = this.runDetailsOpener;
    this.runDetailsOpener = null;
    if (typeof document === 'undefined') return;
    setTimeout(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && visibleFocusTarget(active)) return;
      const navigationTrigger = document.querySelector<HTMLElement>(SHELL_NAVIGATION_TRIGGER);
      visibleFocusTarget(opener, this.menuButton?.nativeElement, navigationTrigger)?.focus();
    });
  }

  /** Phone Back (CHAT-32): back to the previous page in Aura when there is one, otherwise to All chats. */
  goBack(): void {
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
    else void this.router.navigate(['/conversation'], { queryParams: { view: 'all' } });
  }

  startRename(): void {
    if (this.archived() || this.isDraft()) return;
    this.renameValue.set(this.selected().title);
    this.renameError.set(null);
    this.renaming.set(true);
    queueMicrotask(() => { const input = this.renameInput?.nativeElement; input?.focus(); input?.select(); });
  }

  onRenameInput(event: Event): void {
    this.renameValue.set((event.target as HTMLInputElement).value);
    this.renameError.set(null);
  }

  cancelRename(): void {
    if (this.renameSaving()) return;
    this.renaming.set(false);
    this.renameError.set(null);
    queueMicrotask(() => this.menuButton?.nativeElement.focus());
  }

  async saveRename(event?: Event): Promise<void> {
    event?.preventDefault();
    if (this.renameSaving()) return;
    const error = chatRenameError(this.renameValue());
    if (error) { this.renameError.set(error); return; }
    const id = this.selected().id;
    const previous = this.selected().title;
    const title = this.renameValue().trim();
    if (title === previous) { this.renaming.set(false); return; }
    this.renameSaving.set(true);
    const saved = await this.store.renameConversation(id, title).catch(() => false);
    this.renameSaving.set(false);
    if (!saved) { this.renameError.set('Couldn\'t rename the chat. Try again.'); return; }
    this.renaming.set(false);
    this.toasts.undo('Chat renamed.', () => void this.store.renameConversation(id, previous));
  }

  async togglePin(): Promise<void> {
    const id = this.selected().id;
    const pinned = !this.pinned();
    try {
      await this.store.setPinned(id, pinned);
      this.toasts.undo(pinned ? 'Pinned to the top of your chats.' : 'Unpinned.', () => void this.store.setPinned(id, !pinned).catch(() => this.pinFailed(id, !pinned)));
    } catch { this.pinFailed(id, pinned); }
  }

  private pinFailed(id: string, pinned: boolean): void {
    this.toasts.show({
      message: pinned ? 'Couldn\'t pin the chat.' : 'Couldn\'t unpin the chat.', tone: 'danger', actionLabel: 'Try again',
      action: () => void this.store.setPinned(id, pinned).catch(() => this.pinFailed(id, pinned)),
    });
  }

  async archive(): Promise<void> {
    const id = this.selected().id;
    if (await this.store.archiveConversation(id)) this.toasts.undo('Chat archived.', () => void this.restore(id, false));
    else this.toasts.show({ message: 'Couldn\'t archive the chat.', tone: 'danger', actionLabel: 'Try again', action: () => void this.archive() });
  }

  async restore(id = this.selected().id, announce = true): Promise<void> {
    if (this.restoring()) return;
    this.restoring.set(true);
    const restored = await this.store.restoreConversation(id).catch(() => false);
    this.restoring.set(false);
    if (restored && announce) this.toasts.show({ message: 'Chat restored.', tone: 'success' });
    if (!restored) this.toasts.show({ message: 'Couldn\'t restore the chat.', tone: 'danger', actionLabel: 'Try again', action: () => void this.restore(id, announce) });
  }

  pickAnotherAssistant(): void { this.composer?.openOptions(); }

  // Page states ------------------------------------------------------------------------------

  signIn(): void { this.store.login(); }

  async signOut(): Promise<void> {
    this.signingOut.set(true);
    ownerSessionSeen = false;
    this.hadSession.set(false);
    try { await this.store.logout(); } finally { this.signingOut.set(false); }
  }

  newChat(): void {
    this.store.create();
    // Opening the draft again clears the "no longer available" notice.
    this.store.select(this.store.selectedId());
    void this.router.navigateByUrl('/conversation');
  }

  // Effects kept from the old panel ----------------------------------------------------------

  private watchConnection(): void {
    if (typeof window === 'undefined') return;
    const offline = (): void => this.online.set(false);
    const online = (): void => {
      if (!this.online()) this.toasts.show({ message: 'Back online.', tone: 'success' });
      this.online.set(true);
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    inject(DestroyRef).onDestroy(() => { window.removeEventListener('offline', offline); window.removeEventListener('online', online); });
  }

  /** `?branch=` deep links: open that answer version once it is known, then keep the URL in step with the open version. */
  private keepBranchInUrl(): void {
    effect(() => {
      const conversationId = this.store.selectedId();
      const branch = this.store.selectedBranch();
      if (conversationId !== this.lastRoutedConversationId) {
        this.lastRoutedConversationId = conversationId;
        const branchId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('branch') : null;
        this.requestedBranchId = branchId && /^[A-Za-z0-9_-]{1,128}$/u.test(branchId) ? branchId : null;
      }
      if (this.requestedBranchId) {
        const requested = this.requestedBranchId;
        const summary = branch.summaries.find((item) => item.id === requested);
        const contentLoaded = summary?.headMessageId === null || summary?.headMessageId === undefined
          ? branch.activeId === requested
          : untracked(() => this.store.selected().turns.some((turn) => turn.id === summary.headMessageId));
        if (summary && branch.error) this.requestedBranchId = null;
        else if (summary) {
          if (branch.activeId !== requested || !contentLoaded) {
            if (!branch.loading) void this.store.selectBranch(requested);
            return;
          }
          this.requestedBranchId = null;
        } else if (branch.loading) return;
        else if (branch.error || branch.summaries.length > 0) this.requestedBranchId = null;
        else return;
      }
      this.syncBranchUrl(branch.activeId);
    });
  }

  private syncBranchUrl(branchId: string | null): void {
    if (typeof window === 'undefined' || this.lastBranchUrlId === branchId) return;
    this.lastBranchUrlId = branchId;
    const url = new URL(window.location.href);
    if (url.searchParams.get('view') === 'all') return;
    if (branchId && /^[A-Za-z0-9_-]{1,128}$/u.test(branchId)) url.searchParams.set('branch', branchId);
    else url.searchParams.delete('branch');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }

  /**
   * "Ask about this collection" (Files): router state `auraAskAbout` opens a draft with those files attached.
   * Read once per navigation (the one that built this page, or a later one that reuses it), then dropped
   * from history so a reload or Back never applies it again. Without the state nothing changes.
   */
  private watchAskAboutHandoff(): void {
    const current = untracked(() => this.router.currentNavigation());
    if (current) this.takeAskAbout(current.id, current.extras.state);
    else this.takeAskAbout(null, typeof window === 'undefined' ? undefined : window.history.state);
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => {
      const navigation = untracked(() => this.router.lastSuccessfulNavigation());
      if (navigation) this.takeAskAbout(navigation.id, navigation.extras.state);
      clearAskAboutHistoryState();
    });
  }

  private takeAskAbout(navigationId: number | null, state: unknown): void {
    if (navigationId !== null && navigationId <= handledAskAboutNavigation) return;
    const handoff = parseAskAboutState(state);
    if (!handoff) return;
    if (navigationId !== null) handledAskAboutNavigation = navigationId;
    clearAskAboutHistoryState();
    this.openAskAboutDraft(handoff);
  }

  private openAskAboutDraft(handoff: AskAboutHandoff): void {
    this.store.create();
    const draftId = this.store.selectedId();
    const selection = handoff.documentIds.map((documentId) => ({ kind: 'document' as const, documentId }));
    this.store.setDraftAttachmentsFor(draftId, selection);
    // A composer already on the page keeps its own picks; hand it the new ones too.
    const picker = this.injector.get(ConversationAttachmentStore);
    picker.setSelected(selection);
    keepAskAboutDocumentsListed(this.injector.get(DocumentsStore), () => {
      const attached = this.store.attachmentsFor(draftId);
      return handoff.documentIds.filter((id) => attached.some((item) => item.kind === 'document' && item.documentId === id));
    }, this.injector, (unlisted) => {
      // Files the list can't show would keep Send blocked: take them off and say so.
      const kept = this.store.attachmentsFor(draftId).filter((item) => item.kind !== 'document' || !unlisted.includes(item.documentId));
      this.store.setDraftAttachmentsFor(draftId, kept);
      if (this.store.selectedId() === draftId) picker.setSelected(kept);
      this.toasts.show({ message: askAboutDroppedNotice(handoff.documentIds.length - unlisted.length, handoff.documentIds.length) });
    });
    this.toasts.show({ message: askAboutNotice(handoff.label) });
    afterNextRender(() => this.composer?.focus(), { injector: this.injector });
  }

  /** An edit whose message disappeared (for example after a version could not load) is kept aside, never lost. */
  private recoverOrphanedEdits(): void {
    effect(() => {
      const branch = this.store.selectedBranch();
      const editingMessageId = branch.editingMessageId;
      if (!editingMessageId || branch.loading || this.requestedBranchId) return;
      const sourceVisible = this.store.selected().turns.some((turn) => turn.id === editingMessageId && turn.role === 'user');
      if (!sourceVisible) untracked(() => this.store.recoverOrphanedEdit());
    });
  }
}
