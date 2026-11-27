import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, signal, untracked, Injector } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { AuraShellComponent, type ShellConversationSummary } from './shell/aura-shell.component';
import { RECENT_CHAT_LIMIT } from './shell/shell-navigation';
import { AURA_MANAGEMENT_SESSION, ConversationStore, type Conversation } from '@aura/aura/interaction/conversations';

/**
 * Store members the UI2 contract adds (docs/redesign/contracts.md). They may not exist yet on this
 * branch, so the shell reads them optionally and falls back to what the store has today.
 */
type ShellConversationSource = ConversationStore & {
  readonly recentConversations?: (limit: number) => ReadonlyArray<Conversation>;
  readonly accountName?: () => string | null;
};

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [AuraShellComponent, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<aura-shell [conversations]="conversationSummaries()" [accountName]="accountName()" [signedIn]="store.authenticated()" [signingOut]="signingOut()" [accessDenied]="accessDenied()" [mobileOpen]="mobileNavigationOpen()" (newConversation)="createConversation()" (mobileOpenChange)="mobileNavigationOpen.set($event)" (signOut)="signOut()"><router-outlet /></aura-shell>`,
})
export class AppComponent implements OnDestroy {
  readonly store = inject(ConversationStore);
  private readonly shellSource: ShellConversationSource = this.store;
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly managementSession = inject(AURA_MANAGEMENT_SESSION);
  private readonly lazyResetDisposers = new Map<string, () => void>();
  readonly mobileNavigationOpen = signal(false);
  readonly signingOut = signal(false);
  readonly accountName = computed(() => this.shellSource.accountName?.()?.trim() || this.store.session()?.principal.displayName?.trim() || '');
  /** Signed in with an account that may not open this Aura ('forbidden' arrives with the UI2 store contract). */
  readonly accessDenied = computed(() => (this.store.authState() as string) === 'forbidden');
  /** Pinned first, then by activity, when the store offers it; one extra slot covers the unsaved draft. */
  private readonly shellConversations = computed(() => this.shellSource.recentConversations?.(RECENT_CHAT_LIMIT + 1) ?? this.store.conversations());
  readonly conversationSummaries = computed((): ReadonlyArray<ShellConversationSummary> => this.shellConversations().filter((conversation) => !conversation.id.startsWith('draft-')).map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    active: conversation.id === this.store.selectedId(),
    archived: Boolean(conversation.archivedAt),
    status: this.store.runStates()[conversation.id] === 'working' ? 'Working' : this.store.runStates()[conversation.id] === 'error' ? 'Needs attention' : undefined,
  })));
  private readonly routedConversationId = signal<string | null | undefined>(this.conversationIdFromUrl(this.router.url));
  private readonly routeSyncReady = signal(false);
  private routeSyncSequence = 0;
  private readonly routeSubscription = this.router.events.subscribe((event) => { if (event instanceof NavigationEnd) { this.routeSyncSequence += 1; this.routeSyncReady.set(false); this.routedConversationId.set(this.conversationIdFromUrl(event.urlAfterRedirects)); void this.registerLazyResetHandler(event.urlAfterRedirects); } });
  private readonly routeEffect = effect(() => { const routeId = this.routedConversationId(); const sequence = this.routeSyncSequence; if (routeId === undefined || this.store.loading()) return; untracked(() => { void this.syncConversationRoute(routeId, sequence); }); });
  private readonly persistedRouteEffect = effect(() => { const selectedId = this.store.selectedId(); const routeId = this.routedConversationId(); const persistedDraftId = this.store.lastPersistedDraftId(); const bareConversationRoute = routeId === null && this.router.url.split('?')[0] === '/conversation'; const matchingDraftRoute = routeId !== undefined && routeId === persistedDraftId; if (!this.routeSyncReady() || selectedId.startsWith('draft-') || (!bareConversationRoute && !matchingDraftRoute)) return; void this.router.navigate(['/conversation', selectedId], { replaceUrl: true }); });

  constructor() {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('fixture') === 'error') {
      this.store.failNextLocalReply();
    }
  }
  async signOut(): Promise<void> { if (this.signingOut()) return; this.signingOut.set(true); try { await this.store.logout(); } finally { this.signingOut.set(false); } }
  createConversation(): void { this.store.create(); void this.router.navigateByUrl('/conversation'); }
  ngOnDestroy(): void { this.routeSubscription.unsubscribe(); this.routeEffect.destroy(); this.persistedRouteEffect.destroy(); for (const dispose of this.lazyResetDisposers.values()) dispose(); this.lazyResetDisposers.clear(); }
  private async syncConversationRoute(routeId: string | null, sequence: number): Promise<void> {
    const isCurrent = (): boolean => sequence === this.routeSyncSequence && this.routedConversationId() === routeId;
    if (!isCurrent()) return;
    try {
      if (routeId === null) { this.store.selectDraftForRoute(); return; }
      const selection = await this.store.selectFromRoute(routeId, isCurrent);
      if (!isCurrent() || selection.status === 'stale' || selection.status === 'selected') return;
      if (selection.status !== 'not_found') { this.store.showRouteNotice(selection.error.message); return; }
      this.store.selectDraftForRoute();
      this.store.showRouteNotice('That conversation is no longer available. Your current draft is still here.');
      await this.router.navigateByUrl('/conversation', { replaceUrl: true });
    } finally { if (isCurrent()) this.routeSyncReady.set(true); }
  }
  private conversationIdFromUrl(url: string): string | null | undefined {
    const segments = this.router.parseUrl(url).root.children['primary']?.segments ?? [];
    if (segments[0]?.path !== 'conversation') return undefined;
    return segments[1]?.path ?? null;
  }
  private async registerLazyResetHandler(url: string): Promise<void> {
    const path = url.split('?')[0];
    const key = path.startsWith('/research') ? 'research' : path.startsWith('/artifacts') ? 'artifacts' : path.startsWith('/tasks') ? 'tasks' : null;
    if (!key || this.lazyResetDisposers.has(key)) return;
    if (key === 'research') { const module = await import('@aura/aura/knowledge/research'); const store = this.injector.get(module.ResearchStore); this.lazyResetDisposers.set(key, this.managementSession.registerLazyResetHandler?.(() => store.resetSessionState()) ?? (() => undefined)); }
    if (key === 'artifacts') { const module = await import('@aura/aura/knowledge/artifacts'); const store = this.injector.get(module.ArtifactsStore); this.lazyResetDisposers.set(key, this.managementSession.registerLazyResetHandler?.(() => store.resetSessionState()) ?? (() => undefined)); }
    if (key === 'tasks') { const module = await import('@aura/aura/activity/tasks'); const store = this.injector.get(module.TasksStore); this.lazyResetDisposers.set(key, this.managementSession.registerLazyResetHandler?.(() => store.resetSessionState()) ?? (() => undefined)); }
  }
}
