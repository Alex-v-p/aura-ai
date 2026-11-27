import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HealthLandingSummary } from '@aura/observatory-api-client';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { ObsDataBannerComponent } from '../../ui/obs-data-banner.component';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsHealthTodayComponent } from './health-today.component';
import { ObsHealthPageComponent } from './health-page.component';
import { HealthSummaryStore } from './health-summary.store';
import { summary, usageReport } from './health-test-fixtures';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

type Answer = HealthLandingSummary | Error | 'pending';

// obs-stat-tile and obs-data-banner use signal inputs, which the JIT test renderer cannot bind
// (no Angular compiler transform in vitest), so the page test swaps in decorator-input stand-ins.
@Component({ selector: 'obs-stat-tile', standalone: true, template: '<p>{{ label }} {{ value }} {{ note }}</p>' })
class StatTileStub {
  @Input() label = '';
  @Input() value = '';
  @Input() note: string | null = null;
  @Input() tone = 'neutral';
}

@Component({
  selector: 'obs-data-banner',
  standalone: true,
  template: '@if (kind) { <p role="status">Showing the last known numbers ({{ kind }}) <button type="button" (click)="retry.emit()">Try again</button></p> }',
})
class DataBannerStub {
  @Input() kind: string | null = null;
  @Input() lastGoodAt: string | null = null;
  @Input() retrying = false;
  @Output() readonly retry = new EventEmitter<void>();
  @Output() readonly reconnect = new EventEmitter<void>();
}

function setup(answers: Answer[]) {
  const queue = [...answers];
  const execute = vi.fn((operation: string) => {
    if (operation === 'getUsageReport') return Promise.resolve(usageReport({ '2026-11-25': 4000, [new Date().toISOString().slice(0, 10)]: 8000 }));
    const next = queue.shift() ?? 'pending';
    if (next === 'pending') return new Promise(() => undefined);
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const observatoryStore = {
    snapshot: signal({ overview: null, runs: null, components: null, deployments: null, state: 'loading', lastUpdatedAt: null, lastEventId: null, error: null, partial: false, resourceErrors: [] }),
    healthHistory: signal({ page: null, state: 'loading', error: null }),
    liveDisconnected: signal(false),
    authGenerationRevision: signal(0),
    requireSession: vi.fn(),
    load: vi.fn(),
    refreshHealthHistory: vi.fn(),
    reconnectLive: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: OBSERVATORY_GATEWAY, useValue: { execute } },
      { provide: ObservatoryStore, useValue: observatoryStore },
    ],
  });
  TestBed.overrideComponent(ObsHealthTodayComponent, { remove: { imports: [ObsStatTileComponent] }, add: { imports: [StatTileStub] } });
  TestBed.overrideComponent(ObsHealthPageComponent, { remove: { imports: [ObsDataBannerComponent] }, add: { imports: [DataBannerStub] } });
  const fixture = TestBed.createComponent(ObsHealthPageComponent);
  fixture.detectChanges();
  return { fixture, execute, observatoryStore, el: fixture.nativeElement as HTMLElement };
}

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }
  await fixture.whenStable();
  fixture.detectChanges();
}

const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ');
const button = (el: HTMLElement, label: string) => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.includes(label)) as HTMLButtonElement | undefined;

/** A summary observed just now, so the verdict is not stale in real time. */
function freshSummary(overrides: Parameters<typeof summary>[0] = {}): HealthLandingSummary {
  const now = new Date();
  return summary({
    observedAt: now.toISOString(),
    freshness: { latestObservationAt: new Date(now.getTime() - 40_000).toISOString(), dataAgeMs: 40_000 },
    ...overrides,
  });
}

describe('ObsHealthPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the loading verdict first and asks for the summary with the browser offset', () => {
    const { el, execute } = setup(['pending']);
    expect(el.querySelector('h1')?.textContent).toContain('Checking how Aura is doing…');
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
    const call = execute.mock.calls.find(([operation]) => operation === 'getHealthSummary') as unknown as [string, { query: { utc_offset_minutes: number } }];
    expect(call[1].query.utc_offset_minutes).toBe(-new Date().getTimezoneOffset());
  });

  it('renders the verdict, today, needs a look, usage and cost', async () => {
    const { fixture, el } = setup([freshSummary()]);
    await settle(fixture);
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toContain('Everything is working');
    const page = text(el);
    expect(page).toContain('Based on 4 checks');
    expect(page).toContain('211 answers');
    expect(page).toContain('3 failed');
    expect(page).toContain('See failed answers');
    expect(el.querySelectorAll('obs-stat-tile')).toHaveLength(3);
    expect(page).toContain('3 answers failed today');
    expect(page).toContain('about 4,200 words');
    expect(page).toContain('Word counts are estimates.');
    expect(el.querySelector('obs-bar-chart svg[role="img"]')?.getAttribute('aria-label')).toContain('Today 6k');
    expect(page).toContain('€1.32');
    expect(page).toContain('Show technical details');
    const failedLink = Array.from(el.querySelectorAll('a')).find((link) => link.textContent?.includes('3 answers failed today'));
    expect(failedLink?.getAttribute('href')).toBe('/problems');
  });

  it("says it can't check on stale data and offers Try again", async () => {
    const { fixture, el, execute } = setup([freshSummary({ verdict: 'cannot_check', reasons: ['stale_data'], freshness: { stale: true, dataAgeMs: 34 * 60_000 } }), freshSummary()]);
    await settle(fixture);
    expect(el.querySelector('h1')?.textContent).toContain("Can't check right now");
    expect(text(el)).toContain('Showing the last known numbers');
    button(el, 'Try again')?.click();
    await settle(fixture);
    expect(execute.mock.calls.filter(([operation]) => operation === 'getHealthSummary')).toHaveLength(2);
    expect(el.querySelector('h1')?.textContent).toContain('Everything is working');
  });

  it('shows "The Observatory isn\'t answering" on a first-load error, then recovers', async () => {
    const { fixture, el } = setup([new Error('Observatory request failed (503)'), freshSummary()]);
    await settle(fixture);
    expect(el.querySelector('h1')?.textContent).toContain("The Observatory isn't answering");
    expect(text(el)).toContain('Observatory request failed (503)');
    button(el, 'Try again')?.click();
    await settle(fixture);
    expect(el.querySelector('h1')?.textContent).toContain('Everything is working');
  });

  it('asks to sign in as owner when the session ended', async () => {
    const { fixture, el } = setup([new ObservatorySessionRequiredError()]);
    await settle(fixture);
    expect(el.querySelector('h1')?.textContent).toContain('Sign in again to load the Observatory');
    expect(Array.from(el.querySelectorAll('a')).some((link) => link.textContent?.includes('Sign in as owner'))).toBe(true);
  });

  it('keeps the last good numbers when a reload fails, and reloads on header Refresh', async () => {
    const { fixture, el } = setup([freshSummary(), new Error('Observatory request failed (502)')]);
    await settle(fixture);
    const store = TestBed.inject(HealthSummaryStore);
    expect(store.summary()?.today.failures).toBe(3);
    TestBed.inject(ObsRefreshService).request();
    TestBed.tick();
    await settle(fixture);
    expect(store.state()).toBe('error');
    expect(store.summary()).not.toBeNull();
    expect(el.querySelector('h1')?.textContent).toContain("Can't check right now");
    expect(text(el)).toContain("The Observatory didn't answer just now");
    expect(TestBed.inject(ObsRefreshService).busy()).toBe(false);
  });

  it('tells the session store when the owner session ended', async () => {
    const { fixture, observatoryStore } = setup([new ObservatorySessionRequiredError()]);
    await settle(fixture);
    expect(observatoryStore.requireSession).toHaveBeenCalledTimes(1);
  });

  it('shows the disconnected banner and ignores answers that arrive after clear()', async () => {
    let resolve: (value: HealthLandingSummary) => void = () => undefined;
    const late = new Promise<HealthLandingSummary>((done) => (resolve = done));
    const { fixture, el, observatoryStore } = setup([freshSummary()]);
    await settle(fixture);
    observatoryStore.liveDisconnected.set(true);
    fixture.detectChanges();
    expect(el.querySelector('obs-data-banner p')?.textContent).toContain('disconnected');
    const store = TestBed.inject(HealthSummaryStore);
    const gateway = TestBed.inject(OBSERVATORY_GATEWAY) as unknown as { execute: ReturnType<typeof vi.fn> };
    gateway.execute.mockImplementation((operation: string) => (operation === 'getHealthSummary' ? late : Promise.resolve(usageReport({}))));
    const reload = store.refresh();
    store.clear();
    resolve(freshSummary());
    await reload;
    expect(store.summary()).toBeNull();
    expect(store.state()).toBe('loading');
  });
});
