import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { aDataset, anEvaluator, aJob, aSuite, emptyData, page } from '../eval-setup/eval-setup-testing';
import { connectEvaluationWorkspace, EvaluationWorkspaceStore } from './evaluation-workspace.store';

/** A gateway whose execute() is controlled per test. */
function gateway(execute: ObservatoryGatewayPort['execute']): ObservatoryGatewayPort {
  const noop = () => undefined;
  return {
    execute, ensureSession: async () => undefined, logout: async () => ({}) as never,
    connectLive: noop, reconnectLive: noop, disconnectLive: noop, connectEvaluationLive: noop, reconnectEvaluationLive: noop,
    disconnectEvaluationLive: noop, connectOperationsLive: noop, reconnectOperationsLive: noop, disconnectOperationsLive: noop,
  };
}

function setup(execute: ObservatoryGatewayPort['execute']) {
  TestBed.configureTestingModule({ providers: [EvaluationWorkspaceStore, { provide: OBSERVATORY_GATEWAY, useValue: gateway(execute) }] });
  return TestBed.inject(EvaluationWorkspaceStore);
}

describe('EvaluationWorkspaceStore additions for the redesign', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('createDataset resolves false when the service fails and clears its busy marker', async () => {
    const store = setup(async () => { throw new Error('503'); });
    await expect(store.createDataset({ datasetId: 'd' } as never)).resolves.toBe(false);
    expect(store.busyAction()).toBeNull();
    expect(store.notice()).toContain('Dataset creation failed');
  });

  it('an action superseded by a reload does not leave its busy marker behind', async () => {
    let release: (value: unknown) => void = () => undefined;
    const store = setup((operation) => (operation === 'createEvaluationSuite'
      ? new Promise((resolve) => { release = resolve; })
      : Promise.reject(new Error('503'))) as never);
    const creating = store.createSuite({ suiteId: 's', suiteVersion: '1.0.0' } as never);
    expect(store.busyAction()).toBe('create-suite');
    void store.load();
    release({ malformed: true });
    await creating;
    expect(store.busyAction()).toBeNull();
  });

  it('prepareRerun explains a missing suite, set or judge, and selects everything when ready', async () => {
    const store = setup(async () => { throw new Error('unused'); });
    expect(await store.prepareRerun(aJob())).toBe('The check suite this job used is no longer listed.');
    store.data.set(emptyData({ suites: page([aSuite()]) }));
    expect(await store.prepareRerun(aJob())).toBe('The test question set this job used is no longer listed.');
    store.data.set(emptyData({ suites: page([aSuite()]), datasets: page([aDataset()]) }));
    expect(await store.prepareRerun(aJob())).toBe('The judge this job used is no longer listed.');
    store.data.set(emptyData({ suites: page([aSuite()]), datasets: page([aDataset()]), evaluators: page([anEvaluator()]) }));
    const inspect = vi.spyOn(store, 'inspectDataset').mockResolvedValue(true);
    expect(await store.prepareRerun(aJob())).toBeNull();
    expect(inspect).toHaveBeenCalledWith(aDataset());
    expect(store.selectedSuite()?.suiteId).toBe(aSuite().suiteId);
    expect(store.selectedEvaluator()?.evaluatorId).toBe(anEvaluator().evaluatorId);
    expect(store.jobBindings()).toMatchObject({ deploymentRevision: 'deploy-42', model: { modelId: 'qwen3:8b' }, limits: aSuite().limits });
    inspect.mockResolvedValue(false);
    expect(await store.prepareRerun(aJob())).toBe('The questions of this set could not be loaded. Try again in a moment.');
  });

  it('connectEvaluationWorkspace clears the memory-only state when the owner session ends', async () => {
    const session = { authState: signal('authenticated'), evaluationRevision: signal(0), evaluationChange: signal(null), evaluationLiveDisconnected: signal(false) };
    @Component({ standalone: true, template: '' })
    class Host { readonly store = connectEvaluationWorkspace(); }
    TestBed.configureTestingModule({
      providers: [EvaluationWorkspaceStore, { provide: OBSERVATORY_GATEWAY, useValue: gateway(async () => { throw new Error('503'); }) }, { provide: ObservatoryStore, useValue: session }],
    });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const store = fixture.componentInstance.store;
    const clear = vi.spyOn(store, 'clear');
    session.authState.set('unauthenticated');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(store.state()).toBe('unauthorized');
    expect(store.error()).toBeTruthy();
    expect(store.data().datasets).toBeNull();
  });

  it('loadCases does not cancel a running load()', async () => {
    const signals: Record<string, AbortSignal | undefined> = {};
    const store = setup(((operation: string, _input: unknown, signal?: AbortSignal) => {
      signals[operation] = signal;
      return new Promise(() => undefined);
    }) as never);
    void store.load();
    await Promise.resolve();
    void store.loadCases(aDataset());
    await Promise.resolve();
    expect(signals['listEvaluationDatasets']?.aborted).toBe(false);
    expect(signals['listEvaluationCases']?.aborted).toBe(false);
  });

  it('a failed submitJob is an action error, not a page-wide error', async () => {
    const store = setup(async () => { throw new Error('503'); });
    store.state.set('ready');
    store.data.set(emptyData({ suites: page([aSuite()]), datasets: page([aDataset()]), evaluators: page([anEvaluator()]), cases: page([{ caseId: 'c' }] as never) }));
    store.selectedDataset.set(aDataset());
    store.selectSuite(aSuite());
    store.selectEvaluator(anEvaluator());
    store.setJobAdmissionBindings({ model: aJob().provenance.model, deploymentRevision: 'd', reproducibility: aJob().provenance.reproducibility, limits: aSuite().limits! });
    expect(store.jobAdmissionReason()).toBeNull();
    await expect(store.submitJob()).resolves.toBe(false);
    expect(store.state()).toBe('ready');
    expect(store.notice()).toContain('could not be submitted');
    expect(store.busyAction()).toBeNull();
  });
});
