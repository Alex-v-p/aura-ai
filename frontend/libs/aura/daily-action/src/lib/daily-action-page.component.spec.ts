import { signal, type WritableSignal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { ConversationStore } from '@aura/aura/interaction/conversations';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyActionPageComponent, TODAY_RECONNECT_GRACE_MS } from './daily-action-page.component';
import { TodayDataService } from './data/today-data.service';
import type { TodayAccess, TodayApproval, TodayLiveState, TodayMemorySuggestion, TodayReminder, TodaySectionState, TodayUndoable, TodayUpdate } from './data/today-models';

// Only the store token is needed; the fake below stands in for it.
vi.mock('@aura/aura/interaction/conversations', () => ({ ConversationStore: class ConversationStore {} }));

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const NOW = new Date(2026, 10, 26, 14, 0, 0);
const at = (hours: number, days = 0): string => new Date(2026, 10, 26 + days, hours, 0, 0).toISOString();

function section(status: TodaySectionState['status'] = 'ready'): WritableSignal<TodaySectionState> {
  return signal({ status, errorStatus: null, stale: false, retry: vi.fn() });
}
function undoable(): TodayUndoable & { commitNow: ReturnType<typeof vi.fn>; undo: ReturnType<typeof vi.fn> } {
  return { undo: vi.fn(), commitNow: vi.fn(), result: Promise.resolve('done') };
}

function fakeData() {
  const approvals = signal<ReadonlyArray<TodayApproval>>([]);
  const updates = signal<ReadonlyArray<TodayUpdate>>([]);
  const memory = signal<ReadonlyArray<TodayMemorySuggestion>>([]);
  const reminders = signal<{ today: TodayReminder[]; later: TodayReminder[]; moreToday: number; moreLater: number }>({ today: [], later: [], moreToday: 0, moreLater: 0 });
  return {
    access: signal<TodayAccess>('signed-in'),
    accountName: signal<string | null>('Owner'),
    live: signal<TodayLiveState>('live'),
    now: signal(NOW),
    approvals, updates,
    memorySuggestions: memory,
    reminders,
    approvalsState: section(), updatesState: section(), memoryState: section(), remindersState: section(),
    pickUpState: section(), scheduleState: section(), briefingState: section(), runningState: section(),
    needsYou: signal({ approvals: [], updates: [], shown: 0, total: 0, hasMore: false, unreadCount: 0 }),
    canSnooze: signal(true),
    pickUp: signal({ chats: [], research: [] }),
    schedule: signal({ status: 'disconnected' as const, available: true, date: '2026-11-26', timeZone: 'Europe/Berlin', allDay: [], timed: [], conflicts: [], notice: null }),
    briefing: signal({ state: 'not-set-up' as const, scheduleId: null, scheduleName: null, occurrenceId: null, summary: null, deliveredAt: null, nextDueAt: null, reason: null, href: '/briefings/new', settingsHref: null }),
    running: signal({ items: [], moreRunning: 0 }),
    start: vi.fn(), stop: vi.fn(), retryLive: vi.fn(),
    inspect: vi.fn(async () => undefined), checkAgain: vi.fn(async () => undefined), dismissApproval: vi.fn(),
    approve: vi.fn(async () => undefined), decline: vi.fn(async () => undefined),
    markRead: vi.fn(async () => undefined),
    remember: vi.fn(() => undoable()), dontRemember: vi.fn(() => undoable()),
    complete: vi.fn(() => undoable()), snooze: vi.fn(() => undoable()),
    refreshReminder: vi.fn(async () => undefined),
  };
}

function fakeStore() {
  return {
    selectedId: signal('draft-1'),
    create: vi.fn(), updateDraft: vi.fn(), login: vi.fn(),
    startWithPrompt: vi.fn(async () => undefined),
  };
}

const approval = (id: string, overrides: Partial<TodayApproval> = {}): TodayApproval => ({
  id, kind: 'workflow', title: 'Continue "Friday wrap-up"?', expiresAt: at(16), expired: false, version: 1, conversationId: null, href: `/approvals/${id}`, review: 'idle', consequence: null, outcome: 'idle', ...overrides,
});

describe('DailyActionPageComponent (Today)', () => {
  let data: ReturnType<typeof fakeData>;
  let store: ReturnType<typeof fakeStore>;
  let toasts: { show: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<DailyActionPageComponent>;
  const text = () => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
  const root = () => fixture.nativeElement as HTMLElement;
  const button = (label: string) => Array.from(root().querySelectorAll('button')).find((item) => item.textContent?.trim() === label) as HTMLButtonElement | undefined;

  beforeEach(() => {
    data = fakeData();
    store = fakeStore();
    toasts = { show: vi.fn(() => ({ id: 1, dismiss: vi.fn(), dismissed: new Promise(() => undefined) })) };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: TodayDataService, useValue: data },
        { provide: ConversationStore, useValue: store },
        { provide: AuraToastService, useValue: toasts },
      ],
    });
    fixture = TestBed.createComponent(DailyActionPageComponent);
    fixture.detectChanges();
  });
  afterEach(() => { vi.useRealTimers(); TestBed.resetTestingModule(); });

  it('starts the data service and stops it when the page closes', () => {
    expect(data.start).toHaveBeenCalled();
    fixture.destroy();
    expect(data.stop).toHaveBeenCalled();
  });

  it('greets, counts approvals plus memory suggestions, and draws every section', () => {
    data.approvals.set([approval('a1'), approval('a2')]);
    data.memorySuggestions.set([{ id: 'm1', text: 'Prefers vegetarian restaurants', version: 1, createdAt: at(9), busy: false, failed: false }]);
    fixture.detectChanges();
    expect(root().querySelector('h1')?.textContent).toBe('Good afternoon');
    expect(text()).toContain('Thursday 26 November');
    expect(text()).toContain('3 things need you (2 approvals and 1 memory suggestion).');
    for (const selector of ['aura-today-ask', 'aura-today-needs-you', 'aura-today-reminders', 'aura-today-pick-up', 'aura-today-schedule', 'aura-today-briefing', 'aura-today-running']) {
      expect(root().querySelector(selector), selector).not.toBeNull();
    }
    expect(root().querySelector('aside[aria-label="Your day"] aura-today-schedule')).not.toBeNull();
    expect(root().querySelectorAll('h1')).toHaveLength(1);
  });

  it('shows the all caught up state with suggestions when nothing needs you', () => {
    expect(text()).toContain("You're all caught up");
    expect(text()).toContain('Nothing needs you today.');
    expect(root().querySelector('aura-today-needs-you')).toBeNull();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    button('Set a reminder')?.click();
    expect(navigate).toHaveBeenCalledWith('/reminders');
    button('Plan my week')?.click();
    fixture.detectChanges();
    expect((root().querySelector('aura-today-ask textarea') as HTMLTextAreaElement).value).toBe('Plan my week');
  });

  it('wires approval outputs to the data service and confirms with a toast', async () => {
    data.approvals.set([approval('a1')]);
    fixture.detectChanges();
    await fixture.componentInstance.approve('a1');
    expect(data.approve).toHaveBeenCalledWith('a1');
    expect(toasts.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Approved. "Continue "Friday wrap-up"?" will continue.', actionLabel: 'View' }));
    button('Approve')?.click();
    expect(data.inspect).toHaveBeenCalledWith('a1');
  });

  it('saves deferred card actions at once, since the card already ran the Undo window', () => {
    const done = undoable();
    data.complete.mockReturnValue(done);
    fixture.componentInstance.complete('r1');
    expect(done.commitNow).toHaveBeenCalled();
    const remembered = undoable();
    data.remember.mockReturnValue(remembered);
    fixture.componentInstance.remember('m1');
    expect(remembered.commitNow).toHaveBeenCalled();
  });

  it('snoozes with an Undo toast that cancels the snooze', () => {
    const snoozed = undoable();
    data.snooze.mockReturnValue(snoozed);
    const until = at(20);
    fixture.componentInstance.snooze({ id: 'r1', option: 'tonight', until });
    expect(data.snooze).toHaveBeenCalledWith('r1', until);
    const toast = toasts.show.mock.calls.at(-1)?.[0] as { message: string; action: () => void };
    expect(toast.message).toBe('Snoozed until 20:00 tonight.');
    toast.action();
    expect(snoozed.undo).toHaveBeenCalled();
  });

  it('starts a chat from the ask box and opens it', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    store.startWithPrompt.mockImplementation(async () => { store.selectedId.set('c-42'); });
    await fixture.componentInstance.ask({ text: 'Plan my week', research: false, files: [] });
    expect(store.startWithPrompt).toHaveBeenCalledWith('Plan my week');
    expect(navigate).toHaveBeenCalledWith('/conversation/c-42');
    expect(toasts.show).toHaveBeenCalledWith({ message: 'Starting your chat…' });
  });

  it('keeps the draft with Try again when the chat could not start', async () => {
    store.startWithPrompt.mockRejectedValue(new Error('nope'));
    await fixture.componentInstance.ask({ text: 'Plan my week', research: false, files: [] });
    expect(fixture.componentInstance.askError()).toBe('failed');
  });

  it('sends research questions to Research', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fixture.componentInstance.ask({ text: 'Heat pumps vs gas boilers', research: true, files: [] });
    expect(navigate).toHaveBeenCalledWith(['/research'], { state: { question: 'Heat pumps vs gas boilers' } });
    expect(store.startWithPrompt).not.toHaveBeenCalled();
  });

  it('puts a question with files in a new chat instead of dropping the files', async () => {
    await fixture.componentInstance.ask({ text: 'Compare these', research: false, files: [new File(['x'], 'a.pdf')] });
    expect(store.create).toHaveBeenCalled();
    expect(store.updateDraft).toHaveBeenCalledWith('Compare these');
    expect(store.startWithPrompt).not.toHaveBeenCalled();
  });

  it('shows Reconnecting only after the grace period, then Back online', () => {
    vi.useFakeTimers();
    data.live.set('reconnecting');
    fixture.detectChanges();
    expect(text()).not.toContain('Reconnecting…');
    vi.advanceTimersByTime(TODAY_RECONNECT_GRACE_MS);
    fixture.detectChanges();
    expect(text()).toContain('Reconnecting…');
    data.live.set('live');
    fixture.detectChanges();
    expect(toasts.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Back online. Today is up to date.' }));
  });

  it('shows the paused strip with Retry live updates', () => {
    data.live.set('paused');
    fixture.detectChanges();
    button('Retry live updates')?.click();
    expect(data.retryLive).toHaveBeenCalled();
  });

  it('asks a signed-out owner to sign in again, without private data', () => {
    data.access.set('signed-out');
    fixture.detectChanges();
    expect(root().querySelector('h1')?.textContent).toBe('Your session ended');
    expect(text()).toContain('Sign in again to see your Today. Nothing was changed.');
    expect(root().querySelector('aura-today-needs-you')).toBeNull();
    button('Sign in again')?.click();
    expect(store.login).toHaveBeenCalled();
  });

  it('shows the checking state while the session loads', () => {
    data.access.set('checking');
    fixture.detectChanges();
    expect(text()).toContain('Checking your session…');
  });

  it('explains when Today is not available, without a retry', () => {
    data.access.set('forbidden');
    fixture.detectChanges();
    expect(root().querySelector('h1')?.textContent).toBe("Today isn't available right now");
    expect(root().querySelector('a[href="/settings"]')?.textContent).toContain('Open settings');
    expect(button('Try again')).toBeUndefined();
    button('Start a new chat instead')?.click();
    expect(store.create).toHaveBeenCalled();
  });
});
