import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { EXPERIMENT_VARIANT_MAX, EXPERIMENT_VARIANT_MIN, PROMOTION_CONFIRMATION, hasValidExperimentVariants } from './experiment-contract-guards';
import { baseline, CANDIDATE_ID, fakeExperimentGateway, page, regression, REGRESSION_ID, workspaceData } from './experiment-fixtures.spec-utils';
import { experimentWorkspaceStateFor, type ExperimentStateData } from './experiment-state.utils';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';

describe('experiment workspace contract guards', () => {
  it('requires 2–16 unique bounded variant IDs', () => {
    expect(EXPERIMENT_VARIANT_MIN).toBe(2);
    expect(EXPERIMENT_VARIANT_MAX).toBe(16);
    expect(hasValidExperimentVariants([{ variantId: 'control' }])).toBe(false);
    expect(hasValidExperimentVariants([{ variantId: 'control' }, { variantId: 'candidate' }])).toBe(true);
    expect(hasValidExperimentVariants([{ variantId: 'control' }, { variantId: 'control' }])).toBe(false);
    expect(hasValidExperimentVariants(Array.from({ length: 17 }, (_, index) => ({ variantId: `variant-${index}` })))).toBe(false);
  });

  it('keeps the irreversible confirmation exact and closed', () => {
    expect(PROMOTION_CONFIRMATION).toBe('PROMOTE_IMMUTABLE_BASELINE');
    expect(PROMOTION_CONFIRMATION).not.toBe('PROMOTE BASELINE');
  });

  it('reports a partial source failure even when fulfilled sources are valid empty pages', () => {
    const empty = { items: [], nextCursor: null };
    const data = { experiments: empty, baselines: empty, regressions: empty, history: empty } as unknown as ExperimentStateData;
    expect(experimentWorkspaceStateFor(data, true, 7)).toBe('partial');
    expect(experimentWorkspaceStateFor(data, true, 0)).toBe('unavailable');
    expect(experimentWorkspaceStateFor(data, false, 8)).toBe('empty');
  });
});

describe('ExperimentWorkspaceStore loading, paging and promotion', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function storeWith(fake: ReturnType<typeof fakeExperimentGateway>): ExperimentWorkspaceStore {
    TestBed.configureTestingModule({ providers: [{ provide: OBSERVATORY_GATEWAY, useValue: fake.gateway }, ExperimentWorkspaceStore] });
    return TestBed.inject(ExperimentWorkspaceStore);
  }

  const cursorOf = (input: unknown): string | undefined => (input as { query: { cursor?: string } }).query.cursor;
  const headersOf = (input: unknown): Record<string, string> => (input as { headers: Record<string, string> }).headers;

  it('loads every source and reports ready', async () => {
    const store = storeWith(fakeExperimentGateway());
    await store.load();
    expect(store.state()).toBe('ready');
    expect(store.data().experiments?.items).toHaveLength(1);
    expect(store.failedSources()).toEqual([]);
  });

  it('names the sources that failed for the single partial banner', async () => {
    const fail = (): never => { throw new Error('down'); };
    const store = storeWith(fakeExperimentGateway(workspaceData(), { listEvaluationHistory: fail, listRegressions: fail }));
    await store.load();
    expect(store.state()).toBe('partial');
    expect(store.failedSources()).toEqual(['regressions', 'history']);
  });

  it('appends the next page with its cursor and stops when there is none', async () => {
    const data = { ...workspaceData(), regressions: page([regression()], 'cursor-2') };
    const second = regression({ regressionId: '5e210000-0000-4000-8000-00000000b000' });
    const fake = fakeExperimentGateway(data, { listRegressions: (input) => (cursorOf(input) === 'cursor-2' ? page([second]) : data.regressions) });
    const store = storeWith(fake);
    await store.load();
    expect(await store.loadMore('regressions')).toBe(true);
    expect(store.data().regressions?.items).toHaveLength(2);
    expect(store.data().regressions?.nextCursor).toBeNull();
    expect(await store.loadMore('regressions')).toBe(false);
    expect(fake.calls.filter((call) => call.operation === 'listRegressions' && cursorOf(call.input) === 'cursor-2')).toHaveLength(1);
  });

  it('pages until a regression is found', async () => {
    const data = { ...workspaceData(), regressions: page([], 'cursor-2') };
    const store = storeWith(fakeExperimentGateway(data, { listRegressions: (input) => (cursorOf(input) ? page([regression()]) : data.regressions) }));
    await store.load();
    expect((await store.ensureRegression(REGRESSION_ID))?.regressionId).toBe(REGRESSION_ID);
    expect(await store.ensureRegression('missing')).toBeNull();
  });

  it('promotes only with the exact API confirmation and sends it as the header', async () => {
    const fake = fakeExperimentGateway(workspaceData(), { promoteBaseline: () => baseline('promoted', { baselineId: CANDIDATE_ID }) });
    const store = storeWith(fake);
    await store.load();
    await store.promoteBaseline(baseline('candidate'), 'make baseline');
    expect(fake.calls.some((call) => call.operation === 'promoteBaseline')).toBe(false);
    await store.promoteBaseline(baseline('candidate'), PROMOTION_CONFIRMATION);
    const call = fake.calls.find((item) => item.operation === 'promoteBaseline');
    expect(headersOf(call?.input)['X-Observatory-Confirmation']).toBe(PROMOTION_CONFIRMATION);
  });

  it('reuses the idempotency key when a promotion with an unknown outcome is retried', async () => {
    let attempts = 0;
    const fake = fakeExperimentGateway(workspaceData(), {
      promoteBaseline: () => {
        attempts += 1;
        if (attempts === 1) throw new Error('connection dropped');
        return baseline('promoted', { baselineId: CANDIDATE_ID });
      },
    });
    const store = storeWith(fake);
    await store.load();
    await store.promoteBaseline(baseline('candidate'), PROMOTION_CONFIRMATION);
    expect(store.error()).not.toBeNull();
    await store.promoteBaseline(baseline('candidate'), PROMOTION_CONFIRMATION);
    const keys = fake.calls.filter((call) => call.operation === 'promoteBaseline').map((call) => headersOf(call.input)['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(store.error()).toBeNull();
  });
});
