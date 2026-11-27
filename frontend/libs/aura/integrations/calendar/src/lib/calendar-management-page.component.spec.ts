import { readFileSync } from 'node:fs';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuraToastService } from '@aura/shared/ui';
import { AuraCalendarApi } from './calendar-api';
import { CalendarStore } from './calendar-store';
import type { CalendarApi } from './calendar-models';
import { CalendarManagementPageComponent } from './calendar-pages.component';
import { apiError, buttonNamed, calendar, connection, fakeCalendarApi, flush, text, type FakeCalendarOptions } from './calendar-pages.test-helpers';

vi.mock('./calendar-api', () => ({ AuraCalendarApi: class AuraCalendarApi {} }));

const template = readFileSync('libs/aura/integrations/calendar/src/lib/calendar-management-page.component.html', 'utf8');

describe('CalendarManagementPageComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; vi.useRealTimers(); });

  async function render(options: FakeCalendarOptions = {}, api: CalendarApi = fakeCalendarApi(options)) {
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: AuraCalendarApi, useValue: api },
      { provide: CalendarStore, useFactory: () => new CalendarStore(api as AuraCalendarApi) },
    ] });
    TestBed.overrideComponent(CalendarManagementPageComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styles: [] } });
    const fixture = TestBed.createComponent(CalendarManagementPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await flush(fixture);
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root, api, store: TestBed.inject(CalendarStore), toasts: TestBed.inject(AuraToastService), router: TestBed.inject(Router) };
  }

  it('shows the Settings header, a connected panel, the checklist, the agenda and Advanced', async () => {
    const { root } = await render();
    expect(root.querySelector('h1')?.textContent).toBe('Settings');
    expect([...root.querySelectorAll('nav a')].map((link) => link.textContent?.trim())).toEqual(['Appearance', 'Connections', 'Advanced']);
    expect(text(root)).toContain('Aura can read, never change, your events. 2 of 4 calendars are shared with Aura.');
    expect(root.querySelector('aura-pill')?.textContent).toBe('Connected');
    expect(buttonNamed(root, /^Reconnect$/)).toBeDefined();
    expect(buttonNamed(root, /^Disconnect$/)).toBeDefined();
    const boxes = [...root.querySelectorAll<HTMLInputElement>('.calendar-row input')];
    expect(boxes.map((box) => box.checked)).toEqual([true, true, false, false]);
    expect(text(root)).toContain('New calendars stay off until you turn them on.');
    // Agenda: all-day first, local times, server conflicts named.
    const rows = [...root.querySelectorAll('.agenda-row')].map((row) => text(row));
    expect(rows[0]).toContain('All day');
    expect(rows[0]).toContain("Sam's birthday");
    expect(rows[1]).toContain('15:30–16:15');
    expect(rows[1]).toContain('Overlaps with Team call');
    expect(rows[2]).toContain('Work · Café Central');
    // The date line follows the browser's day and zone; the format is covered in the view spec.
    expect(text(root)).toMatch(/\w+day \d{1,2} \w+ · [\w ]+ · read-only preview/);
    // Raw codes only inside Advanced.
    const advanced = root.querySelector('details.advanced') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    const rowsByLabel = Object.fromEntries([...advanced.querySelectorAll('dt')].map((term) => [term.textContent?.trim(), term.nextElementSibling?.textContent?.trim()]));
    expect(Object.keys(rowsByLabel)).toEqual(['Permission', 'Connected', 'Last checked', 'Status code', 'Available actions']);
    expect(rowsByLabel['Permission']).toBe('See your calendars and events (read-only)');
    expect(rowsByLabel['Connected']).toMatch(/^12 November, \d{2}:\d{2}$/);
    expect(rowsByLabel['Status code']).toBe('connected · reads enabled');
    expect(rowsByLabel['Available actions']).toBe('reauthorize, disconnect');
    expect(text(root.querySelector('.connection-panel') as HTMLElement)).not.toContain('reauthorize, disconnect');
    expect(root.querySelector('a[href="/briefings"]')?.textContent).toContain('See your briefings');
  });

  it('saves the selection with the authoritative version and shows Saved next to the button', async () => {
    const { root, fixture, api } = await render();
    (root.querySelectorAll<HTMLInputElement>('.calendar-row input')[2]).click();
    fixture.detectChanges();
    buttonNamed(root, /^Save selection$/)?.click();
    await flush(fixture);
    expect(api.replaceSelection).toHaveBeenCalledWith(['work', 'family', 'birthdays'], 7);
    expect(text(root.querySelector('.save-row') as HTMLElement)).toContain('Saved');
  });

  it('keeps choices on a 409 and disables Save until calendars are refreshed', async () => {
    const { root, fixture, api } = await render({ saveError: apiError(409, 'Selection version changed.') });
    (root.querySelectorAll<HTMLInputElement>('.calendar-row input')[3]).click();
    fixture.detectChanges();
    buttonNamed(root, /^Save selection$/)?.click();
    await flush(fixture);
    expect(text(root)).toContain('Your calendar choices changed on another device. Refresh calendars to see them before saving.');
    expect(buttonNamed(root, /^Save selection$/)?.disabled).toBe(true);
    expect(root.querySelectorAll<HTMLInputElement>('.calendar-row input')[3].checked).toBe(true);
    const refresh = [...root.querySelectorAll<HTMLButtonElement>('.save-row button')].find((button) => /Refresh calendars/.test(button.textContent ?? ''));
    refresh?.click();
    await flush(fixture);
    expect(api.listCalendars).toHaveBeenCalledTimes(2);
    expect(buttonNamed(root, /^Save selection$/)?.disabled).toBe(false);
  });

  it('blocks Save while discovery stopped at the page limit', async () => {
    const { root } = await render({ nextCursor: 'more' });
    expect(buttonNamed(root, /^Save selection$/)?.disabled).toBe(true);
    expect(text(root)).toContain("Some calendars aren't shown yet. Refresh calendars to load the rest before saving.");
  });

  it('adds a search box above ten calendars and filters in place', async () => {
    const many = Array.from({ length: 12 }, (_, index) => calendar(`c${index}`, index === 5 ? 'Book club' : `Calendar ${index}`));
    const { root, fixture } = await render({ calendars: many });
    const search = root.querySelector<HTMLInputElement>('#calendar-search') as HTMLInputElement;
    expect(search).not.toBeNull();
    search.value = 'book';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect([...root.querySelectorAll('.calendar-row')].map((row) => text(row).trim())).toEqual(['Book club']);
    expect(text(root)).toContain('0 of 12 shared');
  });

  it('flags a partial agenda with the calendar names and a Try again', async () => {
    const { root } = await render({ partial: true });
    expect(text(root)).toContain("Some calendars couldn't be read");
    expect(text(root)).toContain('Work events may be missing. The rest is up to date.');
  });

  it('finishes a pending connection on arrival and shows the connected banner', async () => {
    const api = fakeCalendarApi({ connection: connection('connecting', false, ['complete_connection']) });
    const { root } = await render({}, api);
    expect(api.completeConnectionCallback).toHaveBeenCalledTimes(1);
    expect(text(root)).toContain('Calendar connected. Pick the calendars Aura can read.');
    expect(document.activeElement?.id).toBe('selection-heading');
  });

  it('explains a cancelled Google step and a blocked unsafe return', async () => {
    const cancelled = await render({ connection: connection('connecting', false, ['complete_connection', 'connect']), completeResult: apiError(502, 'Calendar connection could not be completed.') });
    expect(text(cancelled.root)).toContain("Calendar wasn't connected. Nothing changed.");
    expect(buttonNamed(cancelled.root, /^Finish connecting$/)).toBeDefined();
    // Try again finishes the still-pending step instead of starting a new Google sign-in.
    buttonNamed(cancelled.root, /^Try again$/)?.click();
    await flush(cancelled.fixture);
    expect(cancelled.api.completeConnectionCallback).toHaveBeenCalledTimes(2);
    expect(cancelled.api.startConnection).not.toHaveBeenCalled();
    TestBed.resetTestingModule(); document.body.innerHTML = '';
    const blocked = await render({ connection: connection('connecting', false, ['complete_connection']), completeResult: apiError(400, 'Callback rejected.', { category: 'callback_rejected', retryable: false }) });
    expect(text(blocked.root)).toContain('We stopped this sign-in.');
  });

  it('shows a single Reconnect with the kept-selection banner when access was lost', async () => {
    const { root, api } = await render({ connection: connection('reauthorization_required', false, ['reauthorize', 'disconnect'], { selectedCalendarCount: 3 }) });
    expect(text(root)).toContain('Aura lost access to your calendar. Briefings skip it until you reconnect. Your selection is kept.');
    expect([...root.querySelectorAll('button')].filter((button) => button.textContent?.trim() === 'Reconnect')).toHaveLength(1);
    expect(text(root)).toContain('Agenda paused until you reconnect.');
    expect(api.listCalendars).not.toHaveBeenCalled();
    expect(text(root.querySelector('details.advanced') as HTMLElement)).toContain('reauthorization_required · reads disabled');
  });

  it('confirms disconnect in a dialog, then toasts and returns to Connections', async () => {
    const { root, fixture, api, toasts, router } = await render();
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    buttonNamed(root, /^Disconnect$/)?.click();
    fixture.detectChanges();
    const dialog = root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(text(dialog)).toContain('Disconnect Google Calendar?');
    expect(text(dialog)).toContain("Today's schedule will be empty.");
    (dialog.querySelector('#confirm-disconnect') as HTMLButtonElement).click();
    await flush(fixture);
    expect(api.disconnectConnection).toHaveBeenCalledTimes(1);
    expect(toasts.toasts().map((toast) => toast.message)).toContain('Calendar disconnected.');
    expect(navigate).toHaveBeenCalledWith(['/integrations'], { state: { focusCalendarCard: true } });
  });

  it('keeps the dialog open with Try again when the disconnect fails', async () => {
    const { root, fixture } = await render({ disconnectResult: apiError(503, 'Provider unavailable.', { category: 'revocation_uncertain' }) });
    buttonNamed(root, /^Disconnect$/)?.click();
    fixture.detectChanges();
    (root.querySelector('#confirm-disconnect') as HTMLButtonElement).click();
    await flush(fixture);
    const dialog = root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(text(dialog)).toContain("We couldn't reach Google to finish.");
    expect((dialog.querySelector('#confirm-disconnect') as HTMLButtonElement).textContent?.trim()).toBe('Try again');
  });

  it('shows revocation uncertain, unavailable (Try again after a minute) and turned off states', async () => {
    const uncertain = await render({ connection: connection('revocation_uncertain', false, ['disconnect']) });
    expect(text(uncertain.root)).toContain('Access is off while we confirm the disconnect with Google.');
    expect(buttonNamed(uncertain.root, /^Try again$/)).toBeDefined();
    expect(uncertain.root.querySelector('.selection-panel')).toBeNull();
    TestBed.resetTestingModule(); document.body.innerHTML = '';

    const unavailable = await render({ connection: connection('unavailable', false, []) });
    expect(text(unavailable.root)).toContain("Google isn't responding. Your calendar choices are kept.");
    expect(text(unavailable.root)).toContain('You can try again in a minute');
    expect(buttonNamed(unavailable.root, /^Try again$/)?.disabled).toBe(true);
    expect(text(unavailable.root)).toContain('Your selection is kept. You can change it again when Google responds.');
    TestBed.resetTestingModule(); document.body.innerHTML = '';

    const disabled = await render({ connection: connection('disabled', false, []) });
    expect(text(disabled.root)).toContain('Calendar is turned off for this account. Contact your administrator for calendar access.');
    expect(disabled.root.querySelectorAll('.connection-panel button')).toHaveLength(0);
  });

  it('shows status only, without buttons or Advanced, when no actions are offered', async () => {
    const { root } = await render({ connection: connection('connected', true, []) });
    expect(text(root)).toContain("Aura can read, never change, the owner's events.");
    expect(text(root)).toContain('Only the owner can change this connection.');
    expect(root.querySelectorAll('.connection-panel button')).toHaveLength(0);
    // (The closed disconnect dialog keeps its own buttons in the DOM, so only page buttons are checked.)
    expect(buttonNamed(root, /^(Save selection|Refresh calendars|Reconnect)$/)).toBeUndefined();
    expect(root.querySelector('#disconnect-calendar')).toBeNull();
    expect(root.querySelector('details.advanced')).toBeNull();
    expect([...root.querySelectorAll<HTMLInputElement>('.calendar-row input')].every((box) => box.disabled)).toBe(true);
  });

  it('shows a load error with Try again, and a permission error without one', async () => {
    const failing = await render({ connection: apiError(503, 'Calendar connection status is unavailable.') });
    expect(text(failing.root)).toContain("We couldn't load your calendar connection.");
    expect(buttonNamed(failing.root, /^Try again$/)).toBeDefined();
    expect(buttonNamed(failing.root, /Connect Google Calendar/)).toBeUndefined();
    TestBed.resetTestingModule(); document.body.innerHTML = '';

    const denied = await render({ connection: apiError(403, 'Calendar permission was denied.', { recovery: 'contact_administrator', retryable: false }) });
    expect(text(denied.root)).toContain('No calendar access on this account.');
    expect(buttonNamed(denied.root, /Try again/)).toBeUndefined();
  });

  it('offers Connect Google Calendar when not connected and reports a failed start inline', async () => {
    const { root, fixture } = await render({ connection: connection('disconnected', false, ['connect']), startError: apiError(503, 'Provider unavailable.') });
    expect(text(root)).toContain('Connect your calendar so Aura can plan around your day and fill your briefings.');
    buttonNamed(root, /^Connect Google Calendar$/)?.click();
    await flush(fixture);
    expect(text(root)).toContain("We couldn't start connecting. Nothing changed.");
    expect(buttonNamed(root, /^Try again$/)).toBeDefined();
  });
});
