import { signal } from '@angular/core';
import { type ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { CitationPassageService, CitationsPanelComponent } from '@aura/aura/interaction/conversations';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchReportComponent } from './research-report.component';
import { ResearchRunningComponent } from './research-running.component';
import { ResearchStore } from './research-store';

const budget: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 0, modelCalls: 4 };
const ARTIFACT = '6c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';

function detail(overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return {
    id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 2,
    capabilities: { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:05:00Z', finishedAt: '2026-11-26T10:05:00Z', question: 'Which tent suits a windy coastal campsite?',
    admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: 2, failureClass: null, artifactRefs: [{ artifactId: ARTIFACT }],
    citations: [
      { kind: 'web', sourceId: 'src-1', label: 'Tent wind ratings explained', url: 'https://outdoors.example/wind', retrievedAt: '2026-11-26T10:01:00Z', locator: null },
      { kind: 'web', sourceId: 'src-2', label: 'A page on a private address', url: 'http://192.168.0.5/tents', retrievedAt: '2026-11-26T10:02:00Z', locator: null },
    ],
    ...overrides,
  } as ActiveResearchDetail;
}

function setup(kind: 'report' | 'running' = 'report') {
  const api = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), subscribe: vi.fn(() => () => undefined) } as unknown as ResearchApi;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: RESEARCH_API, useValue: api },
      { provide: CitationPassageService, useValue: { passage: () => signal({ status: 'idle' }), load: () => undefined, refresh: () => undefined, retry: () => undefined, clear: () => undefined } },
    ],
  });
  const store = TestBed.inject(ResearchStore);
  store.report.set({
    artifactId: ARTIFACT, available: true, title: 'Coastal tents · Report',
    parsed: { summary: ['A tunnel tent with a low profile is the safest pick.'], findings: [
      { text: 'Low tunnel tents shed wind best.', sourceIds: ['src-1', 'src-2'] },
      { text: 'Extra guy lines double stability.', sourceIds: ['src-2'] },
    ] },
  });
  const fixture: ComponentFixture<unknown> = kind === 'report' ? TestBed.createComponent(ResearchReportComponent) : TestBed.createComponent(ResearchRunningComponent);
  fixture.componentRef.setInput('detail', kind === 'report' ? detail() : detail({ stage: 'fetching', outcome: null, finishedAt: null }));
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const panel = () => fixture.debugElement.query(By.directive(CitationsPanelComponent))?.componentInstance as CitationsPanelComponent | undefined;
  return { fixture, root, store, panel };
}

describe('ResearchReportComponent citations', () => {
  beforeAll(() => { const testBed = getTestBed(); if (!testBed.platform) testBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); });
  afterEach(() => TestBed.resetTestingModule());

  it('turns [n] markers into buttons that open the panel at that source', () => {
    const { fixture, root, panel } = setup();
    const refs = Array.from(root.querySelectorAll<HTMLButtonElement>('.findings button.ref'));
    expect(refs.map((ref) => ref.textContent)).toEqual(['[1]', '[2]', '[2]']);
    expect(root.querySelector('.findings a')).toBeNull();
    expect(refs[1].getAttribute('type')).toBe('button');
    expect(refs[1].getAttribute('aria-haspopup')).toBe('dialog');
    expect(refs[1].getAttribute('aria-label')).toBe('Source 2, show where this came from');
    expect(panel()?.open).toBe(false);
    refs[1].click();
    fixture.detectChanges();
    expect(panel()?.open).toBe(true);
    expect(panel()?.activeKey).toBe('web:src-2');
    expect(panel()?.heading).toBe('Sources');
  });

  it('gives the panel every source with its claim, the safe link and the research id', () => {
    const { panel } = setup();
    const sources = panel()?.sources ?? [];
    expect(sources.map((source) => [source.key, source.number, source.claim])).toEqual([
      ['web:src-1', 1, 'Low tunnel tents shed wind best.'],
      ['web:src-2', 2, 'Low tunnel tents shed wind best.'],
    ]);
    expect(sources[0].ref).toEqual({ kind: 'web', sourceId: 'src-1', url: 'https://outdoors.example/wind', researchId: 'research-1', taskId: 'task-1' });
    expect(sources[1].ref).toMatchObject({ kind: 'web', url: null });
  });

  it('follows the panel to another source and closes when it closes', () => {
    const { fixture, root, panel } = setup();
    root.querySelector<HTMLButtonElement>('.findings button.ref')?.click();
    fixture.detectChanges();
    panel()?.activeKeyChange.emit('web:src-2');
    fixture.detectChanges();
    expect(panel()?.activeKey).toBe('web:src-2');
    panel()?.closed.emit();
    fixture.detectChanges();
    expect(panel()?.open).toBe(false);
  });

  it('opens the panel from the sources list, unsafe sources included', () => {
    const { fixture, root, panel } = setup();
    const titles = Array.from(root.querySelectorAll<HTMLButtonElement>('.srcs button.title'));
    expect(titles.map((title) => title.getAttribute('aria-label'))).toEqual([
      'Source 1: Tent wind ratings explained. Show the passage', 'Source 2: Source unavailable. Show the passage',
    ]);
    expect(titles[0].getAttribute('aria-haspopup')).toBe('dialog');
    expect(root.querySelector('.srcs a')).toBeNull();
    expect(root.querySelectorAll('.srcs li')[1].textContent).toContain('The link was removed for safety.');
    titles[0].click();
    fixture.detectChanges();
    expect(panel()?.open).toBe(true);
    expect(panel()?.activeKey).toBe('web:src-1');
  });

  it('keeps external links in the running view', () => {
    const { fixture, root, store } = setup('running');
    store.evidencePage.set({ items: [
      { sourceId: 'ev-1', label: 'Storm-proof tents tested', url: 'https://camping.example/storm', publisher: null, retrievedAt: '2026-11-26T10:01:00Z', mediaType: 'text/html', extractionMethod: 'static', freshnessAt: null, locators: [] },
    ], nextCursor: null });
    fixture.detectChanges();
    const link = root.querySelector<HTMLAnchorElement>('.srcs a');
    expect(link?.getAttribute('href')).toBe('https://camping.example/storm');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(root.querySelector('.srcs button.title')).toBeNull();
    expect(root.querySelector('aura-citations-panel')).toBeNull();
  });
});
