import { describe, expect, it } from 'vitest';
import { agendaDateLabel, agendaTimeLabel, calendarErrorCopy, calendarPanelSummary, calendarStatusView, isCalendarStatusOnly, timeZoneLabel } from './calendar-connection-view';
import { connection, eventPage, apiError } from './calendar-pages.test-helpers';
import type { CalendarAgendaEvent } from './calendar-models';

describe('calendar connection view', () => {
  it('maps every status to a plain pill', () => {
    expect(calendarStatusView(null)).toEqual({ label: 'Not connected', tone: 'neutral' });
    expect(calendarStatusView(connection('connected', true, ['disconnect'])).label).toBe('Connected');
    expect(calendarStatusView(connection('connecting', false, ['complete_connection'])).label).toBe('Almost done');
    expect(calendarStatusView(connection('reauthorization_required', false, ['reauthorize'])).label).toBe('Needs reconnecting');
    expect(calendarStatusView(connection('revocation_uncertain', false, [])).label).toBe('Disconnect not confirmed');
    expect(calendarStatusView(connection('unavailable', false, [])).label).toBe("Google isn't responding");
    expect(calendarStatusView(connection('disabled', false, [])).label).toBe('Turned off');
  });

  it('treats no actions as status only, except where none is expected', () => {
    expect(isCalendarStatusOnly(connection('connected', true, []))).toBe(true);
    expect(isCalendarStatusOnly(connection('connected', true, ['disconnect']))).toBe(false);
    expect(isCalendarStatusOnly(connection('disabled', false, []))).toBe(false);
    expect(isCalendarStatusOnly(null)).toBe(false);
  });

  it('says how many calendars are shared', () => {
    expect(calendarPanelSummary(connection('connected', true, ['disconnect'], { selectedCalendarCount: 3 }), false, 5)).toBe('Aura can read, never change, your events. 3 of 5 calendars are shared with Aura.');
    expect(calendarPanelSummary(connection('connected', true, [], { selectedCalendarCount: 1 }), true, null)).toBe("Aura can read, never change, the owner's events. 1 calendar is shared with Aura.");
  });

  it('formats times locally and time zones in words', () => {
    const [allDay, timed] = eventPage().items as unknown as CalendarAgendaEvent[];
    expect(agendaTimeLabel(allDay)).toBe('All day');
    expect(agendaTimeLabel(timed)).toBe('15:30–16:15');
    expect(agendaDateLabel('2026-11-26')).toBe('Thursday 26 November');
    expect(timeZoneLabel('Europe/Berlin')).toBe('Berlin time');
    expect(timeZoneLabel('America/New_York')).toBe('New York time');
  });

  it('never shows raw server text in error copy', () => {
    expect(calendarErrorCopy('save', apiError(409, 'version mismatch')).title).toBe('Changed somewhere else');
    expect(calendarErrorCopy('complete', apiError(400, 'x', { category: 'callback_rejected' })).title).toBe('We stopped this sign-in.');
    expect(calendarErrorCopy('load', apiError(403, 'forbidden')).title).toBe('No calendar access on this account.');
    expect(calendarErrorCopy('agenda', apiError(429, 'slow down', { recovery: 'wait' })).title).toBe("Google isn't responding.");
  });
});
