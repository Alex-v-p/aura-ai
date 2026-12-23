import { Injectable, inject, signal } from '@angular/core';
import type { Reminder } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import type { ReminderSeries } from './reminder-models';
import { ReminderStore } from './reminder-store';
import { dateTimeLabel, shortWhen, timeLabel } from './reminder-format';
import { snoozeOptions, type SnoozeOptionId } from './reminder-snooze';

/** Client-side grace period before "Mark done" is sent, so Undo never needs an un-complete call. */
export const MARK_DONE_UNDO_MS = 5000;

const without = (ids: ReadonlySet<string>, id: string): ReadonlySet<string> => { const next = new Set(ids); next.delete(id); return next; };
const shortText = (text: string): string => (text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text);

/**
 * Row-level reminder actions with their toasts: snooze (+ Undo), mark done (5-second Undo
 * before the call), pause / resume a repeating reminder (+ Undo for pause), undo a new reminder.
 * Shared by the list rows, the snooze button, the detail drawer and (through the public API) other pages.
 */
@Injectable({ providedIn: 'root' })
export class ReminderActions {
  private readonly store = inject(ReminderStore);
  private readonly toasts = inject(AuraToastService);

  /** Reminders whose snooze is being saved ("Snoozing…"). */
  readonly snoozing = signal<ReadonlySet<string>>(new Set());
  /** Reminders ticked done and waiting out the Undo grace period. */
  readonly pendingDone = signal<ReadonlySet<string>>(new Set());

  isSnoozing(id: string): boolean { return this.snoozing().has(id); }
  isPendingDone(id: string): boolean { return this.pendingDone().has(id); }

  /**
   * Snooze to `at`. Pass the menu option it came from so "Try again" recomputes the time
   * ("In 1 hour" means an hour from the retry, not from the first attempt).
   */
  async snooze(reminder: Reminder, at: Date, option?: SnoozeOptionId): Promise<Reminder | null> {
    if (this.isSnoozing(reminder.id)) return null;
    const previousDueAt = reminder.dueAt;
    this.snoozing.update((ids) => new Set([...ids, reminder.id]));
    try {
      const updated = await this.store.snooze(reminder, at.toISOString());
      if (!updated) {
        this.failed(`Couldn't snooze "${shortText(reminder.content)}". Nothing changed.`, () => {
          const again = option && option !== 'custom' ? snoozeOptions(new Date()).find((item) => item.id === option)?.at ?? null : at;
          if (again) void this.snooze(this.latest(reminder), again, option);
        });
        return null;
      }
      // Undo moves it back to the old time, which only works while that time is still ahead
      // (never for a reminder that has already fired).
      if (new Date(previousDueAt).getTime() > Date.now()) this.toasts.undo(`Snoozed until ${shortWhen(updated.dueAt)}.`, () => void this.undoSnooze(updated, previousDueAt));
      else this.toasts.show({ message: `Snoozed until ${shortWhen(updated.dueAt)}.`, tone: 'success' });
      return updated;
    } finally { this.snoozing.update((ids) => without(ids, reminder.id)); }
  }

  private async undoSnooze(updated: Reminder, previousDueAt: string): Promise<void> {
    if (new Date(previousDueAt).getTime() <= Date.now()) {
      this.toasts.show({ message: `It can't move back to ${timeLabel(previousDueAt)}: that time has passed.`, tone: 'danger' });
      return;
    }
    const restored = await this.store.updateReminder(this.latest(updated), { dueAt: previousDueAt });
    if (restored) this.toasts.show({ message: `Moved back to ${shortWhen(restored.dueAt)}.` });
    else this.failed("Couldn't move it back. It stays snoozed.");
  }

  /**
   * Mark done with Undo: the row shows as done for MARK_DONE_UNDO_MS; Undo cancels before anything
   * is sent. Resolves with the completed reminder, or null when undone, failed or the session changed.
   */
  markDone(reminder: Reminder): Promise<Reminder | null> {
    if (this.isPendingDone(reminder.id) || this.store.isBusy(reminder.id)) return Promise.resolve(null);
    const epoch = this.store.resetEpoch();
    this.pendingDone.update((ids) => new Set([...ids, reminder.id]));
    const ref = this.toasts.show({ message: 'Marked done. Moved to History.', actionLabel: 'Undo', action: () => undefined, durationMs: MARK_DONE_UNDO_MS });
    return ref.dismissed.then(async (reason) => {
      if (reason === 'action' || epoch !== this.store.resetEpoch()) { this.pendingDone.update((ids) => without(ids, reminder.id)); return null; }
      const done = await this.store.markDone(this.latest(reminder));
      this.pendingDone.update((ids) => without(ids, reminder.id));
      if (!done) this.failed(`Couldn't mark "${shortText(reminder.content)}" done. Nothing changed.`, () => void this.markDone(this.latest(reminder)));
      return done;
    });
  }

  async pauseSeries(series: ReminderSeries): Promise<void> {
    if (!(await this.store.pauseSeriesItem(this.latestSeries(series)))) { this.failed(`Couldn't pause "${shortText(series.content)}". Nothing changed.`, () => void this.pauseSeries(series), true); return; }
    this.toasts.undo('Paused. No reminders until you resume.', () => void this.resumeSeries(series, true));
  }

  async resumeSeries(series: ReminderSeries, fromUndo = false): Promise<void> {
    if (!(await this.store.resumeSeriesItem(this.latestSeries(series)))) { this.failed(`Couldn't resume "${shortText(series.content)}". It stays paused.`, () => void this.resumeSeries(series, fromUndo), true); return; }
    const next = this.latestSeries(series).nextOccurrence;
    this.toasts.show({ message: fromUndo ? 'Resumed.' : next ? `Resumed. Next one: ${dateTimeLabel(next)}.` : 'Resumed.' });
  }

  /** Undo for "Reminder set for …": deletes the new reminder again (there is no hard delete, so it stays in History). */
  async removeCreated(reminder: Reminder): Promise<void> {
    if (await this.store.discard(this.latest(reminder))) this.toasts.show({ message: "Removed. It's in History as deleted." });
    else this.failed("Couldn't remove the reminder. It's still set.");
  }

  /** Undo for a new repeating reminder: stops it again. */
  async removeCreatedSeries(series: ReminderSeries): Promise<void> {
    if (await this.store.cancelSeriesItem(this.latestSeries(series))) this.toasts.show({ message: 'Removed.' });
    else this.failed("Couldn't remove the repeating reminder. It's still set.", undefined, true);
  }

  private latest(reminder: Reminder): Reminder {
    return this.store.upcoming().items.find((item) => item.id === reminder.id) ?? (this.store.selected()?.id === reminder.id ? this.store.selected() as Reminder : reminder);
  }

  private latestSeries(series: ReminderSeries): ReminderSeries {
    return this.store.series().items.find((item) => item.id === series.id) ?? series;
  }

  /**
   * Row errors surface as a toast; the page banner only keeps session and load problems.
   * No answer (status null / unknown outcome): never say "Nothing changed" and never resend;
   * offer Refresh so the next attempt uses the latest version.
   */
  private failed(message: string, retry?: () => void, series = false): void {
    const status = this.store.errorStatus();
    if (status === 401 || status === 403) return;
    // Refused before sending (series commands check the connection first): nothing was sent.
    // A client-side cancel (status 0) can happen after sending, so it counts as unknown below.
    const offline = series && this.store.seriesRecovery() === 'offline';
    if (offline) {
      this.store.clearNotice();
      this.toasts.show({ message: `${message.replace(/ (Nothing changed\.|It stays paused\.)$/, '')} You're offline. Nothing changed.`, tone: 'danger', ...(retry ? { actionLabel: 'Try again', action: retry } : {}), durationMs: 8000 });
      return;
    }
    const unknown = status === 0 || (status === null && (this.store.notice() !== null || this.store.seriesMutationOutcome() === 'unconfirmed'));
    const changedElsewhere = status === 409 || status === 404;
    const detail = changedElsewhere ? this.store.notice() : null;
    this.store.clearNotice();
    if (unknown) {
      this.toasts.show({ message: "We're not sure it went through. Refresh to see the latest before trying again.", tone: 'danger', actionLabel: 'Refresh', action: () => void this.store.load(), durationMs: 10000 });
      return;
    }
    this.toasts.show({ message: detail ?? message, tone: 'danger', ...(retry && !changedElsewhere ? { actionLabel: 'Try again', action: retry } : {}), durationMs: 8000 });
  }
}
