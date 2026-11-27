import { computed, signal, type Type } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import type { AlertSuppression, Annotation, Dashboard, DashboardPreset, Incident, SavedQuery } from '@aura/observatory-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import {
  dashboardExecutionKey, OperationsWorkspaceStore, type DashboardExecution, type OperationsWorkspaceData, type OperationsWorkspaceState,
} from '../operations/operations-workspace.store';
import { ObsAlertsHubPageComponent } from './alerts-hub-page.component';
import { ObsDashboardPageComponent } from './dashboard-page.component';
import { ObsDashboardsPageComponent } from './dashboards-page.component';
import { ObsNotesPageComponent } from './notes-page.component';
import { ObsQuietPeriodsPageComponent } from './quiet-periods-page.component';

const page = <T>(items: T[]) => ({ items, nextCursor: null, snapshotAt: '2026-11-26T10:40:00Z', partial: false });
const query: SavedQuery = {
  queryId: 'q-1', queryVersion: '1', name: 'Errors today', createdAt: '2026-11-20T00:00:00Z',
  definition: { kind: 'run_search', window: 'twenty_four_hours', statuses: [], components: [], deployments: [], models: [], pageSize: 50 },
};
const dashboard: Dashboard = {
  dashboardId: 'd-1', dashboardVersion: '1', name: 'Morning check', description: '', createdAt: '2026-11-12T08:00:00Z',
  panels: [
    { panelId: 'p-runs', title: 'Recent failed runs', query: { queryId: 'q-1', queryVersion: '1' }, visualization: 'table', size: 'medium', position: 0 },
    { panelId: 'p-bad', title: 'Quality drops', query: { queryId: 'q-1', queryVersion: '1' }, visualization: 'bar', size: 'medium', position: 1 },
    { panelId: 'p-gone', title: 'Old view', query: { queryId: 'q-gone', queryVersion: '1' }, visualization: 'line', size: 'medium', position: 2 },
  ],
};
const preset = {
  presetId: 'aura_health', presetVersion: '2', kind: 'system', name: 'Aura health', immutable: true,
  panels: [{ panelId: 'pp-1', title: 'Answer speed', query: { kind: 'analytics', metric: 'run_duration_ms', window: 'twenty_four_hours' }, visualization: 'line', size: 'large', position: 0 }],
} as unknown as DashboardPreset;
const suppression: AlertSuppression = {
  suppressionId: 'sup-1', suppressionVersion: '1', scope: 'rule', target: { resourceType: 'alert_rule', resourceId: 'rule-1', resourceVersion: '1' },
  startsAt: '2026-11-26T08:20:00Z', endsAt: null, state: 'active', reason: 'known_issue', createdAt: '2026-11-26T08:20:00Z', clearedAt: null,
};
const incident = { incidentId: 'inc-1', incidentVersion: '3', title: 'Calendar sync failing', state: 'open', createdAt: '2026-11-26T08:00:00Z' } as Incident;
const note: Annotation = {
  annotationId: 'note-1', annotationVersion: '1', target: { targetType: 'incident', targetId: 'inc-1', targetVersion: '3' },
  text: 'Calendar sync failures line up with the provider outage.', createdAt: '2026-11-26T08:25:00Z', updatedAt: '2026-11-26T08:25:00Z',
};

function fullData(): OperationsWorkspaceData {
  return {
    presets: page([preset]), dashboards: page([dashboard]), queries: page([query]),
    rules: page([{ ruleId: 'rule-1', ruleVersion: '1', name: 'Slow answers in the last hour', severity: 'warning', state: 'enabled' } as never]),
    instances: page([]), suppressions: page([suppression]), incidents: page([incident]), annotations: page([note]),
  };
}

function fakeStore(data: OperationsWorkspaceData = fullData(), state: OperationsWorkspaceState = 'ready') {
  const store = {
    state: signal<OperationsWorkspaceState>(state),
    data: signal<OperationsWorkspaceData>(data),
    error: signal<string | null>(null),
    notice: signal<string | null>(null),
    busyAction: signal<string | null>(null),
    lastUpdatedAt: signal<string | null>('2026-11-26T10:40:00Z'),
    lastFetchedAt: signal<string | null>('2026-11-26T10:40:00Z'),
    rejectedScopes: signal<ReadonlyArray<string>>([]),
    unavailableScopes: signal<ReadonlyArray<string>>([]),
    dashboardExecutions: signal<Record<string, DashboardExecution>>({}),
    liveHolds: signal(0),
    alertCount: computed(() => 2),
    openIncidentCount: computed(() => 1),
    retainLive: vi.fn(),
    releaseLive: vi.fn(),
    refresh: vi.fn(),
    load: vi.fn(async () => undefined),
    disconnect: vi.fn(),
    createDashboard: vi.fn(async () => undefined),
    clearSuppression: vi.fn(async () => undefined),
    createAnnotation: vi.fn(async () => undefined),
    deleteAnnotation: vi.fn(async () => undefined),
    executeDashboardQuery: vi.fn(async () => undefined),
  };
  return store;
}
type FakeStore = ReturnType<typeof fakeStore>;

function render<T>(component: Type<T>, store: FakeStore, inputs: Record<string, unknown> = {}) {
  const toast = { show: vi.fn(() => ({ id: 1, dismiss: vi.fn(), dismissed: Promise.resolve('timeout') })) };
  TestBed.configureTestingModule({
    imports: [component],
    providers: [
      provideRouter([]),
      { provide: OperationsWorkspaceStore, useValue: store },
      { provide: AuraToastService, useValue: toast },
      { provide: ObservatoryStore, useValue: { snapshot: signal({ runs: page([]), deployments: { items: [], snapshotAt: '' } }) } },
    ],
  });
  const fixture: ComponentFixture<T> = TestBed.createComponent(component);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); };
  return { fixture, root, button, settle, toast };
}

describe('Alerts and dashboards pages', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('hub: holds live updates, shows tabs with counts, dashboards, the live alerts card and the rules gap', () => {
    const store = fakeStore();
    const { root, fixture } = render(ObsAlertsHubPageComponent, store);
    expect(store.retainLive).toHaveBeenCalledTimes(1);
    expect(root.querySelector('h1')?.textContent).toContain('Alerts and dashboards');
    expect(root.querySelector('a[href="/more"]')?.textContent).toContain('Back to More');
    const tabs = Array.from(root.querySelectorAll('nav a')).map((link) => link.textContent?.replace(/\s+/g, ' ').trim());
    // Label, visible count, then the screen-reader count.
    expect(tabs).toEqual(['Dashboards1, 1', 'Quiet periods1, 1', 'Notes1, 1']);
    expect(root.querySelector('nav a')?.getAttribute('href')).toBe('/more/alerts');
    expect(root.textContent).toContain('Morning check');
    expect(root.textContent).toContain('Aura health');
    expect(root.textContent).toContain('2 alerts are firing and 1 incident is open.');
    expect(root.querySelector('a[href="/problems/alerts"]')).not.toBeNull();
    expect(root.textContent).toContain('Not available yet');
    expect(root.textContent).toContain('Slow answers in the last hour');
    fixture.destroy();
    expect(store.releaseLive).toHaveBeenCalledTimes(1);
  });

  it('hub: the phone "Show" menu only navigates on Go, not on change', async () => {
    const store = fakeStore();
    const { root, button, settle } = render(ObsAlertsHubPageComponent, store);
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const select = root.querySelector('#alerts-show-select') as HTMLSelectElement;
    select.value = 'notes'; select.dispatchEvent(new Event('change'));
    await settle();
    expect(navigate).not.toHaveBeenCalled();
    button('Go')?.click();
    expect(navigate).toHaveBeenCalledWith('/more/alerts/notes');
  });

  it('hub: reloads on the header Refresh and shows stopped live updates with Reconnect', async () => {
    const store = fakeStore(fullData(), 'disconnected');
    const { root, button, fixture } = render(ObsAlertsHubPageComponent, store);
    expect(root.textContent).toContain('Live updates stopped');
    button('Reconnect')?.click();
    expect(store.refresh).toHaveBeenCalledTimes(1);
    TestBed.inject(ObsRefreshService).request();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(store.refresh).toHaveBeenCalledTimes(2);
  });

  it('hub: shows the full error with Try again when nothing loaded', () => {
    const empty = { presets: null, dashboards: null, queries: null, rules: null, instances: null, suppressions: null, incidents: null, annotations: null };
    const store = fakeStore(empty, 'error');
    const { root, button } = render(ObsAlertsHubPageComponent, store);
    expect(root.textContent).toContain('We couldn\'t load alerts and dashboards');
    expect(root.textContent).not.toContain('Your dashboards');
    button('Try again')?.click();
    expect(store.refresh).toHaveBeenCalled();
  });

  it('dashboards: creates a dashboard from a saved view, with field errors first and a toast after', async () => {
    const store = fakeStore();
    const { root, button, settle, toast } = render(ObsDashboardsPageComponent, store);
    button('New dashboard')?.click();
    await settle();
    const form = root.querySelector('#new-dashboard-form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(root.textContent).toContain('Give the dashboard a name.');
    expect(root.textContent).toContain('Choose a saved view for the first panel.');
    expect(store.createDashboard).not.toHaveBeenCalled();
    const name = root.querySelector('#new-dashboard-name') as HTMLInputElement;
    name.value = 'Evening check'; name.dispatchEvent(new Event('input'));
    const select = root.querySelector('#new-dashboard-query') as HTMLSelectElement;
    select.value = 'q-1|1'; select.dispatchEvent(new Event('change'));
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(store.createDashboard).toHaveBeenCalledWith('Evening check', '', 'q-1', '1');
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Dashboard "Evening check" created.', actionLabel: 'Open it' }));
  });

  it('dashboards: "Use in a dashboard" opens New dashboard with that saved view chosen', async () => {
    const store = fakeStore();
    const { root, settle } = render(ObsDashboardsPageComponent, store, { view: 'q-1', version: '1' });
    await settle();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    const select = root.querySelector('#new-dashboard-query') as HTMLSelectElement;
    expect(select.value).toBe('q-1|1');
  });

  it('dashboards: says a saved view is needed first, and shows the empty list', async () => {
    const store = fakeStore({ ...fullData(), queries: page([]), dashboards: page([]) });
    const { root, button, settle } = render(ObsDashboardsPageComponent, store);
    expect(root.textContent).toContain('No dashboards yet');
    button('New dashboard')?.click();
    await settle();
    expect(root.textContent).toContain('You need a saved view first');
    expect(root.querySelector('a[href="/more/charts"]')?.textContent).toContain('Open Activity charts');
  });

  it('quiet periods: clears a pause after the confirm and shows a toast', async () => {
    const store = fakeStore();
    const { root, button, settle, toast } = render(ObsQuietPeriodsPageComponent, store);
    expect(root.textContent).toContain('Slow answers in the last hour');
    expect(root.textContent).toContain('This alert rule');
    expect(root.textContent).toContain('1 paused now · 0 earlier');
    button('Clear')?.click();
    await settle();
    expect(root.textContent).toContain('Start warning you again?');
    expect(root.textContent).toContain('This clears the pause on “Slow answers in the last hour”.');
    button('Clear pause')?.click();
    await settle();
    expect(store.clearSuppression).toHaveBeenCalledWith(suppression);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Pause cleared. You\'ll be warned again.' }));
  });

  it('quiet periods: keeps a failed clear inside the dialog, and shows the empty state', async () => {
    const store = fakeStore();
    store.clearSuppression.mockRejectedValueOnce(new Error('503'));
    const { root, button, settle } = render(ObsQuietPeriodsPageComponent, store);
    button('Clear')?.click();
    await settle();
    button('Clear pause')?.click();
    await settle();
    expect(root.textContent).toContain('Couldn\'t clear the pause');
    expect(root.textContent).toContain('Start warning you again?');
    TestBed.resetTestingModule(); document.body.innerHTML = '';
    const emptyStore = fakeStore({ ...fullData(), suppressions: page([]) });
    const empty = render(ObsQuietPeriodsPageComponent, emptyStore);
    expect(empty.root.textContent).toContain('No quiet periods');
    expect(empty.root.querySelector('a[href="/problems/alerts"]')).not.toBeNull();
  });

  it('notes: saves a note about an incident and deletes one after the confirm', async () => {
    const store = fakeStore();
    const { root, button, settle, toast } = render(ObsNotesPageComponent, store);
    expect(root.textContent).toContain('Incident · Calendar sync failing');
    (root.querySelector('input[type="radio"][value="incident"]') as HTMLInputElement).dispatchEvent(new Event('change'));
    await settle();
    const subject = root.querySelector('#note-subject') as HTMLSelectElement;
    subject.value = 'inc-1'; subject.dispatchEvent(new Event('change'));
    const text = root.querySelector('#note-text') as HTMLTextAreaElement;
    text.value = 'Paused the alert group.'; text.dispatchEvent(new Event('input'));
    await settle();
    expect((root.querySelector('#note-target-version') as HTMLInputElement).value).toBe('3');
    expect(root.textContent).toContain('23 / 2,000');
    (root.querySelector('obs-note-form form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(store.createAnnotation).toHaveBeenCalledWith('incident', 'inc-1', '3', 'Paused the alert group.');
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Note saved.' }));

    button('Delete')?.click();
    await settle();
    expect(root.textContent).toContain('Delete this note?');
    button('Delete note')?.click();
    await settle();
    expect(store.deleteAnnotation).toHaveBeenCalledWith(note);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Note deleted.' }));
  });

  it('notes: shows field errors and keeps the draft', async () => {
    const store = fakeStore();
    const { root, settle } = render(ObsNotesPageComponent, store);
    (root.querySelector('obs-note-form form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(root.textContent).toContain('Choose what the note is about.');
    expect(root.textContent).toContain('Write the note first.');
    expect(root.textContent).toContain('The Observatory can only save notes about incidents for now.');
    expect(store.createAnnotation).not.toHaveBeenCalled();
  });

  it('dashboard: runs every panel, shows runs, incompatible, refresh-failed and missing-view panels, and retries one', async () => {
    const store = fakeStore();
    const runsKey = dashboardExecutionKey(query, 'p-runs', 'table');
    const badKey = dashboardExecutionKey(query, 'p-bad', 'bar');
    const runs = { kind: 'run_search', value: { items: [{ runId: 'run-1', status: 'failed', startedAt: '2026-11-26T10:00:00Z', finishedAt: null, durationMs: 30000, model: 'small-model', deploymentId: '5.0.2', componentIds: ['aura.chat.replies'], traceId: 'trace-1' }], nextCursor: null, snapshotAt: '', latestObservationId: null } };
    store.dashboardExecutions.set({
      [runsKey]: { state: 'error', kind: 'run_search', snapshot: null, result: runs as never, freshness: { state: 'stale', measuredAt: '2026-11-26T10:12:00Z', lagMs: 0 }, snapshotAt: null, nextCursor: null, error: 'Refresh failed' },
      [badKey]: { state: 'incompatible', kind: 'run_search', snapshot: null, result: null, freshness: null, snapshotAt: null, nextCursor: null, error: 'incompatible' },
    });
    const { root, button, settle } = render(ObsDashboardPageComponent, store, { dashboardId: 'd-1' });
    await settle();
    expect(store.executeDashboardQuery).toHaveBeenCalledTimes(2);
    expect(root.querySelector('h1')?.textContent).toContain('Morning check');
    expect(root.querySelector('a[href="/more/alerts"]')?.textContent).toContain('Back to Alerts and dashboards');
    expect(root.textContent).toContain('This panel couldn\'t refresh');
    expect(root.textContent).toContain('Replies');
    expect(root.querySelector('a[href="/problems/run-1"]')).not.toBeNull();
    expect(root.textContent).toContain('This panel can\'t be shown');
    expect(root.textContent).toContain('Its saved view may have been removed.');
    button('Retry panel')?.click();
    expect(store.executeDashboardQuery).toHaveBeenLastCalledWith(query, 'table', 'p-runs');
  });

  it('dashboard: shows ready-made panels honestly and a not-found state', async () => {
    const store = fakeStore();
    const { root } = render(ObsDashboardPageComponent, store, { dashboardId: 'aura_health' });
    expect(root.querySelector('h1')?.textContent).toContain('Aura health');
    expect(root.textContent).toContain('Ready-made');
    expect(root.textContent).toContain('Numbers not available yet');
    expect(store.executeDashboardQuery).not.toHaveBeenCalled();
    TestBed.resetTestingModule(); document.body.innerHTML = '';
    const missing = render(ObsDashboardPageComponent, fakeStore(), { dashboardId: 'nope' });
    expect(missing.root.textContent).toContain('We can\'t find this dashboard');
  });
});
