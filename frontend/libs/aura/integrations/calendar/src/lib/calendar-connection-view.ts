import type { AuraPillTone } from '@aura/shared/ui';
import type { CalendarAgendaEvent, CalendarClientError, CalendarConflict, CalendarConnection, CalendarConnectionStatus } from './calendar-models';

/**
 * Plain-language presentation of the calendar connection for the Settings › Connections pages.
 * Pure functions only: the pages keep request state in `CalendarStore` and decide placement.
 */

export interface CalendarStatusView {
  readonly label: string;
  readonly tone: AuraPillTone;
}

/** Statuses where the owner normally has at least one action; none means "status only". */
const OWNER_ACTION_STATUSES: ReadonlyArray<CalendarConnectionStatus> = ['disconnected', 'connecting', 'connected', 'reauthorization_required'];

/**
 * True when the signed-in person can see the connection but not change it (the server lists no
 * actions for a state that normally has some). Such people get status only, never buttons.
 */
export function isCalendarStatusOnly(connection: CalendarConnection | null): boolean {
  return connection !== null && connection.availableActions.length === 0 && OWNER_ACTION_STATUSES.includes(connection.status);
}

export function calendarStatusView(connection: CalendarConnection | null): CalendarStatusView {
  switch (connection?.status ?? 'disconnected') {
    case 'connected': return connection?.readsEnabled ? { label: 'Connected', tone: 'success' } : { label: 'Paused', tone: 'warning' };
    case 'connecting': return connection?.availableActions.includes('complete_connection') ? { label: 'Almost done', tone: 'info' } : { label: 'Connecting', tone: 'info' };
    case 'reauthorization_required': return { label: 'Needs reconnecting', tone: 'warning' };
    case 'revocation_uncertain': return { label: 'Disconnect not confirmed', tone: 'warning' };
    case 'unavailable': return { label: "Google isn't responding", tone: 'warning' };
    case 'disabled': return { label: 'Turned off', tone: 'neutral' };
    default: return { label: 'Not connected', tone: 'neutral' };
  }
}

/** Short plain label per raw status (for callers that only have the status, not the connection). */
export const CALENDAR_STATUS_LABELS: Readonly<Record<CalendarConnectionStatus, string>> = {
  disconnected: 'Not connected',
  connecting: 'Connecting',
  connected: 'Connected',
  reauthorization_required: 'Needs reconnecting',
  revocation_uncertain: 'Disconnect not confirmed',
  unavailable: "Google isn't responding",
  disabled: 'Turned off',
};

/** "3 calendars" / "1 calendar". */
export function calendarCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'calendar' : 'calendars'}`;
}

/** Closed recovery guide for the connection's last problem, in plain words. */
export function calendarRecoveryGuidance(action: string): string {
  return ({
    connect: 'Connect Google Calendar again to let Aura read it.',
    complete_connection: 'Finish connecting to let Aura read your calendar.',
    retry: 'Aura will try again. You can also refresh this page.',
    reauthorize: 'Reconnect Google Calendar to let Aura read it again.',
    disconnect: 'Disconnect Google Calendar and connect it again if this keeps happening.',
    wait: 'Google asked Aura to wait. Try again in a minute.',
    contact_administrator: 'Contact your administrator for calendar access.',
  } as Record<string, string>)[action] ?? 'Try again in a moment.';
}

/** Which page action an error belongs to, so it is shown next to the thing that failed. */
export type CalendarPageAction = 'load' | 'connect' | 'reauthorize' | 'complete' | 'disconnect' | 'save' | 'discover' | 'agenda';

export interface CalendarErrorCopy {
  readonly title: string;
  readonly message: string;
}

/** Plain-language copy for an error from a page action (CONN-02, 03, 05, 07, 10, 11). */
export function calendarErrorCopy(action: CalendarPageAction, error: CalendarClientError): CalendarErrorCopy {
  if (error.status === 403) return { title: 'No calendar access on this account.', message: 'Contact your administrator for calendar access.' };
  if (error.status === 401) return { title: 'Your session ended.', message: 'Sign in again to see your calendar. Nothing was changed.' };
  if (error.recovery === 'wait') return { title: "Google isn't responding.", message: 'Your calendar choices are kept.' };
  switch (action) {
    case 'connect': return { title: "We couldn't start connecting. Nothing changed.", message: 'Aura could not open the Google sign-in step.' };
    case 'reauthorize': return { title: "We couldn't start reconnecting. Nothing changed.", message: 'Aura could not open the Google sign-in step.' };
    case 'complete':
      return error.category === 'callback_rejected'
        ? { title: 'We stopped this sign-in.', message: "It didn't come back from Google the way we expected, so Aura ignored it. Nothing changed." }
        : { title: "Calendar wasn't connected. Nothing changed.", message: "Google sign-in was cancelled or didn't finish." };
    case 'disconnect':
      return error.category === 'revocation_uncertain'
        ? { title: "We couldn't reach Google to finish.", message: "Aura has already stopped reading your calendar. Try again, or we'll keep checking." }
        : { title: "We couldn't disconnect Google Calendar.", message: 'Nothing changed. Try again in a moment.' };
    case 'save':
      return error.status === 409
        ? { title: 'Changed somewhere else', message: 'Your calendar choices changed on another device. Refresh calendars to see them before saving.' }
        : { title: "We couldn't save. Your choices are still here.", message: '' };
    case 'discover': return { title: "We couldn't load your calendars.", message: 'Your saved choices are kept.' };
    case 'agenda': return { title: "We couldn't load today's agenda.", message: 'Your calendar choices are kept.' };
    default: return { title: "We couldn't load your calendar connection.", message: "Aura's server didn't answer. Nothing changed." };
  }
}

/** "Europe/Berlin" → "Berlin time"; "UTC" → "UTC". */
export function timeZoneLabel(timeZone: string): string {
  if (!timeZone.includes('/')) return timeZone;
  const city = timeZone.split('/').pop() ?? timeZone;
  return `${city.replaceAll('_', ' ')} time`;
}

/** "2026-11-26" → "Thursday 26 November". */
export function agendaDateLabel(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(parsed);
}

function clock(instant: string, timeZone: string): string {
  const parsed = new Date(instant);
  if (Number.isNaN(parsed.getTime())) return instant;
  try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(parsed); }
  catch { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }).format(parsed); }
}

/** "All day" or "13:00–14:00" in the display time zone. */
export function agendaTimeLabel(event: CalendarAgendaEvent): string {
  if (event.kind !== 'timed') return 'All day';
  return `${clock(event.startInstant, event.displayTimeZone)}–${clock(event.endInstant, event.displayTimeZone)}`;
}

/** "12 November, 09:14" for Advanced; empty input stays a dash. */
export function connectionMomentLabel(instant: string | null | undefined): string {
  if (!instant) return '—';
  const parsed = new Date(instant);
  if (Number.isNaN(parsed.getTime())) return '—';
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' }).format(parsed);
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(parsed);
  return `${day}, ${time}`;
}

/** Titles of the other events each event overlaps with, from the server's conflict pages only. */
export function agendaOverlaps(events: ReadonlyArray<CalendarAgendaEvent>, conflicts: ReadonlyArray<CalendarConflict>): ReadonlyMap<string, ReadonlyArray<string>> {
  const titles = new Map(events.map((event) => [event.id, event.title]));
  const overlaps = new Map<string, string[]>();
  const add = (id: string, otherId: string) => {
    const other = titles.get(otherId);
    if (!other || !titles.has(id)) return;
    const list = overlaps.get(id) ?? [];
    if (!list.includes(other)) list.push(other);
    overlaps.set(id, list);
  };
  for (const conflict of conflicts) { add(conflict.left.eventId, conflict.right.eventId); add(conflict.right.eventId, conflict.left.eventId); }
  return overlaps;
}

const CONNECT_PITCH = 'Connect your calendar so Aura can plan around your day and fill your briefings. It only reads, never changes events.';

/** One sentence under "Google Calendar" on the Connections card (CONN-01). */
export function calendarCardSummary(connection: CalendarConnection | null, statusOnly: boolean): string {
  switch (connection?.status ?? 'disconnected') {
    case 'connected':
      return connection?.readsEnabled
        ? `${calendarCountLabel(connection.selectedCalendarCount)} · Aura can read, never change, ${statusOnly ? "the owner's" : 'your'} events.`
        : "Aura isn't reading your calendar right now.";
    case 'connecting':
      return connection?.availableActions.includes('complete_connection') ? 'Google gave permission. Finish connecting so Aura can list your calendars.' : CONNECT_PITCH;
    case 'reauthorization_required':
      return statusOnly ? 'Aura lost access to the calendar. Briefings skip it for now. Ask the owner to reconnect Google Calendar.' : 'Aura lost access to your calendar. Briefings skip it until you reconnect. Your selection is kept.';
    case 'revocation_uncertain': return "Access is off while we confirm the disconnect with Google. Aura isn't reading your calendar.";
    case 'unavailable': return "Google isn't responding. Your calendar choices are kept.";
    case 'disabled': return 'Calendar is turned off for this account. Contact your administrator for calendar access.';
    default: return 'Aura uses it to plan around your day and fill your briefings. It only reads, never changes events.';
  }
}

/** The sentence in the calendar page's connection panel (CONN-05/06/08/09). */
export function calendarPanelSummary(connection: CalendarConnection | null, statusOnly: boolean, totalCalendars: number | null): string {
  switch (connection?.status ?? 'disconnected') {
    case 'connected': {
      if (!connection?.readsEnabled) return "Aura isn't reading your calendar right now.";
      const count = connection.selectedCalendarCount;
      const shared = totalCalendars !== null && totalCalendars > 0 ? `${count} of ${totalCalendars} calendars are shared with Aura.` : `${calendarCountLabel(count)} ${count === 1 ? 'is' : 'are'} shared with Aura.`;
      return `Aura can read, never change, ${statusOnly ? "the owner's" : 'your'} events. ${shared}`;
    }
    case 'reauthorization_required':
      return statusOnly ? calendarCardSummary(connection, true) : 'Reconnect to let Aura read your calendar again. Nothing else changes.';
    case 'disconnected':
    case 'connecting':
      return connection?.availableActions.includes('complete_connection') ? calendarCardSummary(connection, statusOnly) : CONNECT_PITCH;
    default: return calendarCardSummary(connection, statusOnly);
  }
}
