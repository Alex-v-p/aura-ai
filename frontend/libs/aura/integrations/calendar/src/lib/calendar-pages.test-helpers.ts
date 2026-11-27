import { vi } from 'vitest';
import type { ComponentFixture } from '@angular/core/testing';
import { CalendarClientError, type CalendarApi, type CalendarConnection, type CalendarEventPage, type CalendarConflictPage, type SelectableCalendar } from './calendar-models';

/** Test-only fixtures for the Connections page specs (fictional data). */
export const connection = (status: CalendarConnection['status'], readsEnabled: boolean, availableActions: CalendarConnection['availableActions'], extra: Partial<CalendarConnection> = {}): CalendarConnection => ({
  status, readsEnabled, selectedCalendarCount: readsEnabled ? 2 : 0, connectedAt: '2026-11-12T08:14:00Z', updatedAt: '2026-11-26T13:02:00Z', lastError: null, availableActions, ...extra,
});

export const calendar = (id: string, displayName: string, selected = false): SelectableCalendar => ({ id, displayName, timeZone: 'Europe/Berlin', selected, discoveredAt: '2026-11-20T07:00:00Z' });

export const eventPage = (partial = false): CalendarEventPage => ({
  rangeStart: '2026-11-25T23:00:00Z', rangeEnd: '2026-11-26T23:00:00Z', displayTimeZone: 'Europe/Berlin',
  items: [
    { kind: 'all_day', id: 'ev-birthday', calendarId: 'birthdays', title: "Sam's birthday", description: null, location: null, availability: 'free', startDate: '2026-11-26', endDateExclusive: '2026-11-27', eventTimeZone: 'Europe/Berlin', displayTimeZone: 'Europe/Berlin', spansMultipleDays: false },
    { kind: 'timed', id: 'ev-dentist', calendarId: 'family', title: 'Dentist', description: null, location: null, availability: 'busy', startInstant: '2026-11-26T14:30:00Z', endInstant: '2026-11-26T15:15:00Z', eventTimeZone: 'Europe/Berlin', displayTimeZone: 'Europe/Berlin', spansMultipleDays: false },
    { kind: 'timed', id: 'ev-call', calendarId: 'work', title: 'Team call', description: null, location: 'Café Central', availability: 'busy', startInstant: '2026-11-26T14:30:00Z', endInstant: '2026-11-26T15:30:00Z', eventTimeZone: 'Europe/Berlin', displayTimeZone: 'Europe/Berlin', spansMultipleDays: false },
  ],
  nextCursor: null, partial, warnings: partial ? [{ calendarId: 'work', category: 'provider_rate_limit', retryable: true, recoveryAction: 'retry' }] : [], retrievedAt: '2026-11-26T13:02:00Z',
});

export const conflictPage = (): CalendarConflictPage => ({
  rangeStart: '2026-11-25T23:00:00Z', rangeEnd: '2026-11-26T23:00:00Z', displayTimeZone: 'Europe/Berlin',
  items: [{ left: { eventId: 'ev-dentist', calendarId: 'family' }, right: { eventId: 'ev-call', calendarId: 'work' }, relationship: 'overlaps', overlapStart: '2026-11-26T14:30:00Z', overlapEnd: '2026-11-26T15:15:00Z' }],
  nextCursor: null, partial: false, warnings: [], evaluatedAt: '2026-11-26T13:02:00Z',
});

export interface FakeCalendarOptions {
  connection?: CalendarConnection | Error;
  calendars?: ReadonlyArray<SelectableCalendar>;
  nextCursor?: string | null;
  partial?: boolean;
  saveError?: Error;
  disconnectResult?: CalendarConnection | Error;
  completeResult?: CalendarConnection | Error;
  startError?: Error;
}

export function fakeCalendarApi(options: FakeCalendarOptions = {}) {
  let current = options.connection ?? connection('connected', true, ['reauthorize', 'disconnect']);
  const calendars = options.calendars ?? [calendar('work', 'Work', true), calendar('family', 'Family', true), calendar('birthdays', 'Birthdays'), calendar('football', 'Football club U12')];
  const reject = (value: unknown): value is Error => value instanceof Error;
  const api: CalendarApi = {
    getConnection: vi.fn(async () => { if (reject(current)) throw current; return current; }),
    startConnection: vi.fn(async () => { if (options.startError) throw options.startError; return { connection: connection('connecting', false, ['complete_connection']), authorizationPath: '/api/v1/integrations/calendar/authorize/fixture-handle', expiresAt: '2026-11-26T13:12:00Z' }; }),
    reauthorizeConnection: vi.fn(async () => { if (options.startError) throw options.startError; return { connection: connection('connecting', false, ['complete_connection']), authorizationPath: '/api/v1/integrations/calendar/authorize/fixture-handle', expiresAt: '2026-11-26T13:12:00Z' }; }),
    completeConnectionCallback: vi.fn(async () => { const result = options.completeResult ?? connection('connected', true, ['reauthorize', 'disconnect']); if (reject(result)) throw result; current = result; return result; }),
    disconnectConnection: vi.fn(async () => { const result = options.disconnectResult ?? connection('disconnected', false, ['connect']); if (reject(result)) throw result; current = result; return result; }),
    listCalendars: vi.fn(async () => ({ items: calendars, nextCursor: options.nextCursor ?? null, selectionVersion: 7, observedAt: '2026-11-26T13:02:00Z' })),
    replaceSelection: vi.fn(async (calendarIds: ReadonlyArray<string>) => { if (options.saveError) throw options.saveError; return { calendarIds, version: 8, updatedAt: '2026-11-26T13:03:00Z' }; }),
    queryEvents: vi.fn(async () => eventPage(options.partial)),
    queryConflicts: vi.fn(async () => conflictPage()),
    clearSession: vi.fn(),
  };
  return api;
}

export const apiError = (status: number, message: string, extra: ConstructorParameters<typeof CalendarClientError>[1] = {}) => new CalendarClientError(message, { status, retryable: status >= 500 || status === 409 || status === 429, recovery: 'retry', ...extra });

export const flush = async (fixture: ComponentFixture<unknown>): Promise<void> => { for (let i = 0; i < 10; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); } };
export const text = (root: ParentNode): string => (root.textContent ?? '').replace(/\s+/g, ' ');
export const buttonNamed = (root: ParentNode, name: RegExp): HTMLButtonElement | undefined => [...root.querySelectorAll('button')].find((element) => name.test((element.textContent ?? '').trim()) || name.test(element.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;
