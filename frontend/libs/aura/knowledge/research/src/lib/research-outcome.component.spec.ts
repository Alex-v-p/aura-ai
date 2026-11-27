import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchActions } from './research-actions';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchOutcomeComponent } from './research-outcome.component';

const admitted: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 0, modelCalls: 4 };
function active(overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return {
    id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 2,
    capabilities: { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:05:00Z', finishedAt: '2026-11-26T10:05:00Z', question: 'Garden shed: do I need a building permit in my town?',
    admittedBudget: admitted, consumedBudget: admitted, extensionAccepted: false, sourceCount: 3, failureClass: null, artifactRefs: [], citations: [],
    ...overrides,
  } as ActiveResearchDetail;
}
const NOTE = 'Try again starts a new research with the same question and settings. This one stays in your list until you delete it.';

function render(detail: ActiveResearchDetail) {
  const api = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), subscribe: vi.fn(() => () => undefined) } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: RESEARCH_API, useValue: api }] });
  const actions = TestBed.inject(ResearchActions);
  const tryAgain = vi.spyOn(actions, 'tryAgain').mockResolvedValue(true);
  const startNew = vi.spyOn(actions, 'startNew').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(ResearchOutcomeComponent);
  fixture.componentRef.setInput('detail', detail);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(root.querySelectorAll('button')).map(b => b.textContent?.trim());
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent?.trim() === text) as HTMLButtonElement;
  return { fixture, root, buttons, button, tryAgain, startNew };
}

describe('ResearchOutcomeComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('renders nothing for finished or running research', () => {
    expect(render(active()).root.textContent?.trim()).toBe('');
    TestBed.resetTestingModule();
    expect(render(active({ outcome: null, stage: 'fetching' })).root.textContent?.trim()).toBe('');
  });

  it('used all sources: warning with Keep going (once) that emits keepGoing', () => {
    const { fixture, root, buttons, button } = render(active({ outcome: 'budget_exhausted', capabilities: { canCancel: false, canExtend: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false } }));
    expect(root.textContent).toContain('Aura used all 12 sources before it was done');
    expect(root.textContent).toContain('What it found so far is below, but the answer may be incomplete.');
    expect(root.querySelector('[role="status"]')).toBeTruthy();
    expect(buttons()).toEqual(['Keep going (once)']);
    const emitted = vi.fn();
    fixture.componentInstance.keepGoing.subscribe(emitted);
    button('Keep going (once)').click();
    expect(emitted).toHaveBeenCalledTimes(1);
  });

  it('used all sources again: Start new research only', () => {
    const { root, buttons, button, startNew } = render(active({ outcome: 'budget_exhausted', extensionAccepted: true }));
    expect(root.textContent).toContain('Aura used all its sources again');
    expect(root.textContent).toContain('You already used Keep going once for this research. Start a new research to dig deeper.');
    expect(buttons()).toEqual(['Start new research']);
    button('Start new research').click();
    expect(startNew).toHaveBeenCalled();
  });

  it('partial: names the gap and offers Start new research', () => {
    const { root, buttons } = render(active({ outcome: 'partial', consumedBudget: { ...admitted, fetchedSources: 10 } }));
    expect(root.textContent).toContain("Part of the question isn't covered");
    expect(root.textContent).toContain("Aura read 3 sources but 2 pages it wanted wouldn't open. The partial report is below.");
    expect(buttons()).toEqual(['Start new research']);
  });

  it('interrupted: Try again and Start new research, without the note', () => {
    const { root, buttons, button, tryAgain } = render(active({ outcome: 'interrupted', sourceCount: 4 }));
    expect(root.textContent).toContain('Aura was interrupted');
    expect(root.textContent).toContain('It stopped before the research was complete, for example after a restart. The 4 sources it read are kept.');
    expect(buttons()).toEqual(['Try again', 'Start new research']);
    expect(root.textContent).not.toContain(NOTE);
    button('Try again').click();
    expect(tryAgain).toHaveBeenCalledWith(expect.objectContaining({ id: 'research-1' }));
  });

  it('stopped: info with Start new research', () => {
    const { root, buttons } = render(active({ outcome: 'canceled', sourceCount: 6 }));
    expect(root.textContent).toContain('You stopped this research');
    expect(root.textContent).toContain("The 6 sources Aura read are kept below. There's no full report.");
    expect(buttons()).toEqual(['Start new research']);
  });

  it('web research off: danger alert with no actions', () => {
    const { root, buttons } = render(active({ outcome: 'failed', failureClass: 'provider_disabled' }));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Web research was turned off');
    expect(root.textContent).toContain("You can try again once it's back on.");
    expect(buttons()).toEqual([]);
  });

  it('search unreachable: alert, Try again, Start new research and the note', () => {
    const { root, buttons } = render(active({ outcome: 'failed', failureClass: 'provider_unavailable' }));
    const alert = root.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("The web search service wasn't reachable");
    expect(alert?.textContent).toContain('Aura stopped before it could write a report. The 3 sources it read are kept below.');
    expect(buttons()).toEqual(['Try again', 'Start new research']);
    expect(root.textContent).toContain(NOTE);
  });

  it("other failure: couldn't finish, Try again, Start new research and the note", () => {
    const { root, buttons } = render(active({ outcome: 'failed', failureClass: 'timeout', sourceCount: 7 }));
    expect(root.textContent).toContain("Aura couldn't finish this research");
    expect(root.textContent).toContain("It stopped after reading 7 sources. The result isn't complete.");
    expect(buttons()).toEqual(['Try again', 'Start new research']);
    expect(root.textContent).toContain(NOTE);
  });
});
