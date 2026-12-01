import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { ConversationReplay } from '@aura/observatory-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { ObsReplayPlayerControlsComponent } from './replay-player-controls.component';
import { CONVERSATION_ID, buildLongReplay, errorReplay, normalReplay } from './replay.fixtures';
import { ObsReplayStore } from './replay.store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [ObsReplayPlayerControlsComponent],
  providers: [ObsReplayStore],
  template: `<obs-replay-player-controls [announcement]="announcement()" />`,
})
class HostComponent {
  readonly announcement = signal('Turn 1 started');
}

type Query = { readonly query: { readonly cursor?: string } };

async function render(handler: (input: Query) => ConversationReplay) {
  const execute = vi.fn(async (_operation: string, input: Query) => handler(input));
  TestBed.configureTestingModule({ providers: [{ provide: OBSERVATORY_GATEWAY, useValue: { execute } }, { provide: ObservatoryStore, useValue: { requireSession: vi.fn() } }] });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  const store = fixture.debugElement.injector.get(ObsReplayStore);
  await store.load(CONVERSATION_ID);
  fixture.detectChanges();
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const button = (label: string) => [...root.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === label) as HTMLButtonElement;
  const region = root.querySelector('[role="group"]') as HTMLElement;
  const press = (key: string, target: HTMLElement = region) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  return { fixture, root, store, execute, button, region, press, text };
}

describe('ObsReplayPlayerControlsComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; vi.useRealTimers(); });

  it('shows every control with a name, the position and the speed choices', async () => {
    const { root, button, text, region } = await render(() => normalReplay());
    for (const label of ['First step', 'Previous step', 'Play', 'Next step', 'Last loaded step', 'Jump to first error']) {
      expect(button(label), label).toBeTruthy();
    }
    expect(text('[data-testid="replay-position"]')).toBe('Step 1 of 16');
    const select = root.querySelector('select') as HTMLSelectElement;
    expect(root.querySelector(`label[for="${select.id}"]`)?.textContent).toBe('Speed');
    expect([...select.options].map((option) => option.textContent)).toEqual(['0.5x', '1x', '2x', '4x']);
    expect(select.selectedOptions[0].textContent).toBe('1x');
    expect(region.getAttribute('aria-label')).toBe('Replay player');
    expect(region.getAttribute('aria-keyshortcuts')).toContain('ArrowLeft');
    expect(button('First step').getAttribute('aria-disabled')).toBe('true');
    expect(button('Next step').getAttribute('aria-disabled')).toBeNull();
  });

  it('explains why Jump to first error is unavailable when the chat has none', async () => {
    const { button, root } = await render(() => normalReplay());
    const jump = button('Jump to first error');
    expect(jump.getAttribute('aria-disabled')).toBe('true');
    const reason = root.querySelector(`#${jump.getAttribute('aria-describedby')}`);
    expect(reason?.textContent).toBe('No errors in this chat');
  });

  it('jumps to the first error when there is one', async () => {
    const { button, store, fixture, root } = await render(() => errorReplay());
    const jump = button('Jump to first error');
    expect(jump.getAttribute('aria-disabled')).toBeNull();
    expect(root.textContent).not.toContain('No errors in this chat');
    jump.click();
    await fixture.whenStable();
    expect(store.current()).toMatchObject({ kind: 'step', isError: true, turn: 2 });
  });

  it('moves through the steps with the buttons', async () => {
    const { button, store, fixture, text } = await render(() => normalReplay());
    button('Next step').click();
    button('Next step').click();
    fixture.detectChanges();
    expect(store.currentIndex()).toBe(2);
    expect(text('[data-testid="replay-position"]')).toBe('Step 3 of 16');
    button('Previous step').click();
    expect(store.currentIndex()).toBe(1);
    button('Last loaded step').click();
    fixture.detectChanges();
    expect(store.currentIndex()).toBe(15);
    expect(button('Next step').getAttribute('aria-disabled')).toBe('true');
    expect(button('Last loaded step').getAttribute('aria-disabled')).toBe('true');
    button('Next step').click();
    expect(store.currentIndex()).toBe(15);
    button('First step').click();
    expect(store.currentIndex()).toBe(0);
  });

  it('switches Play to Pause and back', async () => {
    const { button, store, fixture, root } = await render(() => normalReplay());
    button('Play').click();
    fixture.detectChanges();
    expect(store.playing()).toBe(true);
    const pause = button('Pause');
    expect(pause).toBeTruthy();
    expect(root.querySelector('[data-testid="replay-play"] aura-icon')).toBeTruthy();
    pause.click();
    fixture.detectChanges();
    expect(store.playing()).toBe(false);
    expect(button('Play')).toBeTruthy();
  });

  it('changes the speed from the select', async () => {
    const { root, store } = await render(() => normalReplay());
    const select = root.querySelector('select') as HTMLSelectElement;
    select.value = '4';
    select.dispatchEvent(new Event('change'));
    expect(store.speed()).toBe(4);
  });

  it('says when more turns can be loaded', async () => {
    const long = buildLongReplay({ turns: 45 });
    const { text } = await render((input) => long.page(input.query.cursor));
    expect(text('[data-testid="replay-position"]')).toBe('Step 1 of 80 · more to load');
  });

  it('handles the keyboard shortcuts on the player', async () => {
    const { press, store } = await render(() => errorReplay());
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    press('ArrowRight');
    expect(store.currentIndex()).toBe(2);
    press('ArrowLeft');
    expect(store.currentIndex()).toBe(1);
    press('End');
    expect(store.currentIndex()).toBe(14);
    press('Home');
    expect(store.currentIndex()).toBe(0);
    press(' ');
    expect(store.playing()).toBe(true);
    press('k');
    expect(store.playing()).toBe(false);
    press('K');
    expect(store.playing()).toBe(true);
    press('e');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.playing()).toBe(false);
    expect(store.current()).toMatchObject({ isError: true, turn: 2 });
    expect(press('x').defaultPrevented).toBe(false);
  });

  it('leaves keys alone in the speed select, and Space to the focused button', async () => {
    const { press, store, root, button } = await render(() => normalReplay());
    const select = root.querySelector('select') as HTMLSelectElement;
    const event = press('ArrowRight', select);
    expect(event.defaultPrevented).toBe(false);
    press('Home', select);
    press(' ', select);
    expect(store.currentIndex()).toBe(0);
    expect(store.playing()).toBe(false);
    expect(press(' ', button('Next step')).defaultPrevented).toBe(false);
    expect(store.playing()).toBe(false);
    expect(press('ArrowRight', button('Next step')).defaultPrevented).toBe(true);
    expect(store.currentIndex()).toBe(1);
  });

  it('announces the current step politely', async () => {
    const { root, fixture } = await render(() => normalReplay());
    const live = root.querySelector('[data-testid="replay-announcement"]') as HTMLElement;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.getAttribute('role')).toBe('status');
    expect(live.classList.contains('sr-only')).toBe(true);
    expect(live.textContent).toBe('Turn 1 started');
    fixture.componentInstance.announcement.set('Turn 1, step 2: model call');
    fixture.detectChanges();
    expect(live.textContent).toBe('Turn 1, step 2: model call');
  });

  it('stays quiet while autoplay moves, and speaks on own moves, errors and when play stops', async () => {
    const { root, fixture, store } = await render(() => errorReplay());
    const live = root.querySelector('[data-testid="replay-announcement"]') as HTMLElement;
    const say = (text: string) => { fixture.componentInstance.announcement.set(text); fixture.detectChanges(); };
    vi.useFakeTimers();
    store.play();
    vi.advanceTimersByTime(1200);
    say('Turn 1, step 1: message');
    expect(live.textContent).toBe('Turn 1 started');
    store.next();
    say('Turn 1, step 2: model call');
    expect(live.textContent).toBe('Turn 1, step 2: model call');
    vi.advanceTimersByTime(1200);
    say('Turn 1, step 3: delivery');
    expect(live.textContent).toBe('Turn 1, step 2: model call');
    store.goTo(7);
    vi.advanceTimersByTime(1200);
    expect(store.current()?.isError).toBe(true);
    expect(store.lastMove()).toBe('auto');
    say('Turn 2, step 4: model call failed');
    expect(live.textContent).toBe('Turn 2, step 4: model call failed');
    vi.advanceTimersByTime(1200);
    say('Turn 3 started');
    expect(live.textContent).toBe('Turn 2, step 4: model call failed');
    store.pause();
    say('Turn 3 started');
    expect(live.textContent).toBe('Turn 3 started');
  });
});
