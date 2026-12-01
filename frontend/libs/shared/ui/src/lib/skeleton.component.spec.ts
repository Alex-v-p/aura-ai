import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { SkeletonComponent } from './skeleton.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(SkeletonComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('SkeletonComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('is hidden from assistive tech and repeats by count', () => {
    const el = render({ variant: 'row', count: 3 });
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelectorAll('.sk-row').length).toBe(3);
    expect(el.querySelectorAll('.sk-tile').length).toBe(3);
  });

  it('applies width and height to lines and blocks', () => {
    const line = render({ width: '40%', height: '16px' }).querySelector('.sk') as HTMLElement;
    expect(line.style.width).toBe('40%');
    expect(line.style.height).toBe('16px');
    expect(render({ variant: 'text' }).querySelectorAll('.sk').length).toBe(3);
    expect(render({ variant: 'card', count: 2 }).querySelectorAll('.sk-card').length).toBe(2);
  });
});
