import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { LoadMoreComponent } from './load-more.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(LoadMoreComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('LoadMoreComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the count with and without a total', () => {
    expect(render({ shown: 50, total: 120, hasMore: true }).el.querySelector('.count')?.textContent).toBe('Showing 50 of 120 items');
    expect(render({ shown: 50, itemLabel: 'chats' }).el.querySelector('.count')?.textContent).toBe('Showing 50 chats');
  });

  it('emits loadMore, ignores clicks while loading and hides when done', () => {
    const { fixture, el } = render({ shown: 50, total: 120, hasMore: true });
    let loads = 0;
    fixture.componentInstance.loadMore.subscribe(() => loads++);
    (el.querySelector('button') as HTMLButtonElement).click();
    expect(loads).toBe(1);
    fixture.componentRef.setInput('loading', true);
    fixture.detectChanges();
    const button = el.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-busy')).toBe('true');
    button.click();
    expect(loads).toBe(1);
    fixture.componentRef.setInput('hasMore', false);
    fixture.detectChanges();
    expect(el.querySelector('button')).toBeNull();
  });
});
