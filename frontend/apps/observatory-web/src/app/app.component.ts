import { ChangeDetectionStrategy, Component, DestroyRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationStart, Router, RouterOutlet } from '@angular/router';
import {
  EvaluationWorkspaceStore,
  HealthSummaryStore,
  ObsAuthStatePageComponent,
  ObsBottomNavComponent,
  ObsLiveAlertCounts,
  ObsRefreshService,
  ObsShellHeaderComponent,
  ObservatoryStore,
  OperationsWorkspaceStore,
  consumeAuthRecoveryMarker,
  obsAuthCopy,
  obsConnectionStatus,
  obsUpdatedText,
  type ObsConnectionKind,
} from '@aura/observatory';
import { AuraThemeService, AuraToastService, ToastOutletComponent } from '@aura/shared/ui';
import { ObsTitleStrategy } from './title-strategy';

const UPDATED_TICK_MS = 30_000;
const HEADING_FOCUS_ATTEMPTS = 60;

/** The path of a router URL without query or fragment: query-only changes keep scroll and focus. */
export function obsUrlPath(url: string): string { return url.split(/[?#]/, 1)[0] || '/'; }

/**
 * Observatory shell (OBS-H-01..11): top header with the four tabs, account menu, phone bottom
 * bar and <main id="main-content"> with the routed page. Until the owner session is accepted
 * the whole page is a sign-in state under a brand-only header. Pages own their data loading;
 * the shell only starts the session, keeps the header's status and moves focus.
 */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ObsShellHeaderComponent, ObsBottomNavComponent, ObsAuthStatePageComponent, ToastOutletComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host {
      background: var(--canvas);
      color: var(--text);
      display: flex;
      flex-direction: column;
      min-height: 100dvh;
      overflow-x: clip;
    }

    .skip-link {
      background: var(--text);
      border-radius: 0 0 var(--r-sm) var(--r-sm);
      color: var(--canvas);
      font: var(--text-label);
      left: 12px;
      padding: 10px 14px;
      position: fixed;
      top: 0;
      transform: translateY(-120%);
      transition: transform .15s;
      z-index: 100;
    }

    .skip-link:focus { transform: translateY(0); }

    main {
      display: block;
      flex: 1 1 auto;
      min-width: 0;
    }

    main:focus { outline: none; }

    /* The phone bottom bar (64px) must never cover the end of a page. */
    @media (max-width: 760px) {
      main.signed-in { padding-bottom: calc(64px + env(safe-area-inset-bottom)); }
    }
  `],
  template: `
    <a class="skip-link" href="#main-content" (click)="skipToMain($event)">Skip to content</a>

    <obs-shell-header
      [signedIn]="signedIn()"
      [problemsCount]="problemsCount()"
      [connection]="connection()"
      [updatedText]="updatedText()"
      [refreshing]="refresh.busy()"
      [refreshDisabled]="refreshDisabled()"
      [signingOut]="signingOut()"
      (refresh)="refreshNow()"
      (reconnect)="reconnectLive()"
      (signOut)="signOut()"
    />

    <main id="main-content" tabindex="-1" [class.signed-in]="signedIn()">
      @if (signedIn()) {
        <router-outlet />
      } @else {
        <obs-auth-state-page
          [state]="store.authState()"
          [returnPath]="returnPath()"
          [busy]="signingOut()"
          (retryLogout)="retryLogout()"
          (retrySession)="retryAuthentication()"
          (signOut)="retryLogout()"
        />
      }
    </main>

    @if (signedIn()) {
      <obs-bottom-nav [problemsCount]="problemsCount()" />
    }
    <aura-toast-outlet />
  `,
})
export class AppComponent {
  readonly store = inject(ObservatoryStore);
  readonly operationsStore = inject(OperationsWorkspaceStore);
  readonly refresh = inject(ObsRefreshService);
  private readonly healthSummary = inject(HealthSummaryStore);
  private readonly evaluationStore = inject(EvaluationWorkspaceStore);
  private readonly liveAlertCounts = inject(ObsLiveAlertCounts);
  private readonly router = inject(Router);
  private readonly titles = inject(ObsTitleStrategy);
  private readonly toasts = inject(AuraToastService);
  private readonly destroyRef = inject(DestroyRef);
  /** Applies the saved theme (Automatic / Light / Dark) before the first page renders. */
  readonly theme = inject(AuraThemeService);

  @ViewChild(ObsAuthStatePageComponent) private authPage?: ObsAuthStatePageComponent;
  private readonly now = signal(Date.now());
  readonly signingOut = signal(false);
  readonly reconnecting = signal(false);
  readonly signedIn = computed(() => this.store.authState() === 'authenticated');

  readonly lastUpdatedAt = computed(() => this.refresh.lastUpdatedAt() ?? this.store.snapshot().lastUpdatedAt);
  readonly connection = computed(() => obsConnectionStatus({
    snapshotState: this.store.snapshot().state,
    liveDisconnected: this.store.liveDisconnected(),
    reconnecting: this.reconnecting(),
    lastUpdatedAt: this.lastUpdatedAt(),
    now: this.now(),
  }));
  readonly updatedText = computed(() => obsUpdatedText({
    kind: this.connection().kind,
    refreshing: this.refresh.busy(),
    lastUpdatedAt: this.lastUpdatedAt(),
    now: this.now(),
  }));
  /** Refresh waits for the first check to finish. */
  readonly refreshDisabled = computed(() => this.connection().kind === 'connecting' && !this.lastUpdatedAt());
  /** Problems tab count: failures today, from the Health summary. */
  readonly problemsCount = computed(() => this.healthSummary.summary()?.today.failures ?? null);

  private lastFocusedAuthState = 'checking';
  private focusAuthenticatedLandmark = false;
  private focusAfterNavigation = false;
  private fromInPageTabs = false;
  private lastPath: string | null = null;
  private previousConnection: ObsConnectionKind | null = null;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), UPDATED_TICK_MS);
    this.destroyRef.onDestroy(() => clearInterval(tick));

    // Session boundary and focus between sign-in states (kept from the earlier shell).
    effect(() => {
      const state = this.store.authState();
      untracked(() => {
        if (state !== 'authenticated') this.clearSessionData();
        if (state === 'authenticated') this.titles.restore();
        else this.titles.showOverride(obsAuthCopy(state).title.replace(/…$/, ''));
        if (state === 'checking') {
          this.focusAuthenticatedLandmark = this.lastFocusedAuthState !== 'checking';
          this.lastFocusedAuthState = 'checking';
          return;
        }
        if (state === 'authenticated') {
          const shouldFocus = this.focusAuthenticatedLandmark;
          this.focusAuthenticatedLandmark = false;
          this.lastFocusedAuthState = 'authenticated';
          // A new session must not show the previous session's Problems count.
          void this.healthSummary.refresh();
          if (shouldFocus) setTimeout(() => document.getElementById('main-content')?.focus(), 0);
          return;
        }
        this.reconnecting.set(false);
        if (state === this.lastFocusedAuthState) return;
        this.lastFocusedAuthState = state;
        setTimeout(() => this.authPage?.focus(), 0);
      });
    });

    // "Reconnecting" ends when live updates are back (or fail again); say so once.
    effect(() => {
      const kind = this.connection().kind;
      untracked(() => {
        const wasDown = this.previousConnection === 'disconnected' || this.reconnecting();
        if (this.reconnecting() && !this.store.liveDisconnected() && this.store.snapshot().state !== 'disconnected') this.reconnecting.set(false);
        if (wasDown && kind === 'working' && this.signedIn()) this.toasts.show({ message: 'Live updates are back', tone: 'success' });
        this.previousConnection = kind;
      });
    });

    // Scroll to the top and focus the new page's heading when the path changes. Query-only
    // changes (filters, periods) keep both; Back/Forward (popstate) keeps focus where it is.
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.focusAfterNavigation = event.navigationTrigger === 'imperative';
        // A route tab inside a page (Problems, run page, alerts hub) keeps keyboard users in
        // the tab strip: no heading focus, no scroll jump.
        this.fromInPageTabs = typeof document !== 'undefined' && !!document.activeElement?.closest('aura-tabs');
        return;
      }
      if (!(event instanceof NavigationEnd)) return;
      const path = obsUrlPath(event.urlAfterRedirects);
      const changed = this.lastPath !== null && path !== this.lastPath;
      this.lastPath = path;
      const focus = this.focusAfterNavigation;
      const fromTabs = this.fromInPageTabs;
      this.focusAfterNavigation = false;
      this.fromInPageTabs = false;
      if (!changed || fromTabs) return;
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, left: 0 });
      if (focus && this.signedIn()) this.focusPageHeading();
    });

    void this.store.start(consumeAuthRecoveryMarker());
  }

  /** Pages (and the Health summary behind the Problems count) reload on revision() and settle. */
  refreshNow(): void {
    if (this.refresh.busy()) return;
    // The shared snapshot (header badge, technical details) reloads here; pages reload their
    // own data on revision().
    void this.store.refresh();
    this.refresh.request();
  }

  reconnectLive(): void {
    this.reconnecting.set(true);
    this.store.reconnectLive();
    this.store.reconnectEvaluationLive();
  }

  async signOut(): Promise<void> {
    if (this.signingOut()) return;
    // The next sign-in opens Health (board W2ObsHStatesApp, "Signed out").
    await this.router.navigateByUrl('/health');
    await this.runLogout();
  }

  retryLogout(): void { void this.runLogout(); }
  retryAuthentication(): void { this.store.retryAuthentication(); }

  returnPath(): string {
    return typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  }

  skipToMain(event: Event): void {
    event.preventDefault();
    document.getElementById('main-content')?.focus();
  }

  /** The session ended: drop everything the previous session loaded into app-wide stores. */
  private clearSessionData(): void {
    this.operationsStore.disconnect();
    this.evaluationStore.clear();
    this.healthSummary.clear();
    this.liveAlertCounts.reset();
  }

  private async runLogout(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    try { await this.store.logout(); } finally { this.signingOut.set(false); }
  }

  private focusPageHeading(attempt = 0): void {
    if (typeof document === 'undefined') return;
    const main = document.getElementById('main-content');
    const heading = main?.querySelector<HTMLElement>('h1');
    if (!heading && attempt < HEADING_FOCUS_ATTEMPTS) {
      const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (callback: () => void) => setTimeout(callback, 16);
      nextFrame(() => this.focusPageHeading(attempt + 1));
      return;
    }
    const target = heading ?? main;
    if (!target) return;
    if (target === heading && !heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    target.focus();
  }
}
