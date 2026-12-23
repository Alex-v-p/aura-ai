import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget, ResearchCapabilities, ResearchPage, ResearchSummary } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchActions } from './research-actions';
import { researchRowMeta, researchRowTitle } from './research-list-row.component';
import { ResearchListComponent } from './research-list.component';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStore } from './research-store';

const caps = (over: Partial<ResearchCapabilities> = {}): ResearchCapabilities => ({ canCancel: false, canExtend: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false, ...over });
const budget = (fetchedSources: number): ResearchBudget => ({ wallTimeSeconds: 300, fetchedSources, searchRequests: 9, browserPages: 0, modelCalls: 4 });
const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

function summary(id: string, over: Partial<ResearchSummary> = {}): ResearchSummary {
  return { id, taskRef: { taskId: `task-${id}` }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 1, capabilities: caps(), createdAt: minutesAgo(60), updatedAt: minutesAgo(30), finishedAt: minutesAgo(30), ...over } as ResearchSummary;
}
function detailOf(item: ResearchSummary, over: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return { ...item, contentState: 'active', question: `Question ${item.id}`, admittedBudget: budget(12), consumedBudget: budget(6), extensionAccepted: false, sourceCount: 6, failureClass: null, artifactRefs: [], citations: [], ...over } as ActiveResearchDetail;
}

const running = summary('run', { stage: 'fetching', outcome: null, finishedAt: null, createdAt: minutesAgo(3), capabilities: caps({ canCancel: true }) });
const finished = summary('fin', { mode: 'deep', finishedAt: minutesAgo(1) });
const partly = summary('part', { outcome: 'budget_exhausted', capabilities: caps({ canExtend: true }) });
const failed = summary('fail', { outcome: 'failed', capabilities: caps({ canDelete: true }) });
const deleted = summary('gone', { contentState: 'deleted' });
const details: Record<string, ActiveResearchDetail> = {
  run: detailOf(running, { question: 'Best e-bikes under €2,000 for a 15 km commute' }),
  fin: detailOf(finished, { question: 'Heat pumps vs gas boilers for a 1970s house', sourceCount: 9 }),
  part: detailOf(partly, { question: 'Garden shed permit', consumedBudget: budget(12), sourceCount: 12 }),
  fail: detailOf(failed, { question: 'Daycare options', failureClass: 'provider_unavailable' }),
};

interface Harness { fixture: ComponentFixture<ResearchListComponent>; api: Record<string, ReturnType<typeof vi.fn>>; el: HTMLElement; store: ResearchStore }

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
}

async function setup(list: ResearchApi['list'], options: { selectedId?: string | null; get?: ResearchApi['get']; load?: boolean } = {}): Promise<Harness> {
  const api = {
    clearSession: vi.fn(), getSettings: vi.fn(), replaceSettings: vi.fn(), create: vi.fn(), evidence: vi.fn(), cancel: vi.fn(), extend: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), subscribe: vi.fn(() => () => undefined),
    list: vi.fn(list),
    get: vi.fn(options.get ?? (async (id: string) => { const detail = details[id]; if (!detail) throw Object.assign(new Error('missing'), { status: 404 }); return detail; })),
  };
  TestBed.configureTestingModule({ imports: [ResearchListComponent], providers: [provideRouter([]), { provide: RESEARCH_API, useValue: api }] });
  const store = TestBed.inject(ResearchStore);
  const fixture = TestBed.createComponent(ResearchListComponent);
  fixture.componentRef.setInput('selectedId', options.selectedId ?? null);
  fixture.detectChanges();
  if (options.load !== false) { void store.load(); await settle(fixture); }
  return { fixture, api, el: fixture.nativeElement as HTMLElement, store };
}

const page = (items: ResearchSummary[], nextCursor: string | null = null): ResearchPage => ({ items, nextCursor });
const rows = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('aura-research-list-row'));
const row = (el: HTMLElement, id: string) => rows(el).find((item) => item.querySelector('a.t')?.getAttribute('href') === `/research/${id}`)!;
const buttons = (scope: HTMLElement) => Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).map((button) => button.textContent?.trim());
const text = (scope: Element | null | undefined) => (scope?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('ResearchListComponent', () => {
  beforeAll(() => { if (!getTestBed().platform) getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); });
  afterEach(() => TestBed.resetTestingModule());

  it('shows the heading, See in Tasks and a row per research', async () => {
    const { el } = await setup(async () => page([running, finished, partly, failed, deleted]));
    expect(text(el.querySelector('h2'))).toBe('Your research');
    expect(el.querySelector('a.tasks')?.getAttribute('href')).toBe('/tasks');
    expect(rows(el)).toHaveLength(5);
  });

  it('uses the question when the detail loaded and an honest fallback when it did not', async () => {
    const plain = summary('nodetail', { mode: 'quick' });
    const { el } = await setup(async () => page([finished, plain, deleted]));
    expect(text(row(el, 'fin').querySelector('a.t'))).toBe('Heat pumps vs gas boilers for a 1970s house');
    expect(row(el, 'fin').querySelector('aura-truncate')?.getAttribute('title')).toBe('Heat pumps vs gas boilers for a 1970s house');
    expect(text(row(el, 'nodetail').querySelector('a.t'))).toBe('Quick research');
    expect(text(row(el, 'gone').querySelector('a.t'))).toBe('Deleted research');
    expect(researchRowTitle(summary('x', { mode: 'auto' }), null)).toBe('Standard research');
  });

  it('shows the status pill and meta line for each status', async () => {
    const { el } = await setup(async () => page([running, finished, partly, failed, deleted]));
    const pill = (id: string) => text(row(el, id).querySelector('aura-pill'));
    const meta = (id: string) => text(row(el, id).querySelector('.s'));
    expect(pill('run')).toBe('Running');
    expect(meta('run')).toBe('Standard · started 3 minutes ago');
    expect(pill('fin')).toBe('Finished');
    expect(meta('fin')).toMatch(/^Deep · finished today \d\d:\d\d · 9 sources$/);
    expect(pill('part')).toBe('Partly done');
    expect(meta('part')).toMatch(/^Standard · .+ · used all 12 sources before it was done$/);
    expect(pill('fail')).toBe("Didn't finish");
    expect(meta('fail')).toMatch(/· the web search service wasn't reachable$/);
    expect(pill('gone')).toBe('Deleted');
  });

  it('formats board meta lines for past days and tombstones', () => {
    const now = new Date(2026, 10, 26, 12, 0);
    const friday = new Date(2026, 10, 20, 10, 0).toISOString();
    const item = summary('p', { outcome: 'budget_exhausted', finishedAt: friday, updatedAt: friday });
    expect(researchRowMeta(item, detailOf(item, { consumedBudget: budget(12) }), now)).toBe('Standard · Friday 20 Nov · used all 12 sources before it was done');
    expect(researchRowMeta(item, null, now)).toBe('Standard · Friday 20 Nov');
    const done = summary('q', { mode: 'quick', finishedAt: new Date(2026, 10, 23, 9, 0).toISOString() });
    expect(researchRowMeta(done, detailOf(done, { sourceCount: 5 }), now)).toBe('Quick · Monday 23 Nov · 5 sources');
    expect(researchRowMeta(done, null, now)).toBe('Quick · Monday 23 Nov');
    const gone = summary('g', { contentState: 'deleted', updatedAt: new Date(2026, 10, 12, 9, 0).toISOString() });
    expect(researchRowMeta(gone, null, now)).toBe('Deleted 12 Nov');
    expect(researchRowMeta(summary('d', { contentState: 'deletion_pending' }), null, now)).toBe('Deleting… · the question and sources are already removed');
  });

  it('shows running progress with steps and a Stop that opens the stop dialog', async () => {
    const { el, fixture } = await setup(async () => page([running]));
    const status = row(el, 'run').querySelector('[role="status"]');
    expect(status?.getAttribute('aria-label')).toBe('Reading sources, 6 of 12');
    expect(text(status?.querySelector('.headline'))).toBe('Reading sources · 6 of 12');
    expect(Array.from(status!.querySelectorAll('.steps li:not(.sep)')).map((li) => `${li.className}:${text(li)}`)).toEqual(['done:Planning', 'done:Searching', 'now:Reading sources', 'todo:Checking facts', 'todo:Writing report']);
    expect(text(el)).not.toContain('minutes left');
    const stop = Array.from(row(el, 'run').querySelectorAll('button')).find((button) => text(button) === 'Stop')!;
    stop.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.stopTarget()?.id).toBe('run');
    expect(fixture.componentInstance.stopSourceCount()).toBe(6);
  });

  it('shows row actions only when they are allowed', async () => {
    const noStop = summary('run2', { stage: 'planning', outcome: null, finishedAt: null, createdAt: minutesAgo(1) });
    const partial = summary('partial', { outcome: 'partial' });
    details['partial'] = detailOf(partial);
    const { el } = await setup(async () => page([running, noStop, finished, partly, partial, failed, deleted]));
    expect(buttons(row(el, 'run'))).toEqual(['Stop']);
    expect(buttons(row(el, 'run2'))).toEqual([]);
    expect(row(el, 'run2').querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Planning, step 1 of 5');
    expect(buttons(row(el, 'fin'))).toEqual([]);
    expect(buttons(row(el, 'part'))).toEqual(['Keep going (once)']);
    expect(text(row(el, 'part').querySelector('a.link'))).toBe('Open partial report');
    expect(buttons(row(el, 'partial'))).toEqual([]);
    expect(row(el, 'partial').querySelector('a.link')?.getAttribute('href')).toBe('/research/partial');
    expect(buttons(row(el, 'fail'))).toEqual(['Try again', 'Delete']);
    expect(buttons(row(el, 'gone'))).toEqual([]);
  });

  it('routes row actions through ResearchActions', async () => {
    const { el, fixture } = await setup(async () => page([partly, failed]));
    const actions = TestBed.inject(ResearchActions);
    const keepGoing = vi.spyOn(actions, 'keepGoing').mockImplementation(() => undefined);
    const tryAgain = vi.spyOn(actions, 'tryAgain').mockResolvedValue(true);
    const remove = vi.spyOn(actions, 'delete').mockImplementation(() => undefined);
    const click = (id: string, label: string) => Array.from(row(el, id).querySelectorAll('button')).find((button) => text(button) === label)!.click();
    click('part', 'Keep going (once)');
    click('fail', 'Try again');
    click('fail', 'Delete');
    await settle(fixture);
    expect(keepGoing).toHaveBeenCalledWith('part');
    expect(tryAgain).toHaveBeenCalledWith(expect.objectContaining({ id: 'fail' }));
    expect(remove).toHaveBeenCalledWith('fail');
  });

  it('marks the selected row', async () => {
    const { el } = await setup(async () => page([finished, partly]), { selectedId: 'part' });
    expect(row(el, 'part').classList).toContain('sel');
    expect(row(el, 'part').querySelector('a.t')?.getAttribute('aria-current')).toBe('true');
    expect(row(el, 'fin').querySelector('a.t')?.getAttribute('aria-current')).toBeNull();
  });

  it('shows the first-time empty state with the three steps', async () => {
    const { el } = await setup(async () => page([]));
    expect(text(el.querySelector('aura-empty-state h3'))).toBe('No research yet');
    expect(text(el)).toContain('It usually takes 2 to 15 minutes.');
    expect(Array.from(el.querySelectorAll('.how-t')).map(text)).toEqual(['1 · Ask', '2 · Aura reads', '3 · You get a report']);
    expect(el.querySelector('a.tasks')).toBeNull();
  });

  it('shows row skeletons while the list loads', async () => {
    const { el } = await setup(() => new Promise<ResearchPage>(() => undefined));
    expect(text(el.querySelector('aura-loading-state [role="status"]'))).toBe('Loading your research');
    expect(el.querySelector('aura-empty-state')).toBeNull();
  });

  it('shows the error with Try again that reloads the list', async () => {
    let fail = true;
    const { el, fixture, api } = await setup(async () => { if (fail) throw Object.assign(new Error('down'), { status: 503 }); return page([finished]); });
    expect(text(el.querySelector('aura-error-state h3'))).toBe("We couldn't load your research");
    expect(text(el)).toContain("Aura can't reach the research service. Nothing was lost.");
    fail = false;
    Array.from(el.querySelectorAll('button')).find((button) => text(button) === 'Try again')!.click();
    await settle(fixture);
    expect(api['list']).toHaveBeenCalledTimes(2);
    expect(rows(el)).toHaveLength(1);
    expect(el.querySelector('aura-error-state')).toBeNull();
  });

  it('loads older research on Show older research', async () => {
    const older = summary('old', { mode: 'quick' });
    const { el, fixture, api } = await setup(async (query) => query?.cursor ? page([older]) : page([finished], 'cursor-2'));
    const more = () => Array.from(el.querySelectorAll('button')).find((button) => text(button) === 'Show older research');
    more()!.click();
    await settle(fixture);
    expect(api['list']).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'cursor-2' }));
    expect(rows(el)).toHaveLength(2);
    expect(more()).toBeUndefined();
  });
});
