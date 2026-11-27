import type { Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { aDataset, anEvaluator, aQualification, aSuite, evalSetupTestProviders, fakeEvaluationStore, IDS, page, settle, type FakeEvaluationStore } from './eval-setup-testing';
import { judgeMetaLine, ObsJudgesPageComponent } from './judges-page.component';
import { ObsNewSuitePageComponent } from './new-suite-page.component';
import { ObsSuitesPageComponent } from './suites-page.component';
import { lastCreatedSuite } from './suites.utils';

const buttons = (root: ParentNode, text: string): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll('button')).filter((button) => button.textContent?.includes(text)) as HTMLButtonElement[];

const input = (el: HTMLElement, id: string, value: string): void => {
  const control = el.querySelector(`#${id}`) as HTMLInputElement;
  control.value = value;
  control.dispatchEvent(new Event('input'));
};

describe('Check suites, new suite form and judges (OBS-Q-09, OBS-Q-10, OBS-Q-15)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); lastCreatedSuite.set(null); });

  function render<T>(component: Type<T>, store: FakeEvaluationStore) {
    TestBed.configureTestingModule({ providers: evalSetupTestProviders(store) });
    const fixture = TestBed.createComponent(component);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  const loaded = () => ({ datasets: page([aDataset()]), suites: page([aSuite()]), evaluators: page([anEvaluator()]) });

  it('suites: empty state offers New suite', async () => {
    const store = fakeEvaluationStore({ data: { ...loaded(), suites: page([]) } });
    const { fixture, el } = render(ObsSuitesPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('No suites yet');
    expect(el.querySelector('a[href="/more/experiments/suites/new"]')).not.toBeNull();
  });

  it('suites: lists plain rows, selects a version and loads its question set', async () => {
    const store = fakeEvaluationStore({ data: loaded() });
    const { fixture, el } = render(ObsSuitesPageComponent, store);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    expect(el.textContent).toContain('Your question set checks');
    expect(el.textContent).toContain('Your question set 1.3.0 · marked by Right tool used judge · up to 100 questions');
    const use = buttons(el, 'Use this version')[0];
    expect(use.getAttribute('aria-pressed')).toBe('false');
    use.click();
    await settle(fixture);
    expect(store.calls.map((call) => call.method)).toEqual(expect.arrayContaining(['selectSuite', 'inspectDataset']));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Your question set checks 1.4.0 selected for the next check run.' }));
    expect(buttons(el, 'In use for the next run')[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('suites: shows the created card for ?created= and links Run checks to Quality', async () => {
    const store = fakeEvaluationStore({ data: loaded() });
    store.selectedSuite.set(aSuite());
    const { fixture, el } = render(ObsSuitesPageComponent, store);
    fixture.componentRef.setInput('created', IDS.suite);
    await settle(fixture);
    expect(el.textContent).toContain('Suite created: Your question set checks 1.4.0');
    expect(el.textContent).toContain('10 min per run · 4 at once · 2 tries');
    expect(el.querySelector('a[href="/quality?runChecks=1"]')?.textContent).toContain('Run checks with it');
  });

  it('suites: delete confirm wraps the long id and keeps errors in the dialog', async () => {
    const store = fakeEvaluationStore({ data: loaded(), results: { delete: new Error('down') } });
    const { fixture, el } = render(ObsSuitesPageComponent, store);
    await settle(fixture);
    buttons(el, 'Delete')[0].click();
    await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Delete this check suite?');
    expect(dialog.textContent).toContain(IDS.suite);
    expect(dialog.textContent).toContain('never re-created');
    buttons(dialog, 'Delete suite')[0].click();
    await settle(fixture);
    expect(store.calls.find((call) => call.method === 'delete')?.args).toEqual(['suite', IDS.suite]);
    expect(dialog.textContent).toContain("Couldn't delete");
  });

  it('new suite: "Check what is missing" lists the groups, opens Advanced and focuses the first problem', async () => {
    const store = fakeEvaluationStore({ data: { ...loaded(), suites: page([]) } });
    const { fixture, el } = render(ObsNewSuitePageComponent, store);
    await settle(fixture);
    input(el, 'suite-pass-mark', '2');
    await settle(fixture);
    buttons(el, 'Check what is missing')[0].click();
    await settle(fixture);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.textContent).toContain('things to fix before you can create this suite');
    expect(el.textContent).toContain('Pass mark, Part of Aura and Where it came from need attention.');
    expect(el.textContent).toContain('Enter a number between 0 and 1, like 0.85.');
    expect((el.querySelectorAll('details.disclosure')[1] as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement?.id).toBe('suite-pass-mark');
    expect(store.calls.some((call) => call.method === 'createSuite')).toBe(false);
  });

  it('new suite: creates the exact request and opens the list with the created card', async () => {
    const store = fakeEvaluationStore({ data: loaded() });
    const { fixture, el } = render(ObsNewSuitePageComponent, store);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await settle(fixture);
    expect((el.querySelector('#suite-componentId') as HTMLInputElement).value).toBe('aura-tools');
    expect((el.querySelector('#suite-measure') as HTMLInputElement).value).toBe('Right tool used');
    input(el, 'suite-sourceDigest', 'd'.repeat(64));
    await settle(fixture);
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle(fixture);
    const request = store.calls.find((call) => call.method === 'createSuite')?.args[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      suiteVersion: '1.0.0',
      dataset: { id: IDS.dataset, version: '1.3.0' },
      evaluators: [{ evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }],
      limits: { timeoutMs: 600_000, maxConcurrency: 4, maxAttempts: 2, maxCases: 100, maxInputBytes: 65_536, maxOutputBytes: 65_536, maxTokens: 4096 },
      manualThresholds: { tool_call_match: 0.85 },
      retentionMode: 'manual_only',
    });
    expect(navigate).toHaveBeenCalledWith(['/more/experiments/suites'], { queryParams: { created: request['suiteId'] } });
    expect(lastCreatedSuite()?.suiteId).toBe(request['suiteId']);
  });

  it('new suite: a failed save keeps the answers and explains', async () => {
    const store = fakeEvaluationStore({ data: loaded(), results: { createSuite: false } });
    const { fixture, el } = render(ObsNewSuitePageComponent, store);
    await settle(fixture);
    input(el, 'suite-sourceDigest', 'd'.repeat(64));
    await settle(fixture);
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't create the suite");
    expect((el.querySelector('#suite-sourceDigest') as HTMLInputElement).value).toBe('d'.repeat(64));
  });

  it('judges: plain kinds and measures, selection toast, empty and Advanced', async () => {
    const localJudge = anEvaluator({ evaluatorId: IDS.judge, kind: 'local_judge', metric: 'answer_quality', evaluatorVersion: '0.4.0' });
    const store = fakeEvaluationStore({ data: { ...loaded(), evaluators: page([anEvaluator(), localJudge]), qualifications: page([aQualification({ evaluator: { evaluatorId: IDS.judge, evaluatorVersion: '0.4.0', kind: 'local_judge' } })]) } });
    const { fixture, el } = render(ObsJudgesPageComponent, store);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    expect(el.textContent).toContain('Rule-based · measures Right tool used · 1 part of Aura · In use by 1 suite');
    expect(el.textContent).toContain('AI judge (runs on this computer) · measures Answer quality');
    expect(el.textContent).toContain('Trusted since');
    buttons(el, 'Use this version')[0].click();
    await settle(fixture);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Right tool used judge 1.2.0 selected for new suites and check runs.' }));
    expect(el.querySelector('details')?.textContent).toContain('tool_call_match');
  });

  it('judges: meta line without suites and the empty state', async () => {
    expect(judgeMetaLine(anEvaluator({ kind: 'local_judge' }), [], [])).toContain('Not trusted yet, advice only');
    const store = fakeEvaluationStore({ data: { evaluators: page([]) } });
    const { fixture, el } = render(ObsJudgesPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('No judges yet');
    expect(el.textContent).toContain('Nothing to do here.');
  });
});
