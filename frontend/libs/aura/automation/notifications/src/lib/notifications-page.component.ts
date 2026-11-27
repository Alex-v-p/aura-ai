import { ChangeDetectionStrategy, Component, HostListener, Injector, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Reminder } from '@aura/aura-api-client';
import { ReminderStore } from '@aura/aura/automation/reminders';
import { INBOX_DESCRIPTION, INBOX_TABS_LABEL, INBOX_TITLE, InboxHubTabs } from '@aura/aura/governance/approvals';
import {
  AuraPreferencesService, AuraToastService, BadgeComponent, ButtonComponent, ChipComponent, DrawerComponent, EmptyStateComponent, IconButtonComponent,
  IconComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, NoPermissionComponent, PageComponent, PageHeaderComponent,
  PillComponent, SkeletonComponent, StatusMessageComponent, type AuraIconName,
} from '@aura/shared/ui';
import { isWorkflowNotification, notificationBriefingResult, notificationReminderId, notificationSource, notificationWorkflow, type NotificationRecord } from './notification-models';
import { focusNotificationReturnTarget } from './notification-focus';
import { NotificationStore } from './notification-store';

type ReturnFocusState = { readonly returnFocusRequested?: boolean; readonly returnFocusId?: string | null };
type UpdateKind = 'reminder' | 'briefing' | 'workflow';
export interface NotificationDayGroup { readonly label: string; readonly items: ReadonlyArray<NotificationRecord> }

/** Above this many unread updates, "Mark all as read" also shows a progress bar. */
const MARK_ALL_PROGRESS_BAR_FROM = 10;
const DAY_MS = 86_400_000;

function boundedFocusId(value: unknown): string | null { return typeof value === 'string' && value.startsWith('notification-') && value.length <= 160 && /^[A-Za-z0-9_-]+$/.test(value) ? value : null; }
function startOfDay(date: Date): number { return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); }
function deliveredTime(notification: NotificationRecord): number { const time = Date.parse(notification.deliveredAt ?? notification.createdAt); return Number.isFinite(time) ? time : 0; }

/** Groups newest-first updates into Today / Yesterday / Earlier this week / Older. */
export function groupNotificationsByDay(items: ReadonlyArray<NotificationRecord>, now = new Date()): NotificationDayGroup[] {
  const today = startOfDay(now);
  const label = (time: number): string => time >= today ? 'Today' : time >= today - DAY_MS ? 'Yesterday' : time >= today - 6 * DAY_MS ? 'Earlier this week' : 'Older';
  const groups: { label: string; items: NotificationRecord[] }[] = [];
  for (const item of items) {
    const group = label(deliveredTime(item));
    const last = groups[groups.length - 1];
    if (last?.label === group) last.items.push(item); else groups.push({ label: group, items: [item] });
  }
  return groups;
}

/** "All caught up. 3 updates marked as read." */
export function markAllSuccessMessage(marked: number): string {
  if (marked <= 0) return 'All caught up.';
  return `All caught up. ${marked} ${marked === 1 ? 'update' : 'updates'} marked as read.`;
}

/** Inbox › Updates (/notifications and /notifications/:id). */
@Component({
  selector: 'aura-notifications-page',
  standalone: true,
  imports: [
    NgTemplateOutlet, RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, IconButtonComponent, IconComponent, BadgeComponent, ChipComponent, PillComponent, DrawerComponent,
    EmptyStateComponent, LoadingStateComponent, SkeletonComponent, StatusMessageComponent, MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuSeparatorComponent,
    NoPermissionComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notifications-page.component.html',
  styleUrl: './notifications-page.component.css',
})
export class NotificationsPageComponent {
  readonly store = inject(NotificationStore);
  readonly reminders = inject(ReminderStore);
  readonly hub = inject(InboxHubTabs);
  readonly preferences = inject(AuraPreferencesService);
  private readonly toasts = inject(AuraToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly returnFocusState = this.readReturnFocusState();
  readonly INBOX_TITLE = INBOX_TITLE;
  readonly INBOX_DESCRIPTION = INBOX_DESCRIPTION;
  readonly INBOX_TABS_LABEL = INBOX_TABS_LABEL;
  readonly selectedId = signal<string | null>(null);
  /** The opened row stays in Unread (shown as Read) until the panel closes. */
  readonly heldRow = signal<NotificationRecord | null>(null);
  /** Where the held row sat in the list when it was opened. */
  private heldIndex = 0;
  /** Set when opening the panel marked the update read in this visit. */
  readonly autoMarkedId = signal<string | null>(null);
  /** Row whose "Mark as read" failed, for the inline error under it. */
  readonly rowErrorId = signal<string | null>(null);
  readonly rowBusyId = signal<string | null>(null);

  readonly viewLoaded = computed(() => this.store.loadedView() === this.store.view());
  readonly forbidden = computed(() => this.store.errorStatus() === 403);
  readonly unreadCount = computed<number | null>(() => this.store.unreadTabCount() ?? (this.store.view() === 'unread' && this.viewLoaded() ? this.store.collection().unacknowledgedCount : null));
  readonly visibleItems = computed<ReadonlyArray<NotificationRecord>>(() => {
    const items = this.store.collection().items;
    const held = this.heldRow();
    if (!held || this.store.view() !== 'unread') return items;
    const index = items.findIndex((item) => item.id === held.id);
    if (index >= 0) return items.map((item) => item.id === held.id && held.version >= item.version ? held : item);
    const at = Math.min(this.heldIndex, items.length);
    return [...items.slice(0, at), held, ...items.slice(at)];
  });
  readonly groups = computed(() => groupNotificationsByDay(this.visibleItems()));
  readonly markAllDisabled = computed(() => this.store.markAllRunning() || !this.unreadCount());
  readonly markAllLabel = computed(() => {
    const progress = this.store.markAllProgress();
    if (!this.store.markAllRunning()) return 'Mark all as read';
    return progress && progress.total > 0 ? `Marking… ${Math.min(progress.done, progress.total)} of ${progress.total}` : 'Marking…';
  });
  /** Polite screen-reader line for the running "Mark all as read". */
  readonly markAllStatusText = computed(() => {
    if (!this.store.markAllRunning()) return '';
    const progress = this.store.markAllProgress();
    return progress && progress.total > 0 ? `Marking updates as read: ${Math.min(progress.done, progress.total)} of ${progress.total}` : 'Marking updates as read';
  });
  readonly showMarkAllBar = computed(() => (this.store.markAllProgress()?.total ?? 0) > MARK_ALL_PROGRESS_BAR_FROM);
  readonly markAllPercent = computed(() => { const progress = this.store.markAllProgress(); return progress && progress.total ? Math.round((Math.min(progress.done, progress.total) / progress.total) * 100) : 0; });
  /** Failed or partly failed run; gone once nothing is unread any more. */
  readonly markAllPartial = computed(() => { const result = this.store.markAllResult(); return result && result.failed > 0 && this.unreadCount() !== 0 ? result : null; });
  readonly markAllPartialText = computed(() => {
    const result = this.markAllPartial(); if (!result) return '';
    if (result.outcomeUnknown) return "We're not sure they were all marked as read. Check your updates, then try again.";
    if (result.acknowledged === 0) return 'None of them were marked as read. Try again.';
    return `${result.failed} of ${result.total} are still unread. The rest are done.`;
  });
  readonly detailOpen = computed(() => this.selectedId() !== null);
  readonly detailNotFound = computed(() => this.store.detailErrorStatus() === 404);
  readonly detailForbidden = computed(() => this.store.detailErrorStatus() === 403 || (this.detailOpen() && this.forbidden()));

  constructor() {
    effect(() => { if (this.store.resetEpoch() > 0) { this.selectedId.set(null); this.heldRow.set(null); this.reminders.clearDetail(); } });
    void this.store.start();
    // Row titles use the reminder text when the reminders are already known.
    if (!this.reminders.upcoming().items.length && !this.reminders.history().items.length && !this.reminders.loading()) void this.reminders.load();
    this.route.paramMap.subscribe((params) => {
      const id = params.get('id');
      this.selectedId.set(id);
      if (id) void this.openRoute(id);
      else { this.store.clearDetail(); this.reminders.clearDetail(); this.heldRow.set(null); this.autoMarkedId.set(null); if (this.returnFocusState.returnFocusRequested) this.scheduleReturnFocus(); }
    });
  }

  /** Router state for a row link, so closing the panel returns focus to it. */
  rowState(notification: NotificationRecord): ReturnFocusState { return { returnFocusRequested: true, returnFocusId: boundedFocusId(this.rowId(notification)) }; }
  rowId(notification: NotificationRecord): string { return `notification-${notification.id}`; }
  inspect(notification: NotificationRecord, event?: Event): void { const returnFocusId = boundedFocusId((event?.currentTarget as HTMLElement | null)?.id) ?? boundedFocusId(this.rowId(notification)); void this.router.navigate(['/notifications', notification.id], { state: { returnFocusRequested: true, returnFocusId } satisfies ReturnFocusState }); }
  closeDetail(): void { this.store.clearDetail(); this.reminders.clearDetail(); this.selectedId.set(null); this.heldRow.set(null); void this.router.navigate(['/notifications'], { state: { ...this.returnFocusState, returnFocusRequested: true } satisfies ReturnFocusState }); }
  retryDetail(): void { const id = this.selectedId(); if (id) void this.openRoute(id); }
  retryReminder(notification: NotificationRecord): void { const reminderId = notificationReminderId(notification); if (reminderId) void this.reminders.inspect(reminderId); }
  showUnread(): void { void this.store.setView('unread'); }
  showAll(): void { void this.store.setView('history'); }

  /** Row or panel "Mark as read". */
  async acknowledge(notification: NotificationRecord): Promise<void> {
    const detailOpen = this.selectedId() === notification.id;
    this.rowErrorId.set(null); this.rowBusyId.set(notification.id);
    const ok = await this.store.acknowledge(notification);
    if (this.rowBusyId() === notification.id) this.rowBusyId.set(null);
    if (ok) {
      this.toasts.show({ message: 'Marked as read.' });
      if (detailOpen) { const updated = this.store.selected(); if (updated && this.heldRow()?.id === updated.id) this.heldRow.set(updated); }
      else if (this.store.view() === 'unread') this.scheduleHeadingFocus();
      return;
    }
    const status = this.store.errorStatus();
    if (status === 409) {
      // Changed somewhere else: retrying with the same version would fail again, so reload the
      // real state instead of offering Try again.
      this.store.clearNotice();
      if (detailOpen) { this.retryDetail(); return; }
      this.toasts.show({ message: 'This update changed somewhere else. The list is up to date now.' });
      await this.store.refresh();
      if (this.store.view() === 'history') void this.store.refreshUnreadProjection();
      return;
    }
    if (!detailOpen && status !== 401 && status !== 403 && status !== null) { this.store.clearNotice(); this.rowErrorId.set(notification.id); }
  }

  async markAllRead(): Promise<void> {
    if (this.markAllDisabled()) return;
    const result = await this.store.markAllRead();
    if (!result) return;
    if (result.failed === 0) { this.store.clearMarkAllResult(); this.toasts.show({ message: markAllSuccessMessage(result.acknowledged), tone: 'success' }); if (this.heldRow()) this.heldRow.set(this.store.selected() ?? this.heldRow()); }
  }

  async completeReminder(notification: NotificationRecord): Promise<void> {
    const reminderId = notificationReminderId(notification); if (!reminderId) return;
    const detailOpen = this.selectedId() === notification.id;
    const reminder = this.reminders.selected()?.id === reminderId ? this.reminders.selected() : await this.reminders.inspect(reminderId);
    if (!reminder) { if (!detailOpen) this.toasts.show({ message: "We couldn't load the reminder.", tone: 'danger' }); return; }
    if (reminder.status === 'completed' || reminder.status === 'canceled') { if (!detailOpen) { this.toasts.show({ message: 'This reminder is already done.' }); this.reminders.clearDetail(); } return; }
    const done = await this.reminders.complete(reminder);
    if (done) { this.toasts.show({ message: 'Reminder done.', tone: 'success' }); void this.reminders.load(); await this.store.refresh(); }
    else if (!detailOpen) this.toasts.show({ message: "Couldn't mark the reminder done. Try again.", tone: 'danger' });
    if (!detailOpen) this.reminders.clearDetail();
  }
  openReminder(notification: NotificationRecord): void { const reminderId = notificationReminderId(notification); if (reminderId) void this.router.navigate(['/reminders', reminderId]); }
  openUpdate(notification: NotificationRecord): void { void this.router.navigate(['/notifications', notification.id], { state: this.rowState(notification) }); }

  kind(notification: NotificationRecord): UpdateKind { const source = notificationSource(notification); return source?.kind === 'briefing' ? 'briefing' : source?.kind === 'workflow' || isWorkflowNotification(notification) ? 'workflow' : 'reminder'; }
  kindLabel(notification: NotificationRecord): string { const kind = this.kind(notification); return kind === 'briefing' ? 'Briefing' : kind === 'workflow' ? 'Workflow' : 'Reminder'; }
  kindIcon(notification: NotificationRecord): AuraIconName { const kind = this.kind(notification); return kind === 'briefing' ? 'sun' : kind === 'workflow' ? 'workflow' : 'bell'; }
  /** The reminder behind an update, from the open panel or the loaded reminder lists. */
  reminderFor(notification: NotificationRecord): Reminder | null {
    const reminderId = notificationReminderId(notification); if (!reminderId) return null;
    const selected = this.reminders.selected();
    if (selected?.id === reminderId) return selected;
    return this.reminders.upcoming().items.find((item) => item.id === reminderId) ?? this.reminders.history().items.find((item) => item.id === reminderId) ?? null;
  }
  /** Row and panel title in plain words. */
  content(notification: NotificationRecord): string {
    const kind = this.kind(notification);
    if (kind === 'briefing') return 'Your morning briefing is ready';
    if (kind === 'workflow') return 'A workflow has an update';
    if (this.selectedId() === notification.id && this.reminders.errorStatus() === 404 && !this.reminders.selected()) return 'A reminder was due';
    return this.reminderFor(notification)?.content ?? 'A reminder is due';
  }
  subtitle(notification: NotificationRecord): string {
    const kind = this.kind(notification);
    if (kind === 'workflow') { const source = notificationWorkflow(notification); return `Workflow · ${source ? `step ${source.workflowStepOrdinal} finished · ` : ''}${this.shortTime(notification.deliveredAt)}`; }
    if (kind === 'briefing') return `Briefing · ${this.shortTime(notification.deliveredAt)}`;
    const reminder = this.reminderFor(notification);
    return reminder ? `Reminder · due ${this.shortTime(reminder.dueAt)}` : `Reminder · ${this.shortTime(notification.deliveredAt)}`;
  }
  isWorkflow(notification: NotificationRecord): boolean { return this.kind(notification) === 'workflow'; }
  workflowSource(notification: NotificationRecord): ReturnType<typeof notificationWorkflow> { return notificationWorkflow(notification); }
  workflowRoute(notification: NotificationRecord): ReadonlyArray<string> { const source = notificationWorkflow(notification); return source ? ['/workflows', source.workflowId, 'instances', source.workflowInstanceId] : ['/workflows']; }
  briefingResult(notification: NotificationRecord): ReturnType<typeof notificationBriefingResult> { return notificationBriefingResult(notification); }
  briefingRoute(notification: NotificationRecord): ReadonlyArray<string> { const source = notificationBriefingResult(notification); return source ? ['/briefings', source.briefingScheduleId, 'occurrences', source.briefingOccurrenceId] : ['/briefings']; }
  reminderIdOf(notification: NotificationRecord): string | null { return notificationReminderId(notification); }
  isAcknowledged(notification: NotificationRecord): boolean { return notification.status === 'acknowledged'; }
  canCompleteReminder(reminder: Reminder | null): boolean { return reminder?.status === 'scheduled' || reminder?.status === 'fired'; }

  /** "16:00" today, "Wed 09:00" this week, "23 Nov 09:00" before that. */
  shortTime(value: string | null | undefined, now = new Date()): string {
    if (!value) return 'time unknown';
    const date = new Date(value); if (!Number.isFinite(date.getTime())) return 'time unknown';
    const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
    const day = startOfDay(date); const today = startOfDay(now);
    if (day === today) return time;
    if (day > today - 6 * DAY_MS && day < today + DAY_MS) return `${new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date)} ${time}`;
    return `${new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(date)} ${time}`;
  }
  /** "today at 16:00", "Mon 23 Nov at 09:00". */
  longTime(value: string | null | undefined, now = new Date()): string {
    if (!value) return 'at an unknown time';
    const date = new Date(value); if (!Number.isFinite(date.getTime())) return 'at an unknown time';
    const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
    const day = startOfDay(date); const today = startOfDay(now);
    if (day === today) return `today at ${time}`;
    if (day === today - DAY_MS) return `yesterday at ${time}`;
    return `${new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(date)} at ${time}`;
  }
  dueText(reminder: Reminder): string { const text = this.longTime(reminder.dueAt); return `Due ${text.replace(' at ', ', ')}`; }
  briefingDate(notification: NotificationRecord): string { const date = new Date(notification.deliveredAt ?? notification.createdAt); return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(date) : 'Your briefing'; }
  /** Kept for existing callers: a full date and time. */
  formatDate(value: string | null | undefined): string { return value ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value)) : 'Unknown time'; }

  /** Technical ids for the Advanced disclosure (shown only with "Show technical details"). */
  advancedRows(notification: NotificationRecord): ReadonlyArray<{ readonly label: string; readonly value: string; readonly copy: boolean }> {
    const rows: { label: string; value: string; copy: boolean }[] = [{ label: 'Update ID', value: notification.id, copy: true }];
    const source = notificationSource(notification);
    if (source?.kind === 'reminder') rows.push({ label: 'Reminder ID', value: source.reminderId, copy: true });
    const briefing = notificationBriefingResult(notification);
    if (briefing) rows.push({ label: 'Briefing ID', value: briefing.briefingScheduleId, copy: true }, { label: 'Edition ID', value: briefing.briefingOccurrenceId, copy: true }, { label: 'Result ID', value: briefing.briefingResultId, copy: true });
    const workflow = notificationWorkflow(notification);
    if (workflow) rows.push({ label: 'Workflow ID', value: workflow.workflowId, copy: true }, { label: 'Run ID', value: workflow.workflowInstanceId, copy: true }, { label: 'Step', value: String(workflow.workflowStepOrdinal), copy: false }, { label: 'Result ID', value: workflow.workflowResultId, copy: true });
    if (notification.deliveredAt) rows.push({ label: 'Delivered', value: notification.deliveredAt, copy: false });
    return rows;
  }

  async copy(value: string, what: string): Promise<void> {
    try { await navigator.clipboard.writeText(value); this.toasts.show({ message: `${what} copied.` }); }
    catch { this.toasts.show({ message: `Couldn't copy the ${what.toLowerCase()}.`, tone: 'danger' }); }
  }

  @HostListener('document:keydown.escape') onEscape(): void { if (this.selectedId()) this.closeDetail(); }

  private async openRoute(id: string): Promise<void> {
    this.autoMarkedId.set(null);
    const hold = (): void => {
      const items = this.store.collection().items; const index = items.findIndex((item) => item.id === id);
      if (index >= 0 && this.store.view() === 'unread' && this.heldRow()?.id !== id) { this.heldIndex = index; this.heldRow.set(items[index]); }
    };
    hold();
    const notification = await this.store.inspect(id);
    if (!notification || this.selectedId() !== id) return;
    // A deep link can open before the list has loaded: hold the row once it is there.
    hold();
    const reminderId = notificationReminderId(notification);
    if (reminderId) void this.reminders.inspect(reminderId);
    // Opening an update marks it as read; it leaves Unread when the panel closes.
    if (notification.status === 'delivered' && !this.store.markAllRunning()) {
      const ok = await this.store.acknowledge(notification);
      if (this.selectedId() !== id) return;
      if (ok) { this.autoMarkedId.set(id); const updated = this.store.selected(); if (updated && this.heldRow()?.id === id) this.heldRow.set(updated); }
      else if (this.store.errorStatus() !== 401 && this.store.errorStatus() !== 403) this.store.clearNotice();
    }
  }
  private scheduleHeadingFocus(): void { afterNextRender(() => focusNotificationReturnTarget(null), { injector: this.injector }); }
  private scheduleReturnFocus(): void { afterNextRender(() => focusNotificationReturnTarget(this.returnFocusState.returnFocusId), { injector: this.injector }); }
  private readReturnFocusState(): ReturnFocusState { const state = this.router.getCurrentNavigation()?.extras.state ?? (typeof history !== 'undefined' ? history.state : null); return { returnFocusRequested: state?.['returnFocusRequested'] === true, returnFocusId: boundedFocusId(state?.['returnFocusId']) }; }
}
