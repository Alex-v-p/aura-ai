import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchExtendPanelComponent } from './research-extend-panel.component';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { ResearchStore } from './research-store';
import { extensionChoices } from './research-view';

const admitted: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 4, modelCalls: 24 };
const maximum: ResearchBudget = { wallTimeSeconds: 900, fetchedSources: 30, searchRequests: 40, browserPages: 10, modelCalls: 60 };
const detail: ActiveResearchDetail = {
  id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'auto', stage: 'terminal', outcome: 'budget_exhausted', contentState: 'active', version: 4,
  capabilities: { canCancel: false, canExtend: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
  createdAt: '2026-11-20T16:30:00Z', updatedAt: '2026-11-20T16:42:00Z', finishedAt: '2026-11-20T16:42:00Z', question: 'Garden shed: do I need a building permit in my town?',
  admittedBudget: admitted, consumedBudget: { ...admitted }, extensionAccepted: false, sourceCount: 12, failureClass: null, artifactRefs: [], citations: [],
};

@Component({
  standalone: true,
  imports: [ResearchExtendPanelComponent],
  template: '<aura-research-extend-panel [detail]="detail" [maximum]="maximum()" (closed)="closed.push($event)" />',
})
class HostComponent { readonly detail = detail; readonly maximum = signal<ResearchBudget | null>(maximum); readonly closed: boolean[] = []; }

const flush = async () => { for (let index = 0; index < 4; index += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };

function setup(extend: ResearchApi['extend'] = vi.fn(async () => ({ ...detail, stage: 'fetching', outcome: null, extensionAccepted: true, version: 5 }))) {
  const api = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), get: vi.fn(), evidence: vi.fn(), extend, subscribe: vi.fn(() => () => undefined) } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: RESEARCH_API, useValue: api }] });
  const store = TestBed.inject(ResearchStore);
  store.selectedId.set(detail.id);
  store.selected.set(detail);
  const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (name: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === name) as HTMLButtonElement;
  const input = (key: string) => root.querySelector(`input[id$="-${key}"]`) as HTMLInputElement;
  const type = (key: string, value: string) => { const field = input(key); field.value = value; field.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  return { fixture, root, store, api, toast, button, input, type };
}

describe('ResearchExtendPanelComponent', () => {
  beforeAll(() => { const testBed = getTestBed(); if (!testBed.platform) testBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); });
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('offers the plain choices with the recommended one picked and sends its cumulative budget', async () => {
    const { root, api, toast, button, fixture } = setup();
    expect(root.querySelector('h3')?.textContent).toBe('Keep going once');
    expect(root.textContent).toContain('Give Aura a bit more room to finish. You can do this once for each research.');
    const choices = extensionChoices(admitted, maximum);
    const labels = Array.from(root.querySelectorAll('.opt b')).map((item) => item.textContent);
    expect(labels).toEqual(choices.map((choice) => choice.label));
    expect(labels).toEqual(['A little more', 'More', 'As much as allowed']);
    const checked = root.querySelector('input[type="radio"]:checked') as HTMLInputElement;
    expect(checked.value).toBe('more');
    expect(root.textContent).toContain('+10 sources');
    button('Keep going').click();
    await flush();
    fixture.detectChanges();
    expect(api.extend).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.extend).mock.calls[0]?.[1]).toBe(4);
    expect(vi.mocked(api.extend).mock.calls[0]?.[2]).toEqual(choices.find((choice) => choice.recommended)?.budget);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Aura is keeping going.' }));
    expect(fixture.componentInstance.closed).toEqual([true]);
  });

  it('sends the chosen option and mirrors it in the exact limits', async () => {
    const { root, api, button, input, fixture } = setup();
    const max = root.querySelector('input[type="radio"][value="max"]') as HTMLInputElement;
    max.click();
    fixture.detectChanges();
    expect(input('fetchedSources').value).toBe('30');
    expect(input('wallTimeSeconds').value).toBe('15');
    button('Keep going').click();
    await flush();
    expect(vi.mocked(api.extend).mock.calls[0]?.[2]).toEqual(maximum);
  });

  it('shows per-field limit errors for exact totals and does not send', async () => {
    const { root, api, button, type, fixture } = setup();
    expect(root.textContent).toContain('Sources to read (total)');
    expect(root.textContent).toContain('Totals for the whole research, including what was already used.');
    type('fetchedSources', '10');
    type('wallTimeSeconds', '20');
    expect(root.querySelector('input[type="radio"]:checked')).toBeNull();
    button('Keep going').click();
    await flush();
    fixture.detectChanges();
    expect(root.textContent).toContain('Needs to be more than the 12 already used.');
    expect(root.textContent).toContain("Can't be more than 15 for Standard.");
    expect(api.extend).not.toHaveBeenCalled();
    expect((root.querySelector('details') as HTMLDetailsElement).open).toBe(true);
  });

  it('shows the action error and keeps the panel open when the extend fails', async () => {
    const { root, button, fixture, toast } = setup(vi.fn(async () => { throw Object.assign(new Error('Aura could not complete that research action.'), { status: 409 }); }));
    button('Keep going').click();
    await flush();
    fixture.detectChanges();
    expect(root.textContent).toContain('Aura could not complete that research action.');
    expect(toast).not.toHaveBeenCalled();
    expect(fixture.componentInstance.closed).toEqual([]);
  });

  it('closes without changes on Keep current limit', () => {
    const { button, fixture, api } = setup();
    button('Keep current limit').click();
    expect(fixture.componentInstance.closed).toEqual([false]);
    expect(api.extend).not.toHaveBeenCalled();
  });
});
