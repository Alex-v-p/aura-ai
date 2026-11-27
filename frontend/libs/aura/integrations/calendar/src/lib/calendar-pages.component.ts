import { ChangeDetectionStrategy, Component, Injector, OnDestroy, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  ButtonComponent, CardComponent, EmptyStateComponent, FieldComponent, IconButtonComponent, IconComponent, AuraInputDirective, LoadingStateComponent,
  MenuComponent, MenuItemComponent, MenuTriggerDirective, PageComponent, PageHeaderComponent, PillComponent, StatusMessageComponent, TruncateComponent,
} from '@aura/shared/ui';
import { CalendarStore } from './calendar-store';
import type { CalendarAgendaEvent, CalendarConnectionStatus, SelectableCalendar } from './calendar-models';
import { CalendarDisconnectDialogComponent } from './calendar-disconnect-dialog.component';
import {
  agendaDateLabel, agendaOverlaps, agendaTimeLabel, calendarCardSummary, calendarErrorCopy, calendarPanelSummary, calendarRecoveryGuidance, calendarStatusView,
  connectionMomentLabel, isCalendarStatusOnly, timeZoneLabel, CALENDAR_STATUS_LABELS, type CalendarErrorCopy, type CalendarPageAction,
} from './calendar-connection-view';
import { CONNECTIONS_SETTINGS_DESCRIPTION, CONNECTIONS_SETTINGS_TABS, CONNECTIONS_SETTINGS_TABS_LABEL, CONNECTIONS_SETTINGS_TITLE } from './connections-settings-tabs';

/** How long "Try again" stays off when Google asks Aura to wait (no Retry-After is sent today). */
export const CALENDAR_WAIT_RETRY_MS = 60_000;
/** Above this many calendars the checklist gets a search box (CONN-10 long content). */
export const CALENDAR_SEARCH_THRESHOLD = 10;
/** Router state key: set when returning to /integrations so focus lands on the calendar card. */
export const CALENDAR_CARD_FOCUS_STATE = 'focusCalendarCard';

const SHARED_IMPORTS = [
  RouterLink, ButtonComponent, CardComponent, IconButtonComponent, IconComponent, LoadingStateComponent, PageComponent, PageHeaderComponent, PillComponent,
  StatusMessageComponent, CalendarDisconnectDialogComponent,
];

/** Settings › Connections (/integrations): one card per service; Google Calendar today. */
@Component({
  selector: 'aura-integrations-page',
  standalone: true,
  imports: [...SHARED_IMPORTS, MenuComponent, MenuItemComponent, MenuTriggerDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './integrations-page.component.html',
  styleUrl: './calendar-pages.component.css',
})
export class IntegrationsPageComponent {
  readonly store = inject(CalendarStore);
  private readonly injector = inject(Injector);
  readonly title = CONNECTIONS_SETTINGS_TITLE;
  readonly description = CONNECTIONS_SETTINGS_DESCRIPTION;
  readonly tabs = CONNECTIONS_SETTINGS_TABS;
  readonly tabsLabel = CONNECTIONS_SETTINGS_TABS_LABEL;

  /** The action whose error the card shows; null hides action errors. */
  readonly lastAction = signal<CalendarPageAction | null>('load');
  readonly opening = signal(false);
  readonly confirmingDisconnect = signal(false);

  readonly status = computed<CalendarConnectionStatus>(() => this.store.connection()?.status ?? 'disconnected');
  readonly view = computed(() => calendarStatusView(this.store.connection()));
  readonly statusOnly = computed(() => isCalendarStatusOnly(this.store.connection()));
  readonly summary = computed(() => calendarCardSummary(this.store.connection(), this.statusOnly()));
  readonly initialLoading = computed(() => this.store.connection() === null && this.store.requestState() === 'loading');
  readonly busy = computed(() => this.store.requestState() === 'loading' || this.store.requestState() === 'saving');
  readonly hasMenu = computed(() => !this.statusOnly() && (this.store.canReauthorize() || this.store.canDisconnect()) && this.status() !== 'disconnected');
  /** Session or permission problems replace the card details (no retry). */
  readonly accessError = computed<CalendarErrorCopy | null>(() => {
    const error = this.store.error();
    return error && (error.status === 401 || error.status === 403) ? calendarErrorCopy('load', error) : null;
  });
  readonly loadError = computed<CalendarErrorCopy | null>(() => {
    const error = this.store.error();
    if (!error || this.accessError() || this.store.connection() !== null) return null;
    return calendarErrorCopy('load', error);
  });
  readonly actionError = computed<CalendarErrorCopy | null>(() => {
    const error = this.store.error(); const action = this.lastAction();
    if (!error || this.accessError() || (action !== 'connect' && action !== 'reauthorize')) return null;
    return calendarErrorCopy(action, error);
  });

  constructor() {
    // Coming back from the calendar page (Back, Cancel, after a disconnect) puts focus on the card.
    const returning = inject(Router).currentNavigation()?.extras.state?.[CALENDAR_CARD_FOCUS_STATE] === true;
    void this.store.load().then(() => { if (returning) this.focusCard(); });
  }

  statusLabel(status: CalendarConnectionStatus): string { return CALENDAR_STATUS_LABELS[status]; }
  connectionRecoveryGuidance(action: string): string { return calendarRecoveryGuidance(action); }

  retry(): void { this.lastAction.set('load'); void this.store.load(); }
  async connect(): Promise<void> { await this.beginAuthorization('connect'); }
  async reauthorize(): Promise<void> { await this.beginAuthorization('reauthorize'); }
  retryAction(): void { void (this.lastAction() === 'reauthorize' ? this.reauthorize() : this.connect()); }
  requestDisconnectConfirmation(): void {
    this.lastAction.set('disconnect');
    this.confirmingDisconnect.set(true);
    afterNextRender(() => document.getElementById('cancel-disconnect')?.focus(), { injector: this.injector });
  }
  /** The menu item that opened the dialog is gone; Cancel returns to the … button that opened the menu. */
  cancelDisconnect(): void { this.confirmingDisconnect.set(false); this.lastAction.set(null); this.focusCard('#calendar-card-menu'); }
  /** After a disconnect the … button is gone too, so focus moves to Connect (or the card heading). */
  onDisconnected(): void { this.confirmingDisconnect.set(false); this.lastAction.set(null); this.focusCard(); }

  private focusCard(preferred = '#connect-calendar'): void {
    afterNextRender(() => (document.querySelector<HTMLElement>(preferred) ?? document.getElementById('connect-calendar') ?? document.getElementById('calendar-card-heading'))?.focus(), { injector: this.injector });
  }

  private async beginAuthorization(kind: 'connect' | 'reauthorize'): Promise<void> {
    this.lastAction.set(kind); this.opening.set(true);
    const started = kind === 'connect' ? await this.store.connect() : await this.store.reauthorize();
    // Only an explicit owner click reaches this redirect; the opaque path never enters router state.
    if (started && this.store.openAuthorization()) return;
    this.opening.set(false);
    afterNextRender(() => document.querySelector<HTMLElement>('.card-action-error button')?.focus(), { injector: this.injector });
  }
}

/** Settings › Connections › Google Calendar (/integrations/calendar). */
@Component({
  selector: 'aura-calendar-management-page',
  standalone: true,
  imports: [...SHARED_IMPORTS, EmptyStateComponent, FieldComponent, AuraInputDirective, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './calendar-management-page.component.html',
  styleUrl: './calendar-management-page.component.css',
})
export class CalendarManagementPageComponent implements OnDestroy {
  readonly store = inject(CalendarStore);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  readonly title = CONNECTIONS_SETTINGS_TITLE;
  readonly description = CONNECTIONS_SETTINGS_DESCRIPTION;
  readonly tabs = CONNECTIONS_SETTINGS_TABS;
  readonly tabsLabel = CONNECTIONS_SETTINGS_TABS_LABEL;
  readonly searchThreshold = CALENDAR_SEARCH_THRESHOLD;

  readonly confirmingDisconnect = signal(false);
  /** The action whose error is shown, next to the thing that failed; null hides action errors. */
  readonly lastAction = signal<CalendarPageAction | null>('load');
  readonly connectedBanner = signal(false);
  readonly saved = signal(false);
  readonly selectionConflict = signal(false);
  readonly opening = signal(false);
  readonly retryLocked = signal(false);
  readonly search = signal('');
  private waitTimer: ReturnType<typeof setTimeout> | null = null;

  readonly connection = computed(() => this.store.connection());
  readonly status = computed<CalendarConnectionStatus>(() => this.store.connection()?.status ?? 'disconnected');
  readonly view = computed(() => calendarStatusView(this.store.connection()));
  readonly statusOnly = computed(() => isCalendarStatusOnly(this.store.connection()));
  readonly summary = computed(() => calendarPanelSummary(this.store.connection(), this.statusOnly(), this.store.calendarsComplete() ? this.store.calendars().length : null));
  readonly initialLoading = computed(() => this.store.connection() === null && this.store.requestState() === 'loading');
  /** Selection and agenda only make sense while reads are on, or as read-only "kept" notes. */
  readonly showsSections = computed(() => this.store.connected() || this.status() === 'reauthorization_required' || this.status() === 'unavailable');
  readonly waitState = computed(() => this.status() === 'unavailable' || this.store.error()?.recovery === 'wait');

  readonly accessError = computed<CalendarErrorCopy | null>(() => {
    const error = this.store.error();
    return error && (error.status === 401 || error.status === 403) ? calendarErrorCopy('load', error) : null;
  });
  /** Where the current error belongs. A load that reached the calendars or agenda reports there. */
  readonly errorAction = computed<CalendarPageAction | null>(() => {
    const error = this.store.error(); const action = this.lastAction();
    if (!error || this.accessError() || action === null) return null;
    if ((action === 'load' || action === 'complete') && this.store.connected()) return this.store.calendarsComplete() ? 'agenda' : 'discover';
    if (action === 'disconnect' && this.confirmingDisconnect()) return null;
    return action;
  });
  readonly errorCopy = computed<CalendarErrorCopy | null>(() => {
    const error = this.store.error(); const action = this.errorAction();
    return error && action ? calendarErrorCopy(action, error) : null;
  });
  readonly panelError = computed(() => ['load', 'connect', 'reauthorize', 'complete', 'disconnect'].includes(this.errorAction() ?? '') ? this.errorCopy() : null);
  readonly checklistError = computed(() => ['save', 'discover'].includes(this.errorAction() ?? '') ? this.errorCopy() : null);
  readonly agendaError = computed(() => this.errorAction() === 'agenda' ? this.errorCopy() : null);

  readonly filteredCalendars = computed<ReadonlyArray<SelectableCalendar>>(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const items = this.store.calendars();
    return query ? items.filter((item) => item.displayName.toLocaleLowerCase().includes(query)) : items;
  });
  readonly discovering = computed(() => this.store.requestState() === 'loading' && !this.store.calendarsComplete() && (this.lastAction() === 'discover' || this.lastAction() === 'load' || this.lastAction() === 'complete'));
  readonly agendaLoading = computed(() => this.store.requestState() === 'refreshing' || (this.store.requestState() === 'loading' && this.store.calendarsComplete() && this.store.events() === null && this.store.selectedCalendarIds().length > 0));
  readonly dateLine = computed(() => `${agendaDateLabel(this.store.selectedDate())} · ${timeZoneLabel(this.store.displayTimeZone())} · read-only preview`);
  readonly overlaps = computed(() => agendaOverlaps(this.store.agenda().events, this.store.agenda().conflicts));
  readonly unreadCalendars = computed(() => {
    const names = [...new Set(this.store.agenda().warnings.map((warning) => this.calendarName(warning.calendarId)).filter((name): name is string => Boolean(name)))];
    return names.length ? `${names.join(', ')} events may be missing.` : 'Some events may be missing.';
  });
  readonly advancedRows = computed(() => {
    const connection = this.store.connection();
    if (!connection) return [];
    return [
      { label: 'Permission', value: 'See your calendars and events (read-only)', mono: false },
      { label: 'Connected', value: connectionMomentLabel(connection.connectedAt), mono: false },
      { label: 'Last checked', value: connectionMomentLabel(connection.updatedAt), mono: false },
      { label: 'Status code', value: `${connection.status} · reads ${connection.readsEnabled ? 'enabled' : 'disabled'}`, mono: true },
      { label: 'Available actions', value: connection.availableActions.join(', ') || 'none', mono: true },
      ...(connection.lastError ? [{ label: 'Last problem', value: `${connection.lastError.category} · ${connectionMomentLabel(connection.lastError.occurredAt)}`, mono: true }] : []),
    ];
  });

  constructor() {
    effect(() => { if (this.waitState()) untracked(() => this.lockRetry()); });
    void this.initialize();
  }
  ngOnDestroy(): void { if (this.waitTimer) clearTimeout(this.waitTimer); this.store.clearPrivateContent(); }

  statusLabel(status: CalendarConnectionStatus | null): string { return CALENDAR_STATUS_LABELS[status ?? 'disconnected']; }
  readonly returnState = { [CALENDAR_CARD_FOCUS_STATE]: true };
  connectionRecoveryGuidance(action: string): string { return calendarRecoveryGuidance(action); }
  busy(): boolean { return this.store.requestState() === 'loading' || this.store.requestState() === 'saving'; }
  calendarName(id: string): string | null { return this.store.calendars().find((calendar) => calendar.id === id)?.displayName ?? null; }
  timeLabel(event: CalendarAgendaEvent): string { return agendaTimeLabel(event); }
  eventMeta(event: CalendarAgendaEvent): string {
    const parts = [this.calendarName(event.calendarId) ?? 'Calendar', event.location ?? ''];
    if (event.eventTimeZone !== event.displayTimeZone) parts.push(`set in ${timeZoneLabel(event.eventTimeZone)}`);
    return parts.filter(Boolean).join(' · ');
  }
  overlapLabel(event: CalendarAgendaEvent): string | null {
    const others = this.overlaps().get(event.id);
    return others?.length ? `Overlaps with ${others.join(', ')}` : null;
  }

  private afterRender(callback: () => void): void { afterNextRender(callback, { injector: this.injector }); }
  private settleFocus(preferredId: string | null = null): void {
    if (typeof document === 'undefined') return;
    if (preferredId && !this.store.error()) {
      const preferred = document.getElementById(preferredId);
      if (preferred) { preferred.focus(); return; }
    }
    const action = document.querySelector<HTMLElement>('.recovery button:not([disabled])');
    if (action) { action.focus(); return; }
    const error = this.store.error();
    const needsRecoveryFocus = error?.retryable === true && error.recovery !== 'wait' && error.recovery !== 'connect';
    if (needsRecoveryFocus) {
      this.afterRender(() => { const recoveryAction = document.querySelector<HTMLElement>('.recovery button:not([disabled])'); (recoveryAction ?? document.getElementById('calendar-status-heading'))?.focus(); });
      return;
    }
    document.getElementById('calendar-status-heading')?.focus();
  }
  private async initialize(): Promise<void> {
    await this.store.load();
    if (this.store.connection()?.status === 'connecting' && this.store.canComplete()) await this.finishConnecting();
  }
  private async finishConnecting(): Promise<void> {
    this.lastAction.set('complete');
    const connected = await this.store.completeConnection();
    if (connected) {
      this.connectedBanner.set(true);
      this.afterRender(() => document.getElementById('selection-heading')?.focus());
      return;
    }
    this.afterRender(() => this.settleFocus());
  }
  private lockRetry(): void {
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.retryLocked.set(true);
    this.waitTimer = setTimeout(() => { this.waitTimer = null; this.retryLocked.set(false); }, CALENDAR_WAIT_RETRY_MS);
  }

  isSelected(calendar: SelectableCalendar): boolean { return this.store.selectedCalendarIds().includes(calendar.id); }
  toggleCalendar(calendar: SelectableCalendar): void { const current = this.store.selectedCalendarIds(); this.saved.set(false); this.store.setCalendarSelection(current.includes(calendar.id) ? current.filter((id) => id !== calendar.id) : [...current, calendar.id]); }
  onSearch(event: Event): void { this.search.set((event.target as HTMLInputElement).value); }
  async saveSelection(): Promise<void> {
    this.lastAction.set('save'); this.saved.set(false);
    if (await this.store.replaceSelection()) { this.saved.set(true); this.lastAction.set('agenda'); return; }
    if (this.store.error()?.status === 409) this.selectionConflict.set(true);
    this.settleFocus();
  }
  async refreshCalendars(): Promise<void> {
    this.lastAction.set('discover'); this.saved.set(false);
    await this.store.discoverCalendars();
    if (!this.store.error()) { this.selectionConflict.set(false); this.lastAction.set('agenda'); }
  }
  async connect(): Promise<void> {
    this.lastAction.set('connect'); this.opening.set(true);
    if (await this.store.connect()) { if (!this.store.openAuthorization()) { this.opening.set(false); this.settleFocus(); } } else { this.opening.set(false); this.settleFocus(); }
  }
  async reauthorize(): Promise<void> {
    this.lastAction.set('reauthorize'); this.opening.set(true);
    if (await this.store.reauthorize()) { if (!this.store.openAuthorization()) { this.opening.set(false); this.settleFocus(); } } else { this.opening.set(false); this.settleFocus(); }
  }
  /**
   * "Try again" after a failed or cancelled Google step: finish the pending step when the server
   * still offers it, otherwise start the step again, but only through an action the server offers.
   */
  readonly canRetryAuthorization = computed(() => this.store.canComplete() || this.store.canReauthorize() || this.store.canConnect());
  retryAuthorization(): void {
    if (this.store.canComplete()) { void this.complete(); return; }
    const wantsReconnect = this.lastAction() === 'reauthorize' || this.status() === 'reauthorization_required';
    if (wantsReconnect && this.store.canReauthorize()) { void this.reauthorize(); return; }
    if (this.store.canConnect()) void this.connect();
    else if (this.store.canReauthorize()) void this.reauthorize();
  }
  requestDisconnectConfirmation(): void { this.lastAction.set('disconnect'); this.confirmingDisconnect.set(true); this.afterRender(() => document.getElementById('cancel-disconnect')?.focus()); }
  cancelDisconnect(): void { this.confirmingDisconnect.set(false); this.lastAction.set(null); }
  onDisconnected(status: string): void {
    this.confirmingDisconnect.set(false);
    this.connectedBanner.set(false);
    if (status === 'revocation_uncertain') { this.afterRender(() => this.settleFocus()); return; }
    void this.router.navigate(['/integrations'], { state: { [CALENDAR_CARD_FOCUS_STATE]: true } });
  }
  /** CONN-08 Try again: retries the disconnect without asking again (access is already off). */
  async disconnect(): Promise<void> { this.lastAction.set('disconnect'); this.confirmingDisconnect.set(false); await this.store.disconnect(); this.settleFocus(); }
  async complete(): Promise<void> { await this.finishConnecting(); }
  retry(): void { this.lastAction.set('load'); void this.store.load().finally(() => this.settleFocus()); }
  async retryAfterWait(): Promise<void> { this.lastAction.set('load'); await this.store.load(); if (this.waitState()) this.lockRetry(); this.settleFocus(); }
  retryAgenda(): void { this.lastAction.set('agenda'); void this.store.loadAgenda().finally(() => this.settleFocus(this.store.error() ? null : 'refresh-agenda')); }
  dismissBanner(): void { this.connectedBanner.set(false); }
}
