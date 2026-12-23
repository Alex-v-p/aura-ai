import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoadingStateComponent } from './loading-state.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(LoadingStateComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('LoadingStateComponent', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('keeps the dot and label by default', () => {
    const { el } = render({});
    const status = el.querySelector('[role="status"]') as HTMLElement;
    expect(status.textContent).toContain('Loading');
    expect(el.querySelector('.loading-mark')).not.toBeNull();
  });

  it('adds "Still loading…" after slowAfterMs, once', () => {
    const { fixture, el } = render({ label: 'Loading documents', skeleton: 'row', slowAfterMs: 8000 });
    const live = el.querySelector('[role="status"]') as HTMLElement;
    expect(live.classList).toContain('sr-only');
    expect(live.textContent?.trim()).toBe('Loading documents');
    vi.advanceTimersByTime(7999);
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Still loading');
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(live.textContent).toContain('Still loading…');
    expect(el.querySelector('.slow-visible')?.textContent).toContain('Still loading…');
    expect(el.querySelectorAll('aura-skeleton').length).toBe(1);
  });

  it('never puts its status region inside an aria-busy element', () => {
    for (const skeleton of ['none', 'row'] as const) {
      const { fixture, el } = render({ skeleton, progress: { done: 1, total: 3 } });
      expect(el.hasAttribute('aria-busy')).toBe(false);
      expect(el.querySelector('[aria-busy]')).toBeNull();
      const status = el.querySelector('[role="status"]') as HTMLElement;
      expect(status.closest('[aria-busy]')).toBeNull();
      fixture.destroy();
    }
  });

  it('clears its timer on destroy', () => {
    const { fixture } = render({ slowAfterMs: 1000 });
    expect(vi.getTimerCount()).toBe(1);
    fixture.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows progress and Stop', () => {
    const { fixture, el } = render({ progress: { done: 4, total: 12, label: 'Reading 4 of 12 sources' }, stoppable: true });
    const bar = el.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuenow')).toBe('4');
    expect(bar.getAttribute('aria-valuemax')).toBe('12');
    expect(el.textContent).toContain('Reading 4 of 12 sources');
    let stops = 0;
    fixture.componentInstance.stop.subscribe(() => stops++);
    const stop = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Stop')) as HTMLButtonElement;
    stop.click();
    expect(stops).toBe(1);
  });

  it('falls back to step text', () => {
    const { el } = render({ progress: { done: 2, total: 5 } });
    expect(el.textContent).toContain('Step 2 of 5');
  });
});
