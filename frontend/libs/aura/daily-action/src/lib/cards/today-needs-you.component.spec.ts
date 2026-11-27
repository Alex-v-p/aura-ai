import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodayApprovalItem, TodayMemorySuggestion, TodayUpdateItem } from './today-card-models';
import { TodayNeedsYouComponent } from './today-needs-you.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const approval = (over: Partial<TodayApprovalItem> = {}): TodayApprovalItem => ({
  id: 'a1', title: 'Continue "Friday wrap-up"?', subject: 'Friday wrap-up',
  summary: "The workflow wants to read this week's calendar and send you a summary", expiresLabel: 'expires in 2 hours',
  href: '/approvals/a1', canDecide: true, expired: false, review: { status: 'idle', steps: [] }, decision: 'idle', ...over,
});
const memory: TodayMemorySuggestion = { id: 'm1', text: 'Prefers vegetarian restaurants', sourceTitle: 'Birthday gift ideas for Sam', sourceHref: '/conversation/c1', error: null };
const update = (id: string): TodayUpdateItem => ({ id, title: `Update ${id}`, meta: 'Briefing · delivered 07:30', kind: 'briefing', href: `/notifications/${id}`, markReadState: 'idle' });

function render(inputs: Partial<TodayNeedsYouComponent>): ComponentFixture<TodayNeedsYouComponent> {
  const fixture = TestBed.createComponent(TodayNeedsYouComponent);
  set(fixture, { approvalsStatus: 'ready', updatesStatus: 'ready', ...inputs });
  fixture.detectChanges();
  return fixture;
}
function set(f: ComponentFixture<TodayNeedsYouComponent>, inputs: Partial<TodayNeedsYouComponent>): void {
  for (const [key, value] of Object.entries(inputs)) f.componentRef.setInput(key, value);
  f.detectChanges();
}
const el = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;
const button = (f: ComponentFixture<unknown>, text: string) =>
  Array.from(el(f).querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

describe('TodayNeedsYouComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));
  afterEach(() => { TestBed.inject(AuraToastService).clear(); TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('shows the compact empty state when nothing needs you', () => {
    const f = render({});
    expect(el(f).textContent).toContain('Nothing needs you');
    expect(el(f).textContent).toContain('When Aura needs a yes or no, it shows up here.');
  });

  it('opens the review step, asks for the detail, then approves with the only primary button', () => {
    const f = render({ approvals: [approval()] });
    const inspect = vi.fn(); const approve = vi.fn();
    f.componentInstance.inspect.subscribe(inspect); f.componentInstance.approve.subscribe(approve);
    expect(el(f).querySelectorAll('.variant-primary').length).toBe(0);
    button(f, 'Approve')?.click();
    f.detectChanges();
    expect(inspect).toHaveBeenCalledWith('a1');
    set(f, { approvals: [approval({ review: { status: 'ready', steps: ['Read your "Personal" calendar'], note: 'Nothing is sent outside Aura.' } })] });
    expect(el(f).textContent).toContain('If you approve, Aura will:');
    expect(el(f).querySelectorAll('.variant-primary').length).toBe(1);
    button(f, 'Yes, approve')?.click();
    expect(approve).toHaveBeenCalledWith('a1');
  });

  it('locks the buttons while sending and explains an unknown outcome', () => {
    const f = render({ approvals: [approval({ review: { status: 'ready', steps: ['x'] }, decision: 'sending', pendingDecision: 'approve' })] });
    expect(button(f, 'Approving…')?.disabled).toBe(true);
    set(f, { approvals: [approval({ decision: 'unknown' })] });
    expect(el(f).textContent).toContain("We're not sure your decision went through");
    expect(button(f, 'Approve')).toBeUndefined();
    expect(button(f, 'Check again')).toBeDefined();
  });

  it('hides decisions from a non-owner and offers Dismiss on an expired request', () => {
    const f = render({ approvals: [approval({ canDecide: false }), approval({ id: 'a2', expired: true, expiredLabel: 'Expired at 14:00 · nothing was done' })] });
    expect(el(f).textContent).toContain('Only the owner can decide this.');
    expect(el(f).textContent).toContain('Expired at 14:00 · nothing was done');
    const dismiss = vi.fn(); f.componentInstance.dismiss.subscribe(dismiss);
    button(f, 'Dismiss')?.click();
    expect(dismiss).toHaveBeenCalledWith('a2');
    expect(button(f, 'Approve')).toBeUndefined();
  });

  it('keeps updates visible when approvals fail, and caps the list at 5 with Showing 5 of N', () => {
    const failed = render({ approvalsStatus: 'error', updates: [update('u1')] });
    expect(el(failed).textContent).toContain("We couldn't load what needs you");
    expect(el(failed).textContent).toContain('Updates · 1 unread');
    TestBed.resetTestingModule(); TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const f = render({ approvals: [approval(), approval({ id: 'a2' }), approval({ id: 'a3' })], approvalsTotal: 4, memorySuggestions: [memory], updates: [update('u1'), update('u2')], updatesTotal: 3 });
    expect(el(f).querySelectorAll('ul.list > li:not(.group)').length).toBe(5);
    expect(el(f).textContent).toContain('Showing 5 of 8');
  });

  it('emits markRead with the update id', () => {
    const f = render({ updates: [update('u1')] });
    const spy = vi.fn(); f.componentInstance.markRead.subscribe(spy);
    (el(f).querySelector('[aria-label="Mark as read: Update u1"]') as HTMLButtonElement).click();
    expect(spy).toHaveBeenCalledWith('u1');
  });

  it('commits Remember only after the 5 second Undo window', async () => {
    vi.useFakeTimers();
    const f = render({ memorySuggestions: [memory] });
    const toasts = TestBed.inject(AuraToastService);
    const spy = vi.fn(); f.componentInstance.remember.subscribe(spy);
    button(f, 'Remember')?.click();
    f.detectChanges();
    expect(toasts.toasts()[0].message).toBe('Aura will remember "Prefers vegetarian restaurants".');
    expect(el(f).textContent).not.toContain('Remember "Prefers');
    vi.advanceTimersByTime(5000);
    await Promise.resolve(); await Promise.resolve();
    expect(spy).toHaveBeenCalledWith('m1');
  });

  it('puts the suggestion back on Undo and emits nothing', async () => {
    const f = render({ memorySuggestions: [memory] });
    const toasts = TestBed.inject(AuraToastService);
    const spy = vi.fn(); f.componentInstance.dontRemember.subscribe(spy);
    button(f, "Don't remember")?.click();
    expect(toasts.toasts()[0].message).toBe("Got it. Aura won't remember this.");
    toasts.runAction(toasts.toasts()[0].id);
    await Promise.resolve(); await Promise.resolve();
    f.detectChanges();
    expect(spy).not.toHaveBeenCalled();
    expect(el(f).textContent).toContain('Remember "Prefers vegetarian restaurants"?');
  });
});
