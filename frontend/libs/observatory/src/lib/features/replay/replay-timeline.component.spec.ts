import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ConversationReplayRun } from '@aura/observatory-api-client';
import { flattenReplay } from './replay.models';
import { ERROR_RUN_IDS, NORMAL_RUN_IDS, errorReplay, fixtureUuid, normalReplay, replayRun } from './replay.fixtures';
import { ObsReplayTimelineComponent, groupReplayItems } from './replay-timeline.component';

function longTurn(steps: number): ConversationReplayRun {
  return replayRun({
    runId: fixtureUuid('f1000000', 1), turn: 1, stepPrefix: 'f20001',
    plan: Array.from({ length: steps }, (_, i) => ({ category: i % 2 ? 'tool_call' as const : 'model_call' as const, durationMs: 100 })),
  });
}

function render(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ObsReplayTimelineComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('ObsReplayTimelineComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('groups steps under their turn with time, model, tokens, status and a What happened link', () => {
    const items = flattenReplay(normalReplay().runs);
    const { root } = render({ items, currentIndex: 0, totalTurns: 3, currency: 'USD' });
    const turns = [...root.querySelectorAll('li.turn')];
    expect(turns).toHaveLength(3);
    expect(turns[0].querySelector('h3')?.textContent).toContain('Turn 1');
    expect(turns[0].querySelector('.turn-facts')?.textContent).toContain('llama3.1:8b');
    expect(turns[0].querySelector('.turn-facts')?.textContent).toContain('1,240 tokens');
    expect(turns[0].querySelector('aura-pill')?.textContent).toContain('Succeeded');
    expect(turns[0].querySelector('.turn-links a')?.getAttribute('href')).toBe(`/problems/${NORMAL_RUN_IDS[0]}`);
    expect(turns[2].querySelectorAll('li.step')).toHaveLength(5);
    expect(turns[2].textContent).toContain('Asked for approval');
    expect(root.querySelector('.load-more')).toBeNull();
  });

  it('marks the current item with aria-current="step"', () => {
    const items = flattenReplay(normalReplay().runs);
    const { fixture, root } = render({ items, currentIndex: 0 });
    expect(root.querySelector('[aria-current="step"]')?.getAttribute('data-index')).toBe('0');
    fixture.componentRef.setInput('currentIndex', 2);
    fixture.detectChanges();
    const current = root.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('data-index')).toBe('2');
    expect(current[0].classList.contains('current')).toBe(true);
  });

  it('highlights the failed turn and its failed step', () => {
    const items = flattenReplay(errorReplay().runs);
    const { root } = render({ items, currentIndex: 0 });
    const failed = root.querySelectorAll('li.turn')[1];
    expect(failed.querySelector('.turn-head')?.classList.contains('error')).toBe(true);
    expect(failed.querySelector('aura-pill')?.textContent).toContain('Failed');
    expect(failed.querySelector('.turn-failure')?.textContent).toContain('The step took longer than its time limit.');
    expect(failed.querySelector('li.step.error a[href$="/details"]')?.getAttribute('href')).toBe(`/problems/${ERROR_RUN_IDS[1]}/details`);
  });

  it('collapses a turn past 20 steps and opens it on request', () => {
    const items = flattenReplay([longTurn(26)]);
    const { root, fixture } = render({ items, currentIndex: 0 });
    expect(root.querySelectorAll('li.step')).toHaveLength(20);
    const more = root.querySelector('button.more-steps') as HTMLButtonElement;
    expect(more.textContent).toContain('Show 6 more steps');
    more.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('li.step')).toHaveLength(26);
    expect(root.querySelector('button.more-steps')).toBeNull();
  });

  it('keeps a turn open after the player reached one of its hidden steps', () => {
    const items = flattenReplay([longTurn(26)]);
    const { root, fixture } = render({ items, currentIndex: 0 });
    expect(root.querySelectorAll('li.step')).toHaveLength(20);
    fixture.componentRef.setInput('currentIndex', 24);
    fixture.detectChanges();
    expect(root.querySelectorAll('li.step')).toHaveLength(26);
    expect(root.querySelector('li.step[aria-current="step"] .now')?.textContent).toBe('Now');
    fixture.componentRef.setInput('currentIndex', 3);
    fixture.detectChanges();
    expect(root.querySelectorAll('li.step')).toHaveLength(26);
    expect(root.querySelector('button.more-steps')).toBeNull();
  });

  it('puts a Turn by turn heading between the page title and the turn titles', () => {
    const { root } = render({ items: flattenReplay(normalReplay().runs), currentIndex: 0 });
    expect(root.querySelector('h2')?.textContent).toContain('Turn by turn');
    expect(root.querySelectorAll('h3')).toHaveLength(3);
    expect(root.querySelector('.turn-head[aria-current="step"] .now')?.textContent).toBe('Now');
  });

  it('opens a collapsed turn when the player reaches a hidden step', () => {
    const items = flattenReplay([longTurn(26)]);
    const groups = groupReplayItems(items, new Set(), 0);
    expect(groups[0].hidden).toBe(6);
    expect(groupReplayItems(items, new Set(), 24)[0]).toMatchObject({ hidden: 0, expanded: true });
  });

  it('offers Load more turns while more pages exist and emits on click', () => {
    const items = flattenReplay(normalReplay().runs);
    const { fixture, root } = render({ items, currentIndex: 0, canLoadMore: true, totalTurns: 45 });
    expect(root.querySelector('.load-more .count')?.textContent).toContain('Showing 3 of 45 turns');
    let asked = 0;
    fixture.componentInstance.loadMore.subscribe(() => { asked += 1; });
    const button = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Load more turns')) as HTMLButtonElement;
    button.click();
    expect(asked).toBe(1);
    fixture.componentRef.setInput('loadingMore', true);
    fixture.detectChanges();
    expect(root.querySelector('.load-more')?.textContent).toContain('Loading more turns');
  });

  it('moves the player when a turn or step name is clicked', () => {
    const items = flattenReplay(normalReplay().runs);
    const { fixture, root } = render({ items, currentIndex: 0 });
    const picked: number[] = [];
    fixture.componentInstance.selectItem.subscribe((index) => picked.push(index));
    (root.querySelectorAll('button.turn-name')[1] as HTMLButtonElement).click();
    (root.querySelectorAll('obs-replay-step-row button.name')[0] as HTMLButtonElement).click();
    expect(picked).toEqual([items.findIndex((item) => item.key === `turn:${NORMAL_RUN_IDS[1]}`), 1]);
  });
});
