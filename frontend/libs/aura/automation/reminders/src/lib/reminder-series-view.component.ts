import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnChanges, SimpleChanges, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  AuraInputDirective, AuraToastService, ButtonComponent, ChipComponent, DialogComponent, ErrorStateComponent, FieldComponent,
  LoadMoreComponent, LoadingStateComponent, NoPermissionComponent, PageHeaderComponent, PillComponent, StatePanelComponent,
  StatusMessageComponent, TruncateComponent, type AuraPillTone,
} from '@aura/shared/ui';
import type { RecurrenceInput, ReminderOccurrence, ReminderSeries } from './reminder-models';
import { deviceTimeZone, isIanaTimeZone, timeZoneCity } from './reminder-format';
import { AUTOMATIONS_DESCRIPTION, AUTOMATIONS_HUB_TABS, AUTOMATIONS_TITLE, signInAgain } from './reminder-hub';
import { WEEKDAYS } from './reminder-recurrence';
import { ReminderStore } from './reminder-store';

const MAX_LENGTH = 2000;
const TITLE_LIMIT = 70;

type SeriesAction = 'pause' | 'resume' | 'skip' | 'stop' | 'edit';
type SeriesDialog = 'skip' | 'stop' | 'edit' | null;
type Problem = 'conflict' | 'offline' | 'validation' | 'unknown' | 'failed';
type Attempt = { readonly action: SeriesAction; readonly before: ReminderSeries; readonly invoke: () => Promise<boolean> };
type EditField = 'content' | 'when' | 'interval' | 'days' | 'monthDay' | 'endDate' | 'endCount' | 'timeZone';

/** Formats in the series' own timezone (falls back to the device zone for an unknown zone). */
function fmt(value: Date, options: Intl.DateTimeFormatOptions, timeZone?: string): string {
  try { return new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(value); } catch { return new Intl.DateTimeFormat('en-GB', options).format(value); }
}
/** Calendar day number (days since epoch) of an instant in a timezone. */
function zonedDay(value: Date, timeZone?: string): number {
  const [d, m, y] = fmt(value, { day: '2-digit', month: '2-digit', year: 'numeric' }, timeZone).split('/').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}
function daysFromToday(value: Date, timeZone?: string): number { return zonedDay(value, timeZone) - zonedDay(new Date(), timeZone); }
const timeText = (value: Date, timeZone?: string): string => fmt(value, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, timeZone);
const dayTimeText = (value: Date, timeZone?: string): string => fmt(value, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, timeZone);
const shortDayText = (value: Date, timeZone?: string): string => fmt(value, { weekday: 'short', day: 'numeric', month: 'short' }, timeZone);
const fullDayText = (value: Date): string => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(value);
/** A calendar date (YYYY-MM-DD) as a local Date, without a UTC shift. */
function calendarDate(value: string): Date | null { const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value); return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null; }
function ordinal(value: number): string { const rest = value % 100; const suffix = rest >= 11 && rest <= 13 ? 'th' : value % 10 === 1 ? 'st' : value % 10 === 2 ? 'nd' : value % 10 === 3 ? 'rd' : 'th'; return `${value}${suffix}`; }
function joinWords(items: ReadonlyArray<string>): string { return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`; }

/** How often, in words: "Every Thursday", "Every 2 weeks on Monday and Friday", "Every month on the 15th". */
export function describeRecurrence(rule: RecurrenceInput): string {
  const n = rule.interval;
  if (rule.frequency === 'daily') return n === 1 ? 'Every day' : `Every ${n} days`;
  if (rule.frequency === 'monthly') return `${n === 1 ? 'Every month' : `Every ${n} months`} on the ${ordinal(rule.monthDay ?? 1)}`;
  const days = [...rule.weekdays].sort((a, b) => a - b);
  if (n === 1 && days.join(',') === '1,2,3,4,5') return 'Weekdays';
  if (n === 1 && days.length === 7) return 'Every day';
  const names = days.map((day) => WEEKDAYS[day - 1]?.name ?? '').filter(Boolean);
  if (n === 1) return `Every ${joinWords(names)}`;
  return `Every ${n} weeks on ${joinWords(names)}`;
}

/**
 * The repeating reminder page, `/reminders/series/:seriesId` (REM-12…REM-17, REM-19, REM-20).
 * Render it inside the host's `aura-page`. Layout per the boards: the hub `aura-page-header`
 * (h1 "Automations" + hub tabs, Reminders current), the "Back to Reminders" crumb, then the
 * reminder text as an h2 (truncated with a tooltip) with its status pill and actions.
 * `?action=skip|edit|stop` opens the matching dialog once the reminder loads.
 */
@Component({
  selector: 'aura-reminder-series-view',
  standalone: true,
  imports: [
    FormsModule, RouterLink, PageHeaderComponent, ButtonComponent, ChipComponent, DialogComponent, FieldComponent, AuraInputDirective,
    PillComponent, LoadingStateComponent, LoadMoreComponent, ErrorStateComponent, NoPermissionComponent, StatePanelComponent, StatusMessageComponent,
    TruncateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reminder-series-view.component.html',
  styleUrl: './reminder-series-view.component.css',
})
export class ReminderSeriesViewComponent implements OnChanges {
  readonly store = inject(ReminderStore);
  private readonly toast = inject(AuraToastService);
  private readonly route = inject(ActivatedRoute, { optional: true });

  @Input({ required: true }) seriesId = '';

  readonly hubTitle = AUTOMATIONS_TITLE;
  readonly hubDescription = AUTOMATIONS_DESCRIPTION;
  readonly hubTabs = AUTOMATIONS_HUB_TABS;
  readonly signInAgain = signInAgain;
  readonly weekdays = WEEKDAYS;
  readonly maxLength = MAX_LENGTH;
  readonly deviceTimeZone = deviceTimeZone();
  readonly id = signal('');
  readonly notFound = signal(false);
  readonly loadStatus = signal<number | null>(null);
  readonly pending = signal<SeriesAction | null>(null);
  readonly dialog = signal<SeriesDialog>(null);
  readonly problem = signal<Problem | null>(null);
  readonly problemAction = signal<SeriesAction | null>(null);
  readonly checked = signal<'saved' | 'not-saved' | null>(null);
  readonly checking = signal(false);
  readonly olderError = signal(false);
  private lastAttempt: Attempt | null = null;
  private routeAction: string | null = null;
  private consumedAction = '';

  // Edit repeat form (REM-15)
  editContent = '';
  editTime = '';
  editStart = '';
  editInterval: number | null = 1;
  editDays: number[] = [];
  editMonthDay: number | null = null;
  editEndMode: 'none' | 'date' | 'count' = 'none';
  editEndDate = '';
  editEndCount: number | null = null;
  editTimeZone = '';
  readonly editErrors = signal<Partial<Record<EditField, string>>>({});
  readonly editProblem = signal<Problem | null>(null);
  readonly discardAsk = signal(false);
  private editSnapshot = '';

  /** The series' timezone: every time on this page is shown in it, so the rule and the dates agree. */
  private z(): string | undefined { return this.series()?.timeZone || undefined; }
  readonly series = computed<ReminderSeries | null>(() => { const selected = this.store.selectedSeries(); return selected && selected.id === this.id() ? selected : null; });
  /** The reminder text shortened for dialog titles ("Stop repeating ...?"). */
  readonly shortTitle = computed(() => {
    const series = this.series(); if (!series) return '';
    const text = series.content.replace(/\s+/g, ' ').trim();
    return text.length > TITLE_LIMIT ? `${text.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : text;
  });
  readonly titleTruncated = computed(() => { const series = this.series(); return !!series && series.content.replace(/\s+/g, ' ').trim().length > TITLE_LIMIT; });
  readonly live = computed(() => { const status = this.series()?.status; return status === 'active' || status === 'paused'; });
  readonly unconfirmed = computed(() => this.store.seriesMutationOutcome() === 'unconfirmed');
  readonly busy = computed(() => this.pending() !== null || this.checking() || this.unconfirmed());

  constructor() {
    const subscription = this.route?.queryParamMap?.subscribe((params) => { this.routeAction = params.get('action'); this.applyRouteAction(); });
    inject(DestroyRef).onDestroy(() => subscription?.unsubscribe());
    // A 401/403 anywhere resets the store; show the matching session state instead of a skeleton.
    let seenEpoch = this.store.resetEpoch();
    effect(() => {
      const epoch = this.store.resetEpoch(); const status = this.store.errorStatus();
      if (epoch === seenEpoch) return;
      seenEpoch = epoch;
      if (status === 401 || status === 403) { this.loadStatus.set(status); this.dialog.set(null); }
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['seriesId'] || this.seriesId === this.id()) return;
    this.id.set(this.seriesId);
    this.notFound.set(false); this.loadStatus.set(null); this.problem.set(null); this.checked.set(null); this.dialog.set(null); this.olderError.set(false);
    this.lastAttempt = null; this.consumedAction = '';
    if (this.seriesId) void this.load();
  }

  // ---- words --------------------------------------------------------------------------------
  statusLabel(series: ReminderSeries): string { return series.status === 'active' ? 'Active' : series.status === 'paused' ? 'Paused' : series.status === 'canceled' ? 'Stopped' : 'Finished'; }
  statusTone(series: ReminderSeries): AuraPillTone { return series.status === 'active' ? 'success' : series.status === 'paused' ? 'warning' : 'neutral'; }
  timeOf(series: ReminderSeries): string { return (series.recurrence.localStart || series.localStart).slice(11, 16); }
  howOften(series: ReminderSeries): string { return describeRecurrence(series.recurrence); }
  schedule(series: ReminderSeries): string {
    const zoneNote = series.timeZone && series.timeZone !== this.deviceTimeZone ? ` (${timeZoneCity(series.timeZone)} time)` : '';
    const base = `${this.howOften(series)} at ${this.timeOf(series)}${zoneNote}`;
    if (series.status === 'paused') return `${base} · paused, no reminders until you resume`;
    if (series.status === 'canceled') return series.canceledAt ? `${base} · stopped on ${shortDayText(new Date(series.canceledAt), this.z())}` : `${base} · stopped`;
    if (series.status === 'completed') { const when = series.completedAt ? ` on ${shortDayText(new Date(series.completedAt), this.z())}` : ''; return series.count ? `${base} · ended after ${series.count} times${when}` : `${base} · ended${when}`; }
    return series.nextOccurrence ? `${base} · next one ${this.relative(series.nextOccurrence)}` : base;
  }
  started(series: ReminderSeries): string { const date = calendarDate(series.recurrence.localStart || series.localStart); return date ? fullDayText(date) : '—'; }
  ends(series: ReminderSeries): string {
    const count = series.recurrence.count ?? series.count; const end = series.recurrence.endDate ?? series.endDate;
    if (count) return `After ${count} ${count === 1 ? 'time' : 'times'}`;
    const date = end ? calendarDate(end) : null;
    return date ? `On ${fullDayText(date)}` : 'Never';
  }
  relative(value: string): string {
    const date = new Date(value); const days = daysFromToday(date, this.z());
    if (days === 0) return `today at ${timeText(date, this.z())}`;
    if (days === 1) return `tomorrow at ${timeText(date, this.z())}`;
    return `${shortDayText(date, this.z())} at ${timeText(date, this.z())}`;
  }
  nextLabel(series: ReminderSeries): string {
    if (!series.nextOccurrence) return 'None scheduled';
    const date = new Date(series.nextOccurrence); const days = daysFromToday(date, this.z());
    return `${days === 0 ? 'Today, ' : days === 1 ? 'Tomorrow, ' : ''}${shortDayText(date, this.z())} at ${timeText(date, this.z())}`;
  }
  skipButtonLabel(series: ReminderSeries): string { if (!series.nextOccurrence) return 'Skip next'; const date = new Date(series.nextOccurrence); const days = daysFromToday(date, this.z()); return `Skip next (${days === 0 ? 'today' : days === 1 ? 'tomorrow' : shortDayText(date, this.z())} ${timeText(date, this.z())})`; }
  skipTitle(series: ReminderSeries): string { const days = series.nextOccurrence ? daysFromToday(new Date(series.nextOccurrence), this.z()) : -1; return days === 0 ? "Skip today's reminder?" : days === 1 ? "Skip tomorrow's reminder?" : 'Skip the next reminder?'; }
  skipWhen(series: ReminderSeries): string { if (!series.nextOccurrence) return ''; const date = new Date(series.nextOccurrence); const days = daysFromToday(date, this.z()); return `${days === 0 ? 'today, ' : days === 1 ? 'tomorrow, ' : ''}${shortDayText(date, this.z())} at ${timeText(date, this.z())}`; }
  dayTime(value: string): string { return dayTimeText(new Date(value), this.z()); }
  pausedSince(series: ReminderSeries): string { return series.pausedAt ? `Paused since ${shortDayText(new Date(series.pausedAt), this.z())}` : 'Paused'; }

  outcomeLabel(item: ReminderOccurrence): string { return ({ scheduled: 'Coming up', fired: 'Not marked done', completed: 'Done', skipped: 'Skipped', replaced: 'Moved', 'paused-window': 'Paused', 'series-canceled': 'Stopped' } as const)[item.outcome]; }
  outcomeTone(item: ReminderOccurrence): AuraPillTone { return item.outcome === 'completed' ? 'success' : item.outcome === 'fired' ? 'warning' : item.outcome === 'scheduled' ? 'info' : 'neutral'; }
  outcomeDetail(item: ReminderOccurrence): string {
    switch (item.outcome) {
      case 'completed': return item.completedAt ? `Marked done at ${timeText(new Date(item.completedAt), this.z())}` : 'Marked done';
      case 'fired': return "Aura reminded you; it was never ticked off";
      case 'skipped': return 'You skipped it';
      case 'replaced': return 'Replaced when you changed the schedule';
      case 'paused-window': return 'No reminder, it was paused';
      case 'series-canceled': return 'No reminder, you stopped repeating';
      default: return 'Next one';
    }
  }
  actionName(action: SeriesAction | null): string { return action === 'pause' ? 'Pause' : action === 'resume' ? 'Resume' : action === 'skip' ? 'Skip' : action === 'stop' ? 'Stop repeating' : 'Your change'; }
  failedTitle(action: SeriesAction | null): string { return action === 'pause' ? "Couldn't pause this reminder" : action === 'resume' ? "Couldn't resume this reminder" : action === 'skip' ? "Couldn't skip the next reminder" : action === 'stop' ? "Couldn't stop this reminder" : "Couldn't change this reminder"; }

  // ---- page actions (REM-13, REM-14, REM-16) -------------------------------------------------
  async pause(): Promise<void> {
    if (await this.run('pause', () => this.store.pauseSeries())) this.toast.undo('Paused. No reminders until you resume.', () => { void this.resume(); });
  }

  async resume(): Promise<void> {
    if (!(await this.run('resume', () => this.store.resumeSeries()))) return;
    const next = this.series()?.nextOccurrence;
    this.toast.show({ message: next ? `Resumed. Next one: ${dayTimeText(new Date(next), this.z())}.` : 'Resumed.', tone: 'success' });
  }

  openDialog(kind: Exclude<SeriesDialog, null>): void {
    const series = this.series(); if (!series || !this.live()) return;
    if (kind === 'skip' && !series.nextOccurrence) return;
    if (kind === 'edit') this.beginEdit(series);
    this.dialog.set(kind);
  }

  closeDialog(): void {
    if (this.pending()) return;
    if (this.dialog() === 'edit' && this.isEditDirty() && !this.discardAsk()) { this.discardAsk.set(true); return; }
    this.discardAsk.set(false); this.dialog.set(null);
  }

  async confirmSkip(): Promise<void> {
    const before = this.series(); if (!before) return;
    const skippedToday = before.nextOccurrence ? daysFromToday(new Date(before.nextOccurrence), this.z()) === 0 : false;
    const ok = await this.run('skip', () => this.store.skipNextSeriesOccurrence());
    this.dialog.set(null);
    if (!ok) return;
    const next = this.series()?.nextOccurrence;
    const skipped = skippedToday ? 'Skipped today.' : 'Skipped the next reminder.';
    this.toast.show({ message: next ? `${skipped} Next one: ${dayTimeText(new Date(next), this.z())}.` : `${skipped} There are no more reminders after it.`, tone: 'success' });
  }

  async confirmStop(): Promise<void> {
    const ok = await this.run('stop', () => this.store.cancelSeries());
    this.dialog.set(null);
    if (ok) this.toast.show({ message: 'Stopped repeating. Past reminders are kept.', tone: 'success' });
  }

  // ---- recovery (REM-17) --------------------------------------------------------------------
  async refresh(): Promise<void> { this.problem.set(null); this.editProblem.set(null); this.checked.set(null); this.loadStatus.set(null); await this.load(); }

  async tryAgain(): Promise<void> { const attempt = this.lastAttempt; if (!attempt) return; await this.run(attempt.action, attempt.invoke); }

  /** Outcome unknown: re-read the reminder and say whether the change went through. */
  async checkAgain(): Promise<void> {
    if (this.checking()) return;
    const attempt = this.lastAttempt;
    this.checking.set(true);
    try {
      const latest = await this.store.inspectSeries(this.id());
      if (!latest) { this.afterLoadFailure(); return; }
      this.store.clearNotice();
      const saved = attempt ? this.wentThrough(attempt.action, attempt.before, latest) : true;
      this.problem.set(null); this.editProblem.set(null);
      this.checked.set(saved ? 'saved' : 'not-saved');
      this.problemAction.set(attempt?.action ?? null);
      if (saved && this.dialog() === 'edit') this.dialog.set(null);
    } finally { this.checking.set(false); }
  }

  async showOlder(): Promise<void> {
    this.olderError.set(false);
    if (!(await this.store.loadMoreOccurrences()) && this.store.occurrences().nextCursor && !this.isSession()) this.olderError.set(true);
  }

  // ---- edit repeat (REM-15) -----------------------------------------------------------------
  frequencyText(series: ReminderSeries): string { const f = series.recurrence.frequency; return f === 'daily' ? 'Every day' : f === 'monthly' ? 'Every month' : f === 'weekly' ? 'Every week' : 'On chosen weekdays'; }
  intervalUnit(series: ReminderSeries): string { const f = series.recurrence.frequency; const many = (this.editInterval ?? 1) !== 1; return f === 'daily' ? (many ? 'days' : 'day') : f === 'monthly' ? (many ? 'months' : 'month') : (many ? 'weeks' : 'week'); }
  usesDays(series: ReminderSeries): boolean { return series.recurrence.frequency === 'weekly' || series.recurrence.frequency === 'selected_weekday'; }
  timeZoneOptions(series: ReminderSeries): ReadonlyArray<string> { return [...new Set([series.timeZone, this.deviceTimeZone, 'UTC'].filter(Boolean))]; }
  dayPicked(day: number): boolean { return this.editDays.includes(day); }
  toggleDay(day: number): void { this.editDays = this.dayPicked(day) ? this.editDays.filter((item) => item !== day) : [...this.editDays, day].sort((a, b) => a - b); this.clearEditError('days'); this.discardAsk.set(false); }
  edited(field?: EditField): void { if (field) this.clearEditError(field); this.discardAsk.set(false); }
  keepEditing(): void { this.discardAsk.set(false); }
  discardEdit(): void { this.discardAsk.set(false); this.editProblem.set(null); this.dialog.set(null); }
  editPreview(series: ReminderSeries): string {
    if (!this.editTime || !this.isEditDirty()) return '';
    const rule = { ...series.recurrence, interval: this.editInterval ?? 1, weekdays: this.usesDays(series) ? this.editDays : [], monthDay: series.recurrence.frequency === 'monthly' ? this.editMonthDay : null };
    if (rule.interval < 1 || (this.usesDays(series) && this.editDays.length === 0)) return '';
    const was = this.timeOf(series);
    return `${describeRecurrence(rule)} at ${this.editTime}${was !== this.editTime ? ` (was ${was})` : ''}.`;
  }

  async saveEdit(): Promise<void> {
    const series = this.series(); if (!series || this.pending()) return;
    const recurrence = this.validateEdit(series); if (!recurrence) return;
    this.editProblem.set(null); this.discardAsk.set(false);
    const content = this.editContent.trim();
    const ok = await this.run('edit', () => this.store.updateSeries({ expectedVersion: this.series()?.version ?? series.version, content, recurrence }), 'edit');
    if (!ok) return;
    this.dialog.set(null);
    const updated = this.series() ?? series;
    this.toast.show({ message: `Repeat updated: ${this.lowerFirst(describeRecurrence(updated.recurrence))} at ${this.timeOf(updated)}.`, tone: 'success' });
  }

  // ---- internals ----------------------------------------------------------------------------
  private async load(): Promise<void> {
    const id = this.id();
    const series = await this.store.inspectSeries(id);
    if (this.id() !== id) return;
    if (!series) { this.afterLoadFailure(); return; }
    if (this.store.notice() && this.store.errorStatus() === null) this.store.clearNotice();
    this.applyRouteAction();
  }

  private afterLoadFailure(): void {
    const status = this.store.errorStatus();
    this.loadStatus.set(status);
    if (status === 404) { this.notFound.set(true); this.dialog.set(null); }
    if (status !== 401 && status !== 403) this.store.clearNotice();
  }

  private async run(action: SeriesAction, invoke: () => Promise<boolean>, target: 'page' | 'edit' = 'page'): Promise<boolean> {
    const before = this.series(); if (!before || this.pending()) return false;
    this.pending.set(action); this.checked.set(null);
    if (target === 'page') this.problem.set(null);
    try {
      if (await invoke()) { this.lastAttempt = null; this.problem.set(null); this.editProblem.set(null); return true; }
      if (this.isSession()) { this.loadStatus.set(this.store.errorStatus()); this.dialog.set(null); return false; }
      const status = this.store.errorStatus(); const recovery = this.store.seriesRecovery();
      this.store.clearNotice();
      if (status === 404) { this.notFound.set(true); this.dialog.set(null); return false; }
      const problem: Problem = recovery === 'conflict' || recovery === 'offline' || recovery === 'validation' || recovery === 'unknown' ? recovery : this.unconfirmed() ? 'unknown' : 'failed';
      this.lastAttempt = { action, before, invoke };
      this.problemAction.set(action);
      if (target === 'edit') this.editProblem.set(problem); else this.problem.set(problem);
      return false;
    } finally { this.pending.set(null); }
  }

  private wentThrough(action: SeriesAction, before: ReminderSeries, latest: ReminderSeries): boolean {
    if (action === 'pause') return latest.status === 'paused';
    if (action === 'resume') return latest.status === 'active';
    if (action === 'stop') return latest.status === 'canceled';
    return latest.version > before.version;
  }

  private applyRouteAction(): void {
    const series = this.series(); const action = this.routeAction;
    if (!series || !action || this.notFound()) return;
    const key = `${series.id}:${action}`;
    if (this.consumedAction === key) return;
    this.consumedAction = key;
    if (action === 'skip' || action === 'edit') this.openDialog(action);
    else if (action === 'stop') this.openDialog('stop');
  }

  private isSession(): boolean { const status = this.store.errorStatus(); return status === 401 || status === 403; }

  private beginEdit(series: ReminderSeries): void {
    const rule = series.recurrence; const start = rule.localStart || series.localStart;
    this.editContent = series.content; this.editTime = start.slice(11, 16); this.editStart = start.slice(0, 10);
    this.editInterval = rule.interval; this.editDays = [...rule.weekdays].sort((a, b) => a - b); this.editMonthDay = rule.monthDay ?? null;
    this.editEndMode = rule.count != null ? 'count' : rule.endDate != null ? 'date' : 'none';
    this.editEndCount = rule.count ?? null; this.editEndDate = rule.endDate ?? '';
    this.editTimeZone = rule.timeZone || series.timeZone;
    this.editErrors.set({}); this.editProblem.set(null); this.discardAsk.set(false);
    this.editSnapshot = this.snapshot();
  }

  private snapshot(): string { return JSON.stringify([this.editContent, this.editTime, this.editStart, this.editInterval, this.editDays, this.editMonthDay, this.editEndMode, this.editEndDate, this.editEndCount, this.editTimeZone]); }
  isEditDirty(): boolean { return this.dialog() === 'edit' && this.snapshot() !== this.editSnapshot; }

  private validateEdit(series: ReminderSeries): RecurrenceInput | null {
    const errors: Partial<Record<EditField, string>> = {};
    const content = this.editContent.trim();
    const usesDays = this.usesDays(series); const monthly = series.recurrence.frequency === 'monthly';
    if (!content) errors.content = 'Write what Aura should remind you about.';
    else if (content.length > MAX_LENGTH) errors.content = `Keep it under ${MAX_LENGTH.toLocaleString('en')} characters.`;
    if (!/^\d{2}:\d{2}$/.test(this.editTime) || !/^\d{4}-\d{2}-\d{2}$/.test(this.editStart)) errors.when = 'Pick a start date and a time.';
    if (!Number.isInteger(this.editInterval) || (this.editInterval ?? 0) < 1) errors.interval = 'Use a whole number of 1 or more.';
    if (usesDays && this.editDays.length === 0) errors.days = 'Pick at least one day.';
    if (monthly && (!Number.isInteger(this.editMonthDay) || (this.editMonthDay ?? 0) < 1 || (this.editMonthDay ?? 0) > 31)) errors.monthDay = 'Pick a day between 1 and 31.';
    if (this.editEndMode === 'count' && (!Number.isInteger(this.editEndCount) || (this.editEndCount ?? 0) < 1)) errors.endCount = 'Use a whole number of 1 or more.';
    if (this.editEndMode === 'date') { if (!this.editEndDate) errors.endDate = 'Pick an end date.'; else if (this.editStart && this.editEndDate < this.editStart) errors.endDate = 'The end date must be after the start.'; }
    if (!isIanaTimeZone(this.editTimeZone)) errors.timeZone = 'Pick a valid timezone.';
    this.editErrors.set(errors);
    const first = (['content', 'when', 'interval', 'days', 'monthDay', 'endCount', 'endDate', 'timeZone'] as const).find((field) => errors[field]);
    if (first) { this.focusField(first); return null; }
    return {
      frequency: series.recurrence.frequency, interval: this.editInterval ?? 1, weekdays: usesDays ? this.editDays : [], monthDay: monthly ? this.editMonthDay : null,
      localStart: `${this.editStart}T${this.editTime}`, timeZone: this.editTimeZone,
      count: this.editEndMode === 'count' ? this.editEndCount : null, endDate: this.editEndMode === 'date' ? this.editEndDate : null,
    };
  }

  private clearEditError(field: EditField): void { if (this.editErrors()[field]) this.editErrors.update((errors) => { const next = { ...errors }; delete next[field]; return next; }); }

  private focusField(field: EditField): void {
    if (typeof document === 'undefined') return;
    const ids: Record<EditField, string> = { content: 'series-edit-content', when: 'series-edit-start', interval: 'series-edit-interval', days: 'series-edit-day-1', monthDay: 'series-edit-month-day', endDate: 'series-edit-end-date', endCount: 'series-edit-end-count', timeZone: 'series-edit-time-zone' };
    queueMicrotask(() => document.getElementById(ids[field])?.focus());
  }

  private lowerFirst(value: string): string { return value.charAt(0).toLowerCase() + value.slice(1); }
}
