import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError, type ObservatoryGatewayPort, type ObservatoryLiveHandler } from './observatory-gateway';
import { ObservatoryStore } from './observatory-store';

type Responder = (input: unknown) => unknown;

const RUN_ID = 'run-1';

function overview(runCount = 1) {
  return { observedAt: new Date().toISOString(), runCount };
}
function runPage(count = 1) {
  return { items: Array.from({ length: count }, (_, index) => ({ runId: `run-${index + 1}` })), nextCursor: null, latestObservationId: 'obs-1' };
}
function runDetail(runId = RUN_ID) {
  return { runId, status: 'succeeded', startedAt: '2026-11-26T10:00:00.000Z', observations: [], traceId: 'trace-1' };
}
function inspection() {
  return { steps: [], partialReasons: [], completeness: { state: 'complete', reasons: [] } };
}
function trace() {
  return { traceId: 'trace-1', spans: [] };
}

function harness(overrides: Partial<Record<string, Responder>> = {}) {
  const calls: string[] = [];
  let liveMessage: ObservatoryLiveHandler | undefined;
  let liveOpen: (() => void) | undefined;
  let liveError: (() => void) | undefined;
  let evaluationMessage: ObservatoryLiveHandler | undefined;
  const responders: Record<string, Responder> = {
    getOverview: () => overview(),
    listRuns: () => runPage(),
    listComponents: () => ({ items: [{ componentId: 'aura.api' }] }),
    listDeployments: () => ({ items: [] }),
    listHealthHistory: () => ({ items: [{ id: 'h-1' }] }),
    getRun: () => runDetail(),
    getRunInspection: () => inspection(),
    getTrace: () => trace(),
    getComponentHealth: () => ({ state: 'healthy' }),
    ...overrides,
  };
  const gateway: ObservatoryGatewayPort = {
    execute: vi.fn(async (operation: string, input: unknown) => {
      calls.push(operation);
      const responder = responders[operation];
      if (!responder) throw new Error(`Unexpected ${operation}`);
      return responder(input);
    }) as unknown as ObservatoryGatewayPort['execute'],
    ensureSession: vi.fn(async () => undefined),
    logout: vi.fn(async () => 'confirmed' as const),
    connectLive: vi.fn((onOpen, onMessage, onError) => { liveOpen = onOpen; liveMessage = onMessage; liveError = onError; }),
    reconnectLive: vi.fn(),
    disconnectLive: vi.fn(),
    connectEvaluationLive: vi.fn((_onOpen, onMessage) => { evaluationMessage = onMessage; }),
    reconnectEvaluationLive: vi.fn(),
    disconnectEvaluationLive: vi.fn(),
    connectOperationsLive: vi.fn(),
    reconnectOperationsLive: vi.fn(),
    disconnectOperationsLive: vi.fn(),
  };
  TestBed.configureTestingModule({ providers: [{ provide: OBSERVATORY_GATEWAY, useValue: gateway }] });
  const store = TestBed.inject(ObservatoryStore);
  const count = (operation: string) => calls.filter((call) => call === operation).length;
  const emit = (type: string, data: unknown, lastEventId = '') => liveMessage?.(new MessageEvent(type, { data: JSON.stringify(data), lastEventId }));
  return { store, gateway, calls, count, emit, open: () => liveOpen?.(), error: () => liveError?.(), emitEvaluation: (data: unknown) => evaluationMessage?.(new MessageEvent('message', { data: JSON.stringify(data) })) };
}

const flush = async (rounds = 10) => { for (let index = 0; index < rounds; index += 1) await Promise.resolve(); };

describe('ObservatoryStore facade', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('starts an authenticated session, loads the live snapshot and history, and connects both streams', async () => {
    const { store, gateway, count } = harness();
    await store.start();
    expect(store.authState()).toBe('authenticated');
    expect(store.sessionRequired()).toBe(false);
    expect(store.snapshot().state).toBe('ready');
    expect(store.snapshot().lastEventId).toBe('obs-1');
    expect(store.resourceStates().overview).toBe('ready');
    expect(store.resourceStates().runs).toBe('ready');
    expect(store.resourceStates().components).toBe('loading');
    expect(store.healthHistory().state).toBe('ready');
    expect(count('listComponents')).toBe(0);
    expect(gateway.connectLive).toHaveBeenCalledTimes(1);
    expect(gateway.connectEvaluationLive).toHaveBeenCalledTimes(1);
  });

  it('marks a partial full load as stale and keeps the reachable resources', async () => {
    const { store } = harness({ listComponents: () => { throw new Error('down'); } });
    await store.start();
    await store.load();
    await flush();
    expect(store.snapshot().state).toBe('stale');
    expect(store.snapshot().partial).toBe(true);
    expect(store.snapshot().resourceErrors).toEqual(['components']);
    expect(store.snapshot().error).toBe('Some Observatory data is unavailable: components.');
    expect(store.resourceStates().components).toBe('error');
    expect(store.resourceStates().deployments).toBe('empty');
    expect(store.components()).toEqual([]);
  });

  it('signs out when a parallel resource discovers an expired session', async () => {
    const { store, gateway } = harness({ listRuns: () => { throw new ObservatorySessionRequiredError(); } });
    const revision = store.authGenerationRevision();
    await store.start();
    expect(store.sessionRequired()).toBe(true);
    expect(store.authState()).toBe('expired');
    expect(store.snapshot()).toMatchObject({ overview: null, state: 'error', error: 'Owner Observatory session required.' });
    expect(store.resourceStates()).toEqual({ overview: 'error', runs: 'error', components: 'error', deployments: 'error' });
    expect(store.authGenerationRevision()).toBe(revision + 1);
    expect(gateway.connectLive).not.toHaveBeenCalled();
  });

  it('treats a first identity failure as identity_unavailable and keeps the initial recovery marker otherwise', async () => {
    const first = harness();
    (first.gateway.ensureSession as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('identity down'));
    await first.store.start();
    expect(first.store.authState()).toBe('identity_unavailable');
    expect(first.store.snapshot().error).toBe('identity down');
    TestBed.resetTestingModule();
    const second = harness();
    (second.gateway.ensureSession as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ObservatorySessionRequiredError());
    await second.store.start('callback_denied');
    expect(second.store.authState()).toBe('callback_denied');
    TestBed.resetTestingModule();
    const third = harness({ getOverview: () => { throw new Error('overview down'); } });
    await third.store.start();
    expect(third.store.authState()).toBe('authenticated');
    expect(third.store.snapshot().state).toBe('error');
  });

  it('opens a run and loads detail, inspection and trace', async () => {
    const { store } = harness();
    await store.start();
    await store.openRun(RUN_ID);
    expect(store.selectedRunId()).toBe(RUN_ID);
    expect(store.selectedRunState()).toBe('ready');
    expect(store.selectedRunInspectionFreshness()).toBe('fresh');
    expect(store.selectedRun().detail?.runId).toBe(RUN_ID);
    expect(store.selectedRun().trace?.traceId).toBe('trace-1');
    expect(store.selectedRunError()).toBeNull();
  });

  it('keeps metadata visible when only the inspection fails', async () => {
    const { store } = harness({ getRunInspection: () => { throw new Error('inspection down'); } });
    await store.start();
    await store.openRun(RUN_ID);
    expect(store.selectedRunState()).toBe('ready');
    expect(store.selectedRunInspectionFreshness()).toBe('unavailable');
    expect(store.selectedRunError()).toBe('The governed run inspection is unavailable; metadata remains visible.');
  });

  it('reports a failed run load on the selected run and the snapshot', async () => {
    vi.useFakeTimers();
    const { store } = harness({ getRun: () => { throw new Error('Run not found (404)'); } });
    await store.start();
    await store.openRun(RUN_ID);
    expect(store.selectedRunError()).toBe('Run not found (404)');
    expect(store.snapshot().state).toBe('stale');
    expect(store.snapshot().error).toBe('Run not found (404)');
    // An uncaptured trace schedules bounded projection recovery.
    expect(store.selectedRunState()).toBe('loading');
    store.deactivateSelectedRunView();
  });

  it('deduplicates live frames by event id and routes invalidations', async () => {
    const { store, emit } = harness();
    await store.start();
    const revision = store.workflowMonitoringRevision();
    emit('observation.changed', { resourceType: 'span', resourceId: 'x' }, 'event-1');
    emit('observation.changed', { resourceType: 'span', resourceId: 'x' }, 'event-1');
    expect(store.workflowMonitoringRevision()).toBe(revision + 1);
    expect(store.snapshot().lastEventId).toBe('event-1');
    emit('heartbeat', {}, 'event-2');
    expect(store.snapshot().lastEventId).toBe('event-1');
  });

  it('refreshes the live snapshot after a run invalidation', async () => {
    const { store, emit, count } = harness();
    await store.start();
    const before = count('listRuns');
    emit('observation.changed', { resourceType: 'run', resourceId: RUN_ID }, 'event-9');
    await flush();
    expect(count('listRuns')).toBe(before + 1);
    expect(store.authState()).toBe('authenticated');
  });

  it('bumps the evaluation revision once per evaluation event id', async () => {
    const { store, emitEvaluation } = harness();
    await store.start();
    const event = { schemaVersion: 1, eventId: '0b9f0c4e-7d2a-4a39-9a8e-3f1c2b4d5e6f', eventType: 'evaluation.changed', occurredAt: '2026-11-26T10:00:00.000Z', resourceType: 'evaluation_suite', resourceId: 'suite-1', change: 'updated', state: 'ready', capturePolicy: 'metadata_only' };
    emitEvaluation(event);
    emitEvaluation(event);
    expect(store.evaluationRevision()).toBe(1);
    expect(store.evaluationChange()?.resourceId).toBe('suite-1');
    emitEvaluation({ ...event, eventType: 'other' });
    expect(store.evaluationRevision()).toBe(1);
  });

  it('turns a stream error into a disconnected snapshot and recovers on open', async () => {
    const { store, open, error } = harness();
    await store.start();
    error();
    expect(store.liveDisconnected()).toBe(true);
    expect(store.snapshot().state).toBe('disconnected');
    expect(store.snapshot().error).toBe('Live updates are disconnected. Reconnecting…');
    open();
    expect(store.liveDisconnected()).toBe(false);
    expect(store.snapshot().state).toBe('ready');
  });

  it('rejects comparing a run with itself without a request', async () => {
    const { store, count } = harness();
    await store.start();
    await store.compareRuns(RUN_ID, RUN_ID);
    expect(store.comparison().state).toBe('rejected');
    expect(count('compareRuns')).toBe(0);
    store.resetComparison();
    expect(store.comparison().state).toBe('idle');
  });

  it('caches component health and does not refetch it', async () => {
    const { store, count } = harness();
    await store.start();
    await store.componentHealth('aura.api');
    await store.componentHealth('aura.api');
    expect(count('getComponentHealth')).toBe(1);
    expect(store.componentHealthById()['aura.api']).toEqual({ state: 'healthy' });
    expect(store.isComponentHealthLoading('aura.api')).toBe(false);
  });

  it('refreshes the catalogue resources on request', async () => {
    const { store, count } = harness();
    await store.start();
    store.refreshCatalog();
    await flush();
    expect(count('listComponents')).toBe(1);
    expect(store.components()).toEqual([{ componentId: 'aura.api' }]);
    expect(store.resourceStates().components).toBe('ready');
    expect(store.resourceStates().deployments).toBe('empty');
  });

  it('signs out explicitly and clears the authenticated surface', async () => {
    const { store, gateway } = harness();
    await store.start();
    await store.openRun(RUN_ID);
    await store.logout();
    expect(gateway.logout).toHaveBeenCalledTimes(1);
    expect(store.authState()).toBe('explicit_logout');
    expect(store.snapshot().error).toBe('You are signed out of Observatory.');
    expect(store.selectedRunId()).toBeNull();
    expect(store.selectedRunState()).toBe('idle');
    expect(store.comparison().state).toBe('error');
    expect(store.analytics().state).toBe('error');
  });

  it('joins an in-flight load when the same run is opened again', async () => {
    const { store, count } = harness();
    await store.start();
    const first = store.openRun(RUN_ID);
    const second = store.openRun(RUN_ID);
    store.activateSelectedRunView();
    store.activateSelectedRunView();
    await Promise.all([first, second]);
    expect(count('getRun')).toBe(1);
    expect(store.selectedRunState()).toBe('ready');
    // A later explicit open (for example "Try again") reloads.
    await store.openRun(RUN_ID);
    expect(count('getRun')).toBe(2);
    store.deactivateSelectedRunView();
    store.deactivateSelectedRunView();
    expect(store.selectedRunState()).toBe('ready');
  });

  it('refresh() reloads the live snapshot and is a no-op while signed out', async () => {
    const { store, count } = harness();
    await store.start();
    await store.refresh();
    expect(count('getOverview')).toBe(2);
    expect(count('listRuns')).toBe(2);
    expect(count('listComponents')).toBe(0);
    store.requireSession();
    await store.refresh();
    expect(count('getOverview')).toBe(2);
  });

  it('activates the Runs view once however often a page asks', async () => {
    vi.useFakeTimers();
    const { store, count } = harness();
    await store.start();
    const before = count('listRuns');
    store.activateRunsView();
    store.activateRunsView();
    await vi.advanceTimersByTimeAsync(600);
    expect(count('listRuns')).toBe(before + 1);
    store.deactivateRunsView();
    store.deactivateRunsView();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(count('listRuns')).toBe(before + 1);
  });

  it('applies a Runs view activation requested before the session was ready', async () => {
    vi.useFakeTimers();
    const { store, count } = harness();
    store.activateRunsView();
    await store.start();
    await vi.advanceTimersByTimeAsync(600);
    // One load from start() plus the resumed Runs view's live refresh.
    expect(count('listRuns')).toBe(2);
    store.deactivateRunsView();
  });

  it('clears selections and reloads everything after a completed retention action', async () => {
    const { store, count } = harness({ createRetentionAction: () => ({ actionId: 'a-1', status: 'completed', failureCode: null }) });
    await store.start();
    await store.openRun(RUN_ID);
    const revision = store.authGenerationRevision();
    await store.createRetention({ action: 'purge_all', confirmation: 'purge-all' } as never);
    expect(store.retention()).toMatchObject({ running: false, error: null });
    expect(store.selectedRunId()).toBeNull();
    expect(store.authGenerationRevision()).toBe(revision + 1);
    expect(count('listComponents')).toBe(1);
  });
});
