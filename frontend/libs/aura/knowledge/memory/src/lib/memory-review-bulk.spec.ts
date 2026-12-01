import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_API } from './memory-models';
import { MemoryReviewBulkService, outcomeTitle, outcomeToast, partitionForBulk, progressText, runBulkDecision } from './memory-review-bulk';
import { fakeCandidate, fakeReviewApi } from './memory-review-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const items = () => [fakeCandidate('a', 'First', { version: 3 }), fakeCandidate('b', 'Second'), fakeCandidate('c', 'Third', { version: 7 })];

describe('runBulkDecision', () => {
  it('keeps every item one after another with its own expected version', async () => {
    const api = fakeReviewApi(items());
    const progress: Array<[number, number]> = [];
    const outcome = await runBulkDecision(api, items(), 'keep', { onProgress: (done, total) => progress.push([done, total]) });
    expect(api.calls.map((call) => [call.op, call.id, call.version])).toEqual([['approve', 'a', 3], ['approve', 'b', 1], ['approve', 'c', 7]]);
    expect(outcome.succeeded).toEqual(['a', 'b', 'c']);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    expect(outcomeToast(outcome)).toBe('Kept 3 memories.');
  });

  it('sends "Not worth keeping" by default when not keeping', async () => {
    const api = fakeReviewApi(items());
    const outcome = await runBulkDecision(api, items().slice(0, 2), 'reject');
    expect(api.calls.map((call) => call.reason)).toEqual(['Not worth keeping', 'Not worth keeping']);
    expect(outcomeToast(outcome)).toBe('2 not kept.');
  });

  it('keeps going after a failure and reports n of m', async () => {
    const api = fakeReviewApi(items());
    api.failures.set('b', 409);
    const outcome = await runBulkDecision(api, items(), 'keep');
    expect(outcome.succeeded).toEqual(['a', 'c']);
    expect(outcome.failed).toEqual([expect.objectContaining({ id: 'b', text: 'Second', message: 'It changed somewhere else' })]);
    expect(outcome.failed[0].item.version).toBe(1);
    expect(outcomeTitle(outcome)).toBe('2 of 3 kept');
    expect(outcomeToast(outcome)).toBe('2 of 3 kept.');
  });

  it('stops on a session failure', async () => {
    const api = fakeReviewApi(items());
    api.failures.set('a', 401);
    const outcome = await runBulkDecision(api, items(), 'keep');
    expect(api.calls).toHaveLength(1);
    expect(outcome.authStatus).toBe(401);
    expect(outcome.stopped).toBe(true);
  });

  it('skips incomplete suggestions for Keep and says why', () => {
    const { actionable, skipped } = partitionForBulk([fakeCandidate('a', 'Ok'), fakeCandidate('b', null)], 'keep');
    expect(actionable.map((item) => item.id)).toEqual(['a']);
    expect(skipped).toEqual([{ id: 'b', text: 'Suggestion text is missing', why: "Incomplete, so it can't be kept", decided: false }]);
    expect(partitionForBulk([fakeCandidate('b', null)], 'reject').actionable).toHaveLength(1);
  });

  it('words progress for screen readers', () => {
    expect(progressText({ decision: 'keep', done: 4, total: 6 })).toBe('Keeping 6 suggestions… 4 done');
    expect(progressText({ decision: 'reject', done: 0, total: 1 })).toBe('Removing 1 suggestion… 0 done');
  });
});

describe('MemoryReviewBulkService', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('leaves only the failed items selected so Try again retries them', async () => {
    const api = fakeReviewApi(items());
    api.failures.set('c', 503);
    TestBed.configureTestingModule({ providers: [MemoryReviewBulkService, { provide: MEMORY_API, useValue: api }] });
    const service = TestBed.inject(MemoryReviewBulkService);
    service.selectAll(['a', 'b', 'c']);
    const outcome = await service.run(items(), 'keep');
    expect(outcome?.succeeded).toEqual(['a', 'b']);
    expect([...service.selection()]).toEqual(['c']);
    expect(service.outcome()?.failed[0].message).toBe('Memory is busy right now');
    expect(service.running()).toBe(false);
    api.candidates = api.candidates.map((item) => item.id === 'c' ? { ...item, version: 9 } : item);
    expect((await service.failedForRetry()).map((item) => [item.id, item.version])).toEqual([['c', 9]]);
    service.clear();
    expect(service.selection().size).toBe(0);
    expect(service.outcome()).toBeNull();
  });

  it('drops the result of a run that a session reset interrupted', async () => {
    const api = fakeReviewApi(items());
    TestBed.configureTestingModule({ providers: [MemoryReviewBulkService, { provide: MEMORY_API, useValue: api }] });
    const service = TestBed.inject(MemoryReviewBulkService);
    api.failures.set('b', 503);
    const originalApprove = api.approveCandidate;
    api.approveCandidate = (id, version, edit) => { if (id === 'a') service.reset(); return originalApprove(id, version, edit); };
    service.selectAll(['a', 'b']);
    service.reset();
    service.selectAll(['a', 'b']);
    expect(await service.run(items().slice(0, 2), 'keep')).toBeNull();
    expect(service.outcome()).toBeNull();
    expect(service.selection().size).toBe(0);
    expect(service.running()).toBe(false);
  });

  it('can stop between items', async () => {
    const api = fakeReviewApi(items());
    TestBed.configureTestingModule({ providers: [MemoryReviewBulkService, { provide: MEMORY_API, useValue: api }] });
    const service = TestBed.inject(MemoryReviewBulkService);
    const originalApprove = api.approveCandidate;
    api.approveCandidate = (id, version, edit) => { service.stop(); return originalApprove(id, version, edit); };
    const outcome = await service.run(items(), 'keep');
    expect(outcome?.succeeded).toEqual(['a']);
    expect(outcome?.stopped).toBe(true);
    expect(outcome && outcomeTitle(outcome)).toBe('Stopped: 1 of 3 kept');
    expect([...service.selection()]).toEqual([]);
  });
});
