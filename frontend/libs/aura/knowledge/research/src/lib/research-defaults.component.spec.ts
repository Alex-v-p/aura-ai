import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ReplaceResearchSettingsRequest, ResearchSettings } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResearchDefaultsComponent } from './research-defaults.component';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStore } from './research-store';

const testBed = getTestBed();
if (!testBed.platform) testBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const SETTINGS: ResearchSettings = {
  version: 3,
  updatedAt: '2026-11-20T10:00:00Z',
  presets: [
    { mode: 'auto', maximum: { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 10, modelCalls: 60 }, defaults: { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 4, modelCalls: 24 } },
    { mode: 'quick', maximum: { wallTimeSeconds: 300, fetchedSources: 10, searchRequests: 12, browserPages: 3, modelCalls: 20 }, defaults: { wallTimeSeconds: 120, fetchedSources: 5, searchRequests: 6, browserPages: 0, modelCalls: 10 } },
    { mode: 'deep', maximum: { wallTimeSeconds: 1800, fetchedSources: 60, searchRequests: 80, browserPages: 20, modelCalls: 120 }, defaults: { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 10, modelCalls: 60 } },
    { mode: 'agent_led', maximum: { wallTimeSeconds: 1800, fetchedSources: 60, searchRequests: 80, browserPages: 20, modelCalls: 120 }, defaults: { wallTimeSeconds: 1200, fetchedSources: 40, searchRequests: 50, browserPages: 12, modelCalls: 80 } },
  ],
};

interface Harness { fixture: ComponentFixture<ResearchDefaultsComponent>; root: HTMLElement; api: ResearchApi; store: ResearchStore; flush: () => Promise<void> }

function setup(replaceSettings: ResearchApi['replaceSettings']): Harness {
  const api = {
    clearSession: vi.fn(), getSettings: vi.fn(async () => SETTINGS), replaceSettings, list: vi.fn(async () => ({ items: [], nextCursor: null })), create: vi.fn(), get: vi.fn(),
    evidence: vi.fn(), cancel: vi.fn(), extend: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), subscribe: vi.fn(() => () => undefined),
  } as unknown as ResearchApi;
  TestBed.configureTestingModule({ imports: [ResearchDefaultsComponent], providers: [{ provide: RESEARCH_API, useValue: api }, provideRouter([])] });
  const store = TestBed.inject(ResearchStore);
  store.settings.set(SETTINGS);
  const fixture = TestBed.createComponent(ResearchDefaultsComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const flush = async () => {
    for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  };
  return { fixture, root: fixture.nativeElement as HTMLElement, api, store, flush };
}

function type(h: Harness, id: string, value: string): void {
  const input = h.root.querySelector(`#${id}`) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  h.fixture.detectChanges();
}
const button = (h: Harness, text: string) => Array.from(h.root.querySelectorAll('button')).find((item) => item.textContent?.includes(text)) as HTMLButtonElement;

describe('ResearchDefaultsComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; vi.useRealTimers(); });

  it('shows one row per server preset with labelled cells and the server maximums', () => {
    const h = setup(vi.fn());
    expect(h.root.querySelector('h3')?.textContent).toBe('Your defaults');
    expect(h.root.textContent).toContain('You can go lower than the maximum your Aura allows, not higher.');
    const rows = Array.from(h.root.querySelectorAll('tbody th')).map((cell) => cell.textContent?.trim());
    expect(rows).toEqual(['Quick', 'Standard', 'Deep', 'Let Aura decide']);
    const columns = Array.from(h.root.querySelectorAll('thead th')).map((cell) => cell.textContent?.trim());
    expect(columns).toEqual(['Depth', 'Time limit (min)', 'Sources', 'Web searches', 'Browser pages', 'Thinking steps']);
    const time = h.root.querySelector('#research-default-quick-wallTimeSeconds') as HTMLInputElement;
    expect(time.value).toBe('2');
    expect(h.root.querySelector('label[for="research-default-quick-wallTimeSeconds"]')?.textContent?.trim()).toBe('Quick: Time limit');
    expect(h.root.querySelector('#research-default-quick-wallTimeSeconds-help')?.textContent).toBe('max 5');
    expect(h.root.querySelector('#research-default-auto-fetchedSources-help')?.textContent).toBe('max 30');
  });

  it('blocks saving above the maximum and highlights the field', async () => {
    const replace = vi.fn();
    const h = setup(replace);
    type(h, 'research-default-auto-fetchedSources', '45');
    expect(h.root.textContent).toContain("Can't be more than 30 for Standard.");
    button(h, 'Save defaults').click();
    await h.flush();
    expect(h.root.textContent).toContain('Fix the highlighted fields before saving.');
    expect(h.root.querySelector('#research-default-auto-fetchedSources')?.getAttribute('aria-invalid')).toBe('true');
    expect(replace).not.toHaveBeenCalled();
  });

  it('saves every preset with the current version and shows Saved for 4 seconds', async () => {
    const saved: ResearchSettings = { ...SETTINGS, version: 4 };
    const replace = vi.fn(async (_body: ReplaceResearchSettingsRequest) => saved);
    const h = setup(replace as unknown as ResearchApi['replaceSettings']);
    type(h, 'research-default-quick-fetchedSources', '4');
    type(h, 'research-default-quick-wallTimeSeconds', '1.5');
    button(h, 'Save defaults').click();
    h.fixture.detectChanges();
    expect(button(h, 'Saving…')).toBeTruthy();
    expect(button(h, 'Hide').disabled).toBe(true);
    await h.flush();
    const body = replace.mock.calls[0][0];
    expect(body.expectedVersion).toBe(3);
    expect(body.presets.map((preset) => preset.mode)).toEqual(['quick', 'auto', 'deep', 'agent_led']);
    expect(body.presets[0].defaults).toEqual({ wallTimeSeconds: 90, fetchedSources: 4, searchRequests: 6, browserPages: 0, modelCalls: 10 });
    expect(body.presets[1].defaults).toEqual(SETTINGS.presets[0].defaults);
    expect(h.store.settings()?.version).toBe(4);
    expect(h.root.querySelector('.saved')?.textContent).toContain('Saved');

    vi.useFakeTimers();
    type(h, 'research-default-quick-fetchedSources', '5');
    expect(h.root.querySelector('.saved')?.textContent?.trim()).toBe('');
  });

  it('hides Saved after 4 seconds', async () => {
    const replace = vi.fn(async () => ({ ...SETTINGS, version: 4 }));
    const h = setup(replace as unknown as ResearchApi['replaceSettings']);
    vi.useFakeTimers();
    button(h, 'Save defaults').click();
    await vi.advanceTimersByTimeAsync(10);
    h.fixture.detectChanges();
    expect(h.root.querySelector('.saved')?.textContent).toContain('Saved');
    await vi.advanceTimersByTimeAsync(4000);
    h.fixture.detectChanges();
    expect(h.root.querySelector('.saved')?.textContent?.trim()).toBe('');
  });

  it('shows the save error and keeps the typed values', async () => {
    const failure = Object.assign(new Error('conflict'), { status: 500 });
    const h = setup(vi.fn(async () => { throw failure; }));
    type(h, 'research-default-deep-modelCalls', '100');
    button(h, 'Save defaults').click();
    await h.flush();
    expect(h.root.textContent).toContain("Your defaults couldn't be saved");
    expect(h.root.textContent).toContain('Nothing changed. Try again.');
    expect((h.root.querySelector('#research-default-deep-modelCalls') as HTMLInputElement).value).toBe('100');
    expect(button(h, 'Try again')).toBeTruthy();
  });

  it('emits hide from the Hide button', () => {
    const h = setup(vi.fn());
    const hidden = vi.fn();
    h.fixture.componentInstance.hide.subscribe(hidden);
    button(h, 'Hide').click();
    expect(hidden).toHaveBeenCalled();
  });
});
