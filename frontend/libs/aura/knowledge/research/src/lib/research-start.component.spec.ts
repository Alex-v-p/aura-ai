import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router, provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchAdmission, ResearchSettings, ResearchSummary } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResearchDraftStore } from './research-draft';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStartComponent } from './research-start.component';
import { ResearchStore } from './research-store';

const testBed = getTestBed();
if (!testBed.platform) testBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const SETTINGS: ResearchSettings = {
  version: 3,
  updatedAt: '2026-11-20T10:00:00Z',
  presets: [
    { mode: 'quick', maximum: { wallTimeSeconds: 300, fetchedSources: 10, searchRequests: 12, browserPages: 3, modelCalls: 20 }, defaults: { wallTimeSeconds: 120, fetchedSources: 5, searchRequests: 6, browserPages: 0, modelCalls: 10 } },
    { mode: 'auto', maximum: { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 10, modelCalls: 60 }, defaults: { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 4, modelCalls: 24 } },
    { mode: 'deep', maximum: { wallTimeSeconds: 1800, fetchedSources: 60, searchRequests: 80, browserPages: 20, modelCalls: 120 }, defaults: { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 10, modelCalls: 60 } },
    { mode: 'agent_led', maximum: { wallTimeSeconds: 1800, fetchedSources: 60, searchRequests: 80, browserPages: 20, modelCalls: 120 }, defaults: { wallTimeSeconds: 1200, fetchedSources: 40, searchRequests: 50, browserPages: 12, modelCalls: 80 } },
  ],
};

const admission: ResearchAdmission = { researchId: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'auto', admissionState: 'admitted', admittedBudget: SETTINGS.presets[1].defaults, version: 1, createdAt: '2026-11-26T10:00:00Z' };

function apiMock(overrides: Partial<ResearchApi> = {}): ResearchApi {
  return {
    clearSession: vi.fn(), getSettings: vi.fn(async () => SETTINGS), replaceSettings: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })),
    create: vi.fn(async () => admission), get: vi.fn(async () => { throw new Error('not used'); }), evidence: vi.fn(), cancel: vi.fn(), extend: vi.fn(), delete: vi.fn(),
    retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), subscribe: vi.fn(() => () => undefined), ...overrides,
  } as unknown as ResearchApi;
}

interface Harness { fixture: ComponentFixture<ResearchStartComponent>; root: HTMLElement; api: ResearchApi; store: ResearchStore; draft: ResearchDraftStore; navigate: ReturnType<typeof vi.fn>; flush: () => Promise<void> }

function setup(options: { api?: Partial<ResearchApi>; settings?: ResearchSettings | null } = {}): Harness {
  const api = apiMock(options.api);
  TestBed.configureTestingModule({ imports: [ResearchStartComponent], providers: [{ provide: RESEARCH_API, useValue: api }, provideRouter([])] });
  const store = TestBed.inject(ResearchStore);
  const draft = TestBed.inject(ResearchDraftStore);
  const navigate = vi.fn(async () => true);
  vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(navigate);
  if (options.settings !== null) store.settings.set(options.settings ?? SETTINGS);
  const fixture = TestBed.createComponent(ResearchStartComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const flush = async () => {
    for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  };
  return { fixture, root: fixture.nativeElement as HTMLElement, api, store, draft, navigate, flush };
}

function type(h: Harness, selector: string, value: string): void {
  const control = h.root.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
  control.value = value;
  control.dispatchEvent(new Event('input'));
  h.fixture.detectChanges();
}
const startButton = (h: Harness) => Array.from(h.root.querySelectorAll('button')).find((button) => /Start research|Starting…/.test(button.textContent ?? '')) as HTMLButtonElement;
const reasonText = (h: Harness) => h.root.querySelector('#research-start-reason')?.textContent?.trim() ?? null;

describe('ResearchStartComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

  it('shows the start card with server depths and keeps Start disabled until there is a question', () => {
    const h = setup();
    expect(h.root.querySelector('#start-research h2')?.textContent).toContain('Start research');
    const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim();
    const depths = Array.from(h.root.querySelectorAll('.depth')).map((label) => [text(label.querySelector('b')), text(label.querySelector('span'))]);
    expect(depths).toEqual([['Quick', 'About 2 min · 5 sources'], ['Standard', 'About 5 min · 12 sources · recommended'], ['Deep', 'About 15 min · 30 sources']]);
    expect((h.root.querySelector('input[value="auto"]') as HTMLInputElement).checked).toBe(true);
    expect(startButton(h).disabled).toBe(true);
    expect(reasonText(h)).toBe('Type a question to start.');
    expect((Array.from(h.root.querySelectorAll('button')).find((b) => b.textContent?.includes('Discard draft')) as HTMLButtonElement).disabled).toBe(true);

    type(h, '#research-question', 'Which heat pump fits a 1970s house?');
    expect(startButton(h).disabled).toBe(false);
    expect(reasonText(h)).toBeNull();
  });

  it('shows the character counter from 1,800 characters and turns it red at 2,000', () => {
    const h = setup();
    type(h, '#research-question', 'a'.repeat(1799));
    expect(h.root.querySelector('.count')).toBeNull();
    type(h, '#research-question', 'a'.repeat(1940));
    expect(h.root.querySelector('.count')?.textContent).toBe('1,940 / 2,000');
    expect(h.root.querySelector('.count')?.classList.contains('full')).toBe(false);
    type(h, '#research-question', 'a'.repeat(2000));
    expect(h.root.querySelector('.count')?.classList.contains('full')).toBe(true);
    expect(h.root.querySelector('#research-question')?.getAttribute('maxlength')).toBe('2000');
  });

  it('shows field errors in Advanced and counts them in the Start reason', () => {
    const h = setup();
    type(h, '#research-question', 'Compare home batteries');
    type(h, '#research-limit-fetchedSources', '45');
    type(h, '#research-limit-modelCalls', '0');
    type(h, '#research-seeds', 'http://www.solarinfo.example/home-battery');
    expect(h.root.textContent).toContain("Can't be more than 30 for Standard.");
    expect(h.root.textContent).toContain('Needs to be at least 1.');
    expect(h.root.textContent).toContain('Use a public link that starts with https://');
    expect(h.root.querySelector('#research-limit-fetchedSources')?.getAttribute('aria-invalid')).toBe('true');
    expect(reasonText(h)).toBe('Fix 3 fields in Advanced to start.');
    expect(startButton(h).disabled).toBe(true);

    type(h, '#research-limit-fetchedSources', '20');
    type(h, '#research-limit-modelCalls', '10');
    type(h, '#research-seeds', 'https://www.solarinfo.example/home-battery');
    expect(reasonText(h)).toBeNull();
    expect(startButton(h).disabled).toBe(false);
  });

  it('shows the site count when the list is long and the whole-web help otherwise', () => {
    const h = setup();
    expect(h.root.textContent).toContain('Separate with commas. Leave empty to search the whole web.');
    type(h, '#research-domains', 'a.example, b.example, c.example, d.example, e.example');
    expect(h.root.textContent).toContain('5 sites');
  });

  it('hides the limits when Let Aura decide is on and sends agent_led with its defaults', async () => {
    const h = setup();
    type(h, '#research-question', 'Best e-bikes under 2000 euro');
    type(h, '#research-limit-fetchedSources', '45');
    const checkbox = h.root.querySelector('.check input') as HTMLInputElement;
    checkbox.click();
    h.fixture.detectChanges();
    expect(h.root.querySelector('#research-limit-fetchedSources')).toBeNull();
    expect(h.root.textContent).toContain('Limits are hidden');
    expect(reasonText(h)).toBeNull();
    startButton(h).click();
    await h.flush();
    expect(h.api.create).toHaveBeenCalledWith({ question: 'Best e-bikes under 2000 euro', mode: 'agent_led', budget: SETTINGS.presets[3].defaults }, undefined, expect.any(String));
  });

  it('submits the question, depth, limits, sites and links, then clears the draft and opens the research', async () => {
    const h = setup();
    type(h, '#research-question', '  Compare home batteries  ');
    (h.root.querySelector('input[value="deep"]') as HTMLInputElement).click();
    h.fixture.detectChanges();
    type(h, '#research-limit-wallTimeSeconds', '20');
    type(h, '#research-limit-fetchedSources', '40');
    type(h, '#research-domains', 'energysaver.example, consumertest.example');
    type(h, '#research-seeds', 'https://energysaver.example/a https://consumertest.example/b');
    startButton(h).click();
    await h.flush();
    expect(h.api.create).toHaveBeenCalledWith({
      question: 'Compare home batteries',
      mode: 'deep',
      budget: { wallTimeSeconds: 1200, fetchedSources: 40, searchRequests: 40, browserPages: 10, modelCalls: 60 },
      domains: ['energysaver.example', 'consumertest.example'],
      seedUrls: ['https://energysaver.example/a', 'https://consumertest.example/b'],
    }, undefined, expect.any(String));
    expect(h.navigate).toHaveBeenCalledWith(['/research', 'research-1']);
    expect(h.draft.question()).toBe('');
    expect(h.draft.mode()).toBe('auto');
  });

  it('keeps the question and shows the banner when the research could not start', async () => {
    const failure = Object.assign(new Error('admission unavailable'), { status: 503 });
    const h = setup({ api: { create: vi.fn(async () => { throw failure; }) } });
    type(h, '#research-question', 'Garden shed permit rules');
    startButton(h).click();
    h.fixture.detectChanges();
    expect(startButton(h).textContent).toContain('Starting…');
    await h.flush();
    expect(h.root.textContent).toContain("Aura couldn't start this research");
    expect(h.root.textContent).toContain('Your question and settings are kept. Try again in a moment.');
    expect((h.root.querySelector('#research-question') as HTMLTextAreaElement).value).toBe('Garden shed permit rules');
    expect(h.draft.question()).toBe('Garden shed permit rules');
    expect(h.navigate).not.toHaveBeenCalled();
    expect(startButton(h).disabled).toBe(false);
  });

  it('discards the draft without asking', () => {
    const h = setup();
    type(h, '#research-question', 'Something');
    (Array.from(h.root.querySelectorAll('button')).find((b) => b.textContent?.includes('Discard draft')) as HTMLButtonElement).click();
    h.fixture.detectChanges();
    expect(h.draft.question()).toBe('');
    expect((h.root.querySelector('#research-question') as HTMLTextAreaElement).value).toBe('');
  });

  it('shows the loading skeleton and the settings error with Try again', () => {
    const h = setup({ settings: null });
    h.store.settingsLoading.set(true);
    h.fixture.detectChanges();
    expect(h.root.querySelector('[role="status"]')?.textContent).toContain('Loading research settings');
    h.store.settingsLoading.set(false);
    h.store.errors.set({ settings: 'Research settings are unavailable.' });
    h.fixture.detectChanges();
    expect(h.root.textContent).toContain("Research options didn't load");
    expect(h.root.textContent).toContain("Aura can't show the start box right now. Your past research is still below.");
    (Array.from(h.root.querySelectorAll('button')).find((b) => b.textContent?.includes('Try again')) as HTMLButtonElement).click();
    expect(h.api.getSettings).toHaveBeenCalled();
  });

  it('shows the web research off banner when the newest research failed for that reason, keeping Start usable', () => {
    const h = setup();
    expect(h.root.textContent).not.toContain('Web research is turned off');
    const capabilities = { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false };
    const summary: ResearchSummary = { id: 'r-1', taskRef: { taskId: 't-1' }, mode: 'auto', stage: 'terminal', outcome: 'failed', contentState: 'active', version: 2, capabilities, createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:01:00Z', finishedAt: '2026-11-26T10:01:00Z' };
    const detail = { ...summary, contentState: 'active', question: 'Old question', admittedBudget: SETTINGS.presets[1].defaults, consumedBudget: SETTINGS.presets[1].defaults, extensionAccepted: false, sourceCount: 0, failureClass: 'provider_disabled', artifactRefs: [], citations: [] } as unknown as ActiveResearchDetail;
    h.store.page.set({ items: [summary], nextCursor: null });
    h.store.rowDetails.set({ 'r-1': detail });
    h.fixture.detectChanges();
    expect(h.root.textContent).toContain('Web research is turned off');
    expect(h.root.textContent).toContain("Your last research couldn't use the web because web research is turned off.");
    expect(h.root.textContent).toContain('New research may fail until the person who runs your Aura server turns it on.');
    const link = Array.from(h.root.querySelectorAll('a')).find((a) => a.textContent?.includes('Open Settings › Advanced')) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/settings/advanced');
    const banner = h.root.querySelector('aura-status-message') as HTMLElement;
    const card = h.root.querySelector('#start-research') as HTMLElement;
    expect(banner.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    type(h, '#research-question', 'New question');
    expect(startButton(h).disabled).toBe(false);
  });

  it('focuses the question when something asks for the start box', async () => {
    const h = setup();
    h.fixture.detectChanges();
    expect(document.activeElement).not.toBe(h.root.querySelector('#research-question'));
    h.draft.requestFocus();
    h.fixture.detectChanges();
    await h.flush();
    expect(document.activeElement).toBe(h.root.querySelector('#research-question'));
  });
});
