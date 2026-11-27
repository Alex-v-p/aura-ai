import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemorySource } from '@aura/aura-api-client';
import { MemorySourceLineComponent } from './memory-source-line.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const source = (overrides: Partial<MemorySource> = {}): MemorySource => ({
  type: 'conversation_message', conversationId: 'chat-7', messageId: 'msg-3', runId: null, observedAt: '2026-11-12T09:00:00Z', ...overrides,
});

async function render(value: MemorySource | null | undefined) {
  TestBed.configureTestingModule({ imports: [MemorySourceLineComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(MemorySourceLineComponent);
  fixture.componentRef.setInput('source', value);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('MemorySourceLineComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('links a chat source to the chat at the message', async () => {
    const el = await render(source());
    const link = el.querySelector('a') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe('From a chat');
    expect(link.getAttribute('href')).toContain('/conversation/chat-7?message=msg-3');
    expect(link.getAttribute('aria-label')).toContain('From a chat');
    expect(link.getAttribute('aria-label')).toContain('open the chat this memory came from');
  });

  it('links to the chat alone when the message is not known', async () => {
    const el = await render(source({ messageId: null }));
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/conversation/chat-7');
  });

  it('shows plain text for a memory you added', async () => {
    const el = await render(source({ type: 'manual', conversationId: null, messageId: null }));
    expect(el.querySelector('a')).toBeNull();
    expect(el.textContent?.trim()).toBe('Added by you');
  });

  it('renders nothing without a source', async () => {
    expect((await render(null)).textContent?.trim()).toBe('');
    TestBed.resetTestingModule();
    expect((await render(undefined)).textContent?.trim()).toBe('');
  });
});
