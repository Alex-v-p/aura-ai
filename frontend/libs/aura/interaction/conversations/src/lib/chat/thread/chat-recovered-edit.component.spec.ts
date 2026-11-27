import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversationStore } from '../../conversation-store';
import { ChatRecoveredEditComponent } from './chat-recovered-edit.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

function render(draft: string) {
  const recovered = signal<string | null>('We also get an electric car in spring');
  const store = {
    selectedId: signal('c1'),
    draft: () => draft,
    orphanedEditDraftFor: () => recovered(),
    restoreOrphanedEditDraft: vi.fn(() => { recovered.set(null); return true; }),
    dismissOrphanedEditDraft: vi.fn(() => recovered.set(null)),
  };
  TestBed.configureTestingModule({ imports: [ChatRecoveredEditComponent], providers: [{ provide: ConversationStore, useValue: store }] });
  const fixture = TestBed.createComponent(ChatRecoveredEditComponent);
  fixture.detectChanges();
  return { fixture, store };
}
const button = (el: HTMLElement, text: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);

describe('ChatRecoveredEditComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('restores the edit into an empty box', () => {
    const { fixture, store } = render('');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('You have an unsent edit from earlier.');
    button(el, 'Restore edit')?.click();
    fixture.detectChanges();
    expect(store.restoreOrphanedEditDraft).toHaveBeenCalledWith(false);
    expect(el.textContent?.trim()).toBe('');
  });

  it('asks before replacing a draft, and Keep my draft backs out', () => {
    const { fixture, store } = render('Also check the exit fee');
    const el = fixture.nativeElement as HTMLElement;
    expect(button(el, 'Restore edit')).toBeUndefined();
    button(el, 'Replace current draft')?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain("Replace what's in the box?");
    expect(el.textContent).toContain('Also check the exit fee');
    button(el, 'Keep my draft')?.click();
    fixture.detectChanges();
    expect(store.restoreOrphanedEditDraft).not.toHaveBeenCalled();
    button(el, 'Replace current draft')?.click();
    fixture.detectChanges();
    button(el, 'Replace draft')?.click();
    expect(store.restoreOrphanedEditDraft).toHaveBeenCalledWith(true);
  });
});
