import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { DeletedResearchTombstone } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchActions } from './research-actions';
import { ResearchDeletedComponent } from './research-deleted.component';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStore } from './research-store';
import { researchSupportReference } from './research-view';

const today = new Date(); today.setHours(11, 42, 0, 0);
function tombstone(overrides: Partial<DeletedResearchTombstone> = {}): DeletedResearchTombstone {
  return {
    id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'deep', stage: 'terminal', outcome: 'completed', contentState: 'deletion_pending', version: 7,
    capabilities: { canCancel: false, canExtend: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-10-30T00:00:00Z', updatedAt: today.toISOString(), finishedAt: '2026-10-30T00:01:00Z', tombstoneLabel: 'Research source deleted',
    ...overrides,
  } as DeletedResearchTombstone;
}
const caps = (retry: boolean, reconcile: boolean) => ({ canCancel: false, canExtend: false, canDelete: false, canRetryCleanup: retry, canReconcileCleanup: reconcile });

function render(detail: DeletedResearchTombstone) {
  const api = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), subscribe: vi.fn(() => () => undefined) } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: RESEARCH_API, useValue: api }] });
  const store = TestBed.inject(ResearchStore);
  const actions = TestBed.inject(ResearchActions);
  const close = vi.spyOn(actions, 'close').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(ResearchDeletedComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.componentRef.setInput('detail', detail);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(root.querySelectorAll('button')).map(b => b.textContent?.trim());
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, root, store, close, buttons, button };
}

describe('ResearchDeletedComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('deleting: pill, heading, meta, banner and Back to Research; Advanced holds the reference and state', () => {
    const { root, buttons, button, close } = render(tombstone());
    expect(root.querySelector('aura-pill')?.textContent).toContain('Deleting…');
    expect(root.querySelector('h3')?.textContent).toBe('Deleted research');
    expect(root.textContent).toContain('Deep · deleted today 11:42');
    expect(root.textContent).toContain('Deleting this research');
    expect(root.textContent).toContain('The question, sources and excerpts are already gone. Aura is finishing the cleanup. You can leave this page.');
    expect(buttons()).toEqual(['Back to Research']);
    button('Back to Research')!.click();
    expect(close).toHaveBeenCalled();
    const advanced = root.querySelector('details') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector('summary')?.textContent).toBe('Advanced');
    expect(advanced.textContent).toContain(`${researchSupportReference('research-1', 7)}. Share this if you contact support.`);
    expect(advanced.textContent).toContain('Content state');
    expect(advanced.textContent).toContain('deletion_pending');
  });

  it("deleting didn't finish: Finish deleting only with the retry capability", async () => {
    const hidden = render(tombstone({ contentState: 'deletion_failed', capabilities: caps(false, false) }));
    expect(hidden.root.querySelector('aura-pill')?.textContent).toContain('Needs a retry');
    expect(hidden.root.textContent).toContain("Deleting didn't finish");
    expect(hidden.buttons()).toEqual([]);
    TestBed.resetTestingModule();

    const { fixture, root, store, button } = render(tombstone({ contentState: 'deletion_failed', capabilities: caps(true, false) }));
    const retry = vi.spyOn(store, 'retryCleanup').mockImplementation(async () => { store.selected.set(tombstone({ contentState: 'deleted' })); return true; });
    button('Finish deleting')!.click();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect(retry).toHaveBeenCalledTimes(1);
    const status = root.querySelector('p[role="status"]') as HTMLElement;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('Research deleted. This research was deleted. Chats that mentioned it keep a placeholder.');
    expect(document.activeElement).toBe(status);
  });

  it("can't confirm: Check again only with the reconcile capability, disabled while saving", async () => {
    const { fixture, store, buttons, button } = render(tombstone({ contentState: 'cleanup_unknown', capabilities: caps(false, true) }));
    expect(buttons()).toEqual(['Check again']);
    const reconcile = vi.spyOn(store, 'reconcileCleanup').mockResolvedValue(true);
    store.saving.set(true);
    fixture.detectChanges();
    expect(button('Check again')!.disabled).toBe(true);
    store.saving.set(false);
    fixture.detectChanges();
    button('Check again')!.click();
    await fixture.whenStable();
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it('does not offer the other cleanup action than the state asks for', () => {
    const { buttons } = render(tombstone({ contentState: 'cleanup_unknown', capabilities: caps(true, false) }));
    expect(buttons()).toEqual([]);
  });

  it('deleted: Research deleted with Back to Research', () => {
    const { root, buttons } = render(tombstone({ contentState: 'deleted' }));
    expect(root.textContent).toContain('This research was deleted. Chats that mentioned it keep a placeholder.');
    expect(buttons()).toEqual(['Back to Research']);
  });
});
