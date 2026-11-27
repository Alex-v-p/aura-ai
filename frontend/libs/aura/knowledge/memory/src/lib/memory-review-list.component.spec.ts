import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryReviewBulkBarComponent, MemoryReviewBulkOutcomeComponent } from './memory-review-bulk-bar.component';
import { MemoryReviewListComponent } from './memory-review-list.component';
import { fakeCandidate } from './memory-review-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('MemoryReviewListComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders a labelled checkbox, a link to ?selected= and pills per row', () => {
    TestBed.configureTestingModule({ imports: [MemoryReviewListComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(MemoryReviewListComponent);
    fixture.componentRef.setInput('items', [fakeCandidate('a', 'Sam is allergic to peanuts', { sensitivity: 'health' }), fakeCandidate('b', 'Likes tea')]);
    fixture.componentRef.setInput('selectedId', 'b');
    fixture.componentRef.setInput('selection', new Set(['a']));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const toggles: Array<{ id: string; on: boolean }> = [];
    fixture.componentInstance.toggled.subscribe((event) => toggles.push(event));
    const first = root.querySelector<HTMLInputElement>('input[aria-label="Select: Sam is allergic to peanuts"]');
    expect(first?.checked).toBe(true);
    expect(root.querySelector('a[aria-current="true"]')?.getAttribute('href')).toContain('selected=b');
    expect(root.textContent).toContain('Health');
    expect(root.textContent).toContain('2 suggestions from your chats');
    expect(root.textContent).toContain('Select all shown');
    expect(first?.closest('label.hit')).not.toBeNull();
    first?.click();
    expect(toggles).toEqual([{ id: 'a', on: false }]);
  });
});

describe('MemoryReviewBulkBarComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the count and actions, then progress while looping', () => {
    TestBed.configureTestingModule({ imports: [MemoryReviewBulkBarComponent] });
    const fixture = TestBed.createComponent(MemoryReviewBulkBarComponent);
    fixture.componentRef.setInput('count', 6);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="group"]')?.textContent).toContain('6 selected');
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain('6 selected');
    expect(Array.from(root.querySelectorAll('button')).map((button) => button.textContent?.trim())).toEqual(['Keep selected', "Don't keep selected", 'Clear selection']);
    fixture.componentRef.setInput('progress', { decision: 'keep', done: 4, total: 6 });
    fixture.detectChanges();
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain('Keeping 6 suggestions… 4 done');
    expect(root.querySelector('[role="progressbar"]')?.getAttribute('aria-valuemax')).toBe('6');
    fixture.componentInstance.focusStop();
    expect(document.activeElement?.textContent?.trim()).toBe('Stop');
  });

  it('hides when nothing is selected', () => {
    TestBed.configureTestingModule({ imports: [MemoryReviewBulkBarComponent] });
    const fixture = TestBed.createComponent(MemoryReviewBulkBarComponent);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="group"]')).toBeNull();
  });

  it('summarises a partial result with what failed and Try again', () => {
    TestBed.configureTestingModule({ imports: [MemoryReviewBulkOutcomeComponent] });
    const fixture = TestBed.createComponent(MemoryReviewBulkOutcomeComponent);
    fixture.componentRef.setInput('outcome', {
      decision: 'keep', selected: 6, attempted: 6, succeeded: ['1', '2', '3', '4'], stopped: false, authStatus: null, skipped: [],
      failed: [{ id: '5', text: 'Dentist', message: 'It changed somewhere else', item: fakeCandidate('5', 'Dentist') }, { id: '6', text: 'Shed', message: "It couldn't be saved", item: fakeCandidate('6', 'Shed') }],
    });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    let retried = false;
    fixture.componentInstance.retry.subscribe(() => { retried = true; });
    expect(root.textContent).toContain('4 of 6 kept');
    expect(root.textContent).toContain("2 couldn't be saved and are still selected.");
    expect(root.textContent).toContain('It changed somewhere else');
    Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again'))?.click();
    expect(retried).toBe(true);
    fixture.componentInstance.focus();
    expect(document.activeElement?.classList.contains('wrap')).toBe(true);
  });
});
