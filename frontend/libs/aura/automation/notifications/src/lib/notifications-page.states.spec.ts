import { readFileSync } from 'node:fs';
import { signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Notification, Reminder } from '@aura/aura-api-client';
import { ReminderStore } from '@aura/aura/automation/reminders';
import { InboxHubTabs } from '@aura/aura/governance/approvals';
import { AuraToastService } from '@aura/shared/ui';
import { NotificationApiError, type NotificationPage, type NotificationsApi } from './notification-models';
import { AuraNotificationsApi } from './notifications-api';
import { groupNotificationsByDay, markAllSuccessMessage, NotificationsPageComponent } from './notifications-page.component';

vi.mock('@aura/aura/automation/reminders', () => ({ ReminderStore: class ReminderStore {} }));
vi.mock('@aura/aura/governance/approvals', () => ({ InboxHubTabs: class InboxHubTabs {}, INBOX_TITLE: 'Inbox', INBOX_DESCRIPTION: 'Inbox description', INBOX_TABS_LABEL: 'Inbox sections' }));
vi.mock('./notifications-api', () => ({ AuraNotificationsApi: class AuraNotificationsApi {} }));

const template = readFileSync('libs/aura/automation/notifications/src/lib/notifications-page.component.html', 'utf8');
const now = new Date().toISOString();
const reminder = (id: string, content: string): Reminder => ({ id, content, dueAt: now, status: 'fired', version: 1, createdAt: now, updatedAt: now, firedAt: now, completedAt: null, canceledAt: null });
const update = (id: string, reminderId = `reminder-${id}`): Notification => ({ id, reminderId, status: 'delivered', version: 1, createdAt: now, updatedAt: now, deliveredAt: now, acknowledgedAt: null });

function fakeApi(initial: Notification[], fail: (id: string, attempt: number) => number | null = () => null) {
  const items = new Map(initial.map((item) => [item.id, item]));
  const attempts = new Map<string, number>();
  const api: NotificationsApi = {
    list: vi.fn(async (_cursor?: string, status?: Notification['status']): Promise<NotificationPage> => {
      const all = [...items.values()];
      return { items: all.filter((item) => !status || item.status === status), nextCursor: null, unacknowledgedCount: all.filter((item) => item.status === 'delivered').length };
    }),
    get: vi.fn(async (id: string) => { const item = items.get(id); if (!item) throw new NotificationApiError(404, 'Not found.', false); return item; }),
    acknowledge: vi.fn(async (id: string) => {
      const attempt = (attempts.get(id) ?? 0) + 1; attempts.set(id, attempt);
      const status = fail(id, attempt); if (status !== null) throw new NotificationApiError(status, 'failed');
      const updated: Notification = { ...(items.get(id) as Notification), status: 'acknowledged', version: 2, acknowledgedAt: now };
      items.set(id, updated); return updated;
    }),
    stream: vi.fn(() => ({ close: vi.fn() })),
  };
  return api;
}

function fakeReminders(known: Reminder[]) {
  const selected = signal<Reminder | null>(null);
  return {
    upcoming: signal({ items: known, nextCursor: null }), history: signal({ items: [], nextCursor: null }), loading: signal(false),
    selected, detailLoading: signal(false), detailError: signal<string | null>(null), errorStatus: signal<number | null>(null), saving: signal(false), notice: signal<string | null>(null),
    load: vi.fn(async () => undefined), inspect: vi.fn(async (id: string) => { const match = known.find((item) => item.id === id) ?? null; selected.set(match); return match; }),
    complete: vi.fn(async () => true), clearDetail: vi.fn(() => selected.set(null)),
  };
}

const flush = async (fixture: ComponentFixture<unknown>): Promise<void> => { for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); } };
const text = (fixture: ComponentFixture<unknown>): string => (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
const button = (fixture: ComponentFixture<unknown>, name: RegExp): HTMLButtonElement | undefined => [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((element) => name.test(element.textContent ?? '') || name.test(element.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;

describe('NotificationsPageComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  async function render(api: NotificationsApi, known: Reminder[] = [], id: string | null = null) {
    const params = new BehaviorSubject<ParamMap>(convertToParamMap(id ? { id } : {}));
    const reminders = fakeReminders(known);
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params } },
      { provide: AuraNotificationsApi, useValue: api },
      { provide: ReminderStore, useValue: reminders },
      { provide: InboxHubTabs, useValue: { tabs: signal([]), connectUnreadCount: vi.fn() } },
    ] });
    TestBed.overrideComponent(NotificationsPageComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styles: [] } });
    const fixture = TestBed.createComponent(NotificationsPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await flush(fixture);
    return { fixture, params, reminders, toasts: TestBed.inject(AuraToastService) };
  }

  it('lists unread updates by day with reminder text and a NEW Mark all as read action', async () => {
    const { fixture } = await render(fakeApi([update('a'), update('b')]), [reminder('reminder-a', 'Call the plumber about the boiler')]);
    expect(text(fixture)).toContain('Today');
    expect(text(fixture)).toContain('Call the plumber about the boiler');
    expect(text(fixture)).toContain('A reminder is due');
    expect(button(fixture, /Mark all as read/)?.getAttribute('aria-disabled')).toBeNull();
    expect(text(fixture)).toContain('NEW');
  });

  it('marks all as read, shows the success toast and the caught-up empty state', async () => {
    const api = fakeApi([update('a'), update('b'), update('c')]);
    const { fixture, toasts } = await render(api);
    const markAll = button(fixture, /Mark all as read/) as HTMLButtonElement;
    markAll.focus();
    markAll.click();
    await flush(fixture);
    expect(api.acknowledge).toHaveBeenCalledTimes(3);
    expect(toasts.toasts().map((toast) => toast.message)).toContain('All caught up. 3 updates marked as read.');
    expect(text(fixture)).toContain("You're all caught up");
    expect(markAll.getAttribute('aria-disabled')).toBe('true');
    // Turned off with aria-disabled, so keyboard focus is not lost.
    expect(markAll.disabled).toBe(false);
    expect(document.activeElement).toBe(markAll);
    markAll.click();
    await flush(fixture);
    expect(api.acknowledge).toHaveBeenCalledTimes(3);
  });

  it('shows "Marking… n of N", a progress bar and a polite status line while it works', async () => {
    const api = fakeApi(Array.from({ length: 31 }, (_, index) => update(`n${index}`)));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    api.acknowledgeAllUnread = vi.fn(async (options = {}) => {
      options.onProgress?.(12, 31);
      await gate;
      return { total: 31, acknowledged: 31, skipped: 0, failed: 0, aborted: false, firstErrorStatus: null };
    });
    const { fixture } = await render(api);
    button(fixture, /Mark all as read/)?.click();
    await flush(fixture);
    const markAll = button(fixture, /Marking/) as HTMLButtonElement;
    expect(markAll.textContent).toContain('Marking… 12 of 31');
    expect(markAll.getAttribute('aria-busy')).toBe('true');
    const bar = fixture.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuenow')).toBe('12');
    expect(bar.getAttribute('aria-valuemax')).toBe('31');
    expect(fixture.nativeElement.querySelector('.mark-all p[role="status"]')?.textContent).toContain('Marking updates as read: 12 of 31');
    release();
    await flush(fixture);
    expect(fixture.nativeElement.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('refreshes the row instead of offering Try again when it changed somewhere else (409)', async () => {
    const api = fakeApi([update('a')], () => 409);
    const { fixture, toasts } = await render(api);
    vi.mocked(api.list).mockClear();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.row-mark')?.click();
    await flush(fixture);
    expect(api.list).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.row-error')).toBeNull();
    expect(toasts.toasts().map((toast) => toast.message)).toContain('This update changed somewhere else. The list is up to date now.');
  });

  it('says it is not sure when a whole run got no answer', async () => {
    const api = fakeApi([update('a'), update('b')]);
    api.acknowledgeAllUnread = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const { fixture } = await render(api);
    button(fixture, /Mark all as read/)?.click();
    await flush(fixture);
    expect(text(fixture)).toContain("Some updates couldn't be marked as read");
    expect(text(fixture)).toContain("We're not sure they were all marked as read.");
  });

  it('reports a partial failure inline and Try again retries only the update still unread', async () => {
    const api = fakeApi([update('a'), update('b')], (id, attempt) => (id === 'b' && attempt === 1 ? 503 : null));
    const { fixture, toasts } = await render(api);
    button(fixture, /Mark all as read/)?.click();
    await flush(fixture);
    expect(text(fixture)).toContain("Some updates couldn't be marked as read");
    expect(text(fixture)).toContain('1 of 2 are still unread. The rest are done.');
    expect(toasts.toasts()).toHaveLength(0);

    vi.mocked(api.acknowledge).mockClear();
    const retry = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.mark-all-partial button')].find((element) => element.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    await flush(fixture);
    expect(api.acknowledge).toHaveBeenCalledTimes(1);
    expect(api.acknowledge).toHaveBeenCalledWith('b', 1);
    expect(text(fixture)).not.toContain("Some updates couldn't be marked as read");
    expect(toasts.toasts().map((toast) => toast.message)).toContain('All caught up. 1 update marked as read.');
  });

  it('disables Mark all as read when nothing is unread', async () => {
    const { fixture } = await render(fakeApi([]));
    expect(button(fixture, /Mark all as read/)?.getAttribute('aria-disabled')).toBe('true');
    expect(text(fixture)).toContain("You're all caught up");
  });

  it('shows an inline row error when a single Mark as read fails', async () => {
    const { fixture } = await render(fakeApi([update('a')], () => 503));
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.row-mark')?.click();
    await flush(fixture);
    expect(text(fixture)).toContain("Couldn't mark this as read.");
    expect(fixture.nativeElement.querySelector('.row-error [type="button"]')?.textContent).toContain('Try again');
  });

  it('opens an update in the side panel, marks it read and keeps the row visible as Read', async () => {
    const api = fakeApi([update('a'), update('b')]);
    const { fixture } = await render(api, [reminder('reminder-a', 'Renew the parking permit')], 'a');
    expect(api.acknowledge).toHaveBeenCalledWith('a', 1);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.querySelector('h2')?.textContent).toContain('Renew the parking permit');
    expect(dialog.textContent).toContain('Marked as read when you opened it');
    expect(dialog.textContent).toContain('Mark reminder done');
    const rows = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.row')];
    expect(rows).toHaveLength(2);
    expect(rows[0].classList).toContain('is-read');
    expect(rows[0].classList).toContain('is-selected');
  });

  it('shows the not-found panel for a bad or removed update id', async () => {
    const { fixture } = await render(fakeApi([update('a')]), [], 'missing');
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("We can't find this update");
    expect(dialog.textContent).toContain('It may have been deleted, or the link is wrong.');
    expect(dialog.textContent).toContain('Back to Updates');
    expect(text(fixture)).toContain('Inbox');
  });

  it('shows the unavailable banner with Try again when the list fails', async () => {
    const api = fakeApi([update('a')]);
    vi.mocked(api.list).mockRejectedValueOnce(new NotificationApiError(503, 'down'));
    const { fixture } = await render(api);
    expect(text(fixture)).toContain('Unread updates are unavailable');
    button(fixture, /^\s*Try again\s*$/)?.click();
    await flush(fixture);
    expect(text(fixture)).toContain('A reminder is due');
  });
});

describe('Updates helpers', () => {
  it('groups newest-first updates by day', () => {
    const today = new Date(2026, 10, 26, 12);
    const at = (days: number) => ({ ...update(`d${days}`), deliveredAt: new Date(2026, 10, 26 - days, 9).toISOString() });
    expect(groupNotificationsByDay([at(0), at(1), at(3), at(10)], today).map((group) => group.label)).toEqual(['Today', 'Yesterday', 'Earlier this week', 'Older']);
  });

  it('words the success toast', () => {
    expect(markAllSuccessMessage(3)).toBe('All caught up. 3 updates marked as read.');
    expect(markAllSuccessMessage(1)).toBe('All caught up. 1 update marked as read.');
  });
});
