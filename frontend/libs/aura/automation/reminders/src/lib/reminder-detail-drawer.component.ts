import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Reminder } from '@aura/aura-api-client';
import {
  AuraInputDirective, AuraToastService, ButtonComponent, DialogComponent, DrawerComponent, ErrorStateComponent, FieldComponent,
  LoadingStateComponent, PillComponent, StatePanelComponent, StatusMessageComponent, type AuraPillTone,
} from '@aura/shared/ui';
import { ReminderActions } from './reminder-actions';
import { isNotFoundStatus } from './reminder-hub';
import type { ReminderChange, ReminderSeries } from './reminder-models';
import { deviceTimeZone } from './reminder-format';
import { describeRecurrence } from './reminder-recurrence';
import { ReminderSnoozeButtonComponent } from './reminder-snooze-button.component';
import { ReminderStore } from './reminder-store';

const MAX_LENGTH = 2000;
type DrawerMode = 'view' | 'edit';
type EditProblem = 'conflict' | 'unknown' | 'failed' | null;
type DeleteState = 'idle' | 'working' | 'failed' | 'conflict' | 'unknown' | 'checking';

const pad = (value: number): string => String(value).padStart(2, '0');
function localDate(value: Date): string { return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`; }
function localTime(value: Date): string { return `${pad(value.getHours())}:${pad(value.getMinutes())}`; }
function dayStart(value: Date): number { return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime(); }
function daysFromToday(value: Date): number { return Math.round((dayStart(value) - dayStart(new Date())) / 86_400_000); }
const timeText = (value: Date): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
const dayTimeText = (value: Date): string => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
const longDayText = (value: Date): string => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }).format(value);
const shortDayText = (value: Date): string => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(value);
const weekdayText = (value: Date): string => new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(value);
const newRequestId = (): string => typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `aura-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * One-off reminder drawer for `/reminders/:id` (REM-06, REM-07, REM-09, REM-19, REM-20).
 * When the reminder is the pending one of a repeating reminder (its series' `nextReminderId`), the
 * drawer shows the series rule and a link to it, and offers only a text edit: the backend rejects
 * moving that reminder's time (it belongs to the series), so Snooze and the date/time fields are hidden.
 * `reminderId` null keeps it closed; `(closed)` asks the host to navigate back to the list.
 * `?action=edit|delete` opens straight into Edit or the delete confirm once the reminder loads.
 */
@Component({
  selector: 'aura-reminder-detail-drawer',
  standalone: true,
  imports: [
    FormsModule, RouterLink, ReminderSnoozeButtonComponent, DrawerComponent, DialogComponent, ButtonComponent, FieldComponent, AuraInputDirective, PillComponent,
    LoadingStateComponent, ErrorStateComponent, StatePanelComponent, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reminder-detail-drawer.component.html',
  styleUrl: './reminder-detail-drawer.component.css',
})
export class ReminderDetailDrawerComponent implements OnChanges {
  readonly store = inject(ReminderStore);
  private readonly toast = inject(AuraToastService);
  readonly actions = inject(ReminderActions);
  private readonly route = inject(ActivatedRoute, { optional: true });

  /** The reminder to show; null closes the drawer. */
  @Input() reminderId: string | null = null;
  /** The person closed the drawer (×, Esc, after Mark done or Delete, Back to Reminders). */
  @Output() readonly closed = new EventEmitter<void>();

  readonly maxLength = MAX_LENGTH;
  readonly timeZone = deviceTimeZone();
  readonly id = signal<string | null>(null);
  readonly mode = signal<DrawerMode>('view');
  readonly notFound = signal(false);
  readonly actionError = signal<string | null>(null);
  /** Series found by a read when the loaded list doesn't hold it (e.g. opened from Today or Inbox). */
  private readonly fetchedSeries = signal<ReminderSeries | null>(null);
  /** True once we know whether this is a repeating reminder's pending one; actions and ?action wait for it. */
  readonly seriesChecked = signal(false);

  // Edit form (REM-07)
  readonly editBase = signal<Reminder | null>(null);
  readonly editContent = signal('');
  readonly editDate = signal('');
  readonly editTime = signal('');
  readonly contentError = signal<string | null>(null);
  readonly whenError = signal<string | null>(null);
  readonly editProblem = signal<EditProblem>(null);
  readonly editSaving = signal(false);
  readonly refreshing = signal(false);
  readonly discardAsk = signal(false);
  private readonly initialEdit = signal({ content: '', date: '', time: '' });
  private pendingEdit: { readonly base: Reminder; readonly change: ReminderChange; readonly requestId: string } | null = null;

  // Delete confirm (REM-09)
  readonly deleteOpen = signal(false);
  /** Snapshot for the dialog, so a re-read (Check again) doesn't unmount it. */
  readonly deleteTarget = signal<Reminder | null>(null);
  readonly deleteState = signal<DeleteState>('idle');

  private routeAction: string | null = null;
  private consumedAction = '';
  private resetSeen = this.store.resetEpoch();

  readonly reminder = computed<Reminder | null>(() => { const selected = this.store.selected(); return selected && selected.id === this.id() ? selected : null; });
  readonly terminal = computed(() => { const r = this.reminder(); return r ? r.status === 'completed' || r.status === 'canceled' : false; });
  /** The repeating reminder this reminder is the pending one of; null for a one-off. */
  readonly seriesHead = computed<ReminderSeries | null>(() => {
    const r = this.reminder(); if (!r || this.terminal()) return null;
    const fetched = this.fetchedSeries();
    return this.store.series().items.find((item) => item.nextReminderId === r.id) ?? (fetched?.nextReminderId === r.id ? fetched : null);
  });
  readonly repeatsText = computed(() => { const series = this.seriesHead(); return series ? `${describeRecurrence(series.recurrence)} at ${(series.recurrence.localStart || series.localStart).slice(11, 16)}` : "Doesn't repeat"; });
  readonly doneBusy = computed(() => { const r = this.reminder(); return !!r && (this.store.isBusy(r.id) || this.actions.isPendingDone(r.id)); });
  readonly drawerTitle = computed(() => this.mode() === 'edit' ? 'Edit reminder' : 'Reminder');
  readonly contentLength = computed(() => this.editContent().length);
  readonly dirty = computed(() => { const initial = this.initialEdit(); return this.editContent() !== initial.content || this.editDate() !== initial.date || this.editTime() !== initial.time; });
  readonly editPreview = computed(() => {
    const base = this.editBase(); const next = this.parseWhen(this.editDate(), this.editTime());
    const initial = this.initialEdit();
    if (!base || !next || (this.editDate() === initial.date && this.editTime() === initial.time)) return '';
    const before = new Date(base.dueAt);
    const was = dayStart(before) === dayStart(next) ? timeText(before) : dayTimeText(before);
    return `Aura will remind you on ${shortDayText(next)} at ${timeText(next)} (was ${was}).`;
  });

  constructor() {
    const subscription = this.route?.queryParamMap?.subscribe((params) => { this.routeAction = params.get('action'); this.applyRouteAction(); });
    inject(DestroyRef).onDestroy(() => subscription?.unsubscribe());
    // A 401/403 anywhere resets the store; the drawer closes and the host shows the session banner.
    effect(() => { const epoch = this.store.resetEpoch(); if (epoch !== this.resetSeen) { this.resetSeen = epoch; if (this.id()) this.closed.emit(); } });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['reminderId']) return;
    const next = this.reminderId;
    if (next === this.id()) return;
    this.resetLocal();
    this.id.set(next);
    if (next) void this.load(next);
  }

  // ---- labels -------------------------------------------------------------------------------
  statusLabel(r: Reminder): string { return r.status === 'scheduled' ? 'Coming up' : r.status === 'fired' ? 'Due' : r.status === 'completed' ? 'Done' : 'Deleted'; }
  statusTone(r: Reminder): AuraPillTone { return r.status === 'scheduled' ? 'info' : r.status === 'fired' ? 'warning' : r.status === 'completed' ? 'success' : 'neutral'; }
  statusDetail(r: Reminder): string {
    if (r.status === 'fired') return `Aura reminded you at ${timeText(new Date(r.firedAt ?? r.dueAt))}`;
    if (r.status === 'completed') return r.completedAt ? `Marked done ${dayTimeText(new Date(r.completedAt))}` : 'Marked done';
    if (r.status === 'canceled') return r.canceledAt ? `Deleted ${dayTimeText(new Date(r.canceledAt))}` : 'Deleted';
    const due = new Date(r.dueAt); const days = daysFromToday(due);
    const prefix = days === 0 ? 'Today, ' : days === 1 ? 'Tomorrow, ' : '';
    return `${prefix}${longDayText(due)} at ${timeText(due)}`;
  }
  dayTime(value: string): string { return dayTimeText(new Date(value)); }

  // ---- drawer -------------------------------------------------------------------------------
  /** ×, Esc and the scrim: inside Edit they act as Discard changes. */
  onDrawerClosed(): void {
    if (this.mode() === 'edit') { this.requestDiscard(); return; }
    this.closed.emit();
  }

  async retry(): Promise<void> { const id = this.id(); if (id) await this.load(id); }

  /** Mark done with the shared 5-second Undo (nothing is sent until it runs out), then close. */
  markDone(r: Reminder): void {
    if (this.doneBusy()) return;
    this.actionError.set(null);
    this.actions.markDone(r);
    this.closed.emit();
  }

  // ---- edit (REM-07) ------------------------------------------------------------------------
  beginEdit(r: Reminder): void {
    const due = new Date(r.dueAt);
    const initial = { content: r.content, date: localDate(due), time: localTime(due) };
    this.initialEdit.set(initial);
    this.editBase.set(r); this.editContent.set(r.content); this.editDate.set(initial.date); this.editTime.set(initial.time);
    this.contentError.set(null); this.whenError.set(null); this.editProblem.set(null); this.discardAsk.set(false); this.pendingEdit = null; this.actionError.set(null);
    this.mode.set('edit');
  }

  onContentChange(value: string): void { this.editContent.set(value); if (this.contentError() && value.trim()) this.contentError.set(null); this.pendingEdit = null; this.discardAsk.set(false); }
  onDateChange(value: string): void { this.editDate.set(value); this.whenError.set(null); this.pendingEdit = null; this.discardAsk.set(false); }
  onTimeChange(value: string): void { this.editTime.set(value); this.whenError.set(null); this.pendingEdit = null; this.discardAsk.set(false); }

  requestDiscard(): void { if (this.editSaving()) return; if (this.dirty()) { this.discardAsk.set(true); return; } this.leaveEdit(); }
  keepEditing(): void { this.discardAsk.set(false); }
  leaveEdit(): void { this.discardAsk.set(false); this.editProblem.set(null); this.pendingEdit = null; this.mode.set('view'); }

  async saveEdit(): Promise<void> {
    const base = this.editBase();
    if (!base || this.editSaving()) return;
    if (this.pendingEdit) { await this.runEdit(this.pendingEdit); return; }
    const content = this.editContent().trim();
    const when = this.parseWhen(this.editDate(), this.editTime());
    let invalid = false;
    if (!content) { this.contentError.set('Write what Aura should remind you about.'); invalid = true; }
    else if (content.length > MAX_LENGTH) { this.contentError.set(`Keep it under ${MAX_LENGTH.toLocaleString('en')} characters.`); invalid = true; }
    const initial = this.initialEdit();
    const timeChanged = !this.seriesHead() && (this.editDate() !== initial.date || this.editTime() !== initial.time);
    if (!when) { this.whenError.set('Pick a date and a time.'); invalid = true; }
    else if (timeChanged && when.getTime() <= Date.now()) { this.whenError.set('Pick a time in the future.'); invalid = true; }
    if (invalid) { this.focusFirstError(); return; }
    const change: { content?: string; dueAt?: string } = {};
    if (content !== base.content) change.content = content;
    if (timeChanged && when) change.dueAt = when.toISOString();
    if (change.content === undefined && change.dueAt === undefined) { this.leaveEdit(); return; }
    await this.runEdit({ base, change, requestId: newRequestId() });
  }

  /** 409 banner: reload the reminder; the person's edits stay in the form. */
  async refreshEdit(): Promise<void> {
    const id = this.id(); if (!id || this.refreshing()) return;
    this.refreshing.set(true);
    try {
      const latest = await this.store.inspect(id);
      if (latest) { this.rebaseEdit(latest); this.editProblem.set(null); this.pendingEdit = null; }
      else this.handleLoadFailure();
    } finally { this.refreshing.set(false); }
  }

  /** Take the latest server copy into every field the person hasn't changed; keep their own edits. */
  private rebaseEdit(latest: Reminder): void {
    const before = this.initialEdit();
    const due = new Date(latest.dueAt);
    const fresh = { content: latest.content, date: localDate(due), time: localTime(due) };
    const next = { ...before };
    if (this.editContent() === before.content) { this.editContent.set(fresh.content); next.content = fresh.content; }
    if (this.editDate() === before.date && this.editTime() === before.time) {
      this.editDate.set(fresh.date); this.editTime.set(fresh.time); next.date = fresh.date; next.time = fresh.time;
    }
    this.initialEdit.set(next);
    this.editBase.set(latest);
  }

  // ---- delete (REM-09) ----------------------------------------------------------------------
  openDelete(): void { const r = this.reminder(); if (!r) return; this.deleteTarget.set(r); this.deleteState.set('idle'); this.deleteOpen.set(true); this.actionError.set(null); }
  closeDelete(): void { if (this.deleteState() === 'working' || this.deleteState() === 'checking') return; this.deleteOpen.set(false); this.deleteState.set('idle'); }

  async confirmDelete(r: Reminder): Promise<void> {
    if (this.deleteState() === 'working') return;
    this.deleteState.set('working');
    if (await this.store.cancel(r)) { this.deleted(); return; }
    if (this.isSessionError()) { this.deleteOpen.set(false); return; }
    const status = this.store.errorStatus();
    this.store.clearNotice();
    if (status === 404) { this.deleteOpen.set(false); this.notFound.set(true); return; }
    this.deleteState.set(status === null ? 'unknown' : status === 409 ? 'conflict' : 'failed');
  }

  /** Outcome unknown: re-read the reminder, then show the real result. */
  async checkDelete(): Promise<void> {
    const id = this.id(); if (!id) return;
    this.deleteState.set('checking');
    const latest = await this.store.inspect(id);
    if (latest?.status === 'canceled') { this.deleted(); return; }
    if (!latest) { this.deleteOpen.set(false); this.handleLoadFailure(); return; }
    this.deleteTarget.set(latest); this.deleteState.set('idle');
  }

  // ---- internals ----------------------------------------------------------------------------
  private async load(id: string): Promise<void> {
    this.notFound.set(false); this.seriesChecked.set(false);
    const reminder = await this.store.inspect(id);
    if (this.id() !== id) return;
    if (!reminder) { this.handleLoadFailure(); return; }
    if (reminder.status !== 'completed' && reminder.status !== 'canceled' && !this.seriesHead()) {
      const series = await this.store.findSeriesForReminder(id);
      if (this.id() !== id) return;
      this.fetchedSeries.set(series);
    }
    this.seriesChecked.set(true);
    this.applyRouteAction();
  }

  private handleLoadFailure(): void {
    if (this.isSessionError()) return;
    if (isNotFoundStatus(this.store.errorStatus())) { this.notFound.set(true); this.mode.set('view'); this.store.clearNotice(); }
  }

  private async runEdit(request: { readonly base: Reminder; readonly change: ReminderChange; readonly requestId: string }): Promise<void> {
    this.editSaving.set(true); this.editProblem.set(null);
    try {
      const updated = await this.store.updateReminder(request.base, request.change, request.requestId);
      if (updated) {
        this.pendingEdit = null;
        const due = new Date(updated.dueAt);
        const when = daysFromToday(due) >= 0 && daysFromToday(due) < 7 ? `${weekdayText(due)} ${timeText(due)}` : dayTimeText(due);
        this.toast.show({ message: `Reminder updated for ${when}.`, tone: 'success' });
        this.mode.set('view');
        return;
      }
      if (this.isSessionError()) return;
      const status = this.store.errorStatus();
      const message = this.store.notice();
      this.store.clearNotice();
      if (status === 404) { this.notFound.set(true); this.mode.set('view'); return; }
      if (status === 422) { if (request.change.dueAt !== undefined && request.change.content === undefined) this.whenError.set('Pick a time in the future.'); else if (request.change.dueAt === undefined) this.contentError.set('Write what Aura should remind you about.'); else this.whenError.set(message ?? 'Check the message and the time.'); this.focusFirstError(); return; }
      if (status === 409) { this.editProblem.set('conflict'); return; }
      if (status === null) { this.pendingEdit = request; this.editProblem.set('unknown'); return; }
      this.editProblem.set('failed');
    } finally { this.editSaving.set(false); }
  }

  private deleted(): void {
    this.deleteOpen.set(false); this.deleteState.set('idle');
    this.toast.show({ message: 'Reminder deleted. You can still find it in History.', tone: 'success' });
    this.closed.emit();
  }

  private applyRouteAction(): void {
    const r = this.reminder(); const action = this.routeAction;
    if (!r || !action || !this.seriesChecked() || this.terminal() || this.notFound()) return;
    const key = `${r.id}:${action}`;
    if (this.consumedAction === key) return;
    this.consumedAction = key;
    if (action === 'edit') this.beginEdit(r);
    else if (action === 'delete') this.openDelete();
  }

  private isSessionError(): boolean { const status = this.store.errorStatus(); return status === 401 || status === 403; }

  private parseWhen(date: string, time: string): Date | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
    const parsed = new Date(`${date}T${time}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private focusFirstError(): void {
    if (typeof document === 'undefined') return;
    const target = this.contentError() ? 'reminder-edit-content' : this.whenError() ? 'reminder-edit-date' : null;
    if (target) queueMicrotask(() => document.getElementById(target)?.focus());
  }

  private resetLocal(): void {
    this.mode.set('view'); this.notFound.set(false); this.actionError.set(null); this.fetchedSeries.set(null); this.seriesChecked.set(false);
    this.editBase.set(null); this.editProblem.set(null); this.editSaving.set(false); this.discardAsk.set(false); this.pendingEdit = null;
    this.contentError.set(null); this.whenError.set(null);
    this.deleteOpen.set(false); this.deleteTarget.set(null); this.deleteState.set('idle'); this.consumedAction = '';
  }
}
