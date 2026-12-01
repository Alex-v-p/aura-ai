import type { DailyCalendarAgendaStatus } from '@aura/aura/daily-action';
import type { CalendarStore } from '@aura/aura/integrations/calendar';

/** The CalendarStore signals Today's agenda status is read from. */
export type CalendarAgendaStatusSource = Pick<CalendarStore, 'error' | 'requestState' | 'events' | 'connection' | 'agenda'>;

/**
 * A request that failed without any answer from the server: the fetch threw (the calendar client
 * wraps that as an error with no HTTP status), or the browser says it is offline.
 */
export function isCalendarNetworkFailure(error: { readonly status?: number | null } | null, online: boolean): boolean {
  if (!error) return false;
  return !online || error.status === null || error.status === undefined || error.status === 0;
}

/**
 * Maps the calendar store onto the small status Today shows. A network failure reads as
 * 'offline' (Try again), not 'disconnected' (Connect calendar): only a server answer saying
 * there is no connection means "Not connected". A refresh that fails while events are already
 * shown stays 'stale' so those events stay visible.
 */
export function calendarAgendaStatus(calendar: CalendarAgendaStatusSource, online: boolean = typeof navigator === 'undefined' ? true : navigator.onLine): DailyCalendarAgendaStatus {
  const error = calendar.error();
  const requestState = calendar.requestState();
  const connection = calendar.connection();
  if (requestState === 'loading' && !calendar.events()) return 'loading';
  if (requestState === 'refreshing') return 'reconnecting';
  if (error?.recovery === 'reauthorize') return 'reauthorization-required';
  if (error?.recovery === 'wait') return 'rate-limited';
  if (error?.status === 403) return 'permission-denied';
  if (requestState === 'error' && !calendar.events() && isCalendarNetworkFailure(error, online)) return 'offline';
  if (connection?.status === 'connecting') return 'connecting';
  if (connection?.status === 'reauthorization_required') return 'reauthorization-required';
  if (connection?.status === 'revocation_uncertain') return 'revocation-uncertain';
  if (connection?.status === 'disabled') return 'disabled';
  if (connection?.status === 'unavailable') return 'unavailable';
  if (!connection || connection.status === 'disconnected') return 'disconnected';
  if (!connection.readsEnabled) return 'disabled';
  if (requestState === 'error') return calendar.events() ? 'stale' : 'unavailable';
  if (calendar.agenda().partial) return 'partial';
  if (!calendar.agenda().events.length) return 'empty';
  return 'ready';
}
