import { Injectable, type OnDestroy, computed, inject, signal } from '@angular/core';
import type { ConversationReplay, ConversationReplayRun } from '@aura/observatory-api-client';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError, blankInput, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { isNotFoundMessage } from '../run/run-context';
import {
  REPLAY_BASE_INTERVAL_MS, REPLAY_MAX_SEEK_PAGES, REPLAY_PAGE_LIMIT, firstErrorIndex, flattenReplay, isReplayId, replayPositionLabel,
  turnIndex, type ReplayItem, type ReplaySpeed,
} from './replay.models';

export type ReplayState = 'idle' | 'loading' | 'ready' | 'empty' | 'not-found' | 'error';
/** How the player last moved: by the owner (buttons, keys, jumps) or by autoplay. */
export type ReplayMove = 'manual' | 'auto';

/** True when an error message from the gateway reports an HTTP 400 (a malformed chat id or cursor). */
function isBadRequestMessage(message: string): boolean {
  return /\(400\)/.test(message);
}

/**
 * State and player for one conversation replay. Provided by the replay page, so each visit gets a
 * fresh instance; the page calls `load()` when the route changes. `dispose()` runs on destroy.
 *
 * - `state`: 'loading' while the first page loads, 'ready', 'empty' (known chat, nothing recorded),
 *   'not-found' (404, a 400 on the first page, or an id that is not a chat id: a bad link) or 'error'
 *   (first page failed; runs already loaded for this chat are kept).
 * - An ended session hands over to the app's sign-in handling (`ObservatoryStore.requireSession()`)
 *   and sets `sessionRequired`; there is nothing to retry until the owner signs in again.
 * - A failed "load more" keeps `state` 'ready' and sets `error`; `retry()` tries that page again.
 * - Requests are aborted on `load()`/`dispose()` and responses from an older load are ignored.
 */
@Injectable()
export class ObsReplayStore implements OnDestroy {
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;
  private readonly observatory = inject(ObservatoryStore);

  private readonly stateSignal = signal<ReplayState>('idle');
  private readonly replaySignal = signal<ConversationReplay | null>(null);
  private readonly runsSignal = signal<ReadonlyArray<ConversationReplayRun>>([]);
  private readonly indexSignal = signal(0);
  private readonly playingSignal = signal(false);
  private readonly speedSignal = signal<ReplaySpeed>(1);
  private readonly loadingMoreSignal = signal(false);
  private readonly seekingSignal = signal(false);
  private readonly errorSignal = signal<string | null>(null);
  private readonly startRunMissingSignal = signal(false);
  private readonly sessionRequiredSignal = signal(false);
  private readonly lastMoveSignal = signal<ReplayMove>('manual');

  private conversationId: string | null = null;
  private startRunId: string | null = null;
  /** Bumped by load() and dispose(); work started under an older generation is discarded. */
  private generation = 0;
  private loadAbort: AbortController | null = null;
  private moreAbort: AbortController | null = null;
  private morePromise: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly state = this.stateSignal.asReadonly();
  /** The latest page's header (runCount, totals, nextCursor, partial, conversation gaps). */
  readonly replay = this.replaySignal.asReadonly();
  /** Every run loaded so far, in conversation order. */
  readonly runs = this.runsSignal.asReadonly();
  readonly items = computed<ReadonlyArray<ReplayItem>>(() => flattenReplay(this.runsSignal()));
  readonly currentIndex = this.indexSignal.asReadonly();
  readonly current = computed<ReplayItem | null>(() => this.items()[this.indexSignal()] ?? null);
  readonly playing = this.playingSignal.asReadonly();
  readonly speed = this.speedSignal.asReadonly();
  readonly canLoadMore = computed(() => Boolean(this.replaySignal()?.nextCursor));
  readonly loadingMore = this.loadingMoreSignal.asReadonly();
  /** True while "Jump to first error" or a start run is being looked for across pages. */
  readonly seeking = this.seekingSignal.asReadonly();
  /** True when the chat has at least one error (from the totals, or from what is loaded). */
  readonly hasErrors = computed(() => {
    const totals = this.replaySignal()?.totals;
    return (totals?.errorCount ?? 0) > 0 || Boolean(totals?.firstErrorRunId) || this.items().some((item) => item.isError);
  });
  readonly error = this.errorSignal.asReadonly();
  /** The `run` asked for in load() was not found in this chat (the player starts at the beginning). */
  readonly startRunMissing = this.startRunMissingSignal.asReadonly();
  /** The owner session ended during a request; the app's sign-in handling has taken over. */
  readonly sessionRequired = this.sessionRequiredSignal.asReadonly();
  /** Whether the current position came from the owner or from autoplay (keeps announcements quiet during play). */
  readonly lastMove = this.lastMoveSignal.asReadonly();
  readonly atStart = computed(() => this.indexSignal() <= 0);
  /** On the last loaded item and nothing more to load. */
  readonly atEnd = computed(() => this.indexSignal() >= this.items().length - 1 && !this.canLoadMore());
  /** "Step 12 of 48" (+ " · more to load"). */
  readonly positionLabel = computed(() => replayPositionLabel(this.indexSignal(), this.items().length, this.canLoadMore()));

  /** Loads the first page; with `startRunId`, moves the player to that run's turn (reading more pages if needed). */
  async load(conversationId: string, startRunId: string | null = null): Promise<void> {
    this.stopTimer();
    this.playingSignal.set(false);
    this.abortAll();
    const generation = ++this.generation;
    if (conversationId !== this.conversationId) {
      this.replaySignal.set(null);
      this.runsSignal.set([]);
      this.indexSignal.set(0);
    }
    this.conversationId = conversationId;
    this.startRunId = startRunId;
    this.startRunMissingSignal.set(false);
    this.sessionRequiredSignal.set(false);
    this.lastMoveSignal.set('manual');
    this.errorSignal.set(null);
    if (!isReplayId(conversationId)) {
      // Not a chat id at all (a mistyped or truncated link): the API would only answer 400.
      this.stateSignal.set('not-found');
      return;
    }
    this.stateSignal.set('loading');
    const controller = new AbortController();
    this.loadAbort = controller;
    try {
      const page = await this.fetchPage(conversationId, null, controller.signal);
      if (generation !== this.generation) return;
      this.replaySignal.set(page);
      this.runsSignal.set([...page.runs]);
      this.indexSignal.set(0);
      this.stateSignal.set(page.runCount === 0 && page.runs.length === 0 ? 'empty' : 'ready');
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) return;
      if (error instanceof ObservatorySessionRequiredError) {
        this.noteSessionRequired();
        this.stateSignal.set('error');
        return;
      }
      const message = error instanceof Error ? error.message : 'The chat replay is unavailable.';
      this.errorSignal.set(message);
      this.stateSignal.set(isNotFoundMessage(message) || isBadRequestMessage(message) ? 'not-found' : 'error');
      return;
    } finally {
      if (this.loadAbort === controller) this.loadAbort = null;
    }
    if (!startRunId) return;
    if (isReplayId(startRunId)) await this.seekStartRun(startRunId, generation);
    else this.startRunMissingSignal.set(true);
  }

  /** Loads the next page of turns, if any. */
  async loadMore(): Promise<void> {
    await this.fetchMore();
  }

  next(): void {
    const items = this.items();
    if (this.indexSignal() < items.length - 1) {
      this.setIndex(this.indexSignal() + 1);
      return;
    }
    if (!this.canLoadMore()) return;
    const generation = this.generation;
    const before = items.length;
    void this.fetchMore().then((loaded) => {
      if (loaded && generation === this.generation && this.items().length > before) this.setIndex(before);
    });
  }

  previous(): void {
    if (this.indexSignal() > 0) this.setIndex(this.indexSignal() - 1);
  }

  first(): void {
    this.setIndex(0);
  }

  /** The last loaded item (it does not read the remaining pages). */
  last(): void {
    this.setIndex(this.items().length - 1);
  }

  goTo(index: number): void {
    this.setIndex(index);
  }

  /** Starts playing; at the true end it starts again from the first item. */
  play(): void {
    if (!this.items().length || this.playingSignal()) return;
    if (this.atEnd()) this.indexSignal.set(0);
    this.playingSignal.set(true);
    this.schedule();
  }

  pause(): void {
    this.playingSignal.set(false);
    this.stopTimer();
  }

  toggle(): void {
    if (this.playingSignal()) this.pause();
    else this.play();
  }

  setSpeed(speed: ReplaySpeed): void {
    this.speedSignal.set(speed);
    if (this.playingSignal()) this.schedule();
  }

  /** Moves to the first error, reading more pages until one is found or there are none left. Pauses play. */
  async jumpToFirstError(): Promise<boolean> {
    if (!this.hasErrors()) return false;
    this.pause();
    const generation = this.generation;
    const index = await this.seek(() => firstErrorIndex(this.items()), generation);
    if (generation !== this.generation || index < 0) return false;
    this.setIndex(index);
    return true;
  }

  /** "Try again": reloads after a first-page error or 404, or retries the page that failed to load. */
  retry(): void {
    const state = this.stateSignal();
    if (!this.conversationId) return;
    this.sessionRequiredSignal.set(false);
    if (state === 'error' || state === 'not-found' || state === 'idle') {
      void this.load(this.conversationId, this.startRunId);
      return;
    }
    if (this.errorSignal() && this.canLoadMore()) void this.loadMore();
  }

  dispose(): void {
    this.generation += 1;
    this.abortAll();
    this.stopTimer();
    this.playingSignal.set(false);
    this.loadingMoreSignal.set(false);
    this.seekingSignal.set(false);
  }

  ngOnDestroy(): void {
    this.dispose();
  }

  private setIndex(index: number): void {
    const count = this.items().length;
    const clamped = count ? Math.min(Math.max(Math.trunc(index), 0), count - 1) : 0;
    this.indexSignal.set(clamped);
    this.lastMoveSignal.set('manual');
    if (this.playingSignal()) this.schedule();
  }

  private schedule(): void {
    this.stopTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, REPLAY_BASE_INTERVAL_MS / this.speedSignal());
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (!this.playingSignal()) return;
    const count = this.items().length;
    if (this.indexSignal() < count - 1) {
      this.indexSignal.set(this.indexSignal() + 1);
      this.lastMoveSignal.set('auto');
      this.schedule();
      return;
    }
    if (!this.canLoadMore()) {
      this.pause();
      return;
    }
    const generation = this.generation;
    const loaded = await this.fetchMore();
    if (generation !== this.generation || !this.playingSignal()) return;
    if (loaded && this.items().length > count) {
      this.indexSignal.set(count);
      this.lastMoveSignal.set('auto');
      this.schedule();
    } else if (loaded && this.canLoadMore()) {
      this.schedule();
    } else {
      this.pause();
    }
  }

  private async seekStartRun(runId: string, generation: number): Promise<void> {
    const index = await this.seek(() => turnIndex(this.items(), runId), generation);
    if (generation !== this.generation) return;
    if (index >= 0) this.setIndex(index);
    else this.startRunMissingSignal.set(true);
  }

  /** Reads pages (bounded) until `find()` returns an index, or there is nothing more to read. */
  private async seek(find: () => number, generation: number): Promise<number> {
    let index = find();
    if (index >= 0) return index;
    this.seekingSignal.set(true);
    try {
      for (let pages = 0; index < 0 && this.canLoadMore() && pages < REPLAY_MAX_SEEK_PAGES; pages += 1) {
        const loaded = await this.fetchMore();
        if (generation !== this.generation || !loaded) return -1;
        index = find();
      }
      return index;
    } finally {
      if (generation === this.generation) this.seekingSignal.set(false);
    }
  }

  /**
   * Fetches the next page once (concurrent callers share the request); true when a page was added.
   * The shared promise is cleared by a `.finally` attached after it is stored, so it is cleared even
   * when the gateway throws synchronously and the request settles before this method returns.
   */
  private fetchMore(): Promise<boolean> {
    if (this.morePromise) return this.morePromise;
    const cursor = this.replaySignal()?.nextCursor ?? null;
    const conversationId = this.conversationId;
    if (!cursor || !conversationId) return Promise.resolve(false);
    const generation = this.generation;
    const controller = new AbortController();
    this.moreAbort = controller;
    this.loadingMoreSignal.set(true);
    this.errorSignal.set(null);
    const request = this.requestMore(conversationId, cursor, generation, controller);
    this.morePromise = request;
    void request.finally(() => {
      if (this.morePromise === request) this.morePromise = null;
    });
    return request;
  }

  private async requestMore(conversationId: string, cursor: string, generation: number, controller: AbortController): Promise<boolean> {
    try {
      const page = await this.fetchPage(conversationId, cursor, controller.signal);
      if (generation !== this.generation) return false;
      this.replaySignal.set(page);
      this.runsSignal.update((runs) => [...runs, ...page.runs]);
      return true;
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) return false;
      if (error instanceof ObservatorySessionRequiredError) {
        this.noteSessionRequired();
        return false;
      }
      this.errorSignal.set(error instanceof Error ? error.message : 'More turns are unavailable.');
      return false;
    } finally {
      if (this.moreAbort === controller) this.moreAbort = null;
      if (generation === this.generation) this.loadingMoreSignal.set(false);
    }
  }

  private noteSessionRequired(): void {
    this.sessionRequiredSignal.set(true);
    this.pause();
    this.observatory.requireSession();
  }

  private fetchPage(conversationId: string, cursor: string | null, signal: AbortSignal): Promise<ConversationReplay> {
    const query = cursor ? { limit: REPLAY_PAGE_LIMIT, cursor } : { limit: REPLAY_PAGE_LIMIT };
    return this.gateway.execute(
      'getConversationReplay',
      { ...blankInput('getConversationReplay'), path: { conversation_id: conversationId }, query },
      signal,
    ) as Promise<ConversationReplay>;
  }

  private abortAll(): void {
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.moreAbort?.abort();
    this.moreAbort = null;
    this.morePromise = null;
    this.loadingMoreSignal.set(false);
    this.seekingSignal.set(false);
  }
}
