import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { type Type } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TodayBriefingComponent } from './today-briefing.component';
import { TodayLiveStatusComponent } from './today-live-status.component';
import { TodayPickUpComponent } from './today-pick-up.component';
import { TodayRunningComponent } from './today-running.component';
import { TODAY_SCHEDULE_COPY, TodayScheduleComponent } from './today-schedule.component';
import type { TodayScheduleEvent } from './today-card-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render<T>(type: Type<T>, inputs: Record<string, unknown>): ComponentFixture<T> {
  const f = TestBed.createComponent(type);
  set(f, inputs);
  return f;
}
function set<T>(f: ComponentFixture<T>, inputs: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(inputs)) f.componentRef.setInput(key, value);
  f.detectChanges();
}
const text = (f: ComponentFixture<unknown>) => ((f.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
const root = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;

describe('Today side cards', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));
  afterEach(() => TestBed.resetTestingModule());

  describe('aura-today-pick-up', () => {
    it('shows status in words and opens the item', () => {
      const f = render(TodayPickUpComponent, { status: 'ready', items: [
        { id: 'c1', kind: 'chat', title: 'Plan for the garden shed', href: '/conversation/c1', detail: '10:42', status: 'answering' },
        { id: 'r1', kind: 'research', title: 'Heat pumps vs gas boilers', href: '/research/r1', detail: 'finished, 9 sources', status: null },
      ] });
      expect(text(f)).toContain('Chat · 10:42');
      expect(text(f)).toContain('Answering');
      expect(text(f)).toContain('Research · finished, 9 sources');
      expect(root(f).querySelector('a[href="/research/r1"]')).not.toBeNull();
      expect(root(f).querySelector('a[href="/conversation?view=all"]')).not.toBeNull();
    });

    it('offers New chat when empty and Try again on error', () => {
      const f = render(TodayPickUpComponent, { status: 'ready', items: [] });
      const spy = vi.fn(); f.componentInstance.newChat.subscribe(spy);
      (root(f).querySelector('aura-empty-state button') as HTMLButtonElement).click();
      expect(spy).toHaveBeenCalled();
      set(f, { status: 'error' });
      expect(text(f)).toContain("We couldn't load your recent chats");
    });
  });

  describe('aura-today-schedule', () => {
    const events: TodayScheduleEvent[] = [
      { key: 'a', kind: 'all_day', title: 'Bin collection', timeLabel: '', detail: 'All day' },
      { key: 'b', kind: 'timed', title: 'Dentist', timeLabel: '15:30', detail: null, overlapLabel: 'Overlaps with "Team call" (same time)' },
      ...['c', 'd', 'e', 'f', 'g', 'h'].map((k) => ({ key: k, kind: 'timed' as const, title: `Event ${k}`, timeLabel: '18:00', detail: null })),
    ];

    it('has copy for every agenda status', () => {
      expect(Object.keys(TODAY_SCHEDULE_COPY)).toHaveLength(15);
    });

    it('groups all-day first, names overlaps, and expands with Show N more', () => {
      const f = render(TodayScheduleComponent, { status: 'ready', dateLabel: 'Thu 26 Nov · Berlin time', events });
      expect(text(f)).toContain('Connected');
      expect(text(f).indexOf('All day')).toBeLessThan(text(f).indexOf('Timed'));
      expect(text(f)).toContain('Overlaps with "Team call" (same time)');
      const more = Array.from(root(f).querySelectorAll('button')).find((b) => b.textContent?.includes('more')) as HTMLButtonElement;
      expect(more.textContent?.trim()).toBe('Show 2 more');
      more.click(); f.detectChanges();
      expect(root(f).querySelectorAll('.ev').length).toBe(8);
    });

    it('offers Connect calendar when not connected and Refresh when stale', () => {
      const f = render(TodayScheduleComponent, { status: 'disconnected' });
      expect(text(f)).toContain('See your day here');
      expect(root(f).querySelector('a[href="/integrations/calendar"]')?.textContent).toContain('Connect calendar');
      set(f, { status: 'stale', staleSinceLabel: '13:40', events });
      expect(text(f)).toContain('Showing your calendar as it was at 13:40.');
      const spy = vi.fn(); f.componentInstance.retry.subscribe(spy);
      (Array.from(root(f).querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Refresh') as HTMLButtonElement).click();
      expect(spy).toHaveBeenCalled();
    });

    it('offers no action when an administrator turned it off', () => {
      const f = render(TodayScheduleComponent, { status: 'disabled' });
      expect(text(f)).toContain('Calendar is turned off by your administrator.');
      expect(root(f).querySelectorAll('button, a').length).toBe(0);
    });
  });

  describe('aura-today-briefing', () => {
    it('covers delivered, none and failed', () => {
      const f = render(TodayBriefingComponent, { status: 'ready', briefing: { state: 'delivered', summary: 'Your 07:30 briefing was ready this morning: 3 meetings.', href: '/briefings/b1/occurrences/o1' } });
      expect(text(f)).toContain("Read today's briefing");
      expect(root(f).querySelector('a[href="/briefings/b1/occurrences/o1"]')).not.toBeNull();
      set(f, { briefing: { state: 'none' } });
      expect(root(f).querySelector('a[href="/briefings/new"]')?.textContent).toContain('Set up a briefing');
      set(f, { briefing: { state: 'failed', reason: "Aura couldn't read your calendar.", href: '/briefings/b1/occurrences/o2' } });
      expect(text(f)).toContain("Didn't arrive");
      expect(text(f)).toContain('See what happened');
    });
  });

  describe('aura-today-running', () => {
    it('is hidden when nothing runs', () => {
      const f = render(TodayRunningComponent, { status: 'ready', items: [] });
      expect(root(f).hidden).toBe(true);
    });

    it('caps at 3 rows and shows failed and done actions', () => {
      const f = render(TodayRunningComponent, { status: 'ready', total: 5, items: [
        { id: '1', kind: 'research', title: 'Research: "Best e-bikes"', href: '/research/1', state: 'running', progressLabel: 'Step 3 of 5' },
        { id: '2', kind: 'task', title: 'Workflow: Friday wrap-up', href: '/tasks/2', state: 'failed', reason: "Couldn't reach 3 of the shop websites." },
        { id: '3', kind: 'research', title: 'Research: "Heat pumps"', href: '/research/3', state: 'done' },
        { id: '4', kind: 'task', title: 'Hidden', href: '/tasks/4', state: 'running' },
      ] });
      expect(text(f)).toContain('Step 3 of 5');
      expect(text(f)).toContain('See why');
      expect(text(f)).toContain('Open report');
      expect(text(f)).not.toContain('Hidden');
      expect(text(f)).toContain('2 more running');
    });
  });

  describe('aura-today-live-status', () => {
    it('renders nothing when connected and Retry live updates when paused', () => {
      const f = render(TodayLiveStatusComponent, { state: 'connected' });
      expect(text(f).trim()).toBe('');
      set(f, { state: 'paused' });
      const spy = vi.fn(); f.componentInstance.retry.subscribe(spy);
      (root(f).querySelector('button') as HTMLButtonElement).click();
      expect(spy).toHaveBeenCalled();
      set(f, { state: 'offline', loadedAtLabel: '14:05' });
      expect(text(f)).toContain("You're offline. Today shows what was loaded at 14:05.");
    });
  });
});
