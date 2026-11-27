import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ObsTrendChartComponent, trendDomain, trendSegments, trendSummary, type ObsTrendPoint } from './obs-trend-chart.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}T00:00:00Z`;
const points = (rates: ReadonlyArray<number | null>): ObsTrendPoint[] =>
  rates.map((passRate, index) => ({ at: day(index + 19), passRate, passed: passRate === null ? 0 : Math.round(passRate * 100), failed: passRate === null ? 0 : 100 - Math.round(passRate * 100) }));

describe('trend helpers', () => {
  it('floors the domain to a 5% step below the minimum and tops out at 100%', () => {
    expect(trendDomain(points([0.93, 0.92, 0.96]))).toEqual({ min: 0.85, max: 1 });
    expect(trendDomain(points([1, 1]))).toEqual({ min: 0.95, max: 1 });
    expect(trendDomain([])).toEqual({ min: 0, max: 1 });
  });

  it('splits the line at null points instead of drawing zero', () => {
    expect(trendSegments(points([0.9, 0.91, null, 0.92]))).toEqual([[0, 1], [3]]);
    expect(trendSegments(points([null]))).toEqual([]);
  });

  it('summarises values and the latest scored point', () => {
    expect(trendSummary('Pass rate', points([0.93, null, 0.92]), 'day')).toBe('Pass rate, last 3 days: 93, no data, 92 percent. Latest 92%.');
    expect(trendSummary('Pass rate', points([0.5]), 'week')).toBe('Pass rate, last 1 week: 50 percent. Latest 50%.');
    expect(trendSummary('Pass rate', [], 'day')).toBe('Pass rate: no check runs in this period.');
  });
});

describe('ObsTrendChartComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  function render(data: ObsTrendPoint[]) {
    const fixture = TestBed.createComponent(ObsTrendChartComponent);
    fixture.componentRef.setInput('points', data);
    fixture.detectChanges();
    return { fixture, host: fixture.nativeElement as HTMLElement };
  }

  it('renders an image role with the summary, the scale and one polyline per segment', () => {
    const { host } = render(points([0.93, 0.94, null, 0.92, 0.9]));
    const img = host.querySelector('[role="img"]');
    expect(img?.getAttribute('aria-label')).toContain('93, 94, no data, 92, 90 percent');
    expect(host.querySelectorAll('polyline')).toHaveLength(2);
    expect(host.querySelectorAll('.dot')).toHaveLength(4);
    expect(host.querySelector('.dot.latest')).not.toBeNull();
    expect(host.textContent).toContain('Scale 85–100%');
    expect(host.textContent).toContain('4 days before');
  });

  it('draws a single dot for one point and says so when there are no points', () => {
    const one = render(points([0.8]));
    expect(one.host.querySelectorAll('polyline')).toHaveLength(0);
    expect(one.host.querySelectorAll('.dot')).toHaveLength(1);
    TestBed.resetTestingModule();
    const none = render([]);
    expect(none.host.querySelector('[role="img"]')).toBeNull();
    expect(none.host.textContent).toContain('No check runs in this period.');
  });

  it('toggles a table fallback with newest first', () => {
    const { fixture, host } = render(points([0.93, 0.92]));
    const toggle = host.querySelector('button') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('table')).toBeNull();
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toContain('Hide table');
    const rows = host.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('92%');
    expect(host.querySelector('thead')?.textContent).toContain('Not sure');
  });
});
