import { computed, signal, type Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AlertInstance, Incident } from '@aura/observatory-api-client';
import { AuraToastService } from '@aura/shared/ui';

// obs-period can't be loaded in specs yet (brief: known issue); the tabs inject it optionally.
vi.mock('../../ui/obs-period', () => ({ ObsPeriodService: class ObsPeriodServiceStub {} }));

import { OperationsWorkspaceStore, type OperationsWorkspaceData, type OperationsWorkspaceState } from '../operations/operations-workspace.store';
import { ObsAlertsTabComponent } from './alerts-tab.component';
import { ObsIncidentsTabComponent } from './incidents-tab.component';
import { ObsLiveAlertCounts } from './live-alert-counts';
import { incident, instance, rule } from './live-alerts.fixtures';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const page = <T>(items: ReadonlyArray<T>) => ({ items, nextCursor: null, snapshotAt: '2026-11-26T09:59:00.000Z', partial: false });

function fakeStore(state: OperationsWorkspaceState, alerts: ReadonlyArray<AlertInstance> | null, incidents: ReadonlyArray<Incident> | null = []) {
  const data = signal<OperationsWorkspaceData>({
    presets: null, dashboards: null, queries: null, suppressions: null, annotations: null,
    rules: page([rule()]),
    instances: alerts ? page(alerts) : null,
    incidents: incidents ? page(incidents) : null,
  });
  return {
    state: signal(state),
    data,
    error: signal<string | null>(null),
    busyAction: signal<string | null>(null),
    lastUpdatedAt: signal<string | null>(null),
    lastFetchedAt: signal<string | null>(null),
    alertCount: computed(() => data().instances?.items.filter((item) => item.state === 'firing' && !item.suppressed).length ?? 0),
    openIncidentCount: computed(() => data().incidents?.items.filter((item) => item.state !== 'closed' && item.state !== 'resolved').length ?? 0),
    liveHolds: signal(0),
    retainLive: vi.fn(),
    releaseLive: vi.fn(),
    load: vi.fn(async () => undefined),
    refresh: vi.fn(),
    disconnect: vi.fn(),
    acknowledge: vi.fn(async () => undefined),
    suppress: vi.fn(async () => undefined),
    createIncident: vi.fn(async () => undefined),
    transitionIncident: vi.fn(async () => undefined),
  };
}

type FakeStore = ReturnType<typeof fakeStore>;

function render<T>(component: Type<T>, store: FakeStore) {
  const toast = { show: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: OperationsWorkspaceStore, useValue: store },
      { provide: AuraToastService, useValue: toast },
    ],
  });
  const fixture = TestBed.createComponent(component);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((el) => el.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, root, toast, button };
}

const settle = async (fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) => {
  await Promise.resolve();
  await fixture.whenStable();
  fixture.detectChanges();
};

describe('ObsAlertsTabComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('holds live updates while open, releases them on close, and shows the calm empty state', () => {
    const store = fakeStore('ready', []);
    const { fixture, root } = render(ObsAlertsTabComponent, store);
    expect(store.retainLive).toHaveBeenCalledTimes(1);
    expect(store.load).not.toHaveBeenCalled();
    expect(root.textContent).toContain('No alerts open');
    expect(root.textContent).toContain("That's the normal, quiet state.");
    fixture.destroy();
    expect(store.releaseLive).toHaveBeenCalledTimes(1);
  });

  it('shows row skeletons while loading and a retry when the first load fails', () => {
    const loading = render(ObsAlertsTabComponent, fakeStore('loading', null));
    expect(loading.root.querySelector('aura-loading-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const store = fakeStore('error', null);
    const failed = render(ObsAlertsTabComponent, store);
    expect(failed.root.textContent).toContain("Couldn't load alerts");
    failed.button('Try again')?.click();
    expect(store.refresh).toHaveBeenCalled();
  });

  it('renders rows with plain words and the actions per state', () => {
    const store = fakeStore('ready', [instance(), instance({ instanceId: 'alert-2', suppressed: true, acknowledged: true })]);
    const { root } = render(ObsAlertsTabComponent, store);
    const rows = root.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Slow answers in the last hour');
    expect(rows[0].textContent).toContain('Group a1b2c3d4…');
    expect(rows[0].querySelector('[title="Group a1b2c3d4e5f60718"]')).not.toBeNull();
    expect(rows[0].textContent).toContain('Open incident');
    expect(rows[1].textContent).toContain('Paused · Clear in More');
    expect(rows[1].textContent).toContain('Acknowledged');
    expect(root.textContent).toContain('2 firing · 1 of them paused');
  });

  it('acknowledges with the picked reason, then toasts and remembers the reason', async () => {
    const store = fakeStore('ready', [instance()]);
    const { fixture, root, toast, button } = render(ObsAlertsTabComponent, store);
    button('Acknowledge')?.click();
    fixture.detectChanges();
    expect(root.querySelector('dialog')?.textContent).toContain('Acknowledge "Slow answers in the last hour"?');
    const known = root.querySelector('input[value="known_issue"]') as HTMLInputElement;
    known.click();
    fixture.detectChanges();
    const confirm = Array.from(root.querySelectorAll('dialog button')).find((el) => el.textContent?.trim() === 'Acknowledge') as HTMLButtonElement;
    confirm.click();
    await settle(fixture);
    expect(store.acknowledge).toHaveBeenCalledWith(expect.objectContaining({ instanceId: 'alert-1' }), 'known_issue');
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Alert acknowledged' }));
    const counts = TestBed.inject(ObsLiveAlertCounts);
    expect(counts.ackReasons().get('alert-1')).toBe('known_issue');
    counts.reset();
    expect(counts.ackReasons().size).toBe(0);
  });

  it('keeps the reason and shows the error inside the dialog when acknowledging fails', async () => {
    const store = fakeStore('ready', [instance()]);
    store.acknowledge.mockRejectedValueOnce(new Error('503'));
    const { fixture, root, button } = render(ObsAlertsTabComponent, store);
    button('Acknowledge')?.click();
    fixture.detectChanges();
    const confirm = Array.from(root.querySelectorAll('dialog button')).find((el) => el.textContent?.trim() === 'Acknowledge') as HTMLButtonElement;
    confirm.click();
    await settle(fixture);
    expect(root.querySelector('dialog [role="alert"]')?.textContent).toContain(`Your reason "I'm looking into it" is kept`);
  });

  it('pauses an alert after the confirm and offers the quiet periods link', async () => {
    const store = fakeStore('ready', [instance()]);
    const { fixture, root, toast, button } = render(ObsAlertsTabComponent, store);
    button('Pause')?.click();
    fixture.detectChanges();
    expect(root.querySelector('dialog')?.textContent).toContain('Pause "Slow answers in the last hour"?');
    button('Pause alert')?.click();
    await settle(fixture);
    expect(store.suppress).toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Alert paused.', actionLabel: 'See quiet periods' }));
  });

  it('opens an incident from a firing row with that alert ticked', async () => {
    const store = fakeStore('ready', [instance()]);
    const { fixture, root, button } = render(ObsAlertsTabComponent, store);
    button('Open incident')?.click();
    fixture.detectChanges();
    const box = root.querySelector('obs-new-incident-dialog input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(true);
  });

  it('keeps the last data with a banner when live updates drop', () => {
    const { root } = render(ObsAlertsTabComponent, fakeStore('disconnected', [instance()]));
    expect(root.textContent).toContain('Live updates are off');
    expect(root.textContent).toContain('Retry live updates');
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('stops live updates when the owner session ends', () => {
    const store = fakeStore('unauthorized', null);
    const { root } = render(ObsAlertsTabComponent, store);
    expect(store.disconnect).toHaveBeenCalled();
    expect(root.textContent).toContain('Your session ended');
  });
});

describe('ObsIncidentsTabComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows the empty state with one way to open an incident', () => {
    const { root } = render(ObsIncidentsTabComponent, fakeStore('ready', [], []));
    expect(root.textContent).toContain('No incidents');
    expect(root.querySelectorAll('button').length).toBeGreaterThan(0);
  });

  it('renders the lifecycle card and moves in place without a confirm', async () => {
    const store = fakeStore('ready', [instance()], [incident()]);
    const { fixture, root, toast, button } = render(ObsIncidentsTabComponent, store);
    const card = root.querySelector('obs-incident-card') as HTMLElement;
    expect(card.textContent).toContain('Research tool failing since this morning');
    expect(card.textContent).toContain('Looking into it');
    expect(card.querySelector('[aria-current="step"]')?.textContent).toContain('Looking into it');
    expect(card.querySelector('[aria-current="step"]')?.textContent).toContain('current step');
    expect(card.querySelector('.steps li.done')?.textContent).toContain('done');
    expect(card.querySelector('.steps li.done aura-icon')).not.toBeNull();
    expect(Array.from(card.querySelectorAll('option')).map((option) => option.textContent?.trim())).toEqual(['Worked around', 'Fixed', 'Back to Open']);
    button('Change status')?.click();
    await settle(fixture);
    expect(store.transitionIncident).toHaveBeenCalledWith(expect.objectContaining({ incidentId: 'incident-1' }), 'mitigated', 'degraded', null);
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Status changed to Worked around' }));
  });

  it('asks before the final Closed step, and keeps the dialog open on an error', async () => {
    const store = fakeStore('ready', [], [incident({ state: 'resolved', title: 'Model server restarted' })]);
    store.transitionIncident.mockRejectedValueOnce(new Error('503'));
    const { fixture, root, button } = render(ObsIncidentsTabComponent, store);
    button('Change status')?.click();
    fixture.detectChanges();
    expect(store.transitionIncident).not.toHaveBeenCalled();
    const dialog = Array.from(root.querySelectorAll('dialog')).find((el) => el.hasAttribute('open')) as HTMLDialogElement;
    expect(dialog.textContent).toContain('Close "Model server restarted"?');
    expect(dialog.textContent).toContain('Status goes from Fixed to Closed.');
    button('Close incident')?.click();
    await settle(fixture);
    expect(store.transitionIncident).toHaveBeenCalledWith(expect.anything(), 'closed', 'degraded', null);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain("Couldn't close the incident. It is still marked Fixed.");
  });

  it('shows the terminal note for closed incidents', () => {
    const { root } = render(ObsIncidentsTabComponent, fakeStore('ready', [], [incident({ state: 'closed', updatedAt: '2026-11-26T09:00:00.000Z' })]));
    expect(root.textContent).toContain('Closed. No further changes.');
    expect(root.querySelector('obs-incident-card select')).toBeNull();
  });

  it('explains why an incident cannot be opened when nothing is firing', () => {
    const { fixture, root, button } = render(ObsIncidentsTabComponent, fakeStore('ready', [instance({ state: 'recovered' })], []));
    button('Open an incident')?.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('No alerts are firing right now.');
    expect(button('Create incident')?.disabled).toBe(true);
  });

  it('creates an incident with only the picked firing alerts', async () => {
    const store = fakeStore('ready', [instance(), instance({ instanceId: 'alert-2' })], []);
    const { fixture, root, toast, button } = render(ObsIncidentsTabComponent, store);
    button('Open an incident')?.click();
    fixture.detectChanges();
    const title = root.querySelector('#obs-incident-title') as HTMLInputElement;
    title.value = 'Briefings arriving late';
    title.dispatchEvent(new Event('input'));
    (root.querySelectorAll('obs-new-incident-dialog input[type="checkbox"]')[1] as HTMLInputElement).click();
    fixture.detectChanges();
    button('Create incident')?.click();
    await settle(fixture);
    expect(store.createIncident).toHaveBeenCalledWith('Briefings arriving late', 'warning', 'degraded', new Set(['alert-2']));
    expect(toast.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Incident opened' }));
  });

  it('refuses to create without a picked alert and says why', async () => {
    const store = fakeStore('ready', [instance()], []);
    const { fixture, root, button } = render(ObsIncidentsTabComponent, store);
    button('Open an incident')?.click();
    fixture.detectChanges();
    const title = root.querySelector('#obs-incident-title') as HTMLInputElement;
    title.value = 'Slow answers';
    title.dispatchEvent(new Event('input'));
    button('Create incident')?.click();
    await settle(fixture);
    expect(store.createIncident).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Pick at least one.');
  });
});
