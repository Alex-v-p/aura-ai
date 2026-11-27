import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { DurableTaskDetail, TaskCommandReceipt, TaskStreamEvent } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TaskListRequestGate } from './tasks-models';
import { TASKS_API, type TasksApi } from './tasks-models';
import { TasksStore } from './tasks-store';
import { TasksApiError } from './tasks-api';
import type { DurableTaskSummary, TaskNormalizedStatus } from '@aura/aura-api-client';

function task(version: number): DurableTaskDetail { return { id: 'task-1', sourceKind: 'research', sourceId: 'research-1', sourceVersion: version, status: 'running', sourceStatus: 'running', sourceOutcome: null, stage: 'searching', progress: .5, capabilities: { canCancel: true, canRetry: true, hasSourceDetail: true }, routeKey: 'research_detail', createdAt: '2026-10-30T00:00:00Z', updatedAt: '2026-10-30T00:00:00Z', displayLabel: 'Research', failureClass: null, recoveryAction: null, artifactRefs: [] }; }

function row(id: string, status: TaskNormalizedStatus, updatedAt = '2026-11-26T10:00:00Z'): DurableTaskSummary { return { id, sourceKind: 'research', sourceId: 'research-1', sourceVersion: 1, status, sourceStatus: status, sourceOutcome: null, stage: null, progress: null, capabilities: { canCancel: true, canRetry: false, hasSourceDetail: true }, routeKey: 'research_detail', createdAt: updatedAt, updatedAt }; }

function apiHarness(gets: ReadonlyArray<DurableTaskDetail>, receipt: TaskCommandReceipt) {
  let eventHandler: ((event: TaskStreamEvent) => void) | undefined;
  let getIndex = 0;
  const api: TasksApi = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), get: vi.fn(async () => gets[Math.min(getIndex++, gets.length - 1)]), cancel: vi.fn(async () => receipt), retry: vi.fn(async () => receipt), subscribe: vi.fn((_id, _lastEventId, onEvent) => { eventHandler = onEvent; return () => undefined; }) };
  TestBed.configureTestingModule({ providers: [{ provide: TASKS_API, useValue: api }, TasksStore] });
  return { store: TestBed.inject(TasksStore), api, emit: (event: TaskStreamEvent) => eventHandler?.(event) };
}

describe('Task Center list initialization', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('coalesces duplicate same-generation list initialization and preserves the first request', async () => {
    let resolve: ((value: string) => void) | undefined;
    let calls = 0;
    const gate = new TaskListRequestGate<string>();
    const start = () => { calls += 1; return new Promise<string>((done) => { resolve = done; }); };
    const first = gate.run(start);
    const second = gate.run(start);
    expect(calls).toBe(1);
    expect(second).toBe(first);
    resolve?.('first list response');
    await expect(first).resolves.toBe('first list response');
    expect(gate.peek()).toBeNull();
  });

  it('keeps rejected command truth at the same authoritative version', async () => {
    const harness = apiHarness([task(1)], { taskId: 'task-1', command: 'cancel', state: 'rejected', sourceVersion: 1 });
    await harness.store.loadDetail('task-1');
    await harness.store.cancel();
    expect(harness.store.commandState()).toBe('rejected');
    expect(harness.store.saving()).toBe(false);
  });

  it('settles an accepted command only after matching REST version advancement', async () => {
    const harness = apiHarness([task(1), task(1), task(2)], { taskId: 'task-1', command: 'cancel', state: 'accepted', sourceVersion: 1 });
    await harness.store.loadDetail('task-1');
    await harness.store.cancel();
    expect(harness.store.commandState()).toBe('accepted');
    harness.emit({ eventId: 'event-2', taskId: 'task-1', sourceKind: 'research', sourceId: 'research-1', sourceVersion: 2, occurredAt: new Date().toISOString() });
    await vi.waitFor(() => expect(harness.store.commandState()).toBe('idle'));
    expect(harness.store.saving()).toBe(false);
    const firstKey = vi.mocked(harness.api.cancel).mock.calls[0]?.[2];
    await harness.store.cancel();
    const secondKey = vi.mocked(harness.api.cancel).mock.calls[1]?.[2];
    expect(firstKey).toMatch(/^[0-9a-f]{32}$/);
    expect(secondKey).toMatch(/^[0-9a-f]{32}$/);
    expect(secondKey).not.toBe(firstKey);
  });

  it('fences a late detail response after session reset', async () => {
    let resolve: ((value: DurableTaskDetail) => void) | undefined;
    const harness = apiHarness([task(1)], { taskId: 'task-1', command: 'cancel', state: 'accepted', sourceVersion: 1 });
    vi.mocked(harness.api.get).mockImplementationOnce(() => new Promise<DurableTaskDetail>(done => { resolve = done; }));
    const pending = harness.store.loadDetail('task-1');
    harness.store.resetSessionState();
    resolve?.(task(1));
    await pending;
    expect(harness.store.selected()).toBeNull();
    expect(harness.store.loading()).toBe(false);
    expect(harness.store.saving()).toBe(false);
  });
  it('asks once per status for a chip and merges the pages newest first', async () => {
    const harness = apiHarness([task(1)], { taskId: 'task-1', command: 'retry', state: 'accepted', sourceVersion: 2 });
    vi.mocked(harness.api.list).mockImplementation(async (query) => ({ items: query?.status === 'queued' ? [row('a', 'queued', '2026-11-26T10:00:00Z')] : query?.status === 'running' ? [row('b', 'running', '2026-11-26T11:00:00Z')] : [], nextCursor: query?.status === 'running' ? 'next-running' : null }));
    harness.store.statusGroup.set('running');
    await harness.store.loadTasks();
    expect(vi.mocked(harness.api.list).mock.calls.map(([query]) => query?.status)).toEqual(['queued', 'running', 'waiting', 'unknown']);
    expect(harness.store.items().map((item) => item.id)).toEqual(['b', 'a']);
    expect(harness.store.hasMoreTasks()).toBe(true);
    expect(harness.store.groupCounts().running).toBeNull();
    vi.mocked(harness.api.list).mockClear();
    vi.mocked(harness.api.list).mockResolvedValue({ items: [row('c', 'running', '2026-11-26T09:00:00Z')], nextCursor: null });
    await harness.store.loadMoreTasks();
    expect(vi.mocked(harness.api.list).mock.calls).toHaveLength(1);
    expect(vi.mocked(harness.api.list).mock.calls[0]?.[0]).toMatchObject({ status: 'running', cursor: 'next-running' });
    expect(harness.store.items().map((item) => item.id)).toEqual(['b', 'a', 'c']);
    expect(harness.store.hasMoreTasks()).toBe(false);
    expect(harness.store.groupCounts().running).toBe(3);
  });

  it('counts Running and Failed only from a complete, unfiltered list', async () => {
    const harness = apiHarness([task(1)], { taskId: 'task-1', command: 'retry', state: 'accepted', sourceVersion: 2 });
    vi.mocked(harness.api.list).mockResolvedValue({ items: [row('a', 'running'), row('b', 'failed'), row('c', 'completed')], nextCursor: null });
    await harness.store.loadTasks();
    expect(harness.store.groupCounts()).toEqual({ running: 1, failed: 1 });
    expect(harness.store.loadedListKey()).toBe(harness.store.listKey());
  });

  it('turns a retried row back to Running at once; a stored receipt retires the key, a transport failure keeps it', async () => {
    const harness = apiHarness([task(1)], { taskId: 'f', command: 'retry', state: 'unknown', sourceVersion: 1 });
    const failed = { ...row('f', 'failed'), capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true } };
    vi.mocked(harness.api.list).mockResolvedValue({ items: [failed], nextCursor: null });
    await harness.store.loadTasks();
    // The service stores unknown receipts under the key, so the next attempt needs a new key.
    await expect(harness.store.runTaskCommand('retry', failed)).resolves.toBe('unknown');
    // No receipt at all: the same key must be replayed.
    vi.mocked(harness.api.retry).mockRejectedValueOnce(new TypeError('network down'));
    await expect(harness.store.runTaskCommand('retry', failed)).resolves.toBe('unknown');
    vi.mocked(harness.api.retry).mockResolvedValueOnce({ taskId: 'f', command: 'retry', state: 'accepted', sourceVersion: 2 });
    vi.mocked(harness.api.list).mockImplementation(() => new Promise(() => undefined));
    await expect(harness.store.runTaskCommand('retry', failed)).resolves.toBe('accepted');
    const keys = vi.mocked(harness.api.retry).mock.calls.map((call) => call[2]);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
    expect(harness.store.items()[0]?.status).toBe('running');
  });

  it('lets Try again run after an unknown receipt and a reload, with a new key', async () => {
    const failed: DurableTaskDetail = { ...task(1), status: 'failed', capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true } };
    const harness = apiHarness([failed], { taskId: 'task-1', command: 'retry', state: 'unknown', sourceVersion: 1 });
    await harness.store.loadDetail('task-1');
    await harness.store.retry();
    expect(harness.store.commandState()).toBe('unknown');
    await harness.store.retry();
    expect(harness.api.retry).toHaveBeenCalledTimes(1);
    await harness.store.loadDetail('task-1');
    expect(harness.store.commandState()).toBe('idle');
    await harness.store.retry();
    const keys = vi.mocked(harness.api.retry).mock.calls.map((call) => call[2]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('replays the key after a transport failure until a reload shows the task moved on', async () => {
    const failed = (version: number): DurableTaskDetail => ({ ...task(version), status: 'failed', capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true } });
    const harness = apiHarness([failed(1)], { taskId: 'task-1', command: 'retry', state: 'accepted', sourceVersion: 2 });
    await harness.store.loadDetail('task-1');
    vi.mocked(harness.api.retry).mockRejectedValueOnce(new TypeError('network down'));
    await harness.store.retry();
    expect(harness.store.commandState()).toBe('unknown');
    await harness.store.loadDetail('task-1');
    vi.mocked(harness.api.retry).mockRejectedValueOnce(new TypeError('network down'));
    await harness.store.retry();
    vi.mocked(harness.api.get).mockResolvedValue(failed(3));
    await harness.store.loadDetail('task-1');
    await harness.store.retry();
    const keys = vi.mocked(harness.api.retry).mock.calls.map((call) => call[2]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('keeps the newer opened task when an older list response lands after it', async () => {
    const harness = apiHarness([task(5)], { taskId: 'task-1', command: 'cancel', state: 'accepted', sourceVersion: 5 });
    let resolve: ((value: { items: DurableTaskSummary[]; nextCursor: null }) => void) | undefined;
    vi.mocked(harness.api.list).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const list = harness.store.loadTasks();
    await harness.store.loadDetail('task-1');
    resolve?.({ items: [{ ...row('task-1', 'queued'), sourceVersion: 3 }], nextCursor: null });
    await list;
    expect(harness.store.items()[0]).toMatchObject({ id: 'task-1', sourceVersion: 5, status: 'running' });
  });

  it('signs out on a 401 list and treats a missing task as not found', async () => {
    const harness = apiHarness([task(1)], { taskId: 'task-1', command: 'cancel', state: 'accepted', sourceVersion: 1 });
    vi.mocked(harness.api.list).mockRejectedValueOnce(new TasksApiError(401, 'Signed out'));
    await harness.store.loadTasks();
    expect(harness.store.signedOut()).toBe(true);
    expect(harness.store.listError()).toBeNull();
    vi.mocked(harness.api.get).mockRejectedValueOnce(new TasksApiError(404, 'Gone'));
    await harness.store.loadDetail('missing');
    expect(harness.store.detailMissing()).toBe(true);
    expect(harness.store.detailError()).toBeNull();
  });

  it('keeps the list request alive while a task opens next to it', async () => {
    const harness = apiHarness([task(1)], { taskId: 'task-1', command: 'cancel', state: 'accepted', sourceVersion: 1 });
    let resolve: ((value: { items: DurableTaskSummary[]; nextCursor: null }) => void) | undefined;
    vi.mocked(harness.api.list).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const list = harness.store.loadTasks();
    await harness.store.loadDetail('task-1');
    resolve?.({ items: [row('task-1', 'running')], nextCursor: null });
    await list;
    expect(harness.store.items()).toHaveLength(1);
    expect(harness.store.listLoading()).toBe(false);
    expect(harness.store.taskLabels().get('task-1')).toBe('Research');
  });
});
