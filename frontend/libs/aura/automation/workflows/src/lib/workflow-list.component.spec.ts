import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowDefinition } from './workflow-models';
import { WorkflowListComponent, sortWorkflowsForList, workflowCardView, workflowUpdatedLabel } from './workflow-list.component';
import { WorkflowStore } from './workflow-store';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

const definition = (id: string, patch: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id, displayName: `Workflow ${id}`, status: 'active', latestRevisionId: `revision-${id}`, version: 1,
  createdAt: '2026-11-01T09:00:00Z', updatedAt: '2026-11-01T09:00:00Z', retiredAt: null, ...patch,
});

function fakeStore(items: ReadonlyArray<WorkflowDefinition>, outcome: 'ok' | 'fail' | 'pending' = 'ok') {
  const store = {
    workflows: signal({ items, nextCursor: null as string | null }),
    status: signal<string>('idle'),
    errorStatus: signal<number | null>(null),
    mutationOutcome: signal('idle'),
    connectionState: signal('live'),
    load: vi.fn(() => {
      if (outcome === 'pending') return new Promise<boolean>(() => undefined);
      if (outcome === 'fail') { store.status.set('unavailable'); store.errorStatus.set(503); return Promise.resolve(false); }
      return Promise.resolve(true);
    }),
    reconcile: vi.fn(() => Promise.resolve()),
    stopLive: vi.fn(),
    startLive: vi.fn(),
  };
  return store;
}

async function render(store: ReturnType<typeof fakeStore>) {
  TestBed.configureTestingModule({ imports: [WorkflowListComponent], providers: [provideRouter([]), { provide: WorkflowStore, useValue: store }] });
  const fixture = TestBed.createComponent(WorkflowListComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('WorkflowListComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows card skeletons while the first load runs', async () => {
    const { el } = await render(fakeStore([], 'pending'));
    expect(el.querySelector('aura-loading-state')).not.toBeNull();
    expect(el.textContent).toContain('Loading workflows');
    expect(el.textContent).not.toContain('No workflows yet');
  });

  it('shows the empty state with templates and a New workflow link', async () => {
    const { el } = await render(fakeStore([]));
    expect(el.textContent).toContain('No workflows yet');
    expect(el.querySelector('a[href="/workflows/new"]')?.textContent).toContain('New workflow');
    expect(el.textContent).toContain('Start from a template');
    expect(el.textContent).toContain('Start from a template above, or build your own with up to 8 steps.');
    expect(el.querySelectorAll('.wf-template')).toHaveLength(4);
  });

  it('links every template to the prefilled new workflow page', async () => {
    const { el } = await render(fakeStore([]));
    const hrefs = Array.from(el.querySelectorAll<HTMLAnchorElement>('.wf-template')).map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual([
      '/workflows/new?template=weekly-summary',
      '/workflows/new?template=bill-check-before-payday',
      '/workflows/new?template=ask-before-sending-a-note',
      '/workflows/new?template=follow-up-later',
    ]);
    expect(el.querySelector('.wf-template')?.getAttribute('aria-label')).toBe('Use template: Weekly summary');
  });

  it('shows cards with name, status and trigger, and no invented run data', async () => {
    const { el } = await render(fakeStore([definition('a', { displayName: 'Friday wrap-up' }), definition('b', { displayName: 'Heat pump follow-up', latestRevisionId: null })]));
    const cards = Array.from(el.querySelectorAll<HTMLAnchorElement>('.wf-card'));
    expect(cards.map((card) => card.querySelector('h3')?.textContent?.trim())).toEqual(['Friday wrap-up', 'Heat pump follow-up']);
    expect(cards[0].getAttribute('href')).toBe('/workflows/a');
    expect(cards[0].textContent).toContain('Active');
    expect(cards[0].textContent).toContain('You start it with Run now');
    expect(cards[1].textContent).toContain('Draft');
    expect(el.textContent).not.toMatch(/Last run|Never run|\d+ steps ·/);
    expect(el.textContent).toContain('2 workflows');
    expect(el.textContent).toContain('Start from a template');
  });

  it('replaces the cards with an error and retries on Try again', async () => {
    const store = fakeStore([], 'fail');
    const { fixture, el } = await render(store);
    expect(el.textContent).toContain('Workflows are unavailable');
    expect(el.textContent).toContain('Nothing was lost.');
    expect(el.querySelector('.wf-template')).toBeNull();
    const retry = Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    await fixture.whenStable();
    expect(store.load).toHaveBeenCalledTimes(2);
  });

  it('shows the session banner instead of the cards after a 401', async () => {
    const store = fakeStore([definition('a')]);
    const { fixture, el } = await render(store);
    store.errorStatus.set(401);
    fixture.detectChanges();
    expect(el.textContent).toContain('Your session ended');
    expect(el.textContent).toContain('Sign in again');
    expect(el.querySelector('.wf-card')).toBeNull();
  });
});

describe('workflow list helpers', () => {
  it('sorts most recent first, stopped last, and hides deleted workflows', () => {
    const sorted = sortWorkflowsForList([
      definition('old', { updatedAt: '2026-10-01T09:00:00Z' }),
      definition('stopped', { status: 'retired', updatedAt: '2026-11-20T09:00:00Z' }),
      definition('new', { updatedAt: '2026-11-10T09:00:00Z' }),
      definition('gone', { status: 'deleted', updatedAt: '2026-11-25T09:00:00Z' }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['new', 'old', 'stopped']);
  });

  it('labels stopped workflows and the last change in plain words', () => {
    const now = new Date(2026, 10, 26, 18, 0);
    expect(workflowCardView(definition('s', { status: 'retired' }), now)).toMatchObject({ status: 'Stopped', tone: 'neutral', stopped: true });
    expect(workflowUpdatedLabel(new Date(2026, 10, 26, 16, 2).toISOString(), now)).toBe('Updated today 16:02');
    expect(workflowUpdatedLabel(new Date(2026, 10, 23, 9, 0).toISOString(), now)).toBe('Updated Mon 23 Nov');
    expect(workflowUpdatedLabel('not a date', now)).toBe('');
    expect(workflowCardView(definition('blank', { displayName: '  ' }), now).name).toBe('Untitled workflow');
  });
});
