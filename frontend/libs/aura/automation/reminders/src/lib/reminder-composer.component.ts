import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuraInputDirective, AuraToastService, ButtonComponent, FieldComponent, IconButtonComponent, IconComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ReminderActions } from './reminder-actions';
import { deviceTimeZone, localDateValue, localTimeValue, shortWhen, timeZoneOptions, zonedDateTimeToUtc } from './reminder-format';
import { defaultRepeat, isoWeekday, toRecurrenceInput, validateRepeat, type RepeatDraft, type RepeatProblem } from './reminder-recurrence';
import { ReminderRepeatOptionsComponent } from './reminder-repeat-options.component';
import { ReminderStore } from './reminder-store';

export const REMINDER_MAX_LENGTH = 2000;
const COUNTER_WARN_FROM = 1900;

export interface ReminderComposerPrefill {
  readonly content: string;
  readonly at: Date;
}

/** 'unsure' = a save got no answer and the automatic check could not find it (REM-05). */
type SaveState = 'idle' | 'saving' | 'checking' | 'unsure' | 'failed';

function nextFullHour(now = new Date()): Date {
  const next = new Date(now.getTime() + 60 * 60 * 1000);
  next.setMinutes(0, 0, 0);
  return next;
}

/** "New reminder" composer (REM-03/04/05). Panel on desktop; the host puts it in an `aura-drawer` sheet on phone. */
@Component({
  selector: 'aura-reminder-composer',
  standalone: true,
  imports: [FormsModule, FieldComponent, AuraInputDirective, ButtonComponent, IconButtonComponent, IconComponent, StatusMessageComponent, ReminderRepeatOptionsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reminder-composer.component.html',
  styleUrl: './reminder-composer.component.css',
  host: { '(keydown.escape)': 'onEscape($event)' },
})
export class ReminderComposerComponent implements OnInit {
  readonly store = inject(ReminderStore);
  private readonly actions = inject(ReminderActions);
  private readonly toasts = inject(AuraToastService);
  private readonly host = inject(ElementRef<HTMLElement>);
  /** 'panel' draws its own card and heading; 'sheet' relies on the surrounding `aura-drawer`. */
  @Input() mode: 'panel' | 'sheet' = 'panel';
  @Input() prefill: ReminderComposerPrefill | null = null;
  @Output() readonly closed = new EventEmitter<void>();

  readonly maxLength = REMINDER_MAX_LENGTH;
  readonly deviceZone = deviceTimeZone();
  readonly zones = timeZoneOptions(this.deviceZone);
  content = '';
  date = '';
  time = '';
  timeZone = this.deviceZone;
  readonly repeat = signal<RepeatDraft>(defaultRepeat(localDateValue(new Date())));
  readonly contentError = signal<string | null>(null);
  readonly whenError = signal<string | null>(null);
  readonly repeatProblem = signal<RepeatProblem | null>(null);
  readonly saveState = signal<SaveState>('idle');
  readonly saveMessage = signal<string>('');
  readonly confirmingDiscard = signal(false);
  readonly checkNote = signal<string | null>(null);
  readonly minDate = localDateValue(new Date());
  private knownIds = new Set<string>();
  private attemptStartedAt = 0;

  ngOnInit(): void {
    const at = this.prefill?.at ?? nextFullHour();
    this.content = this.prefill?.content ?? '';
    this.date = localDateValue(at); this.time = localTimeValue(at);
    this.repeat.set(defaultRepeat(this.date));
    queueMicrotask(() => (this.host.nativeElement.querySelector('textarea') as HTMLTextAreaElement | null)?.focus());
  }

  get length(): number { return this.content.length; }
  counterTone(): 'ok' | 'warn' | 'over' { return this.length > this.maxLength ? 'over' : this.length >= COUNTER_WARN_FROM ? 'warn' : 'ok'; }
  counterText(): string { return `${this.length.toLocaleString('en')} / ${this.maxLength.toLocaleString('en')}`; }
  busy(): boolean { return this.saveState() === 'saving' || this.saveState() === 'checking' || this.store.saving(); }

  draftChanged(): void {
    this.contentError.set(null); this.whenError.set(null); this.confirmingDiscard.set(false);
    if (this.saveState() === 'failed') this.saveState.set('idle');
    this.store.markCreateDraftChanged();
  }

  dateChanged(): void {
    // Keep the weekday / day of month in step with the start date until the user picks their own.
    const draft = this.repeat(); const day = isoWeekday(this.date);
    if (draft.kind === 'none' && day) this.repeat.set({ ...draft, weekdays: [day], monthDay: Number(this.date.slice(8, 10)) || draft.monthDay });
    this.draftChanged();
  }

  setRepeat(draft: RepeatDraft): void { this.repeat.set(draft); this.repeatProblem.set(null); this.draftChanged(); }

  requestClose(): void {
    if (this.busy()) return;
    // Ask only when something was typed; an empty composer just closes.
    if (this.content.trim()) { this.confirmingDiscard.set(true); return; }
    this.discard();
  }

  discard(): void { this.store.clearCreateDraft(); this.confirmingDiscard.set(false); this.closed.emit(); }
  keepEditing(): void { this.confirmingDiscard.set(false); this.focus('textarea'); }

  onEscape(event: Event): void {
    if (this.mode !== 'panel') return; // the drawer handles Escape and calls requestClose()
    event.stopPropagation();
    if (this.confirmingDiscard()) this.keepEditing(); else this.requestClose();
  }

  /** Validates, then saves once. A repeat creates a repeating reminder. */
  async save(): Promise<void> {
    if (this.busy()) return;
    if (this.saveState() === 'unsure' || this.saveState() === 'failed') { await this.tryAgain(); return; }
    await this.validateAndSave();
  }

  private async validateAndSave(): Promise<void> {
    const text = this.content.trim();
    const dueAt = zonedDateTimeToUtc(this.date, this.time, this.timeZone);
    const problem = validateRepeat(this.repeat(), this.date);
    this.contentError.set(!text ? 'Enter what Aura should remind you about.' : this.length > this.maxLength ? `Keep it under 2,000 characters. It's ${this.length.toLocaleString('en')} now.` : null);
    this.whenError.set(!dueAt ? 'Pick a date and a time.' : dueAt.getTime() <= Date.now() ? 'Pick a time in the future.' : null);
    this.repeatProblem.set(problem);
    if (this.contentError()) { this.focus('textarea'); return; }
    if (this.whenError()) { this.focus('input[type=date]'); return; }
    if (problem || !dueAt) { this.focus('[aria-invalid=true], .days button'); return; }
    this.knownIds = new Set([...this.store.upcoming().items.map((item) => item.id), ...this.store.series().items.map((item) => item.id)]);
    this.attemptStartedAt = Date.now();
    await this.dispatch(text, dueAt);
  }

  /** "Try again" after a failure or an unknown outcome: always the same request, so never saved twice. */
  async tryAgain(): Promise<void> {
    if (this.busy()) return;
    const text = this.content.trim(); const dueAt = zonedDateTimeToUtc(this.date, this.time, this.timeZone);
    if (!text || !dueAt || dueAt.getTime() <= Date.now()) { await this.validateAndSave(); return; }
    if (this.repeat().kind !== 'none' && this.store.seriesMutationOutcome() === 'unconfirmed') {
      this.saveState.set('saving');
      if (await this.store.reconcileRecurringCreate()) { this.succeeded(dueAt, false); return; }
      this.failed(); return;
    }
    if (this.store.createOutcome() === 'unconfirmed') { await this.store.load(); if (this.store.createOutcome() === 'unconfirmed') { this.saveState.set('unsure'); return; } }
    await this.dispatch(text, dueAt);
  }

  /** Advanced › Check if it saved: re-reads the lists and looks for this exact save. */
  async checkIfSaved(): Promise<void> {
    if (this.busy()) return;
    const dueAt = zonedDateTimeToUtc(this.date, this.time, this.timeZone);
    if (dueAt && (await this.findSaved(dueAt))) { this.succeeded(dueAt, true); return; }
    this.saveState.set('unsure');
    this.checkNote.set("We didn't find it yet. Try again saves it once.");
  }

  private async dispatch(text: string, dueAt: Date): Promise<void> {
    this.saveState.set('saving'); this.checkNote.set(null);
    const repeating = this.repeat().kind !== 'none';
    const ok = repeating
      ? await this.store.createRecurring(text, toRecurrenceInput(this.repeat(), `${this.date}T${this.time}`, this.timeZone))
      : await this.store.create(text, dueAt.toISOString());
    if (ok) { this.succeeded(dueAt, false); return; }
    const status = this.store.errorStatus();
    if (status === 401 || status === 403) { this.saveState.set('idle'); return; } // host closes the composer; the page banner explains
    const unknown = repeating ? this.store.seriesMutationOutcome() === 'unconfirmed' : this.store.createOutcome() === 'unconfirmed';
    if (unknown) { await this.autoCheck(dueAt); return; }
    this.failed();
  }

  /** Automatic safe check after a save with no answer: only a reminder that wasn't there before counts. */
  private async autoCheck(dueAt: Date): Promise<void> {
    this.store.clearNotice();
    this.saveState.set('checking');
    if (await this.findSaved(dueAt)) { this.succeeded(dueAt, true); return; }
    this.saveState.set('unsure');
  }

  private async findSaved(dueAt: Date): Promise<boolean> {
    this.saveState.set('checking');
    await this.store.load();
    const status = this.store.errorStatus();
    if (status === 401 || status === 403) return false;
    this.store.clearNotice();
    const text = this.content.trim(); const since = this.attemptStartedAt - 120_000;
    const isNew = (id: string, createdAt: string): boolean => !this.knownIds.has(id) && new Date(createdAt).getTime() >= since;
    if (this.repeat().kind === 'none') return this.store.upcoming().items.some((item) => item.content === text && new Date(item.dueAt).getTime() === dueAt.getTime() && isNew(item.id, item.createdAt));
    return this.store.series().items.some((item) => item.content === text && item.localStart.startsWith(`${this.date}T${this.time}`) && isNew(item.id, item.createdAt));
  }

  private succeeded(dueAt: Date, checked: boolean): void {
    const repeating = this.repeat().kind !== 'none';
    const reminder = this.store.lastCreatedReminder(); const series = this.store.lastCreatedSeries();
    const when = shortWhen(repeating && series?.nextOccurrence ? series.nextOccurrence : dueAt);
    if (checked) this.toasts.show({ message: `Checked: your reminder was saved for ${when}.`, tone: 'success' });
    else if (repeating && series) this.toasts.undo(`Reminder set for ${when}.`, () => void this.actions.removeCreatedSeries(series));
    else if (reminder) this.toasts.undo(`Reminder set for ${when}.`, () => void this.actions.removeCreated(reminder));
    this.store.clearCreateDraft(); this.saveState.set('idle'); this.closed.emit();
  }

  private failed(): void {
    const offline = this.store.seriesRecovery() === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false);
    const status = this.store.errorStatus();
    this.saveMessage.set(offline ? "You're offline. Your text is still here; save again once you're connected."
      : status === 422 ? 'Check the text and the time, then try again. Your text is still here.'
      : 'Your text is still here. Aura makes sure it never gets saved twice.');
    this.store.clearNotice();
    this.saveState.set('failed');
  }

  private focus(selector: string): void {
    queueMicrotask(() => (this.host.nativeElement.querySelector(selector) as HTMLElement | null)?.focus());
  }
}
