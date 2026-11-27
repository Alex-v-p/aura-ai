import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, CardComponent, LoadingStateComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';
import type { TodayScheduleEvent, TodayScheduleStatus } from './today-card-models';
import { TODAY_CARD_STYLES } from './today-card-styles';

type Action = 'retry' | 'refresh' | 'settings' | 'connect' | 'none';

interface StatusCopy {
  readonly pill: string;
  readonly tone: AuraPillTone;
  /** Line under the date, or null. */
  readonly message: string | null;
  /** Bold heading for the empty-like states. */
  readonly heading?: string;
  readonly action: Action;
  /** Show the events under the message. */
  readonly events: boolean;
  readonly dimEvents?: boolean;
}

const SETTINGS = '/integrations/calendar';

/** Plain copy for all 15 calendar agenda states (W2TodayStatesSchedule). */
export const TODAY_SCHEDULE_COPY: Record<TodayScheduleStatus, StatusCopy> = {
  ready: { pill: 'Connected', tone: 'success', message: null, action: 'settings', events: true },
  loading: { pill: 'Loading', tone: 'info', message: 'Loading your calendar…', action: 'none', events: false },
  connecting: { pill: 'Connecting', tone: 'info', message: 'Connecting your calendar…', action: 'none', events: false },
  reconnecting: { pill: 'Reconnecting', tone: 'info', message: 'Reconnecting your calendar…', action: 'retry', events: true, dimEvents: true },
  disconnected: { pill: 'Not connected', tone: 'neutral', heading: 'See your day here', message: 'Connect your Google Calendar to see events next to your reminders. Aura only reads it.', action: 'connect', events: false },
  empty: { pill: 'Connected', tone: 'success', heading: 'Nothing on the calendar today', message: 'Enjoy the free time.', action: 'settings', events: false },
  'reauthorization-required': { pill: 'Sign in again', tone: 'warning', message: 'Your calendar needs you to sign in to Google again before Aura can read it.', action: 'settings', events: false },
  'rate-limited': { pill: 'Busy', tone: 'warning', message: 'Google is asking Aura to slow down. Try again in a minute.', action: 'retry', events: false },
  offline: { pill: 'Offline', tone: 'neutral', message: "You're offline. Your calendar will update when you're back.", action: 'retry', events: false },
  stale: { pill: 'Not up to date', tone: 'warning', message: 'Showing your calendar as it was earlier.', action: 'refresh', events: true },
  partial: { pill: 'Some missing', tone: 'warning', message: "Some events couldn't be loaded. Showing the rest.", action: 'refresh', events: true },
  unavailable: { pill: 'Unavailable', tone: 'danger', message: "Calendar isn't available right now. Your reminders still work.", action: 'retry', events: false },
  'revocation-uncertain': { pill: 'Disconnecting', tone: 'info', message: "Aura is making sure its access to your calendar is fully removed. You can reconnect once that's done.", action: 'settings', events: false },
  disabled: { pill: 'Turned off', tone: 'neutral', message: 'Calendar is turned off by your administrator. Your reminders still work.', action: 'none', events: false },
  'permission-denied': { pill: 'No access', tone: 'warning', message: "Aura isn't allowed to read this calendar. Check which calendars it may read.", action: 'settings', events: false },
};

const VISIBLE_EVENTS = 6;

/** Schedule card (TODAY-10): today's calendar agenda, all-day events first, overlaps in words. */
@Component({
  selector: 'aura-today-schedule',
  standalone: true,
  imports: [RouterLink, ButtonComponent, CardComponent, LoadingStateComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card padding="sm">
      <section class="sec side sched" aria-labelledby="today-schedule-h">
        <div class="sec-h">
          <h2 id="today-schedule-h">Schedule</h2>
          <aura-pill [tone]="copy.tone">{{ copy.pill }}</aura-pill>
        </div>
        @if (dateLabel) { <p class="s date">{{ dateLabel }}</p> }

        @if (copy.heading) { <p class="t">{{ copy.heading }}</p> }
        @if (message) {
          <p class="s msg" [attr.role]="isProblem ? 'status' : null">{{ message }}</p>
        }
        @if (status === 'loading' || status === 'connecting') {
          <aura-loading-state label="Loading your schedule" skeleton="text" [count]="3" />
        }
        @if (copy.action === 'retry' || copy.action === 'refresh') {
          <div><button auraButton type="button" size="sm" icon="refresh" (click)="retry.emit()">{{ copy.action === 'refresh' ? 'Refresh' : 'Try again' }}</button></div>
        }
        @if (copy.action === 'connect') {
          <div><a auraButton size="sm" icon="calendar" [routerLink]="settingsHref">Connect calendar</a></div>
        }

        @if (copy.events && events.length) {
          <div class="events" [class.dim]="copy.dimEvents">
            @if (allDay.length) {
              <p class="group-label">All day</p>
              <ul role="list">
                @for (event of visibleAllDay; track event.key) {
                  <li class="ev"><span class="tm" aria-hidden="true">—</span><div class="ev-body"><p class="ev-t">{{ event.title }}</p>
                    @if (event.detail) { <p class="s">{{ event.detail }}</p> }</div></li>
                }
              </ul>
            }
            @if (visibleTimed.length) {
              <p class="group-label">Timed</p>
              <ul role="list">
                @for (event of visibleTimed; track event.key) {
                  <li class="ev"><span class="tm num">{{ event.timeLabel }}</span><div class="ev-body"><p class="ev-t">{{ event.title }}</p>
                    @if (event.originalTimeLabel) { <p class="s">{{ event.originalTimeLabel }}</p> }
                    @if (event.overlapLabel) { <p class="s overlap">{{ event.overlapLabel }}</p> }
                    @else if (event.detail) { <p class="s">{{ event.detail }}</p> }</div></li>
                }
              </ul>
            }
            @if (hiddenCount > 0) {
              <div><button auraButton type="button" size="sm" variant="ghost" (click)="expanded.set(true)">Show {{ hiddenCount }} more</button></div>
            }
          </div>
        }

        @if (copy.action === 'settings' || copy.events && status !== 'reconnecting') {
          <a class="sec-link" [routerLink]="settingsHref">Open calendar settings</a>
        }
      </section>
    </aura-card>
  `,
  styles: [TODAY_CARD_STYLES, `
    .sched { gap: var(--space-2); }
    .date { margin-top: calc(-1 * var(--space-2)); }
    .events ul { list-style: none; margin: 0; padding: 0; }
    .events.dim { opacity: .6; }
    .group-label { margin-top: var(--space-2); }
    .ev { border-top: 1px solid var(--border); display: grid; gap: 10px; grid-template-columns: 52px minmax(0, 1fr); padding: var(--space-2) 0; }
    .ev:first-child { border-top: 0; }
    .tm { color: var(--text-muted); font: var(--text-meta); font-weight: 600; }
    .ev-body { min-width: 0; }
    .ev-t { font: var(--text-label); margin: 0; overflow-wrap: anywhere; }
    .overlap { color: var(--warning-text); }
  `],
})
export class TodayScheduleComponent {
  @Input() status: TodayScheduleStatus = 'loading';
  /** e.g. 'Thu 26 Nov · Berlin time'. */
  @Input() dateLabel = '';
  /** All-day and timed events for today, in order. */
  @Input() events: readonly TodayScheduleEvent[] = [];
  /** Stale only: e.g. '13:40' → "Showing your calendar as it was at 13:40." */
  @Input() staleSinceLabel: string | null = null;
  /** Retry, Refresh and reconnect "Try again" all reload the card only. */
  @Output() readonly retry = new EventEmitter<void>();

  readonly expanded = signal(false);
  protected readonly settingsHref = SETTINGS;

  get copy(): StatusCopy { return TODAY_SCHEDULE_COPY[this.status] ?? TODAY_SCHEDULE_COPY.unavailable; }
  get message(): string | null {
    if (this.status === 'stale' && this.staleSinceLabel) return `Showing your calendar as it was at ${this.staleSinceLabel}.`;
    return this.copy.message;
  }
  get isProblem(): boolean { return this.copy.tone === 'warning' || this.copy.tone === 'danger'; }

  get allDay(): readonly TodayScheduleEvent[] { return this.events.filter((e) => e.kind === 'all_day'); }
  get timed(): readonly TodayScheduleEvent[] { return this.events.filter((e) => e.kind === 'timed'); }
  private get limit(): number { return this.expanded() ? Number.POSITIVE_INFINITY : VISIBLE_EVENTS; }
  get visibleAllDay(): readonly TodayScheduleEvent[] { return this.allDay.slice(0, this.limit); }
  get visibleTimed(): readonly TodayScheduleEvent[] { return this.timed.slice(0, Math.max(0, this.limit - this.visibleAllDay.length)); }
  get hiddenCount(): number { return this.events.length - this.visibleAllDay.length - this.visibleTimed.length; }
}
