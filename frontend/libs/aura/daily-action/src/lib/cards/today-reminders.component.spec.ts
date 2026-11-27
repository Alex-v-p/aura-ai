import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodayReminderItem } from './today-card-models';
import { TodayRemindersComponent } from './today-reminders.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const reminder = (id: string, over: Partial<TodayReminderItem> = {}): TodayReminderItem => ({
  id, title: `Reminder ${id}`, href: `/reminders/${id}`, dueLabel: 'Today 16:00', dueTimeLabel: '16:00', dueNow: false,
  repeatsLabel: null, doneError: null, snoozeState: 'idle', ...over,
});

function render(inputs: Partial<TodayRemindersComponent>): ComponentFixture<TodayRemindersComponent> {
  const f = TestBed.createComponent(TodayRemindersComponent);
  set(f, { status: 'ready', laterStatus: 'ready', now: new Date(2026, 10, 26, 14, 20), ...inputs });
  return f;
}
function set(f: ComponentFixture<TodayRemindersComponent>, inputs: Partial<TodayRemindersComponent>): void {
  for (const [key, value] of Object.entries(inputs)) f.componentRef.setInput(key, value);
  f.detectChanges();
}
const el = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;
const buttons = (root: ParentNode, text: string) => Array.from(root.querySelectorAll('button')).filter((b) => b.textContent?.trim() === text);
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

describe('TodayRemindersComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));
  afterEach(() => {
    TestBed.inject(AuraToastService).clear();
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((n) => n.remove());
    vi.useRealTimers();
  });

  it('shows the empty state with Add a reminder', () => {
    const f = render({});
    expect(el(f).textContent).toContain('Nothing due today');
    expect(el(f).querySelector('a[href="/reminders"]')).not.toBeNull();
    expect(el(f).textContent).toContain('Nothing else this week.');
  });

  it('labels each tick box and adds the Due now pill', () => {
    const f = render({ dueToday: [reminder('r1', { dueNow: true, dueLabel: 'Due now · was 09:00' }), reminder('r2', { repeatsLabel: 'Repeats every Thursday' })], canSnooze: true });
    expect(el(f).querySelector('[aria-label="Mark done: Reminder r1"]')).not.toBeNull();
    expect(el(f).querySelector('aura-pill')?.textContent).toContain('Due now');
    expect(el(f).textContent).toContain('Today 16:00 · Repeats every Thursday');
  });

  it('strikes the row through, shows Done + Undo, and commits after 5 seconds', async () => {
    vi.useFakeTimers();
    const f = render({ dueToday: [reminder('r1')] });
    const spy = vi.fn(); f.componentInstance.complete.subscribe(spy);
    const box = el(f).querySelector('input[type="checkbox"]') as HTMLInputElement;
    box.click(); f.detectChanges();
    const toasts = TestBed.inject(AuraToastService).toasts();
    expect(toasts[0].message).toBe('Done: "Reminder r1".');
    expect(toasts[0].actionLabel).toBe('Undo');
    expect(el(f).querySelector('li.done')).not.toBeNull();
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000); await flush();
    expect(spy).toHaveBeenCalledWith('r1');
  });

  it('says when the next repeat is, and unticking cancels without saving', async () => {
    const f = render({ dueToday: [reminder('r1', { repeatsLabel: 'Repeats every Thursday', nextOccurrenceLabel: 'Thu 3 Dec, 19:00' })] });
    const spy = vi.fn(); f.componentInstance.complete.subscribe(spy);
    const box = el(f).querySelector('input[type="checkbox"]') as HTMLInputElement;
    box.click(); f.detectChanges();
    expect(TestBed.inject(AuraToastService).toasts()[0].message).toBe('Done for today. Next: Thu 3 Dec, 19:00.');
    box.click(); await flush(); f.detectChanges();
    expect(TestBed.inject(AuraToastService).toasts().length).toBe(0);
    expect(spy).not.toHaveBeenCalled();
    expect(el(f).querySelector('li.done')).toBeNull();
  });

  it('shows the 409 message with Refresh', () => {
    const f = render({ dueToday: [reminder('r1', { doneError: 'changed' })] });
    const spy = vi.fn(); f.componentInstance.refreshItem.subscribe(spy);
    expect(el(f).textContent).toContain('This reminder changed somewhere else.');
    buttons(el(f), 'Refresh')[0].click();
    expect(spy).toHaveBeenCalledWith('r1');
  });

  it('hides Snooze when snoozing is not available', () => {
    const f = render({ dueToday: [reminder('r1')], canSnooze: false });
    expect(buttons(el(f), 'Snooze').length).toBe(0);
  });

  it('opens the snooze menu with three times and emits the picked one', () => {
    const f = render({ dueToday: [reminder('r1')], canSnooze: true });
    const spy = vi.fn(); f.componentInstance.snooze.subscribe(spy);
    const trigger = buttons(el(f), 'Snooze')[0];
    expect(trigger.getAttribute('aria-label')).toBe('Snooze Reminder r1');
    trigger.click(); f.detectChanges();
    const items = Array.from(document.querySelectorAll('aura-menu [role="menuitem"]')) as HTMLButtonElement[];
    expect(items.map((i) => i.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['In 1 hour 15:20', 'Tonight 20:00', 'Tomorrow morning Fri 09:00']);
    items[1].click();
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1', option: 'tonight' }));
  });

  it('shows Snoozing… and the failure with the old time', () => {
    const f = render({ dueToday: [reminder('r1', { snoozeState: 'saving' })], canSnooze: true });
    expect(buttons(el(f), 'Snoozing…')[0].disabled).toBe(true);
    set(f, { dueToday: [reminder('r1', { snoozeState: 'error' })] });
    expect(el(f).textContent).toContain("Couldn't snooze. It is still due at 16:00.");
  });

  it('caps today at 5 rows and expands Later in place', () => {
    const due = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => reminder(id));
    const f = render({ dueToday: due, later: [reminder('l1', { dueLabel: 'Fri 27 Nov, 09:00' })], laterTotal: 4 });
    expect(el(f).querySelectorAll('input[type="checkbox"]').length).toBe(5);
    expect(el(f).textContent).toContain('2 more due today');
    expect(el(f).textContent).toContain('Later this week: 4 more');
    const show = buttons(el(f), 'Show')[0];
    expect(show.getAttribute('aria-expanded')).toBe('false');
    show.click(); f.detectChanges();
    expect(el(f).textContent).toContain('Fri 27 Nov, 09:00');
    expect(buttons(el(f), 'Hide')[0].getAttribute('aria-expanded')).toBe('true');
    expect(el(f).textContent).toContain('3 more this week');
  });

  it('shows the load error and the stale banner', () => {
    const f = render({ status: 'error' });
    expect(el(f).textContent).toContain("We couldn't load your reminders");
    set(f, { status: 'ready', stale: true, dueToday: [reminder('r1')] });
    expect(el(f).textContent).toContain('Reminders may be out of date while Aura reconnects.');
  });
});
