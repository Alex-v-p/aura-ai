import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget, ResearchDetail, ResearchEvidencePage } from '@aura/aura-api-client';
import { CitationPassageService, CitationsPanelComponent } from '@aura/aura/interaction/conversations';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchDeleteDialogComponent } from './research-dialogs.component';
import { ResearchDrawerComponent } from './research-drawer.component';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStore } from './research-store';

const admitted: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 4, modelCalls: 24 };
const maximum: ResearchBudget = { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 10, modelCalls: 60 };
const ARTIFACT = '3f2b6c1e-8a4d-4b7e-9c1f-2d3e4f5a6b7c';
const ID = 'research-1';

function detail(overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return {
    id: ID, taskRef: { taskId: 'task-1' }, mode: 'auto', stage: 'fetching', outcome: null, contentState: 'active', version: 3,
    capabilities: { canCancel: true, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: new Date(Date.now() - 3 * 60_000).toISOString(), updatedAt: new Date().toISOString(), finishedAt: null,
    question: 'Best e-bikes under €2,000 for a 15 km commute', admittedBudget: admitted,
    consumedBudget: { wallTimeSeconds: 180, fetchedSources: 6, searchRequests: 9, browserPages: 1, modelCalls: 8 },
    extensionAccepted: false, sourceCount: 2, failureClass: null, artifactRefs: [], citations: [],
    ...overrides,
  };
}

const finished = (overrides: Partial<ActiveResearchDetail> = {}) => detail({
  stage: 'terminal', outcome: 'completed', finishedAt: new Date().toISOString(), capabilities: { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
  artifactRefs: [{ artifactId: ARTIFACT }],
  citations: [
    { kind: 'web', sourceId: 'c1', label: 'Heat pump or gas boiler: what does it cost in 2026?', url: 'https://research.example/costs', retrievedAt: '2026-11-26T10:00:00Z', locator: null },
    { kind: 'web', sourceId: 'c2', label: 'A private page', url: 'http://10.0.0.1/secret', retrievedAt: '2026-11-26T10:00:00Z', locator: null },
  ],
  ...overrides,
});

const evidence: ResearchEvidencePage = {
  items: [
    { sourceId: 'e1', label: 'ADAC e-bike test 2026', url: 'https://www.adac.de/test', publisher: null, retrievedAt: '2026-11-26T10:00:00Z', mediaType: 'text/html', extractionMethod: 'static', freshnessAt: null, locators: [] },
    { sourceId: 'e2', label: 'Bike lease through your employer', url: 'https://payroll.example/lease', publisher: null, retrievedAt: '2026-11-26T10:01:00Z', mediaType: 'text/html', extractionMethod: 'static', freshnessAt: null, locators: [] },
  ],
  nextCursor: null,
};

@Component({ standalone: true, imports: [ResearchDrawerComponent], template: '<aura-research-drawer [researchId]="id()" />' })
class HostComponent { readonly id = signal<string | null>(ID); }

const flush = async () => { for (let index = 0; index < 6; index += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };

async function setup(get: ResearchApi['get'], overrides: Partial<ResearchApi> = {}, before?: (store: ResearchStore) => void) {
  const api = {
    clearSession: vi.fn(), getSettings: vi.fn(async () => ({ version: 1, presets: [{ mode: 'auto', maximum, defaults: admitted }], updatedAt: '2026-11-26T10:00:00Z' })),
    replaceSettings: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), create: vi.fn(), get, evidence: vi.fn(async () => evidence),
    cancel: vi.fn(), extend: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), subscribe: vi.fn(() => () => undefined),
    artifact: vi.fn(async () => ({ id: ARTIFACT, contentState: 'active', title: 'Heat pumps vs gas boilers · Report', capabilities: { canPreview: true } })),
    artifactPreview: vi.fn(async () => ({ text: 'A hybrid heat pump is the safest step.\n\n- Running costs are lower [source:c1]\n- Grants need a certified installer [source:c2]' })),
    ...overrides,
  } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [
    provideRouter([]), { provide: RESEARCH_API, useValue: api },
    { provide: CitationPassageService, useValue: { passage: () => signal({ status: 'idle' }), load: () => undefined, refresh: () => undefined, retry: () => undefined, clear: () => undefined } },
  ] });
  const store = TestBed.inject(ResearchStore);
  before?.(store);
  // The page shell loads the depth presets; loadDetail no longer does.
  await store.loadSettings();
  await store.loadDetail(ID);
  await flush();
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await flush();
  fixture.detectChanges();
  const root = () => document.body.querySelector('aside.drawer') as HTMLElement;
  return { fixture, store, api, root };
}

describe('ResearchDrawerComponent', () => {
  beforeAll(() => { const testBed = getTestBed(); if (!testBed.platform) testBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); });
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows a running research with vertical steps and sources newest first', async () => {
    const { root, store, fixture } = await setup(vi.fn(async () => detail()));
    store.newSourceIds.set(new Set(['e2']));
    fixture.detectChanges();
    expect(root().querySelector('h2')?.textContent).toBe('Research');
    expect(root().textContent).toContain('Standard · started 3 minutes ago');
    expect(root().textContent).toContain('Reading sources · 6 of 12');
    const current = root().querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain('Reading sources');
    expect(current?.querySelector('.dot')?.textContent?.trim()).toBe('3');
    expect(root().querySelectorAll('.vsteps li.done')).toHaveLength(2);
    expect(root().textContent).toContain('9 searches so far');
    const rows = Array.from(root().querySelectorAll('.srcs li'));
    expect(rows.map((row) => row.querySelector('a')?.textContent)).toEqual([
      'Source 2: Bike lease through your employer (opens in a new tab)', 'Source 1: ADAC e-bike test 2026 (opens in a new tab)',
    ]);
    expect(rows[0].textContent).toContain('just added');
    expect(rows[1].textContent).not.toContain('just added');
    expect(rows[1].querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(rows[1].querySelector('a')?.getAttribute('target')).toBe('_blank');
    expect(root().textContent).toContain("It keeps going if you leave this page. You'll find the report here and in Made by Aura when it's done.");
    expect(Array.from(root().querySelectorAll('button')).some((button) => button.textContent?.trim() === 'Stop research')).toBe(true);
    expect(root().textContent).toContain('3 of 5 min');
    expect(root().querySelector('a[href="/tasks/task-1"]')?.textContent).toBe('Open this task in Tasks');
  });

  it('says no sources yet while planning and shows the stream banners', async () => {
    const { root, store, fixture } = await setup(vi.fn(async () => detail({ stage: 'planning', sourceCount: 0 })), { evidence: vi.fn(async () => ({ items: [], nextCursor: null })) });
    expect(root().textContent).toContain('No sources yet. They appear here as Aura reads them.');
    store.streamState.set('gap');
    fixture.detectChanges();
    expect(root().textContent).toContain('Reconnecting to live updates…');
    const refresh = vi.spyOn(store, 'refreshSelected').mockImplementation(() => undefined);
    store.errors.set({ stale: 'Research is stale; refresh to reconcile.' });
    fixture.detectChanges();
    expect(root().textContent).toContain('This progress may be out of date');
    expect(root().textContent).not.toContain('Reconnecting to live updates…');
    (Array.from(root().querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Refresh') as HTMLButtonElement).click();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows the finished banner until dismissed and opens findings in the citations panel', async () => {
    const { root, store, fixture } = await setup(vi.fn(async () => finished()));
    expect(root().querySelector('h2')?.textContent).toBe('Report');
    const banner = root().querySelector('aura-status-message') as HTMLElement;
    expect(banner.textContent).toContain('Research finished');
    expect(banner.textContent?.replace(/\s+/g, ' ')).toContain('2 sources, 2 key findings. Saved to Made by Aura.');
    expect(root().textContent).toContain('A hybrid heat pump is the safest step.');
    const refs = Array.from(root().querySelectorAll<HTMLButtonElement>('.findings button.ref'));
    expect(refs.map((ref) => ref.getAttribute('aria-label'))).toEqual(['Source 1, show where this came from', 'Source 2, show where this came from']);
    expect(root().querySelector('.findings a')).toBeNull();
    const panel = () => fixture.debugElement.query(By.directive(CitationsPanelComponent)).componentInstance as CitationsPanelComponent;
    refs[1].click();
    fixture.detectChanges();
    expect(panel().open).toBe(true);
    expect(panel().activeKey).toBe('web:c2');
    panel().closed.emit();
    fixture.detectChanges();
    expect(panel().open).toBe(false);
    const unsafe = root().querySelectorAll('.srcs li')[1] as HTMLElement;
    expect(unsafe.textContent).toContain('Source unavailable');
    expect(unsafe.textContent).toContain('The link was removed for safety.');
    expect(unsafe.querySelector('a')).toBeNull();
    expect(root().querySelector(`a[href="/artifacts/${ARTIFACT}"]`)).not.toBeNull();
    expect(root().textContent).toContain('Heat pumps vs gas boilers · Report');
    (banner.querySelector('button[aria-label="Dismiss"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(store.dismissedBanners().has(ID)).toBe(true);
    expect(root().textContent).not.toContain('Research finished');
    expect(root().textContent).toContain('Saved to Made by Aura');
  });

  it('shows the first five sources and the rest in place', async () => {
    const citations = Array.from({ length: 7 }, (_, index) => ({ kind: 'web' as const, sourceId: `c${index}`, label: `Source title ${index}`, url: `https://site${index}.example/page`, retrievedAt: '2026-11-26T10:00:00Z', locator: null }));
    const { root, fixture } = await setup(vi.fn(async () => finished({ citations })));
    expect(root().querySelectorAll('.srcs li')).toHaveLength(5);
    const more = Array.from(root().querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Show all 7 sources') as HTMLButtonElement;
    more.click();
    fixture.detectChanges();
    expect(root().querySelectorAll('.srcs li')).toHaveLength(7);
  });

  it('says the report is unavailable when it was deleted from Made by Aura', async () => {
    const { root } = await setup(vi.fn(async () => finished({ citations: [] })), { artifact: vi.fn(async () => ({ id: ARTIFACT, contentState: 'deleted', title: null, capabilities: { canPreview: false } })) } as Partial<ResearchApi>);
    expect(root().textContent).toContain('Report unavailable');
    expect(root().textContent).toContain('It was deleted from Made by Aura.');
    expect(root().textContent).toContain('No sources were collected for this research.');
    expect(root().textContent).toContain('2 sources.');
    expect(root().textContent).not.toContain('Saved to Made by Aura');
  });

  it('opens the Keep going panel when a list row asked for it', async () => {
    const partly = detail({ stage: 'terminal', outcome: 'budget_exhausted', finishedAt: new Date().toISOString(), capabilities: { canCancel: false, canExtend: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false } });
    const { root, store } = await setup(vi.fn(async () => partly), {}, (store) => store.pendingAction.set({ id: ID, action: 'extend' }));
    expect(root().textContent).toContain('Keep going once');
    expect(store.pendingAction()).toBeNull();
  });

  it('opens the delete confirmation when a list row asked for it', async () => {
    const { fixture, store } = await setup(vi.fn(async () => finished()), {}, (store) => store.pendingAction.set({ id: ID, action: 'delete' }));
    expect(fixture.debugElement.query(By.directive(ResearchDeleteDialogComponent)).componentInstance.open).toBe(true);
    expect(store.pendingAction()).toBeNull();
  });

  it('shows the load error with Try again, and not found for a 404', async () => {
    const failure = Object.assign(new Error('Research details are unavailable.'), { status: 503 });
    const get = vi.fn(async (): Promise<ResearchDetail> => { throw failure; });
    const { root, fixture } = await setup(get);
    expect(root().textContent).toContain("This research didn't load");
    expect(root().textContent).toContain("Aura couldn't reach the research service.");
    get.mockImplementation(async () => { throw Object.assign(new Error('missing'), { status: 404 }); });
    (Array.from(root().querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Try again') as HTMLButtonElement).click();
    expect(get).toHaveBeenCalledTimes(2);
    await flush();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('aura-research-not-found')).not.toBeNull();
  });

  it('shows no access for a 403 on this research without signing out', async () => {
    const get = vi.fn(async (): Promise<ResearchDetail> => { throw Object.assign(new Error('denied'), { status: 403 }); });
    const { fixture } = await setup(get);
    expect(fixture.nativeElement.querySelector('aura-research-no-access')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('aura-research-signed-out')).toBeNull();
  });
});
