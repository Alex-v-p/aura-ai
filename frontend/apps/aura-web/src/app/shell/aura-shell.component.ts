import { A11yModule } from '@angular/cdk/a11y';
import { CdkMenuGroup, CdkMenuItemRadio } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, SimpleChanges, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import {
  AuraThemeService, ButtonComponent, IconButtonComponent, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent,
  MenuSeparatorComponent, MenuTriggerDirective, NotOwnerPageComponent, ToastOutletComponent, type ThemePreference,
} from '@aura/shared/ui';
import { ApprovalStore } from '@aura/aura/governance/approvals';
import { NotificationStore } from '@aura/aura/automation/notifications';
import {
  RECENT_CHAT_LIMIT, SETTINGS_DESTINATION, SHELL_DESTINATIONS, destinationForUrl, hubTabForUrl, initialOf, readRememberedTabs, writeRememberedTabs,
  type ShellDestination,
} from './shell-navigation';

export interface ShellConversationSummary { readonly id: string; readonly title: string; readonly active: boolean; readonly status?: string; readonly archived?: boolean; readonly agentProfileId?: string; readonly modelId?: string; readonly latestRunStatus?: string; }
export interface ShellConversationFilters { readonly q?: string; readonly agentProfileId?: string; readonly modelId?: string; readonly runStatus?: string; readonly archiveState: 'active' | 'archived' | 'all'; readonly activityFrom?: string; readonly activityTo?: string; }
export type ShellConversationAction = { readonly id: string; readonly action: 'rename' | 'archive' | 'restore' | 'inspect'; readonly title?: string; readonly focusId?: string };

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
    MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective, NotOwnerPageComponent, ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './aura-shell.component.html',
  styleUrl: './aura-shell.component.css',
})
export class AuraShellComponent implements OnChanges, OnDestroy {
  private readonly router = inject(Router);
  readonly approvals = inject(ApprovalStore);
  readonly notifications = inject(NotificationStore);
  readonly theme = inject(AuraThemeService);

  /** Most recent first; the first five non-archived are listed under Chats. */
  @Input() conversations: ReadonlyArray<ShellConversationSummary> = [];
  @Input() accountName = '';
  @Input() signedIn = false;
  @Input() signingOut = false;
  /** Signed in with an account that may not open this Aura: show the non-owner page only. */
  @Input() accessDenied = false;
  @Input() mobileOpen = false;
  @Output() readonly newConversation = new EventEmitter<void>();
  @Output() readonly conversationSelected = new EventEmitter<string>();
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

  private restoreFocusOnClose = false;
  private readonly mediaQuery = typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia(MOBILE_QUERY);
  private readonly mediaListener = (event: MediaQueryListEvent): void => {
    this.isMobile.set(event.matches);
    if (!event.matches && this.mobileOpen) this.mobileOpenChange.emit(false);
  };
  private readonly routeSubscription = this.router.events.subscribe((event) => {
    if (!(event instanceof NavigationEnd)) return;
    this.currentUrl.set(event.urlAfterRedirects);
    this.rememberTab(event.urlAfterRedirects);
    if (this.mobileOpen) this.closeDrawer(false);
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
  }

  get displayName(): string { return this.accountName.trim() || 'Owner'; }
  get initial(): string { return initialOf(this.displayName); }
  get drawerOpen(): boolean { return this.mobileOpen && this.isMobile(); }
  get recentChats(): ReadonlyArray<ShellConversationSummary> {
    return this.conversations.filter((conversation) => !conversation.archived).slice(0, RECENT_CHAT_LIMIT);
  }

  /** Where a sidebar item leads: the hub's last visited tab, else its first. */
  linkFor(destination: ShellDestination): string {
    return (destination.remembersTab && this.rememberedTabs()[destination.id]) || destination.routes[0];
  }

  isCurrent(destination: ShellDestination): boolean { return this.currentDestination()?.id === destination.id; }

  isCurrentChat(id: string): boolean { return this.currentUrl().split(/[?#]/)[0] === `/conversation/${id}`; }

  /** Inbox badge: pending approvals ("Needs you"). */
  inboxCount(): number { return this.approvals.pendingCountReconciled() ? this.approvals.pendingCount() : 0; }

  inboxLabel(): string {
    const count = this.inboxCount();
    if (!count) return 'Inbox';
    const exact = this.approvals.pendingCountExact();
    return `Inbox, ${count}${exact ? '' : ' or more'} ${count === 1 && exact ? 'needs' : 'need'} you`;
  }

  inboxBadge(): string { const count = this.inboxCount(); return count > 99 ? '99+' : this.approvals.pendingCountExact() ? String(count) : `${count}+`; }

  openDrawer(): void { this.mobileOpenChange.emit(true); }

  closeDrawer(restoreFocus = true): void {
    // Focus returns to the menu button once the parent closes the drawer and the top bar is no longer inert.
    this.restoreFocusOnClose = restoreFocus;
    this.mobileOpenChange.emit(false);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['mobileOpen'] && !this.mobileOpen && this.restoreFocusOnClose) {
      this.restoreFocusOnClose = false;
      setTimeout(() => this.menuButton?.nativeElement.focus(), 0);
    }
  }

  startNewChat(): void {
    this.newConversation.emit();
    if (this.mobileOpen) this.closeDrawer(false);
  }

  selectChat(id: string): void { this.conversationSelected.emit(id); }

  setTheme(preference: ThemePreference): void { this.theme.setPreference(preference); }

  @HostListener('document:keydown.escape')
  handleEscape(): void { if (this.drawerOpen) this.closeDrawer(); }

  private rememberTab(url: string): void {
    const destination = destinationForUrl(url);
    const tab = hubTabForUrl(url);
    if (!destination?.remembersTab || !tab || this.rememberedTabs()[destination.id] === tab) return;
    const next = { ...this.rememberedTabs(), [destination.id]: tab };
    this.rememberedTabs.set(next);
    writeRememberedTabs(next);
  }
}
