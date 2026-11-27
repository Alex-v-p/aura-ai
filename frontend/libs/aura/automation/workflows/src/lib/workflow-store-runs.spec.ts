import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { WorkflowInstance } from '@aura/aura-api-client';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKFLOW_STUDIO_API } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WF, fakeWorkflowApi, runFixture, step } from './workflow-run-fixtures.testing';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

const failure = (status: number) => Object.assign(new Error(`status ${status}`), { status });
const finished = (id: string): WorkflowInstance => runFixture(id, { status: 'terminal', terminalOutcome: 'completed', currentStepOrdinal: null, terminalAt: new Date().toISOString(), steps: [step(1, 'agent_run', 'completed')] });
const target = (run: WorkflowInstance) => ({ workflowId: WF, instanceId: run.id, version: run.version, admittedAt: run.admittedAt });

async function setup(runs: WorkflowInstance[]) {
  const api = fakeWorkflowApi(runs);
  TestBed.configureTestingModule({ providers: [{ provide: WORKFLOW_STUDIO_API, useValue: api }] });
  const store = TestBed.inject(WorkflowStore);
  await store.inspect(WF);
  return { api, store };
}

describe('WorkflowStore run clearing (clearRunParts)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('stops at the first failed part, keeps the run itself and reports what was cleared', async () => {
    const run = finished('run-1');
    const { api, store } = await setup([run]);
    await store.inspectInstance(WF, run.id);
    api.delete.mockImplementation(async (scope: string) => { if (scope === 'terminal_instance_history') throw failure(409); return { scope, deleted: true, tombstoneRetained: true, deletedAt: new Date().toISOString() }; });
    const result = await store.clearRunParts(target(run), ['terminal_instance_state', 'terminal_instance_checkpoints', 'terminal_instance_history', 'terminal_instance_result']);
    expect(api.delete.mock.calls.map((call) => call[0])).toEqual(['terminal_instance_result', 'terminal_instance_history']);
    expect(result).toEqual({ cleared: ['terminal_instance_result'], failed: 'terminal_instance_history', unknown: false, message: 'This workflow changed elsewhere. Refresh before trying again.' });
    expect(store.partlyClearedRunsFor(WF)).toEqual([]);
    expect(store.terminalDeletionTarget()).toBeNull();
    expect(store.selectedInstance()?.id).toBe(run.id);
  });

  it('flags an unknown outcome when the answer never arrives', async () => {
    const run = finished('run-1');
    const { api, store } = await setup([run]);
    api.delete.mockImplementation(async (scope: string) => { if (scope === 'terminal_instance_checkpoints') throw failure(503); return { scope, deleted: true, tombstoneRetained: true, deletedAt: new Date().toISOString() }; });
    const result = await store.clearRunParts(target(run), ['terminal_instance_result', 'terminal_instance_checkpoints', 'terminal_instance_state']);
    expect(result.cleared).toEqual(['terminal_instance_result']);
    expect(result.failed).toBe('terminal_instance_checkpoints');
    expect(result.unknown).toBe(true);
    expect(store.mutationOutcome()).toBe('unknown');
    expect(api.delete).not.toHaveBeenCalledWith('terminal_instance_state', expect.anything(), expect.anything(), expect.anything(), expect.anything());
  });

  it('records a partly cleared run when the run itself goes but parts are kept, then forgets it once the rest is cleared', async () => {
    const run = finished('run-1');
    const { store } = await setup([run]);
    await store.inspectInstance(WF, run.id);
    const first = await store.clearRunParts(target(run), ['terminal_instance_history', 'terminal_instance_state']);
    expect(first).toEqual({ cleared: ['terminal_instance_history', 'terminal_instance_state'], failed: null, unknown: false, message: null });
    expect(store.partlyClearedRunsFor(WF).map((item) => item.kept)).toEqual([['terminal_instance_result', 'terminal_instance_checkpoints']]);
    expect(store.terminalDeletionTarget()).toEqual({ workflowId: WF, instanceId: run.id, version: run.version });
    expect(store.selectedInstance()).toBeNull();

    const rest = await store.clearRunParts(target(run), ['terminal_instance_result', 'terminal_instance_checkpoints']);
    expect(rest.failed).toBeNull();
    expect(store.partlyClearedRunsFor(WF)).toEqual([]);
    expect(store.terminalDeletionTarget()).toBeNull();
  });

  it('hides partly cleared runs from an earlier session', async () => {
    const run = finished('run-1');
    const { store } = await setup([run]);
    await store.clearRunParts(target(run), ['terminal_instance_state']);
    expect(store.partlyClearedRunsFor(WF).length).toBe(1);
    store.resetSessionState();
    expect(store.partlyClearedRunsFor(WF)).toEqual([]);
  });
});

describe('WorkflowStore row actions share idempotency slots with the selected-run actions', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('cancelRun reuses the request key of an unconfirmed cancel() and refuses a blind retry', async () => {
    const run = runFixture('run-1');
    const { api, store } = await setup([run]);
    await store.inspectInstance(WF, run.id);
    api.cancelInstance.mockRejectedValueOnce(failure(503));
    expect(await store.cancel()).toBeNull();
    expect(store.mutationOutcome()).toBe('unknown');
    const firstKey = (api.cancelInstance.mock.calls[0] as unknown[])[3];

    expect(await store.cancelRun(WF, run)).toBeNull();
    expect(api.cancelInstance).toHaveBeenCalledTimes(1);

    await store.reconcile();
    const value = await store.cancelRun(WF, run);
    expect(value?.status).toBe('cancel_requested');
    expect(api.cancelInstance).toHaveBeenLastCalledWith(WF, run.id, run.version, firstKey);
    expect(store.instances().find((item) => item.id === run.id)?.status).toBe('cancel_requested');
  });

  it('recoverRun reuses the request key of an unconfirmed recover() for the same step', async () => {
    const run = runFixture('run-1', { status: 'resolution_required', currentStepOrdinal: 1, steps: [step(1, 'agent_run', 'failed_replayable', { recoveryCapabilities: ['request_replay'] })] });
    const { api, store } = await setup([run]);
    await store.inspectInstance(WF, run.id);
    api.resolveInstance.mockRejectedValueOnce(failure(0));
    expect(await store.recover('request_replay', 'exec-1')).toBeNull();
    const firstKey = (api.resolveInstance.mock.calls[0] as unknown[])[3];
    await store.reconcile();
    const value = await store.recoverRun(WF, run, 'request_replay', 'exec-1');
    expect(value?.status).toBe('running');
    expect(api.resolveInstance).toHaveBeenLastCalledWith(WF, run.id, { action: 'request_replay', stepExecutionId: 'exec-1', expectedVersion: run.version }, firstKey);
    expect(store.selectedInstance()?.version).toBe(7);
  });

  it('peekInstance never changes the selection and swallows errors', async () => {
    const run = runFixture('run-1');
    const { store } = await setup([run]);
    expect((await store.peekInstance(WF, run.id))?.id).toBe(run.id);
    expect(await store.peekInstance(WF, 'missing')).toBeNull();
    expect(store.selectedInstance()).toBeNull();
    expect(store.errorStatus()).toBeNull();
  });
});
