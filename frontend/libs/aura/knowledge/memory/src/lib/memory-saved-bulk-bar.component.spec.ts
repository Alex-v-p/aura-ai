import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { SavedBulkOutcome } from './memory-saved-bulk';
import { MemorySavedBulkBarComponent, MemorySavedBulkOutcomeComponent } from './memory-saved-bulk-bar.component';
import { MemorySavedForgetDialogComponent } from './memory-saved-forget-dialog.component';
import { fakeMemory } from './memory-saved-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function buttons(el: HTMLElement): HTMLButtonElement[] { return Array.from(el.querySelectorAll<HTMLButtonElement>('button')); }
function button(el: HTMLElement, text: string): HTMLButtonElement | undefined { return buttons(el).find((item) => item.textContent?.trim() === text); }

describe('MemorySavedBulkBarComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  function render(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({ imports: [MemorySavedBulkBarComponent] });
    const fixture = TestBed.createComponent(MemorySavedBulkBarComponent);
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    const events: string[] = [];
    const bar = fixture.componentInstance;
    bar.pin.subscribe(() => events.push('pin'));
    bar.unpin.subscribe(() => events.push('unpin'));
    bar.turnOff.subscribe(() => events.push('turnOff'));
    bar.forget.subscribe(() => events.push('forget'));
    bar.clear.subscribe(() => events.push('clear'));
    bar.stop.subscribe(() => events.push('stop'));
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, events };
  }

  it('is hidden with nothing selected', () => {
    const { el } = render({ count: 0 });
    expect(el.querySelector('[role="group"]')).toBeNull();
  });

  it('shows the count and Pin, Turn off, Forget… and Clear', () => {
    const { el, events } = render({ count: 3 });
    const group = el.querySelector('[role="group"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('Selected memories');
    expect(group.textContent).toContain('3 selected');
    expect(buttons(group).map((item) => item.textContent?.trim())).toEqual(['Pin', 'Turn off', 'Forget…', 'Clear']);
    expect(button(group, 'Forget…')?.classList).toContain('variant-danger');
    for (const label of ['Pin', 'Turn off', 'Forget…', 'Clear']) button(group, label)?.click();
    expect(events).toEqual(['pin', 'turnOff', 'forget', 'clear']);
    expect(el.querySelector('[aria-live="polite"]')?.textContent).toContain('3 selected');
  });

  it('offers Unpin when every selected memory is pinned', () => {
    const { el, events } = render({ count: 2, allPinned: true });
    expect(button(el, 'Pin')).toBeUndefined();
    button(el, 'Unpin')?.click();
    expect(events).toEqual(['unpin']);
  });

  it('shows progress with Stop while running and announces it politely', () => {
    const { el, events } = render({ count: 5, progress: { action: 'pin', done: 1, total: 5 } });
    expect(el.querySelector('[role="group"]')?.textContent).toContain('Pinning 2 of 5…');
    expect(button(el, 'Pin')).toBeUndefined();
    expect(el.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('1');
    expect(el.querySelector('[aria-live="polite"]')?.textContent).toContain('Pinning 2 of 5…');
    button(el, 'Stop')?.click();
    expect(events).toEqual(['stop']);
  });

  it('says Stopping… and ignores more presses until the current memory finishes', () => {
    const { el, events } = render({ count: 5, progress: { action: 'pin', done: 1, total: 5 }, stopping: true });
    const stop = button(el, 'Stopping…') as HTMLButtonElement;
    expect(stop.getAttribute('aria-disabled')).toBe('true');
    stop.click();
    expect(events).toEqual([]);
    expect(el.querySelector('[aria-live="polite"]')?.textContent).toContain('Stopping…');
  });
});

describe('MemorySavedBulkOutcomeComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  function render(outcome: SavedBulkOutcome) {
    TestBed.configureTestingModule({ imports: [MemorySavedBulkOutcomeComponent] });
    const fixture = TestBed.createComponent(MemorySavedBulkOutcomeComponent);
    fixture.componentRef.setInput('outcome', outcome);
    let retried = 0;
    fixture.componentInstance.retry.subscribe(() => { retried += 1; });
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, retried: () => retried };
  }

  const base = { selected: 4, attempted: 4, skipped: [], stopped: false, authStatus: null } as const;

  it('says what happened after a clean run', () => {
    const { el } = render({ ...base, action: 'pin', succeeded: ['a', 'b', 'c', 'd'], failed: [] });
    expect(el.textContent).toContain('Pinned 4 memories.');
    expect(el.querySelector('.status-success')).not.toBeNull();
    expect(button(el, 'Try again')).toBeUndefined();
  });

  it('lists what could not be changed with Try again', () => {
    const item = fakeMemory('d', 'Rental contract ends in August');
    const { el, retried } = render({ ...base, action: 'disable', succeeded: ['a', 'b', 'c'], failed: [{ id: 'd', text: '"Rental contract ends in August"', message: 'It changed somewhere else', item }] });
    expect(el.textContent).toContain('Turned off 3 of 4');
    expect(el.textContent).toContain("1 memory couldn't be turned off and is still selected. Nothing else changed.");
    expect(el.textContent).toContain('It changed somewhere else');
    button(el, 'Try again')?.click();
    expect(retried()).toBe(1);
  });

  it('names skipped memories and a stop', () => {
    const { el } = render({ ...base, action: 'pin', succeeded: ['a'], failed: [], skipped: [{ id: 'b', text: '"Vegetarian"', why: 'Already pinned' }], stopped: true });
    expect(el.querySelector('.status-title')?.textContent?.trim()).toBe('Stopped');
    expect(el.textContent).toContain("Pinned 1 of 4. The other 2 weren't changed and are still selected.");
    expect(el.textContent).toContain('1 was skipped:');
    expect(el.textContent).toContain('Already pinned');
  });
});

describe('MemorySavedForgetDialogComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('asks before forgetting, offers Turn off instead and starts on Cancel', async () => {
    TestBed.configureTestingModule({ imports: [MemorySavedForgetDialogComponent] });
    const fixture = TestBed.createComponent(MemorySavedForgetDialogComponent);
    fixture.componentRef.setInput('count', 3);
    fixture.componentRef.setInput('open', true);
    const events: string[] = [];
    fixture.componentInstance.confirm.subscribe(() => events.push('confirm'));
    fixture.componentInstance.turnOffInstead.subscribe(() => events.push('turnOff'));
    fixture.componentInstance.cancelled.subscribe(() => events.push('cancel'));
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('dialog')?.getAttribute('role')).toBe('alertdialog');
    expect(el.textContent).toContain('Forget 3 memories?');
    expect(el.textContent).toContain('Aura deletes them and their history for good.');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    expect(button(el, 'Forget 3 memories')?.classList).toContain('variant-danger');
    button(el, 'Turn off instead')?.click();
    button(el, 'Forget 3 memories')?.click();
    button(el, 'Cancel')?.click();
    expect(events).toEqual(['turnOff', 'confirm', 'cancel']);
  });
});
