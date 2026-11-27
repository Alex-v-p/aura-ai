import { readFileSync } from 'node:fs';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ActiveResearchDetail, ResearchAdmission } from '@aura/aura-api-client';
import { AuraToastService, ButtonComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResearchDraftStore } from './research-draft';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchPageComponent } from './research-page.component';
import { ResearchStore } from './research-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const view = readFileSync('libs/aura/knowledge/research/src/lib/research-view.ts', 'utf8');
const conversation = readFileSync('libs/aura/interaction/conversations/src/lib/conversation-store.ts', 'utf8');
const pageSource = readFileSync('libs/aura/knowledge/research/src/lib/research-page.component.ts', 'utf8');

// The child parts are owned and tested separately; the shell is tested with stand-ins that keep
// their selectors and inputs.
@Component({ selector: 'aura-research-start', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '<p>start box</p>' })
class StartStub {}
@Component({ selector: 'aura-research-list', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '<p>list</p><a class="t" href="/research/11111111-1111-4111-8111-111111111111">row</a>' })
class ListStub { @Input() selectedId: string | null = null; }
@Component({ selector: 'aura-research-drawer', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
class DrawerStub { @Input() researchId: string | null = null; }
@Component({ selector: 'aura-research-signed-out', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '<p>signed out</p>' })
class SignedOutStub { @Input() context: 'page' | 'drawer' = 'page'; }
@Component({ standalone: true, template: '<p>elsewhere</p>' })
class ElsewhereComponent {}

const budget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 2, modelCalls: 4 };
const RESEARCH_ID = '11111111-1111-4111-8111-111111111111';
const admission: ResearchAdmission = { researchId: RESEARCH_ID, taskRef: { taskId: 'task-1' }, mode: 'auto', admissionState: 'admitted', admittedBudget: budget, version: 1, createdAt: '2026-11-26T10:00:00Z' };
const detail: ActiveResearchDetail = {
  id: RESEARCH_ID, taskRef: { taskId: 'task-1' }, mode: 'auto', stage: 'fetching', outcome: null, contentState: 'active', version: 1,
  capabilities: { canCancel: true, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
  createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:00:00Z', finishedAt: null, question: 'Best e-bikes under €2,000 for a 15 km commute',
  admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: 0, failureClass: null, artifactRefs: [], citations: [],
};

function fakeApi(): ResearchApi {
  return {
    clearSession: vi.fn(), getSettings: vi.fn(async () => ({ version: 1, presets: [], updatedAt: '2026-11-26T10:00:00Z' })), replaceSettings: vi.fn(),
    list: vi.fn(async () => ({ items: [], nextCursor: null })), create: vi.fn(async () => admission), get: vi.fn(async () => detail),
    evidence: vi.fn(async () => ({ items: [], nextCursor: null })), cancel: vi.fn(), extend: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
  } as unknown as ResearchApi;
}

async function setup(url = '/research') {
  const api = fakeApi();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'research', component: ResearchPageComponent },
        { path: 'research/:id', component: ResearchPageComponent },
        { path: 'documents', component: ElsewhereComponent },
        { path: 'tasks', component: ElsewhereComponent },
      ]),
      { provide: RESEARCH_API, useValue: api },
    ],
  });
  TestBed.overrideComponent(ResearchPageComponent, { set: { imports: [PageComponent, PageHeaderComponent, ButtonComponent, StartStub, ListStub, DrawerStub, SignedOutStub] } });
  const store = TestBed.inject(ResearchStore);
  const draft = TestBed.inject(ResearchDraftStore);
  const toast = TestBed.inject(AuraToastService);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  harness.detectChanges();
  return { api, store, draft, toast, harness, el: harness.routeNativeElement as HTMLElement };
}

const settle = async (harness: RouterTestingHarness) => { await new Promise((resolve) => setTimeout(resolve, 0)); harness.detectChanges(); };

describe('ResearchPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('keeps the research browser boundary validator aligned with conversation policy', () => {
    for (const policy of ['length > 2048', "url.protocol !== 'https:'", "url.port !== '' && url.port !== '443'", 'url.username || url.password', 'url.search || url.hash', '0xfc00', '0xfe80', '0xfec0', '0xff00', '0x2001, 0x0db8']) {
      expect(view, `research validator missing ${policy}`).toContain(policy);
      expect(conversation, `conversation validator missing ${policy}`).toContain(policy);
    }
    expect(view).toContain('researchOpaqueUuidPattern');
    expect(view).toContain('researchRetrievedAtPattern');
    expect(conversation).toContain('opaqueUuidPattern');
    expect(conversation).toContain('retrievedAtPattern');
  });

  it('shows the Library header with the hub tabs, Research current', async () => {
    const { el } = await setup();
    expect(el.querySelector('aura-page aura-page-header')).not.toBeNull();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Library');
    expect(el.textContent).toContain('Your files, research reports and things Aura made for you.');
    const nav = el.querySelector('nav[aria-label="Library sections"]');
    expect(nav).not.toBeNull();
    const links = Array.from(nav!.querySelectorAll('a'));
    expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([['Files', '/documents'], ['Research', '/research'], ['Made by Aura', '/artifacts']]);
    expect(links.find((link) => link.getAttribute('aria-current') === 'page')?.textContent?.trim()).toBe('Research');
  });

  it('keeps the shell as the only main landmark', async () => {
    const { el } = await setup();
    expect(el.querySelector('main')).toBeNull();
    expect(pageSource).not.toMatch(/<main\b/);
  });

  it('loads the list and the depth settings on entry and shows the start box and list', async () => {
    const { api, el, harness } = await setup();
    await settle(harness);
    expect(api.list).toHaveBeenCalledWith({ limit: 20 }, expect.any(AbortSignal));
    expect(api.getSettings).toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(el.querySelector('aura-research-start')).not.toBeNull();
    expect(el.querySelector('aura-research-list')).not.toBeNull();
    expect(harness.fixture.debugElement.query(By.directive(DrawerStub)).componentInstance.researchId).toBeNull();
  });

  it('opens the report drawer from the :id route', async () => {
    const { api, store, harness } = await setup(`/research/${RESEARCH_ID}`);
    await settle(harness);
    expect(api.get).toHaveBeenCalledWith(RESEARCH_ID, expect.any(AbortSignal));
    expect(store.selected()?.id).toBe(RESEARCH_ID);
    expect(harness.fixture.debugElement.query(By.directive(DrawerStub)).componentInstance.researchId).toBe(RESEARCH_ID);
    expect(harness.fixture.debugElement.query(By.directive(ListStub)).componentInstance.selectedId).toBe(RESEARCH_ID);
  });

  it('New research focuses the start box', async () => {
    const { el, draft, harness } = await setup();
    const button = Array.from(el.querySelectorAll('button')).find((candidate) => candidate.textContent?.trim() === 'New research');
    expect(button).toBeDefined();
    button!.click();
    harness.detectChanges();
    expect(draft.focusRequest()).toBe(1);
  });

  it('announces "Research started." once, only on the admitted research route', async () => {
    const { store, toast, harness } = await setup();
    await store.create({ question: 'Best e-bikes', mode: 'auto' });
    expect(toast.toasts()).toEqual([]);
    await harness.navigateByUrl(`/research/${RESEARCH_ID}`);
    harness.detectChanges();
    expect(toast.toasts().map((item) => [item.message, item.actionLabel])).toEqual([['Research started.', 'See in Tasks']]);
    await harness.navigateByUrl('/research');
    await harness.navigateByUrl(`/research/${RESEARCH_ID}`);
    expect(toast.toasts()).toHaveLength(1);
    toast.clear();
  });

  it('clears the draft after a start is admitted', async () => {
    const { store, draft, harness } = await setup();
    draft.question.set('Typed question');
    harness.detectChanges();
    expect(draft.question()).toBe('Typed question');
    await store.create({ question: 'Typed question', mode: 'auto' });
    harness.detectChanges();
    await settle(harness);
    expect(draft.question()).toBe('');
  });

  it('clears the draft when the session resets', async () => {
    const { store, draft, harness } = await setup();
    draft.question.set('Typed question');
    store.resetSessionState();
    harness.detectChanges();
    await settle(harness);
    expect(draft.question()).toBe('');
  });

  it('keeps the draft when a start is rejected', async () => {
    const { api, store, draft, harness } = await setup();
    vi.mocked(api.create).mockRejectedValueOnce(Object.assign(new Error('Aura could not start research.'), { status: 503 }));
    draft.question.set('Typed question');
    await store.create({ question: 'Typed question', mode: 'auto' });
    await settle(harness);
    expect(draft.question()).toBe('Typed question');
    expect(store.errorFor('create')).toBe('Aura could not start research.');
  });

  it('keeps the draft between /research and /research/:id and clears it when leaving Research', async () => {
    const { store, draft, harness } = await setup();
    await settle(harness);
    draft.question.set('Half typed');
    await harness.navigateByUrl(`/research/${RESEARCH_ID}`);
    await settle(harness);
    expect(draft.question()).toBe('Half typed');
    expect(store.listLoaded()).toBe(true);
    await harness.navigateByUrl('/documents');
    expect(draft.question()).toBe('');
    expect(store.listLoaded()).toBe(false);
    expect(store.selectedId()).toBeNull();
  });

  it('shows the signed-out state instead of the start box and list', async () => {
    const { store, el, harness } = await setup();
    store.signedOut.set(true);
    harness.detectChanges();
    expect(el.querySelector('aura-research-signed-out')).not.toBeNull();
    expect(el.querySelector('aura-research-start')).toBeNull();
    expect(el.querySelector('aura-research-list')).toBeNull();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Library');
  });

  it('moves focus to the closed research row when the drawer closes, else to the page heading', async () => {
    const { harness } = await setup(`/research/${RESEARCH_ID}`);
    document.body.appendChild(harness.fixture.nativeElement);
    await settle(harness);
    await harness.navigateByUrl('/research');
    harness.detectChanges();
    await vi.waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('href')).toBe(`/research/${RESEARCH_ID}`));

    const other = '22222222-2222-4222-8222-222222222222';
    await harness.navigateByUrl(`/research/${other}`);
    await settle(harness);
    (document.activeElement as HTMLElement | null)?.blur();
    await harness.navigateByUrl('/research');
    harness.detectChanges();
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('library-research-heading'), { timeout: 2_000 });
    harness.fixture.nativeElement.remove();
  });
});
