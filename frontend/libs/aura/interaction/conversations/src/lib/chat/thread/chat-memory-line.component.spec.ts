import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversationStore, type ConversationTurn } from '../../conversation-store';
import { ChatMemoryLineComponent } from './chat-memory-line.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

const activity = (id: string, action: string, memoryId: string | null, candidateId: string | null = null) =>
  ({ id, action, status: 'applied', scope: { type: 'user' }, memoryId, candidateId, memoryRevisionId: null, policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'settled', occurredAt: '' });

function render(turn: ConversationTurn, error: string | null = null) {
  const store = {
    loadMemoryPopup: vi.fn(async () => undefined),
    memoryPopupRecord: (id: string) => (id === 'act-1' ? { kind: 'memory', detail: { currentRevision: { content: 'Household of 4 people' } } } : null),
    memoryPopupIsLoading: () => false,
    memoryPopupError: () => error,
  };
  TestBed.configureTestingModule({ imports: [ChatMemoryLineComponent], providers: [provideRouter([]), { provide: ConversationStore, useValue: store }] });
  const fixture = TestBed.createComponent(ChatMemoryLineComponent);
  fixture.componentRef.setInput('turn', turn);
  fixture.detectChanges();
  return { fixture, store };
}

const turn = { id: 'm2', role: 'assistant', text: '', memoryActivities: [activity('act-1', 'recalled', 'mem-1'), activity('act-2', 'queued_for_review', null, 'cand-1')] } as unknown as ConversationTurn;

describe('ChatMemoryLineComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('summarises memory use and opens what Aura remembered on Why?', () => {
    const { fixture, store } = render(turn);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Used 1 memory · 1 to review');
    const why = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Why?')) as HTMLButtonElement;
    expect(why.getAttribute('aria-expanded')).toBe('false');
    why.click();
    fixture.detectChanges();
    expect(store.loadMemoryPopup).toHaveBeenCalledWith('m2');
    expect(why.getAttribute('aria-expanded')).toBe('true');
    expect(el.textContent).toContain('Household of 4 people');
    expect(el.querySelector('a[href="/memory/mem-1?action=correct"]')).not.toBeNull();
    expect(el.querySelector('a[href="/memory/candidates?candidateId=cand-1"]')?.textContent).toContain('Review suggestion');
  });

  it('says the answer is fine when memories cannot load', () => {
    const { fixture } = render(turn, 'failed');
    const el = fixture.nativeElement as HTMLElement;
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Why?')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain("Couldn't load what Aura remembered. The answer itself isn't affected.");
  });

  it('is hidden when no memory was used', () => {
    const { fixture } = render({ id: 'm3', role: 'assistant', text: '' });
    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });
});
