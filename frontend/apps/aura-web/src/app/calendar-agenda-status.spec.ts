import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { calendarAgendaStatus, isCalendarNetworkFailure, type CalendarAgendaStatusSource } from './calendar-agenda-status';

interface FakeState {
  readonly requestState?: 'idle' | 'loading' | 'refreshing' | 'saving' | 'error';
  readonly error?: { readonly status: number | null; readonly recovery: string } | null;
  readonly connection?: { readonly status: string; readonly readsEnabled: boolean } | null;
  readonly events?: ReadonlyArray<unknown> | null;
  readonly agendaEvents?: ReadonlyArray<unknown>;
}

function source(state: FakeState): CalendarAgendaStatusSource {
  return {
    requestState: signal(state.requestState ?? 'idle'),
    error: signal(state.error ?? null),
    connection: signal(state.connection ?? null),
    events: signal(state.events ?? null),
    agenda: signal({ events: state.agendaEvents ?? [], partial: false }),
  } as unknown as CalendarAgendaStatusSource;
}

/** What the calendar client throws when fetch rejects: no HTTP status. */
const networkError = { status: null, recovery: 'retry' };
const connected = { status: 'connected', readsEnabled: true };

describe('calendarAgendaStatus', () => {
  it('reports offline, not "Not connected", when the connection read fails on the network', () => {
    expect(calendarAgendaStatus(source({ requestState: 'error', error: networkError }), true)).toBe('offline');
  });

  it('reports offline when the browser is offline, whatever the error', () => {
    expect(calendarAgendaStatus(source({ requestState: 'error', error: { status: 503, recovery: 'retry' } }), false)).toBe('offline');
  });

  it('treats a status of 0 as no response', () => {
    expect(calendarAgendaStatus(source({ requestState: 'error', error: { status: 0, recovery: 'retry' } }), true)).toBe('offline');
  });

  it('keeps "disconnected" when the server says there is no connection', () => {
    expect(calendarAgendaStatus(source({ connection: { status: 'disconnected', readsEnabled: false } }), true)).toBe('disconnected');
    expect(calendarAgendaStatus(source({ connection: { status: 'disconnected', readsEnabled: false } }), false)).toBe('disconnected');
  });

  it('does not call a server error (it answered) offline', () => {
    expect(calendarAgendaStatus(source({ requestState: 'error', error: { status: 503, recovery: 'retry' } }), true)).toBe('disconnected');
  });

  it('keeps already-shown events as stale when a refresh fails on the network', () => {
    expect(calendarAgendaStatus(source({ requestState: 'error', error: networkError, connection: connected, events: [{}] }), true)).toBe('stale');
  });

  it('keeps the server-driven states ahead of the network check', () => {
    expect(calendarAgendaStatus(source({ requestState: 'error', error: { status: 429, recovery: 'wait' } }), true)).toBe('rate-limited');
    expect(calendarAgendaStatus(source({ requestState: 'error', error: { status: 403, recovery: 'contact_administrator' } }), true)).toBe('permission-denied');
  });

  it('maps a healthy connected calendar to ready or empty', () => {
    expect(calendarAgendaStatus(source({ connection: connected, events: [], agendaEvents: [] }), true)).toBe('empty');
    expect(calendarAgendaStatus(source({ connection: connected, events: [{}], agendaEvents: [{}] }), true)).toBe('ready');
  });
});

describe('isCalendarNetworkFailure', () => {
  it('is false without an error', () => {
    expect(isCalendarNetworkFailure(null, false)).toBe(false);
  });
  it('is true only for no-response errors while online', () => {
    expect(isCalendarNetworkFailure({ status: null }, true)).toBe(true);
    expect(isCalendarNetworkFailure({ status: 500 }, true)).toBe(false);
  });
});
