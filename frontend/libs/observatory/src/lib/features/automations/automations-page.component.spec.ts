import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { WorkflowMonitoringStore, type WorkflowMonitoringFilters, type WorkflowMonitoringResource } from '../workflows/workflow-monitoring.store';
import { RUN_ID, emptySnapshotFixture, snapshotFixture } from './automations-fixtures';
import { ObsAutomationsOverviewComponent } from './automations-overview.component';
import { ObsAutomationsPageComponent } from './automations-page.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function fakeStore(resource: WorkflowMonitoringResource) {
  const filters = signal<WorkflowMonitoringFilters>({ from: '2026-11-25T10:00', to: '2026-11-26T10:00', bucket: 'auto' });
  return {
    filters,
    resource: signal(resource),
    load: vi.fn(async () => undefined),
    refresh: vi.fn(),
    stop: vi.fn(),
    setFilters: vi.fn((value: WorkflowMonitoringFilters) => filters.set(value)),
  };
}

type Store = ReturnType<typeof fakeStore>;

function render(store: Store): ComponentFixture<ObsAutomationsPageComponent> {
  TestBed.configureTestingModule({ imports: [ObsAutomationsPageComponent], providers: [provideRouter([])] });
  TestBed.overrideComponent(ObsAutomationsPageComponent, { set: { providers: [{ provide: WorkflowMonitoringStore, useValue: store }] } });
  // obs-stat-tile uses signal inputs, which this JIT test renderer can't bind; stub it out.
  TestBed.overrideComponent(ObsAutomationsOverviewComponent, { remove: { imports: [ObsStatTileComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
  const fixture = TestBed.createComponent(ObsAutomationsPageComponent);
  fixture.detectChanges();
  return fixture;
}

const text = (fixture: ComponentFixture<unknown>) => (fixture.nativeElement as HTMLElement).textContent ?? '';
const el = (fixture: ComponentFixture<unknown>) => fixture.nativeElement as HTMLElement;
const button = (fixture: ComponentFixture<unknown>, label: string) =>
  Array.from(el(fixture).querySelectorAll('button')).find((b) => b.textContent?.trim().startsWith(label)) as HTMLButtonElement;
const ready = (snapshot = snapshotFixture()): WorkflowMonitoringResource => ({ snapshot, state: 'ready', error: null, lastFetchedAt: '2026-11-26T09:58:00.000Z' });

describe('ObsAutomationsPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('loads on open, stops on leave and shows the page shell', () => {
    const store = fakeStore({ snapshot: null, state: 'loading', error: null, lastFetchedAt: null });
    const fixture = render(store);
    expect(store.load).toHaveBeenCalled();
    expect(el(fixture).querySelector('h1')?.textContent).toContain('Automations');
    expect(el(fixture).querySelector('a.back')?.getAttribute('href')).toBe('/more');
    expect(el(fixture).querySelector('[aria-label="Loading automations"]')).not.toBeNull();
    expect(text(fixture)).toContain('Last 24 hours');
    fixture.destroy();
    expect(store.stop).toHaveBeenCalled();
  });

  it('renders tables, honest gaps and run links', () => {
    const fixture = render(fakeStore(ready()));
    const page = text(fixture);
    expect(page).toContain('What happened');
    expect(page).toContain('Moving to the next step');
    expect(page).toContain('How long steps took');
    expect(page).toContain('Over time');
    expect(page).toContain('Failed steps');
    expect(page).toContain('Took too long');
    expect(page).toContain('Not collected yet');
    expect(page).toContain('Not tracked yet');
    expect(page).toContain('Up to date');
    const hrefs = Array.from(el(fixture).querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(`/problems/${RUN_ID}`);
    expect(hrefs).toContain(`/problems/${RUN_ID}/steps`);
  });

  it('applies a preset and validates picked dates', () => {
    const store = fakeStore(ready());
    const fixture = render(store);
    button(fixture, 'Last 7 days').click();
    expect(store.setFilters).toHaveBeenCalledTimes(1);
    const applied = store.setFilters.mock.calls[0][0] as WorkflowMonitoringFilters;
    expect(Date.parse(`${applied.to}:00Z`) - Date.parse(`${applied.from}:00Z`)).toBe(7 * 24 * 60 * 60 * 1000);

    button(fixture, 'Pick dates').click();
    fixture.detectChanges();
    const from = el(fixture).querySelector('#automations-from') as HTMLInputElement;
    const to = el(fixture).querySelector('#automations-to') as HTMLInputElement;
    from.value = '2026-11-21T10:00';
    from.dispatchEvent(new Event('input'));
    to.value = '2026-11-20T10:00';
    to.dispatchEvent(new Event('input'));
    button(fixture, 'Show').click();
    fixture.detectChanges();
    expect(text(fixture)).toContain('The end must be after the start, and the period can be 31 days at most.');
    expect(store.setFilters).toHaveBeenCalledTimes(1);

    to.value = '2026-11-22T10:00';
    to.dispatchEvent(new Event('input'));
    button(fixture, 'Show').click();
    expect(store.setFilters).toHaveBeenCalledTimes(2);
  });

  it('shows the empty period with a wider period offer', () => {
    const store = fakeStore(ready(emptySnapshotFixture()));
    const fixture = render(store);
    expect(text(fixture)).toContain('No workflow runs in this period');
    expect(text(fixture)).toContain("That doesn't mean zero");
    button(fixture, 'Show last 7 days').click();
    expect(store.setFilters).toHaveBeenCalled();
  });

  it('shows the error state and retries', () => {
    const store = fakeStore({ snapshot: null, state: 'unavailable', error: 'down', lastFetchedAt: null });
    const fixture = render(store);
    expect(text(fixture)).toContain("We couldn't load automations");
    button(fixture, 'Try again').click();
    expect(store.refresh).toHaveBeenCalled();
  });

  it('keeps the numbers when the sign-in ended', () => {
    const store = fakeStore({ ...ready(), state: 'unauthorized', error: 'ended' });
    const fixture = render(store);
    expect(text(fixture)).toContain('Your sign-in ended');
    expect(text(fixture)).toContain('What happened');
    button(fixture, 'Sign in again').click();
    expect(store.refresh).toHaveBeenCalled();
  });

  it('shows stale and incomplete notices', () => {
    const snapshot = snapshotFixture({ partial: true, partialReasons: ['scan_limit'] });
    const store = fakeStore({ snapshot, state: 'disconnected', error: 'x', lastFetchedAt: '2026-11-26T09:58:00.000Z' });
    const fixture = render(store);
    expect(text(fixture)).toContain('Showing numbers from');
    expect(text(fixture)).toContain('Live updates are reconnecting.');
    expect(text(fixture)).toContain('Some numbers are incomplete');
    button(fixture, 'Refresh now').click();
    expect(store.refresh).toHaveBeenCalled();
  });

  it('reloads on header Refresh', async () => {
    const store = fakeStore(ready());
    const fixture = render(store);
    const refresh = TestBed.inject(ObsRefreshService);
    refresh.request();
    fixture.detectChanges();
    await vi.waitFor(() => expect(refresh.busy()).toBe(false));
    expect(store.load).toHaveBeenCalledTimes(2);
  });
});
