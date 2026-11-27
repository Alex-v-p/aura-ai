import { signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObservatoryComparison, ObservatoryResourceState } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { RUN_A, RUN_B, comparisonFixture, runFixture } from './compare-fixtures';
import { ObsComparePageComponent } from './compare-page.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const idle: ObservatoryComparison = { leftRunId: null, rightRunId: null, result: null, state: 'idle', error: null, updatedAt: null };

function fakeStore(runs = [runFixture(RUN_A, 'succeeded', 8_800), runFixture(RUN_B, 'failed', 30_600, ['aura.integrations.calendar_sync'])], runsState: ObservatoryResourceState = 'ready') {
  const comparison = signal<ObservatoryComparison>(idle);
  return {
    comparison,
    snapshot: signal({ runs: { items: runs }, state: runs.length ? 'ready' : 'empty' }),
    resourceState: () => runsState,
    load: vi.fn(async () => undefined),
    compareRuns: vi.fn(async (left: string, right: string) => {
      comparison.set({ leftRunId: left, rightRunId: right, result: comparisonFixture(), state: 'ready', error: null, updatedAt: null });
    }),
    resetComparison: vi.fn(() => comparison.set(idle)),
    activateComparisonView: vi.fn(),
    deactivateComparisonView: vi.fn(),
  };
}

type Store = ReturnType<typeof fakeStore>;

function render(store: Store, inputs: Record<string, string> = {}): ComponentFixture<ObsComparePageComponent> {
  TestBed.configureTestingModule({
    imports: [ObsComparePageComponent],
    providers: [provideRouter([]), { provide: ObservatoryStore, useValue: store }],
  });
  const fixture = TestBed.createComponent(ObsComparePageComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return fixture;
}

const text = (fixture: ComponentFixture<unknown>) => (fixture.nativeElement as HTMLElement).textContent ?? '';
const button = (fixture: ComponentFixture<unknown>, label: string) =>
  Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.trim().startsWith(label)) as HTMLButtonElement;

function pick(fixture: ComponentFixture<unknown>, pickerId: string, optionIndex: number): void {
  const field = (fixture.nativeElement as HTMLElement).querySelector(`#${pickerId}`) as HTMLInputElement;
  field.dispatchEvent(new Event('focus'));
  fixture.detectChanges();
  const option = (fixture.nativeElement as HTMLElement).querySelector(`#${pickerId}-option-${optionIndex}`) as HTMLElement;
  option.click();
  fixture.detectChanges();
}

describe('ObsComparePageComponent', () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => TestBed.resetTestingModule());

  it('renders the page shell with back link and first-use guidance', () => {
    const store = fakeStore();
    const fixture = render(store);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toContain('Compare two runs');
    expect(el.querySelector('a.back')?.getAttribute('href')).toBe('/more');
    expect(text(fixture)).toContain('Pick two runs to compare');
    expect(store.activateComparisonView).toHaveBeenCalled();
    fixture.destroy();
    expect(store.deactivateComparisonView).toHaveBeenCalled();
  });

  it('shows the empty state with Retry runs when there are no runs', () => {
    const store = fakeStore([], 'empty');
    const fixture = render(store);
    expect(text(fixture)).toContain('No runs are available to compare yet');
    button(fixture, 'Retry runs').click();
    expect(store.load).toHaveBeenCalled();
  });

  it('shows the stale run list notice', () => {
    const fixture = render(fakeStore(undefined, 'stale'));
    expect(text(fixture)).toContain("The run list couldn't refresh.");
  });

  it('validates the same run inline and missing picks on Compare', () => {
    const store = fakeStore();
    const fixture = render(store);
    button(fixture, 'Compare').click();
    fixture.detectChanges();
    expect(text(fixture)).toContain('Pick a run for A and for B first.');
    pick(fixture, 'compare-run-a', 0);
    pick(fixture, 'compare-run-b', 0);
    expect(text(fixture)).toContain("A run can't be compared with itself.");
    expect((fixture.nativeElement as HTMLElement).querySelector('#compare-run-a')?.getAttribute('aria-invalid')).toBe('true');
    button(fixture, 'Compare').click();
    expect(store.compareRuns).not.toHaveBeenCalled();
  });

  it('compares two picks, renders the result and resets', async () => {
    const store = fakeStore();
    const fixture = render(store);
    pick(fixture, 'compare-run-a', 0);
    pick(fixture, 'compare-run-b', 1);
    button(fixture, 'Compare').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(store.compareRuns).toHaveBeenCalledWith(RUN_A, RUN_B);
    const page = text(fixture);
    expect(page).toContain('B was 21.8 s slower and failed.');
    expect(page).toContain('Summary');
    expect(page).toContain('Steps side by side');
    expect(page).toContain('Versions in use');
    expect(page).toContain('Parts of Aura');
    expect(page).toContain('Whole answer');
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toContain(`/problems/${RUN_B}/steps`);
    expect(links).toContain(`/problems/${RUN_A}`);

    pick(fixture, 'compare-run-b', 0);
    pick(fixture, 'compare-run-a', 1);
    expect(text(fixture)).toContain('Your picks changed.');
    expect(text(fixture)).toContain('Previous comparison');

    button(fixture, 'Reset').click();
    fixture.detectChanges();
    expect(store.resetComparison).toHaveBeenCalled();
    expect(text(fixture)).not.toContain('Steps side by side');
  });

  it('swaps A and B', () => {
    const fixture = render(fakeStore());
    pick(fixture, 'compare-run-a', 0);
    pick(fixture, 'compare-run-b', 1);
    button(fixture, 'Swap').click();
    fixture.detectChanges();
    const a = (fixture.nativeElement as HTMLElement).querySelector('#compare-run-a') as HTMLInputElement;
    expect(a.value).toBe('Calendar sync');
  });

  it('prefills from ?left=&right= and compares once', async () => {
    const store = fakeStore();
    const fixture = render(store, { left: RUN_A, right: RUN_B });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(store.compareRuns).toHaveBeenCalledTimes(1);
    expect(store.compareRuns).toHaveBeenCalledWith(RUN_A, RUN_B);
  });

  it('prefills only A from ?left= without comparing', () => {
    const store = fakeStore();
    const fixture = render(store, { left: RUN_A });
    const a = (fixture.nativeElement as HTMLElement).querySelector('#compare-run-a') as HTMLInputElement;
    expect(a.value).toBe('Replies');
    expect(store.compareRuns).not.toHaveBeenCalled();
  });

  it('shows a refused comparison with Retry comparison', () => {
    const store = fakeStore();
    store.comparison.set({ leftRunId: RUN_A, rightRunId: RUN_B, result: null, state: 'rejected', error: 'x', updatedAt: null });
    const fixture = render(store);
    expect(text(fixture)).toContain('The comparison was refused.');
    button(fixture, 'Retry comparison').click();
    expect(store.compareRuns).toHaveBeenCalledWith(RUN_A, RUN_B);
  });

  it('reloads on header Refresh and redoes the committed comparison', async () => {
    const store = fakeStore();
    const fixture = render(store);
    store.comparison.set({ leftRunId: RUN_A, rightRunId: RUN_B, result: comparisonFixture(), state: 'ready', error: null, updatedAt: null });
    const refresh = TestBed.inject(ObsRefreshService);
    refresh.request();
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(refresh.busy()).toBe(false));
    expect(store.load).toHaveBeenCalled();
    expect(store.compareRuns).toHaveBeenCalledWith(RUN_A, RUN_B);
  });
});
