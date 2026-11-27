import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_API } from './memory-models';
import {
  forgetDialogWords, MemorySavedBulkService, partitionSavedForBulk, runSavedBulk, savedNeedsAttention, savedOutcomeBody, savedOutcomeTitle, savedProgressText,
} from './memory-saved-bulk';
import { fakeMemory, fakeSavedBulkApi } from './memory-saved-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const items = () => [
  fakeMemory('a', 'Prefers trains over short flights', { version: 3 }),
  fakeMemory('b', 'Rental contract ends in August', { scope: { type: 'agent', agentProfileId: 'home' } }),
  fakeMemory('c', 'Waters the plants on Sundays', { version: 7 }),
];

describe('runSavedBulk', () => {
  it('pins every memory one after another with its own version and scope', async () => {
    const api = fakeSavedBulkApi(items());
    const progress: Array<[number, number]> = [];
    const outcome = await runSavedBulk(api, items(), 'pin', { onProgress: (done, total) => progress.push([done, total]) });
    expect(api.calls.map((call) => [call.op, call.id, call.version, call.value])).toEqual([['pin', 'a', 3, true], ['pin', 'b', 1, true], ['pin', 'c', 7, true]]);
    expect(api.calls[1].scope).toEqual({ type: 'agent', agentProfileId: 'home' });
    expect(outcome.succeeded).toEqual(['a', 'b', 'c']);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    expect(savedNeedsAttention(outcome)).toBe(false);
    expect(savedOutcomeTitle(outcome)).toBe('Pinned 3 memories.');
    expect(outcome.changed.map((detail) => [detail.id, detail.pinned, detail.version])).toEqual([['a', true, 4], ['b', true, 2], ['c', true, 8]]);
  });

  it('turns off with the disabled status and forgets with the purge phrase', async () => {
    const api = fakeSavedBulkApi(items());
    const off = await runSavedBulk(api, items().slice(0, 1), 'disable');
    expect(api.calls[0]).toMatchObject({ op: 'status', id: 'a', version: 3, value: 'disabled' });
    expect(savedOutcomeTitle(off)).toBe("Turned off 1 memory. Assistants won't use it.");
    expect(savedOutcomeBody(off)).toBeNull();
    const gone = await runSavedBulk(api, items().slice(1), 'forget');
    expect(api.calls.slice(1).map((call) => [call.op, call.id, call.value])).toEqual([['purge', 'b', 'PURGE MEMORY'], ['purge', 'c', 'PURGE MEMORY']]);
    expect(savedOutcomeTitle(gone)).toBe('Forgot 2 memories.');
  });

  it('keeps going after a failure and lists what could not be changed', async () => {
    const api = fakeSavedBulkApi(items());
    api.failures.set('b', 409);
    const outcome = await runSavedBulk(api, items(), 'disable');
    expect(outcome.succeeded).toEqual(['a', 'c']);
    expect(outcome.failed).toEqual([expect.objectContaining({ id: 'b', text: '"Rental contract ends in August"', message: 'It changed somewhere else' })]);
    expect(savedOutcomeTitle(outcome)).toBe('Turned off 2 of 3');
    expect(savedOutcomeBody(outcome)).toBe("1 memory couldn't be turned off and is still selected. Nothing else changed.");
  });

  it('lists a refused memory (403) and goes on with the rest', async () => {
    const api = fakeSavedBulkApi(items());
    api.failures.set('a', 403);
    const outcome = await runSavedBulk(api, items(), 'pin');
    expect(api.calls.map((call) => call.id)).toEqual(['a', 'b', 'c']);
    expect(outcome.succeeded).toEqual(['b', 'c']);
    expect(outcome.failed).toEqual([expect.objectContaining({ id: 'a', message: "You can't change this one" })]);
    expect(outcome.authStatus).toBeNull();
    expect(outcome.stopped).toBe(false);
    expect(savedOutcomeTitle(outcome)).toBe('Pinned 2 of 3');
    expect(savedOutcomeBody(outcome)).toBe("1 memory couldn't be pinned and is still selected. Nothing else changed.");
  });

  it('stops on a session failure without trying the rest', async () => {
    const api = fakeSavedBulkApi(items());
    api.failures.set('a', 401);
    const outcome = await runSavedBulk(api, items(), 'forget');
    expect(api.calls).toHaveLength(1);
    expect(outcome.authStatus).toBe(401);
    expect(outcome.stopped).toBe(true);
    expect(outcome.failed[0].message).toBe('Your session ended');
    expect(savedOutcomeTitle(outcome)).toBe('Forgot 0 of 3');
  });

  it('counts only the memories it could change and names the skips apart', async () => {
    const already = fakeMemory('p', 'Pinned one', { pinned: true });
    const api = fakeSavedBulkApi([...items(), already]);
    const clean = await runSavedBulk(api, [...items(), already], 'pin');
    expect(savedOutcomeTitle(clean)).toBe('Pinned 3 memories.');
    expect(savedOutcomeBody(clean)).toBe('1 was already pinned.');
    const again = fakeSavedBulkApi([...items(), already]);
    again.failures.set('b', 409);
    const partial = await runSavedBulk(again, [...items(), already], 'pin');
    expect(savedOutcomeTitle(partial)).toBe('Pinned 2 of 3');
    expect(savedOutcomeBody(partial)).toBe("1 memory couldn't be pinned and is still selected. Nothing else changed. 1 was already pinned.");
    const none = await runSavedBulk(fakeSavedBulkApi([already]), [already], 'pin');
    expect(savedOutcomeTitle(none)).toBe('Nothing was pinned.');
    const stopped = { action: 'pin', selected: 5, attempted: 1, succeeded: ['a'], changed: [], failed: [], skipped: [{ id: 'p', text: '"Pinned one"', why: 'Already pinned' }], stopped: true, authStatus: null } as const;
    expect(savedOutcomeBody(stopped)).toBe("Pinned 1 of 4. The other 3 weren't changed and are still selected. 1 was already pinned.");
  });

  it('skips memories the action would not change and says why', () => {
    const pinned = fakeMemory('p', 'Pinned one', { pinned: true });
    const off = fakeMemory('o', 'Off one', { status: 'disabled' });
    const archived = fakeMemory('r', 'Old one', { status: 'archived' });
    expect(partitionSavedForBulk([pinned, off], 'pin').skipped).toEqual([{ id: 'p', text: '"Pinned one"', why: 'Already pinned' }]);
    expect(partitionSavedForBulk([pinned, off], 'unpin').skipped).toEqual([{ id: 'o', text: '"Off one"', why: 'Not pinned' }]);
    const disable = partitionSavedForBulk([pinned, off, archived], 'disable');
    expect(disable.actionable.map((item) => item.id)).toEqual(['p']);
    expect(disable.skipped.map((item) => item.why)).toEqual(['Already off', "Archived, so Aura doesn't use it already"]);
    expect(partitionSavedForBulk([pinned, off, archived], 'forget').skipped).toEqual([]);
  });

  it('words progress, stops and the forget dialog', () => {
    expect(savedProgressText({ action: 'pin', done: 1, total: 5 })).toBe('Pinning 2 of 5…');
    expect(savedProgressText({ action: 'disable', done: 3, total: 3 })).toBe('Turning off 3 of 3…');
    expect(savedProgressText({ action: 'forget', done: 0, total: 1 })).toBe('Forgetting 1 of 1…');
    const stopped = { action: 'pin', selected: 5, attempted: 2, succeeded: ['a', 'b'], changed: [], failed: [], skipped: [], stopped: true, authStatus: null } as const;
    expect(savedOutcomeTitle(stopped)).toBe('Stopped');
    expect(savedOutcomeBody(stopped)).toBe("Pinned 2 of 5. The other 3 weren't changed and are still selected.");
    expect(forgetDialogWords(3)).toEqual(expect.objectContaining({ title: 'Forget 3 memories?', confirm: 'Forget 3 memories' }));
    expect(forgetDialogWords(3).body).toContain("You can't undo this.");
    expect(forgetDialogWords(1)).toEqual(expect.objectContaining({ title: 'Forget 1 memory?', confirm: 'Forget 1 memory' }));
    expect(forgetDialogWords(1).body).toContain('turn it off instead');
  });
});

describe('MemorySavedBulkService', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(api = fakeSavedBulkApi(items())) {
    TestBed.configureTestingModule({ providers: [MemorySavedBulkService, { provide: MEMORY_API, useValue: api }] });
    return { api, service: TestBed.inject(MemorySavedBulkService) };
  }

  it('leaves only the failed memories selected and retries them with fresh versions', async () => {
    const { api, service } = setup();
    api.failures.set('c', 503);
    service.setMany(['a', 'b', 'c'], true);
    const outcome = await service.run(items(), 'pin');
    expect(outcome?.succeeded).toEqual(['a', 'b']);
    expect([...service.selection()]).toEqual(['c']);
    expect(service.outcome()?.failed[0].message).toBe('Memory is busy right now');
    expect(service.running()).toBe(false);
    api.memories = api.memories.map((item) => (item.id === 'c' ? { ...item, version: 9 } : item));
    expect((await service.failedForRetry()).map((item) => [item.id, item.version])).toEqual([['c', 9]]);
    service.clear();
    expect(service.selection().size).toBe(0);
    expect(service.outcome()).toBeNull();
  });

  it('clears the selection after a clean run and keeps the summary', async () => {
    const { service } = setup();
    service.setMany(['a', 'b'], true);
    const outcome = await service.run(items().slice(0, 2), 'disable');
    expect(service.selection().size).toBe(0);
    expect(service.outcome()).toBe(outcome);
    expect(outcome && savedOutcomeTitle(outcome)).toBe("Turned off 2 memories. Assistants won't use them.");
  });

  it('can stop between memories', async () => {
    const { api, service } = setup();
    const original = api.updatePin;
    api.updatePin = (id, pinned, version, scope) => { service.stop(); expect(service.stopping()).toBe(true); return original(id, pinned, version, scope); };
    service.setMany(['a', 'b', 'c'], true);
    const outcome = await service.run(items(), 'pin');
    expect(outcome?.succeeded).toEqual(['a']);
    expect(outcome?.stopped).toBe(true);
    expect([...service.selection()]).toEqual(['b', 'c']);
    expect(service.stopping()).toBe(false);
  });

  it('drops the result of a run that a session reset interrupted', async () => {
    const { api, service } = setup();
    const original = api.updatePin;
    api.updatePin = (id, pinned, version, scope) => { if (id === 'a') service.reset(); return original(id, pinned, version, scope); };
    service.setMany(['a', 'b'], true);
    expect(await service.run(items().slice(0, 2), 'pin')).toBeNull();
    expect(service.outcome()).toBeNull();
    expect(service.selection().size).toBe(0);
    expect(service.running()).toBe(false);
  });

  it('adds and removes the ids shown without touching the others', () => {
    const { service } = setup();
    service.toggle('x', true);
    service.setMany(['a', 'b'], true);
    service.setMany(['a'], false);
    expect([...service.selection()].sort()).toEqual(['b', 'x']);
  });
});
