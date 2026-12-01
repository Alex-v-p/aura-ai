import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import {
  CONVERSATION_ID, EMPTY_CONVERSATION_ID, ERROR_CONVERSATION_ID, ERROR_RUN_IDS, LONG_CONVERSATION_ID,
  PARTIAL_CONVERSATION_ID, buildLongReplay, emptyReplay, errorReplay, normalReplay, partialReplay,
} from './replay.fixtures';
import { ObsReplayPageComponent } from './replay-page.component';
import { ObsReplayStore } from './replay.store';
import { REPLAY_PRIVACY_NOTE, replayGapSentence } from './replay-wording';

type ReplayInput = { path: { conversation_id: string }; query: { cursor?: string } };
type Handler = (input: ReplayInput) => unknown;

const long = buildLongReplay({ turns: 45 });
const REPLAYS: Record<string, Handler> = {
  [CONVERSATION_ID]: () => normalReplay(),
  [ERROR_CONVERSATION_ID]: () => errorReplay(),
  [PARTIAL_CONVERSATION_ID]: () => partialReplay(),
  [EMPTY_CONVERSATION_ID]: () => emptyReplay(),
  [LONG_CONVERSATION_ID]: (input) => long.page(input.query.cursor),
};

function gatewayFake(replay?: Handler) {
  const execute = vi.fn(async (operation: string, input: unknown) => {
    if (operation !== 'getConversationReplay') throw new Error(`Observatory request failed (501) ${operation}`);
    const request = input as ReplayInput;
    const handler = replay ?? REPLAYS[request.path.conversation_id];
    if (!handler) throw new Error('Observatory request failed (404)');
    return handler(request);
  });
  return { execute, ensureSession: vi.fn(async () => undefined), reconnectLive: vi.fn(), disconnectLive: vi.fn(), disconnectEvaluationLive: vi.fn() };
}

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }
  await fixture.whenStable();
  fixture.detectChanges();
}

async function render(conversationId: string, options: { run?: string; replay?: Handler } = {}) {
  const gateway = gatewayFake(options.replay);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: OBSERVATORY_GATEWAY, useValue: gateway }] });
  const fixture = TestBed.createComponent(ObsReplayPageComponent);
  fixture.componentRef.setInput('conversationId', conversationId);
  if (options.run) fixture.componentRef.setInput('run', options.run);
  await settle(fixture);
  const store = fixture.debugElement.injector.get(ObsReplayStore);
  return { fixture, gateway, store, root: fixture.nativeElement as HTMLElement };
}

const text = (root: HTMLElement) => root.textContent?.replace(/\s+/g, ' ') ?? '';

describe('ObsReplayPageComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('replays a chat: totals, privacy note, player and turns with their steps', async () => {
    const { root, gateway } = await render(CONVERSATION_ID);
    expect(gateway.execute).toHaveBeenCalledWith('getConversationReplay', expect.objectContaining({ path: { conversation_id: CONVERSATION_ID }, query: { limit: 20 } }), expect.anything());
    expect(root.querySelector('h1')?.textContent).toContain('Chat replay');
    expect(text(root)).toContain(REPLAY_PRIVACY_NOTE);
    expect(root.querySelector('.facts')?.textContent).toContain('Turns');
    expect(root.querySelector('.facts')?.textContent).toContain('None');
    expect(root.querySelector('obs-replay-player-controls')).not.toBeNull();
    expect(root.querySelectorAll('li.turn')).toHaveLength(3);
    expect(root.querySelector('[aria-current="step"]')?.getAttribute('data-index')).toBe('0');
    expect(root.querySelector('a[href="/more/replay"]')?.textContent).toContain('Replay a chat');
    expect(root.querySelector('aura-status-message')).toBeNull();
    expect(text(root)).toMatch(/A chat from .+ to .+ · 3 turns · llama3\.1:8b/);
    expect(root.querySelector('details.tech')?.textContent).toContain(CONVERSATION_ID);
    expect(root.querySelector('.facts .tokens')?.textContent).toContain('5,210');
    expect(root.querySelector('.facts .tokens .sub')?.textContent).toBe('3,680 in · 1,530 out');
    expect(root.querySelector('.facts .when dd')?.textContent).toMatch(/\d\d:\d\d – \d\d:\d\d/);
    const headings = [...root.querySelectorAll('h1, h2, h3')].map((heading) => heading.tagName);
    expect(headings.slice(0, 3)).toEqual(['H1', 'H2', 'H3']);
    // Wide screens: the player comes before the timeline in the tab order.
    const bar = root.querySelector('[data-testid="replay-player-bar"]') as HTMLElement;
    const timeline = root.querySelector('obs-replay-timeline') as HTMLElement;
    expect(bar.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('on phones puts the player after the timeline, matching where it shows', async () => {
    const original = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 760px)', media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
    })) as unknown as typeof matchMedia;
    try {
      const { root } = await render(CONVERSATION_ID);
      const bars = root.querySelectorAll('[data-testid="replay-player-bar"]');
      expect(bars).toHaveLength(1);
      const timeline = root.querySelector('obs-replay-timeline') as HTMLElement;
      expect(timeline.compareDocumentPosition(bars[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      globalThis.matchMedia = original;
    }
  });

  it('starts on the turn named by ?run= and links failed steps to the run logs', async () => {
    const { root, store } = await render(ERROR_CONVERSATION_ID, { run: ERROR_RUN_IDS[1] });
    expect(store.current()?.key).toBe(`turn:${ERROR_RUN_IDS[1]}`);
    const current = root.querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain('Turn 2');
    expect(root.querySelector('.facts dd.bad')?.textContent).toContain('1');
    const failed = root.querySelector('li.step.error') as HTMLElement;
    expect(failed.textContent).toContain('The step took longer than its time limit.');
    expect(failed.querySelector('a[href$="/details"]')?.getAttribute('href')).toBe(`/problems/${ERROR_RUN_IDS[1]}/details`);
    expect(failed.querySelector('a[href$="/steps"]')?.getAttribute('href')).toBe(`/problems/${ERROR_RUN_IDS[1]}/steps`);
  });

  it('moves the highlight when the player moves', async () => {
    const { root, store, fixture } = await render(CONVERSATION_ID);
    store.next();
    store.next();
    fixture.detectChanges();
    expect(root.querySelector('[aria-current="step"]')?.getAttribute('data-index')).toBe('2');
    expect(root.querySelector('[data-testid="replay-announcement"]')?.textContent).toContain('Turn 1, model call: wrote the answer, 20 ms in.');
  });

  it('lists what was not recorded when the replay is partial', async () => {
    const { root } = await render(PARTIAL_CONVERSATION_ID);
    const notice = root.querySelector('aura-status-message') as HTMLElement;
    expect(notice.textContent).toContain("Part of this chat wasn't recorded");
    const lines = [...notice.querySelectorAll('li')].map((li) => li.textContent?.trim());
    expect(lines).toEqual([
      "Turn 1: one step points to an earlier step we don't have, so its place in the list is a best guess.",
      'Turn 2: it has more than 200 steps; the first 200 are shown.',
      "Turn 3: we don't know how it ended, so its result shows as Not known.",
      replayGapSentence('no_run_id'),
      replayGapSentence('storage_limit'),
    ]);
    expect(root.querySelector('.facts')?.textContent).toContain('Not tracked yet');
    expect(text(root)).toContain('No steps were recorded for this turn.');
    expect(text(root)).toContain('Not known');
    expect(root.querySelectorAll('li.turn aura-pill')[1]?.textContent).toContain('Partly recorded');
    expect(text(root)).toContain("Some steps weren't recorded");
  });

  it('says when a chat has no telemetry', async () => {
    const { root } = await render(EMPTY_CONVERSATION_ID);
    expect(text(root)).toContain('No telemetry for this chat');
    expect(root.querySelector('obs-replay-player-controls')).toBeNull();
  });

  it("says we can't find an unknown chat and links back to the list", async () => {
    const { root } = await render('00000000-0000-4000-8000-000000000000');
    expect(root.querySelector('h1')?.textContent).toContain("We can't find this chat");
    const back = [...root.querySelectorAll('a')].find((link) => link.textContent?.includes('Back to Replay a chat'));
    expect(back?.getAttribute('href')).toBe('/more/replay');
  });

  it('shows an error with Try again, and recovers', async () => {
    let fail = true;
    const { root, fixture, gateway } = await render(CONVERSATION_ID, {
      replay: () => { if (fail) throw new Error('Observatory request failed (503)'); return normalReplay(); },
    });
    expect(text(root)).toContain("We couldn't load this chat");
    expect(root.querySelector('obs-replay-player-controls')).toBeNull();
    fail = false;
    const retry = [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    await settle(fixture);
    expect(gateway.execute).toHaveBeenCalledTimes(2);
    expect(root.querySelectorAll('li.turn')).toHaveLength(3);
  });

  it('shows a skeleton while loading', async () => {
    const { root } = await render(CONVERSATION_ID, { replay: () => new Promise(() => undefined) });
    const loading = root.querySelector('[aria-busy="true"]');
    expect(loading).not.toBeNull();
    expect(loading?.textContent).toContain('Loading this chat…');
    expect(loading?.querySelector('aura-skeleton')).not.toBeNull();
  });

  it('loads more turns 20 at a time', async () => {
    const { root, fixture, gateway } = await render(LONG_CONVERSATION_ID);
    expect(root.querySelectorAll('li.turn')).toHaveLength(20);
    expect(root.querySelector('obs-replay-timeline .count')?.textContent).toContain('Showing 20 of 45 turns');
    const more = [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Load more turns')) as HTMLButtonElement;
    more.click();
    await settle(fixture);
    expect(root.querySelectorAll('li.turn')).toHaveLength(40);
    expect(gateway.execute).toHaveBeenLastCalledWith('getConversationReplay', expect.objectContaining({ query: expect.objectContaining({ cursor: expect.any(String), limit: 20 }) }), expect.anything());
  });
});
