import { readFileSync } from 'node:fs';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuraToastService } from '@aura/shared/ui';
import { AuraCalendarApi } from './calendar-api';
import { CalendarStore } from './calendar-store';
import type { CalendarApi } from './calendar-models';
import { IntegrationsPageComponent } from './calendar-pages.component';
import { apiError, buttonNamed, connection, fakeCalendarApi, flush, text, type FakeCalendarOptions } from './calendar-pages.test-helpers';

vi.mock('./calendar-api', () => ({ AuraCalendarApi: class AuraCalendarApi {} }));

const template = readFileSync('libs/aura/integrations/calendar/src/lib/integrations-page.component.html', 'utf8');

describe('IntegrationsPageComponent (Settings › Connections)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  async function render(options: FakeCalendarOptions = {}, api: CalendarApi = fakeCalendarApi(options)) {
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: AuraCalendarApi, useValue: api },
      { provide: CalendarStore, useFactory: () => new CalendarStore(api as AuraCalendarApi) },
    ] });
    TestBed.overrideComponent(IntegrationsPageComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styles: [] } });
    const fixture = TestBed.createComponent(IntegrationsPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await flush(fixture);
    return { fixture, root: fixture.nativeElement as HTMLElement, api, store: TestBed.inject(CalendarStore), toasts: TestBed.inject(AuraToastService) };
  }

  it('renders the Settings title and the three Settings tabs', async () => {
    const { root } = await render();
    expect(root.querySelector('h1')?.textContent).toBe('Settings');
    const links = [...root.querySelectorAll('nav a')];
    expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([['Appearance', '/settings'], ['Connections', '/integrations'], ['Advanced', '/settings/advanced']]);
    expect(text(root)).toContain('Services Aura can read from. Aura never changes anything in them.');
  });

  it('shows a connected card with Manage and a … menu, and no raw codes', async () => {
    const { root } = await render();
    expect(text(root)).toContain('2 calendars · Aura can read, never change, your events.');
    expect(root.querySelector('aura-pill')?.textContent).toBe('Connected');
    expect(root.querySelector('a[href="/integrations/calendar"]')?.textContent?.trim()).toBe('Manage');
    expect(root.querySelector('button[aria-label="More actions for Google Calendar"]')).not.toBeNull();
    expect(text(root)).not.toContain('Available actions');
    expect(text(root)).not.toContain('reauthorization');
  });

  it('opens the … menu with Manage, Reconnect and Disconnect…', async () => {
    const { root, fixture } = await render();
    (root.querySelector('button[aria-label="More actions for Google Calendar"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim());
    expect(items).toEqual(['Manage', 'Reconnect', 'Disconnect…']);
  });

  it('offers Connect Google Calendar when not connected and shows a failed start on the card', async () => {
    const { root, fixture, api } = await render({ connection: connection('disconnected', false, ['connect']), startError: apiError(503, 'Provider unavailable.') });
    expect(text(root)).toContain('Aura uses it to plan around your day and fill your briefings. It only reads, never changes events.');
    expect(root.querySelector('aura-pill')?.textContent).toBe('Not connected');
    buttonNamed(root, /^Connect Google Calendar$/)?.click();
    await flush(fixture);
    expect(api.startConnection).toHaveBeenCalledTimes(1);
    expect(text(root)).toContain("We couldn't start connecting. Nothing changed.");
    expect(buttonNamed(root, /^Try again$/)).toBeDefined();
  });

  it('shows Needs reconnecting with one Reconnect and the reassurance note', async () => {
    const { root } = await render({ connection: connection('reauthorization_required', false, ['reauthorize', 'disconnect']) });
    expect(root.querySelector('aura-pill')?.textContent).toBe('Needs reconnecting');
    expect(text(root)).toContain('Aura lost access to your calendar. Briefings skip it until you reconnect. Your selection is kept.');
    expect(text(root)).toContain('Today, chats and briefings keep working; briefings just skip the calendar.');
    expect([...root.querySelectorAll('button')].filter((button) => button.textContent?.trim() === 'Reconnect')).toHaveLength(1);
  });

  it('shows status only for someone who cannot change the connection', async () => {
    const { root } = await render({ connection: connection('connected', true, []) });
    expect(text(root)).toContain("Aura can read, never change, the owner's events.");
    expect(text(root)).toContain('You can see the status only. Ask the owner to connect or change calendars.');
    expect(root.querySelector('a[href="/integrations/calendar"]')?.textContent?.trim()).toBe('View');
    expect(root.querySelector('button[aria-label="More actions for Google Calendar"]')).toBeNull();
    expect(root.querySelectorAll('.integration-card button')).toHaveLength(0);
  });

  it('moves focus to Connect after a disconnect from the card menu', async () => {
    const { root, fixture } = await render();
    fixture.componentInstance.requestDisconnectConfirmation();
    fixture.detectChanges();
    (root.querySelector('#confirm-disconnect') as HTMLButtonElement).click();
    await flush(fixture);
    expect(document.activeElement?.id).toBe('connect-calendar');
  });

  it('disconnects from the card menu through the confirm dialog', async () => {
    const { root, fixture, api, toasts } = await render();
    fixture.componentInstance.requestDisconnectConfirmation();
    fixture.detectChanges();
    const dialog = root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    (dialog.querySelector('#confirm-disconnect') as HTMLButtonElement).click();
    await flush(fixture);
    expect(api.disconnectConnection).toHaveBeenCalledTimes(1);
    expect(toasts.toasts().map((toast) => toast.message)).toContain('Calendar disconnected.');
    expect(root.querySelector('aura-pill')?.textContent).toBe('Not connected');
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('shows a load error with Try again', async () => {
    const { root, fixture, api } = await render({ connection: apiError(503, 'Calendar connection status is unavailable.') });
    expect(text(root)).toContain("We couldn't load your calendar connection.");
    buttonNamed(root, /^Try again$/)?.click();
    await flush(fixture);
    expect(api.getConnection).toHaveBeenCalledTimes(2);
  });
});
