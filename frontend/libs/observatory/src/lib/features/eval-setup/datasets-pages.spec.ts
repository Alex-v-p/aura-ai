import type { Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObsDatasetPageComponent } from './dataset-page.component';
import { datasetUsageLine, ObsDatasetsPageComponent } from './datasets-page.component';
import { aCase, aDataset, aSuite, evalSetupTestProviders, fakeEvaluationStore, IDS, page, settle, type FakeEvaluationStore } from './eval-setup-testing';

const buttons = (root: ParentNode, text: string): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll('button')).filter((button) => button.textContent?.includes(text)) as HTMLButtonElement[];

describe('Test question sets (OBS-Q-07, OBS-Q-08, OBS-Q-15)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function render<T>(component: Type<T>, store: FakeEvaluationStore) {
    TestBed.configureTestingModule({ providers: evalSetupTestProviders(store) });
    const fixture = TestBed.createComponent(component);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('words usage lines', () => {
    expect(datasetUsageLine(aDataset(), ['Your question set checks'], false)).toBe('100 questions · Used by Your question set checks');
    expect(datasetUsageLine(aDataset({ sourceKind: 'synthetic', caseCount: 1 }), [], true))
      .toBe('1 question · Made up by Aura for trying things out · not used yet');
  });

  it('shows loading, then the error with Try again', async () => {
    const store = fakeEvaluationStore({ state: 'loading' });
    const { fixture, el } = render(ObsDatasetsPageComponent, store);
    await settle(fixture);
    expect(el.querySelector('aura-loading-state')).not.toBeNull();
    expect(el.querySelector('h1')?.textContent).toContain('Test question sets');
    expect(el.textContent).toContain('Back to Experiments and baselines');
    store.state.set('error');
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't load test question sets");
    buttons(el, 'Try again')[0].click();
    expect(store.calls.filter((call) => call.method === 'load').length).toBe(2);
  });

  it('shows the empty state and creates a sample set with a toast', async () => {
    const store = fakeEvaluationStore({ data: { datasets: page([]) } });
    const { fixture, el } = render(ObsDatasetsPageComponent, store);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    expect(el.textContent).toContain('No test question sets yet');
    buttons(el, 'Create sample set')[1].click();
    await settle(fixture);
    const create = store.calls.find((call) => call.method === 'createDataset');
    expect(create?.args[0]).toMatchObject({ sourceKind: 'synthetic', captureClassification: 'metadata_only', retentionMode: 'manual_only' });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Sample set created · 1 question.', actionLabel: 'See questions' }));
  });

  it('keeps the page and explains when creating fails', async () => {
    const store = fakeEvaluationStore({ data: { datasets: page([]) }, results: { createDataset: false } });
    const { fixture, el } = render(ObsDatasetsPageComponent, store);
    await settle(fixture);
    buttons(el, 'Create sample set')[0].click();
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't create the sample set");
  });

  it('lists sets with usage, a questions link and a delete confirm that stays open on error', async () => {
    const store = fakeEvaluationStore({ data: { datasets: page([aDataset()], 'next'), suites: page([aSuite()]) }, results: { delete: new Error('down') } });
    const { fixture, el } = render(ObsDatasetsPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('Your question set');
    expect(el.textContent).toContain('version 1.3.0');
    expect(el.textContent).toContain('Used by Your question set checks');
    expect(el.querySelector(`a[href="/more/experiments/datasets/${IDS.dataset}"]`)?.textContent).toContain('See questions');
    expect(el.textContent).toContain('Load more');
    buttons(el, 'Delete')[0].click();
    await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Delete “Your question set”?');
    expect(dialog.textContent).toContain('This set and its results');
    buttons(dialog, 'Delete set')[0].click();
    await settle(fixture);
    expect(store.calls.find((call) => call.method === 'delete')?.args).toEqual(['dataset', IDS.dataset]);
    expect(dialog.textContent).toContain('Nothing was deleted.');
    expect(buttons(dialog, 'Try again')).toHaveLength(1);
  });

  it('detail page loads the questions after the list and shows IDs truncated with the full ID as tooltip', async () => {
    const store = fakeEvaluationStore({ data: { datasets: page([aDataset()]), suites: page([aSuite()]) } });
    store.inspectDataset = (async (dataset: ReturnType<typeof aDataset>) => {
      store.calls.push({ method: 'inspectDataset', args: [dataset] });
      store.selectedDataset.set(dataset);
      store.data.update((data) => ({ ...data, cases: page([aCase()]) }));
      return true;
    }) as typeof store.inspectDataset;
    const { fixture, el } = render(ObsDatasetPageComponent, store);
    fixture.componentRef.setInput('datasetId', IDS.dataset);
    await settle(fixture);
    await settle(fixture);
    expect(el.querySelector('h1')?.textContent).toContain('Your question set · version 1.3.0');
    expect(el.textContent).toContain('Back to Test question sets');
    expect(el.textContent).toContain('Question text is stored privately');
    expect(el.textContent).toContain('Question 1');
    expect(el.querySelector(`span[title="${IDS.case1}"]`)?.textContent).toBe('7b0e55d1…');
    expect(store.calls.filter((call) => call.method === 'inspectDataset')).toHaveLength(1);
  });

  it('detail page shows an inline error when the questions fail, and not found for unknown ids', async () => {
    const store = fakeEvaluationStore({ data: { datasets: page([aDataset()]) }, results: { inspectDataset: false } });
    const { fixture, el } = render(ObsDatasetPageComponent, store);
    fixture.componentRef.setInput('datasetId', IDS.dataset);
    await settle(fixture);
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't load the questions");
    fixture.componentRef.setInput('datasetId', 'missing');
    await settle(fixture);
    expect(el.textContent).toContain("We can't find this test question set");
  });

  it('detail page deletes the set and goes back to the list', async () => {
    const store = fakeEvaluationStore({ data: { datasets: page([aDataset()]), cases: page([]) } });
    store.selectedDataset.set(aDataset());
    const { fixture, el } = render(ObsDatasetPageComponent, store);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.componentRef.setInput('datasetId', IDS.dataset);
    await settle(fixture);
    expect(el.textContent).toContain('No questions in this set');
    buttons(el, 'Delete set')[0].click();
    await settle(fixture);
    buttons(el.querySelector('dialog') as HTMLElement, 'Delete set')[0].click();
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/more/experiments/datasets']);
  });
});
