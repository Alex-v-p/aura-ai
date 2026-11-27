import { Injector } from '@angular/core';
import type { ConversationReplay } from '@aura/observatory-api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import {
  CONVERSATION_ID, EMPTY_CONVERSATION_ID, NORMAL_RUN_IDS, buildLongReplay, emptyReplay, errorReplay, normalReplay,
} from './replay.fixtures';
import { REPLAY_BASE_INTERVAL_MS } from './replay.models';
import { ObsReplayStore } from './replay.store';

type ReplayInput = { readonly path: { readonly conversation_id: string }; readonly query: { readonly limit: number; readonly cursor?: string } };
type Handler = (input: ReplayInput, signal?: AbortSignal) => ConversationReplay | Promise<ConversationReplay>;

function setup(handler: Handler, options: { readonly sync?: boolean } = {}) {
  // `sync` makes the fake gateway call the handler without an async wrapper, so a throw is synchronous.
  const execute = vi.fn((operation: string, input: ReplayInput, signal?: AbortSignal) => {
    if (operation !== 'getConversationReplay') throw new Error(`Observatory request failed (501) ${operation}`);
    return options.sync ? handler(input, signal) : Promise.resolve().then(() => handler(input, signal));
  });
  const observatory = { requireSession: vi.fn() };
  const injector = Injector.create({
    providers: [
      { provide: ObsReplayStore, useClass: ObsReplayStore, deps: [] },
      { provide: OBSERVATORY_GATEWAY, useValue: { execute } },
      { provide: ObservatoryStore, useValue: observatory },
    ],
  });
  return { store: injector.get(ObsReplayStore), execute, observatory };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('ObsReplayStore', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('loads the first page of a chat and flattens it', async () => {
    const { store, execute } = setup(() => normalReplay());
    expect(store.state()).toBe('idle');
    const loading = store.load(CONVERSATION_ID);
    expect(store.state()).toBe('loading');
    await loading;
    expect(execute).toHaveBeenCalledWith(
      'getConversationReplay',
      expect.objectContaining({ path: { conversation_id: CONVERSATION_ID }, query: { limit: 20 } }),
      expect.any(AbortSignal),
    );
    expect(store.state()).toBe('ready');
    expect(store.runs()).toHaveLength(3);
    expect(store.items()).toHaveLength(16);
    expect(store.currentIndex()).toBe(0);
    expect(store.current()?.key).toBe(`turn:${NORMAL_RUN_IDS[0]}`);
    expect(store.canLoadMore()).toBe(false);
    expect(store.hasErrors()).toBe(false);
    expect(store.positionLabel()).toBe('Step 1 of 16');
    store.dispose();
  });

  it("says 'not-found' on a 404 and 'empty' when nothing was recorded", async () => {
    const missing = setup(() => { throw new Error('Observatory request failed (404)'); });
    await missing.store.load(CONVERSATION_ID);
    expect(missing.store.state()).toBe('not-found');
    const empty = setup(() => emptyReplay());
    await empty.store.load(EMPTY_CONVERSATION_ID);
    expect(empty.store.state()).toBe('empty');
    expect(empty.store.items()).toEqual([]);
    expect(empty.store.positionLabel()).toBe('No steps');
  });

  it('keeps what it had when a reload fails, and retry() loads again', async () => {
    let fail = false;
    const { store, execute } = setup(() => { if (fail) throw new Error('Observatory request failed (503)'); return normalReplay(); });
    await store.load(CONVERSATION_ID);
    fail = true;
    await store.load(CONVERSATION_ID);
    expect(store.state()).toBe('error');
    expect(store.error()).toContain('503');
    expect(store.runs()).toHaveLength(3);
    fail = false;
    store.retry();
    await flush();
    expect(store.state()).toBe('ready');
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('hands an ended session to the sign-in handling instead of offering a retry', async () => {
    const { store, observatory } = setup(() => { throw new ObservatorySessionRequiredError(); });
    await store.load(CONVERSATION_ID);
    expect(store.state()).toBe('error');
    expect(store.error()).toBeNull();
    expect(store.sessionRequired()).toBe(true);
    expect(observatory.requireSession).toHaveBeenCalledTimes(1);
  });

  it('hands over when the session ends while loading more turns', async () => {
    const long = buildLongReplay({ turns: 45 });
    const { store, observatory } = setup((input) => {
      if (input.query.cursor) throw new ObservatorySessionRequiredError();
      return long.page(null);
    });
    await store.load(long.conversationId);
    store.play();
    await store.loadMore();
    expect(store.state()).toBe('ready');
    expect(store.error()).toBeNull();
    expect(store.sessionRequired()).toBe(true);
    expect(store.playing()).toBe(false);
    expect(observatory.requireSession).toHaveBeenCalledTimes(1);
  });

  it("treats a 400 on the first page as a bad link ('not-found')", async () => {
    const { store } = setup(() => { throw new Error('Observatory request failed (400)'); });
    await store.load(CONVERSATION_ID);
    expect(store.state()).toBe('not-found');
  });

  it("says 'not-found' without asking the API when the id is not a chat id", async () => {
    const { store, execute } = setup(() => normalReplay());
    for (const id of [CONVERSATION_ID.toUpperCase(), 'not-a-chat', '']) {
      await store.load(id);
      expect(store.state(), id).toBe('not-found');
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it('ignores a start run that is not a run id', async () => {
    const { store, execute } = setup(() => normalReplay());
    await store.load(CONVERSATION_ID, 'RUN-1');
    expect(store.state()).toBe('ready');
    expect(store.currentIndex()).toBe(0);
    expect(store.startRunMissing()).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('can load more again after the gateway throws synchronously', async () => {
    const long = buildLongReplay({ turns: 45 });
    let throwNow = true;
    const { store, execute } = setup((input) => {
      if (input.query.cursor && throwNow) throw new Error('Observatory request failed (503)');
      return long.page(input.query.cursor);
    }, { sync: true });
    await store.load(long.conversationId);
    await store.loadMore();
    expect(store.error()).toContain('503');
    expect(store.loadingMore()).toBe(false);
    throwNow = false;
    await store.loadMore();
    expect(execute).toHaveBeenCalledTimes(3);
    expect(store.runs()).toHaveLength(40);
    expect(store.error()).toBeNull();
    store.last();
    store.next();
    await flush();
    expect(execute).toHaveBeenCalledTimes(4);
    expect(store.current()).toMatchObject({ kind: 'turn', turn: 41 });
  });

  it('records whether the last move was the owner or autoplay', async () => {
    const { store } = setup(() => normalReplay());
    await store.load(CONVERSATION_ID);
    expect(store.lastMove()).toBe('manual');
    store.play();
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS);
    expect(store.lastMove()).toBe('auto');
    store.next();
    expect(store.lastMove()).toBe('manual');
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS);
    expect(store.lastMove()).toBe('auto');
    store.dispose();
  });

  it('loads more turns with the cursor and appends them', async () => {
    const long = buildLongReplay({ turns: 45 });
    const { store, execute } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId);
    expect(store.runs()).toHaveLength(20);
    expect(store.canLoadMore()).toBe(true);
    expect(store.positionLabel()).toBe('Step 1 of 80 · more to load');
    const more = store.loadMore();
    expect(store.loadingMore()).toBe(true);
    await more;
    expect(execute).toHaveBeenLastCalledWith(
      'getConversationReplay',
      expect.objectContaining({ query: { limit: 20, cursor: long.pages[0].nextCursor } }),
      expect.any(AbortSignal),
    );
    expect(store.loadingMore()).toBe(false);
    expect(store.runs().map((run) => run.turn).slice(18, 22)).toEqual([19, 20, 21, 22]);
    await store.loadMore();
    expect(store.runs()).toHaveLength(45);
    expect(store.canLoadMore()).toBe(false);
    await store.loadMore();
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('shares one request when load more is asked for twice', async () => {
    const long = buildLongReplay({ turns: 45 });
    const { store, execute } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId);
    await Promise.all([store.loadMore(), store.loadMore()]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(store.runs()).toHaveLength(40);
  });

  it('keeps the chat ready when loading more fails and retries that page', async () => {
    const long = buildLongReplay({ turns: 45 });
    let fail = true;
    const { store } = setup((input) => {
      if (input.query.cursor && fail) throw new Error('Observatory request failed (503)');
      return long.page(input.query.cursor);
    });
    await store.load(long.conversationId);
    await store.loadMore();
    expect(store.state()).toBe('ready');
    expect(store.error()).toContain('503');
    expect(store.runs()).toHaveLength(20);
    fail = false;
    store.retry();
    await flush();
    expect(store.error()).toBeNull();
    expect(store.runs()).toHaveLength(40);
  });

  it('starts on the requested run, reading pages until it is found', async () => {
    const long = buildLongReplay({ turns: 120 });
    const { store, execute } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId, long.runIds[64]);
    expect(execute).toHaveBeenCalledTimes(4);
    expect(store.current()).toMatchObject({ kind: 'turn', turn: 65, runId: long.runIds[64] });
    expect(store.seeking()).toBe(false);
    expect(store.startRunMissing()).toBe(false);
  });

  it('starts at the beginning when the requested run is not in the chat', async () => {
    const long = buildLongReplay({ turns: 45 });
    const { store, execute } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId, 'f0000000-0000-4000-8000-000000000999');
    expect(execute).toHaveBeenCalledTimes(3);
    expect(store.currentIndex()).toBe(0);
    expect(store.startRunMissing()).toBe(true);
  });

  it('steps with next, previous, first, last and goTo, staying in range', async () => {
    const { store } = setup(() => normalReplay());
    await store.load(CONVERSATION_ID);
    store.previous();
    expect(store.currentIndex()).toBe(0);
    store.next();
    store.next();
    expect(store.currentIndex()).toBe(2);
    store.previous();
    expect(store.currentIndex()).toBe(1);
    store.last();
    expect(store.currentIndex()).toBe(15);
    expect(store.atEnd()).toBe(true);
    store.next();
    expect(store.currentIndex()).toBe(15);
    store.first();
    expect(store.atStart()).toBe(true);
    store.goTo(99);
    expect(store.currentIndex()).toBe(15);
    store.goTo(-3);
    expect(store.currentIndex()).toBe(0);
  });

  it('next() at the end of the loaded turns loads the next page and moves on', async () => {
    const long = buildLongReplay({ turns: 25 });
    const { store } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId);
    store.last();
    expect(store.currentIndex()).toBe(79);
    store.next();
    await flush();
    expect(store.currentIndex()).toBe(80);
    expect(store.current()).toMatchObject({ kind: 'turn', turn: 21 });
  });

  it('plays one item per interval, faster at higher speeds, and stops at the end', async () => {
    const { store } = setup(() => normalReplay());
    await store.load(CONVERSATION_ID);
    store.play();
    expect(store.playing()).toBe(true);
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS - 1);
    expect(store.currentIndex()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(store.currentIndex()).toBe(1);
    store.setSpeed(4);
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS / 4);
    expect(store.currentIndex()).toBe(2);
    store.setSpeed(0.5);
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS);
    expect(store.currentIndex()).toBe(2);
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS);
    expect(store.currentIndex()).toBe(3);
    store.setSpeed(4);
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS * 10);
    expect(store.currentIndex()).toBe(15);
    expect(store.playing()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pauses, toggles and restarts from the beginning when played at the end', async () => {
    const { store } = setup(() => normalReplay());
    await store.load(CONVERSATION_ID);
    store.toggle();
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS);
    store.toggle();
    expect(store.playing()).toBe(false);
    await vi.advanceTimersByTimeAsync(REPLAY_BASE_INTERVAL_MS * 3);
    expect(store.currentIndex()).toBe(1);
    store.last();
    store.play();
    expect(store.currentIndex()).toBe(0);
    store.pause();
  });

  it('loads the next page while playing and keeps going', async () => {
    const long = buildLongReplay({ turns: 25 });
    const { store, execute } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId);
    store.goTo(78);
    store.setSpeed(4);
    store.play();
    await vi.advanceTimersByTimeAsync(300);
    expect(store.currentIndex()).toBe(79);
    await vi.advanceTimersByTimeAsync(300);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(store.currentIndex()).toBe(80);
    expect(store.playing()).toBe(true);
    await vi.advanceTimersByTimeAsync(300 * 30);
    expect(store.currentIndex()).toBe(99);
    expect(store.playing()).toBe(false);
  });

  it('jumps to the first error, loading pages until it finds it', async () => {
    const long = buildLongReplay({ turns: 120, errorTurn: 75 });
    const { store, execute } = setup((input) => long.page(input.query.cursor));
    await store.load(long.conversationId);
    expect(store.hasErrors()).toBe(true);
    store.play();
    const found = await store.jumpToFirstError();
    expect(found).toBe(true);
    expect(store.playing()).toBe(false);
    expect(execute).toHaveBeenCalledTimes(4);
    expect(store.current()).toMatchObject({ kind: 'step', isError: true, turn: 75, category: 'model_call' });
  });

  it('jumps within the loaded turns and does nothing when there are no errors', async () => {
    const withError = setup(() => errorReplay());
    await withError.store.load(CONVERSATION_ID);
    expect(await withError.store.jumpToFirstError()).toBe(true);
    expect(withError.store.current()).toMatchObject({ kind: 'step', isError: true, turn: 2 });
    const clean = setup(() => normalReplay());
    await clean.store.load(CONVERSATION_ID);
    expect(await clean.store.jumpToFirstError()).toBe(false);
    expect(clean.store.currentIndex()).toBe(0);
    expect(clean.execute).toHaveBeenCalledTimes(1);
  });

  it('ignores a slower response from an earlier load', async () => {
    const first = deferred<ConversationReplay>();
    const signals: AbortSignal[] = [];
    let call = 0;
    const { store } = setup((_input, signal) => {
      if (signal) signals.push(signal);
      call += 1;
      return call === 1 ? first.promise : errorReplay();
    });
    const stale = store.load('a0000000-0000-4000-8000-000000000001');
    await store.load(CONVERSATION_ID);
    expect(signals[0].aborted).toBe(true);
    first.resolve(normalReplay({ conversationId: 'a0000000-0000-4000-8000-000000000001' }));
    await stale;
    expect(store.state()).toBe('ready');
    expect(store.hasErrors()).toBe(true);
    expect(store.replay()?.conversationId).not.toBe('a0000000-0000-4000-8000-000000000001');
  });

  it('dispose() aborts requests, stops play and drops late responses', async () => {
    const long = buildLongReplay({ turns: 45 });
    const page = deferred<ConversationReplay>();
    const { store, execute } = setup((input) => (input.query.cursor ? page.promise : long.page(null)));
    await store.load(long.conversationId);
    store.play();
    const more = store.loadMore();
    store.dispose();
    expect((execute.mock.calls[1][2] as AbortSignal).aborted).toBe(true);
    expect(store.playing()).toBe(false);
    expect(store.loadingMore()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    page.resolve(long.pages[1]);
    await more;
    expect(store.runs()).toHaveLength(20);
  });
});
