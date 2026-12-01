import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ObsBarChartComponent, barChartSummary, layoutBars, type ObsBarDatum } from './obs-bar-chart.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const days: ObsBarDatum[] = [
  { label: 'Fri', value: 5100 },
  { label: 'Sat', value: 0 },
  { label: 'Today', value: 8600, highlight: true },
];

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(ObsBarChartComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('layoutBars', () => {
  it('caps bars at 24px, grows from one baseline and draws nothing for zero', () => {
    const bars = layoutBars(days, 600, 140, String);
    expect(bars).toHaveLength(3);
    expect(bars.every((bar) => bar.width <= 24)).toBe(true);
    expect(bars[1].height).toBe(0);
    expect(bars[2].height).toBeGreaterThan(bars[0].height);
    expect(bars[0].y + bars[0].height).toBeCloseTo(bars[2].y + bars[2].height);
    expect(bars[2].highlight).toBe(true);
  });

  it('returns nothing without data or width', () => {
    expect(layoutBars([], 600, 140, String)).toEqual([]);
    expect(layoutBars(days, 0, 140, String)).toEqual([]);
  });

  it('treats non-finite and negative values as zero', () => {
    const bars = layoutBars([{ label: 'a', value: Number.NaN }, { label: 'b', value: -3 }], 200, 100, String);
    expect(bars.map((bar) => bar.height)).toEqual([0, 0]);
  });
});

describe('barChartSummary', () => {
  it('lists every value after the label', () => {
    expect(barChartSummary('Words per day', days, String)).toBe('Words per day: Fri 5100, Sat 0, Today 8600');
    expect(barChartSummary('Words per day', [], String)).toBe('Words per day: no data');
  });
});

describe('ObsBarChartComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders one image with a summary name and a label per bar', () => {
    const { el } = render({ data: days, label: 'Words written per day' });
    const svg = el.querySelector('svg[role="img"]');
    expect(svg?.getAttribute('aria-label')).toBe('Words written per day: Fri 5.1k, Sat 0, Today 8.6k');
    expect(el.querySelectorAll('text.category')).toHaveLength(3);
    expect(el.querySelectorAll('g.highlight')).toHaveLength(1);
    expect(el.querySelector('table')).toBeNull();
  });

  it('offers the table behind "Show as table" with full numbers', () => {
    const { el } = render({ data: days, label: 'Words', table: 'toggle', categoryHeader: 'Day', valueHeader: 'Words' });
    expect(el.querySelector('details > summary')?.textContent).toContain('Show as table');
    const rows = Array.from(el.querySelectorAll('tbody tr')).map((row) => Array.from(row.children).map((cell) => cell.textContent?.trim()).join(' '));
    expect(rows).toEqual(['Fri 5,100', 'Sat 0', 'Today 8,600']);
    expect(el.querySelector('thead')?.textContent).toContain('Day');
  });

  it('can show the table without a toggle and hide value labels', () => {
    const { el } = render({ data: days, label: 'Backlog', table: 'visible', showValues: false });
    expect(el.querySelector('details')).toBeNull();
    expect(el.querySelector('table caption')?.textContent).toContain('Backlog');
    expect(el.querySelectorAll('text.value')).toHaveLength(0);
  });
});
