import { A11yModule } from '@angular/cdk/a11y';
import { CdkMenuGroup, CdkMenuItemRadio } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, SimpleChanges, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import {
  AuraThemeService, ButtonComponent, IconButtonComponent, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent,
  MenuSeparatorComponent, MenuTriggerDirective, NotOwnerPageComponent, SkeletonComponent, ToastOutletComponent, type ThemePreference,
} from '@aura/shared/ui';
import { ApprovalStore } from '@aura/aura/governance/approvals';
import { NotificationStore } from '@aura/aura/automation/notifications';
import { ConversationStore } from '@aura/aura/interaction/conversations';
import {
  RECENT_CHAT_LIMIT, SETTINGS_DESTINATION, SHELL_DESTINATIONS, destinationForUrl, hubTabForUrl, initialOf, readRememberedTabs, writeRememberedTabs,
  type ShellDestination,
} from './shell-navigation';
import { CommandBarComponent } from './command-bar/command-bar.component';

/** Apple keyboards use Command (⌘) for the search shortcut; everything else uses Ctrl. */
function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export interface ShellConversationSummary { readonly id: string; readonly title: string; readonly active: boolean; readonly status?: string; readonly archived?: boolean; }

/** What the sidebar knows about the session: still checking, signed in, or not signed in (401, signed out or the check failed). */
export type ShellSessionState = 'checking' | 'signedIn' | 'signedOut';

/** Where focus goes once the phone drawer has closed: the menu button (dismissed) or the page (navigated). */
type DrawerFocusTarget = 'menu' | 'main';

const MOBILE_QUERY = '(max-width: 760px)';

/**
 * Aura Web shell: hub-and-spaces sidebar (drawer at ≤760px), phone top bar, account menu with
 * theme, toast outlet and the non-owner page. Pages render inside <main id="main-content">.
 */
@Component({
  selector: 'aura-shell',
  standalone: true,
  imports: [
    A11yModule, CdkMenuGroup, CdkMenuItemRadio, RouterLink, ButtonComponent, IconButtonComponent, IconComponent,
    MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective, NotOwnerPageComponent, SkeletonComponent, ToastOutletComponent, CommandBarComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './aura-shell.component.html',
  styleUrl: './aura-shell.component.css',
})
export class AuraShellComponent implements OnChanges, OnDestroy {
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly approvals = inject(ApprovalStore);
  readonly notifications = inject(NotificationStore);
  readonly theme = inject(AuraThemeService);
  private readonly session = inject(ConversationStore);

  /** Most recent first; the first five non-archived are listed under Chats. */
  @Input() conversations: ReadonlyArray<ShellConversationSummary> = [];
  @Input() accountName = '';
  /** Kept for the parent's binding; the session store's auth state decides what the sidebar shows (see sessionState). */
  @Input() signedIn = false;
  @Input() signingOut = false;
  /** Signed in with an account that may not open this Aura: show the non-owner page only. */
  @Input() accessDenied = false;
  @Input() mobileOpen = false;
  @Output() readonly newConversation = new EventEmitter<void>();
  @Output() readonly mobileOpenChange = new EventEmitter<boolean>();
  @Output() readonly signOut = new EventEmitter<void>();
  @ViewChild('menuButton', { read: ElementRef }) private readonly menuButton?: ElementRef<HTMLButtonElement>;

  readonly destinations = SHELL_DESTINATIONS;
  readonly primaryDestinations = SHELL_DESTINATIONS.filter((destination) => destination.id !== 'settings');
  readonly settingsDestination = SETTINGS_DESTINATION;
  readonly currentUrl = signal(this.router.url);
  readonly currentDestination = computed(() => destinationForUrl(this.currentUrl()));
  readonly rememberedTabs = signal<Record<string, string>>(readRememberedTabs());
  readonly isMobile = signal(typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches);
  readonly themeOptions: ReadonlyArray<{ value: ThemePreference; label: string; icon: 'monitor' | 'sun' | 'moon' }> = [
    { value: 'system', label: 'Auto', icon: 'monitor' },
    { value: 'light', label: 'Light', icon: 'sun' },
    { value: 'dark', label: 'Dark', icon: 'moon' },
  ];

  /** The search and command bar (Ctrl+K / ⌘K, the sidebar Search button or the phone top bar's search button). */
  readonly commandBarOpen = signal(false);
  readonly shortcutHint = isApplePlatform() ? '⌘K' : 'Ctrl K';

  private commandBarOpener: HTMLElement | null = null;
  private focusTargetOnClose: DrawerFocusTarget | null = null;
  private focusTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly mediaQuery = typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia(MOBILE_QUERY);
  private readonly mediaListener = (event: MediaQueryListEvent): void => {
    this.isMobile.set(event.matches);
    if (!event.matches && this.mobileOpen) this.mobileOpenChange.emit(false);
  };
  private readonly routeSubscription = this.router.events.subscribe((event) => {
    if (!(event instanceof NavigationEnd)) return;
    this.currentUrl.set(event.urlAfterRedirects);
    this.rememberTab(event.urlAfterRedirects);
    if (this.mobileOpen) this.closeDrawer('main');
  });

  constructor() {
    void this.notifications.start();
    void this.approvals.start();
    this.mediaQuery?.addEventListener?.('change', this.mediaListener);
    this.rememberTab(this.router.url);
  }

  ngOnDestroy(): void {
    this.notifications.stop();
    this.approvals.stop();
    this.mediaQuery?.removeEventListener?.('change', this.mediaListener);
    this.routeSubscription.unsubscribe();
    if (this.focusTimer) clearTimeout(this.focusTimer);
    this.focusTimer = null;
  }

  /**
   * From the real session (GET /api/v1/auth/session): 'loading' is checking, 'authenticated' is signed in,
   * anything else (401, signed out, the check failed) is signed out. Checking or signed out, the sidebar
   * shows the plain links only: no New chat, recent chats, counts or account name (SHELL-07, SHELL-08).
   */
  get sessionState(): ShellSessionState {
    const state = this.session.authState();
    if (state === 'loading') return 'checking';
    return state === 'authenticated' ? 'signedIn' : 'signedOut';
  }
  get isSignedIn(): boolean { return this.sessionState === 'signedIn'; }
  get displayName(): string { return this.isSignedIn ? this.accountName.trim() || 'Owner' : 'Not signed in'; }
  get initial(): string { return this.isSignedIn ? initialOf(this.displayName) : '?'; }
  get drawerOpen(): boolean { return this.mobileOpen && this.isMobile(); }
  get recentChats(): ReadonlyArray<ShellConversationSummary> {
    if (!this.isSignedIn) return [];
    return this.conversations.filter((conversation) => !conversation.archived).slice(0, RECENT_CHAT_LIMIT);
  }

  /** Where a sidebar item leads: the hub's last visited tab, else its first. */
  linkFor(destination: ShellDestination): string {
    return (destination.remembersTab && this.rememberedTabs()[destination.id]) || destination.routes[0];
  }

  isCurrent(destination: ShellDestination): boolean { return this.currentDestination()?.id === destination.id; }

  isCurrentChat(id: string): boolean { return this.currentUrl().split(/[?#]/)[0] === `/conversation/${id}`; }

  /** Inbox badge: pending approvals ("Needs you"). */
  inboxCount(): number { return this.isSignedIn && this.approvals.pendingCountReconciled() ? this.approvals.pendingCount() : 0; }

  inboxLabel(): string {
    const count = this.inboxCount();
    if (!count) return 'Inbox';
    const exact = this.approvals.pendingCountExact();
    return `Inbox, ${count}${exact ? '' : ' or more'} ${count === 1 && exact ? 'needs' : 'need'} you`;
  }

  inboxBadge(): string { const count = this.inboxCount(); return count > 99 ? '99+' : this.approvals.pendingCountExact() ? String(count) : `${count}+`; }

  openDrawer(): void { this.mobileOpenChange.emit(true); }

  /**
   * Asks the parent to close the drawer. Once it has closed (and the top bar and page are no longer
   * inert), focus moves to the menu button after Escape, x or the scrim, or to the page after a
   * navigation or new chat, so it never falls to <body> or stays in the hidden drawer.
   */
  closeDrawer(focusTarget: DrawerFocusTarget = 'menu'): void {
    this.focusTargetOnClose = focusTarget;
    this.mobileOpenChange.emit(false);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['mobileOpen'] && !this.mobileOpen && this.focusTargetOnClose) {
      const target = this.focusTargetOnClose;
      this.focusTargetOnClose = null;
      if (this.focusTimer) clearTimeout(this.focusTimer);
      this.focusTimer = setTimeout(() => {
        this.focusTimer = null;
        const element = target === 'main' ? this.host.nativeElement.querySelector<HTMLElement>('#main-content') : this.menuButton?.nativeElement;
        element?.focus();
      }, 0);
    }
  }

  startNewChat(): void {
    this.newConversation.emit();
    if (this.mobileOpen) this.closeDrawer('main');
  }

  setTheme(preference: ThemePreference): void { this.theme.setPreference(preference); }

  /**
   * Opens the command bar and remembers what had focus, so closing it returns there. From inside the
   * phone drawer the drawer closes first (without moving focus) and focus comes back to the menu button.
   */
  openCommandBar(event?: Event): void {
    if (this.commandBarOpen()) return;
    const source = (event?.currentTarget as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
    if (this.drawerOpen) {
      this.focusTargetOnClose = null;
      this.mobileOpenChange.emit(false);
      this.commandBarOpener = this.menuButton?.nativeElement ?? source;
    } else {
      this.commandBarOpener = source && source !== document.body ? source : null;
    }
    this.commandBarOpen.set(true);
  }

  closeCommandBar(): void {
    if (!this.commandBarOpen()) return;
    this.commandBarOpen.set(false);
    const opener = this.commandBarOpener;
    this.commandBarOpener = null;
    // aura-dialog restores focus itself; this covers the shortcut and the drawer case, where focus would fall to <body>.
    setTimeout(() => {
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body)) opener.focus();
    }, 0);
  }

  /** Ctrl+K (Windows, Linux) or ⌘K (Mac) opens search from anywhere except over another modal dialog; pressed again it closes. */
  @HostListener('document:keydown', ['$event'])
  handleShortcut(event: KeyboardEvent): void {
    if (event.key?.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (this.accessDenied || !this.isSignedIn) return;
    if (otherDialogOpen()) return;
    event.preventDefault();
    if (this.commandBarOpen()) this.closeCommandBar();
    else this.openCommandBar();
  }

  /** Escape closes the drawer, unless something inside it (the account menu) already handled the key. */
  @HostListener('document:keydown.escape', ['$event'])
  handleEscape(event: Event): void {
    if (event.defaultPrevented || !this.drawerOpen) return;
    this.closeDrawer('menu');
  }

  private rememberTab(url: string): void {
    const destination = destinationForUrl(url);
    const tab = hubTabForUrl(url);
    if (!destination?.remembersTab || !tab || this.rememberedTabs()[destination.id] === tab) return;
    const next = { ...this.rememberedTabs(), [destination.id]: tab };
    this.rememberedTabs.set(next);
    writeRememberedTabs(next);
  }
}

/** True when a modal dialog other than the command bar's own is open; Ctrl/⌘K then does nothing. */
function otherDialogOpen(): boolean {
  return Array.from(document.querySelectorAll('dialog[open]')).some((dialog) => !dialog.closest('aura-command-bar'));
}
