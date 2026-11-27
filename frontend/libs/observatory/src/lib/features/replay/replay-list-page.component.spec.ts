import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { CONVERSATION_ID, ERROR_CONVERSATION_ID, conversationList } from './replay.fixtures';
import { ObsReplayListPageComponent } from './replay-list-page.component';

function gatewayFake(list: () => unknown) {
  const execute = vi.fn(async (operation: string) => {
    if (operation !== 'listRecentConversations') throw new Error(`Observatory request failed (501) ${operation}`);
    return list();
  });
  return { execute, ensureSession: vi.fn(async () => undefined), reconnectLive: vi.fn(), disconnectLive: vi.fn(), disconnectEvaluationLive: vi.fn() };
}

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }
  await fixture.whenStable();
  fixture.detectChanges();
}

async function render(list: () => unknown) {
  const gateway = gatewayFake(list);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: OBSERVATORY_GATEWAY, useValue: gateway }] });
  const fixture = TestBed.createComponent(ObsReplayListPageComponent);
  await settle(fixture);
  return { fixture, gateway, root: fixture.nativeElement as HTMLElement };
}

describe('ObsReplayListPageComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('lists recent chats with turns, failures, models and a Replay link', async () => {
    const { root, gateway } = await render(() => conversationList());
    expect(gateway.execute).toHaveBeenCalledWith('listRecentConversations', expect.objectContaining({ query: { limit: 20 } }), expect.anything());
    expect(root.querySelector('h1')?.textContent).toContain('Replay a chat');
    const rows = [...root.querySelectorAll('li.chat')];
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('3 turns');
    expect(rows[0].querySelector('aura-pill')?.textContent).toContain('1 failed');
    expect(rows[1].textContent).toContain('All answered');
    expect(rows[1].querySelector('.time')?.textContent).toMatch(/to \d\d:\d\d$/);
    expect(rows[2].textContent).toContain('120 turns');
    expect(rows[2].textContent).toContain('llama3.1:8b, qwen3:8b');
    const links = rows.map((row) => row.querySelector('a')?.getAttribute('href'));
    expect(links.slice(0, 2)).toEqual([`/more/replay/${ERROR_CONVERSATION_ID}`, `/more/replay/${CONVERSATION_ID}`]);
    expect(rows[0].querySelector('a')?.getAttribute('aria-label')).toMatch(/^Replay the chat from /);
    expect(root.querySelector('a[href="/more"]')?.textContent).toContain('More');
  });

  it('says when there were no chats in the last 7 days', async () => {
    const { root } = await render(() => conversationList({ items: [] }));
    expect(root.textContent).toContain('No chats in the last 7 days');
    expect(root.querySelector('li.chat')).toBeNull();
    expect(root.querySelector('a[href="/health"]')?.textContent).toContain('Go to Health');
  });

  it('warns when the list may be incomplete', async () => {
    const { root } = await render(() => conversationList({ partial: true }));
    expect(root.textContent).toContain('Some chats may be missing');
  });

  it('shows a skeleton while loading', async () => {
    const { root } = await render(() => new Promise(() => undefined));
    const loading = root.querySelector('[aria-busy="true"]');
    expect(loading?.textContent).toContain('Loading recent chats…');
    expect(loading?.querySelector('aura-skeleton')).not.toBeNull();
  });

  it('shows an error with Try again, and recovers', async () => {
    let fail = true;
    const { root, fixture, gateway } = await render(() => { if (fail) throw new Error('Observatory request failed (503)'); return conversationList(); });
    expect(root.textContent).toContain("We couldn't load recent chats");
    fail = false;
    const retry = [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    await settle(fixture);
    expect(gateway.execute).toHaveBeenCalledTimes(2);
    expect(root.querySelectorAll('li.chat')).toHaveLength(3);
  });
});
