import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router } from '@angular/router';
import type { ActiveResearchDetail, DeletedResearchTombstone, ResearchDetail, ResearchSummary } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResearchActions } from './research-actions';
import { ResearchDraftStore } from './research-draft';
import { ResearchStore, type ResearchPendingAction } from './research-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const budget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 2, modelCalls: 4 };
const capabilities = { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false };
const base = { taskRef: { taskId: 'task-1' }, stage: 'terminal', version: 2, capabilities, createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:00:00Z', finishedAt: '2026-11-26T10:05:00Z' } as const;

function detail(overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return { ...base, id: 'r1', mode: 'deep', outcome: 'failed', contentState: 'active', question: 'Daycare options near Lantern Row', admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: 0, failureClass: 'provider_unavailable', artifactRefs: [], citations: [], ...overrides };
}

function setup(selectedId: string | null = null, detailFor: (id: string) => Promise<ResearchDetail | null> = async () => null) {
  const navigate = vi.fn(async () => true);
  const store = { selectedId: signal<string | null>(selectedId), pendingAction: signal<ResearchPendingAction | null>(null), detailFor: vi.fn(detailFor) };
  TestBed.configureTestingModule({ providers: [{ provide: Router, useValue: { navigate } }, { provide: ResearchStore, useValue: store }] });
  return { actions: TestBed.inject(ResearchActions), draft: TestBed.inject(ResearchDraftStore), navigate, store };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('ResearchActions', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens and closes the report drawer through the route', () => {
    const { actions, navigate } = setup();
    actions.open('r1');
    expect(navigate).toHaveBeenLastCalledWith(['/research', 'r1']);
    actions.close();
    expect(navigate).toHaveBeenLastCalledWith(['/research']);
  });

  it('focuses the start box in place when no report is open', () => {
    const { actions, draft, navigate } = setup(null);
    actions.newResearch();
    expect(navigate).not.toHaveBeenCalled();
    expect(draft.focusRequest()).toBe(1);
  });

  it('closes the open report before focusing the start box', async () => {
    const { actions, draft, navigate } = setup('r1');
    actions.newResearch();
    expect(navigate).toHaveBeenCalledWith(['/research']);
    expect(draft.focusRequest()).toBe(0);
    await flush();
    expect(draft.focusRequest()).toBe(1);
  });

  it('Start new research empties the draft and focuses it', () => {
    const { actions, draft } = setup(null);
    draft.question.set('half typed');
    draft.selectMode('deep');
    actions.startNew();
    expect(draft.isEmpty()).toBe(true);
    expect(draft.focusRequest()).toBe(1);
  });

  it('Try again prefills the question, depth and limits and goes back to /research', async () => {
    const { actions, draft, navigate, store } = setup('r1');
    draft.domains.set('stale.example');
    await expect(actions.tryAgain(detail())).resolves.toBe(true);
    expect(store.detailFor).not.toHaveBeenCalled();
    expect(draft.question()).toBe('Daycare options near Lantern Row');
    expect(draft.mode()).toBe('deep');
    expect(draft.letAuraDecide()).toBe(false);
    expect(draft.budget()).toEqual(budget);
    expect(draft.domains()).toBe('');
    expect(navigate).toHaveBeenCalledWith(['/research']);
    await flush();
    expect(draft.focusRequest()).toBe(1);
  });

  it('Try again on an agent-led research turns on "Let Aura decide"', async () => {
    const { actions, draft } = setup(null);
    await actions.tryAgain(detail({ mode: 'agent_led' }));
    expect(draft.letAuraDecide()).toBe(true);
    expect(draft.effectiveMode()).toBe('agent_led');
    expect(draft.focusRequest()).toBe(1);
  });

  it('Try again from a list row loads the question first', async () => {
    const { actions, draft, store } = setup(null, async (id) => detail({ id, question: 'Loaded question', mode: 'quick' }));
    const row: ResearchSummary = { ...base, id: 'r2', mode: 'quick', outcome: 'failed', contentState: 'active' };
    await expect(actions.tryAgain(row)).resolves.toBe(true);
    expect(store.detailFor).toHaveBeenCalledWith('r2');
    expect(draft.question()).toBe('Loaded question');
    expect(draft.mode()).toBe('quick');
    await expect(actions.tryAgain('r3')).resolves.toBe(true);
    expect(store.detailFor).toHaveBeenLastCalledWith('r3');
  });

  it('Try again does nothing when the question cannot be loaded', async () => {
    const tombstone: DeletedResearchTombstone = { ...base, id: 'r4', mode: 'quick', outcome: 'completed', contentState: 'deleted', tombstoneLabel: 'Research source deleted' };
    const { actions, draft, navigate } = setup('r1', async (id) => (id === 'r4' ? tombstone : null));
    draft.question.set('keep me');
    await expect(actions.tryAgain('missing')).resolves.toBe(false);
    await expect(actions.tryAgain('r4')).resolves.toBe(false);
    expect(draft.question()).toBe('keep me');
    expect(navigate).not.toHaveBeenCalled();
    expect(draft.focusRequest()).toBe(0);
  });

  it('Keep going and Delete from a row open the report with the action pending', () => {
    const { actions, navigate, store } = setup(null);
    actions.keepGoing('r1');
    expect(store.pendingAction()).toEqual({ id: 'r1', action: 'extend' });
    expect(navigate).toHaveBeenLastCalledWith(['/research', 'r1']);
    actions.delete('r2');
    expect(store.pendingAction()).toEqual({ id: 'r2', action: 'delete' });
    expect(navigate).toHaveBeenLastCalledWith(['/research', 'r2']);
  });
});
