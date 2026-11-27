import type { Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  aCalibration, aDataset, anArtifact, anEvaluator, aQualification, aResult, aReview, aScore, aSuite,
  evalSetupTestProviders, fakeEvaluationStore, IDS, page, settle, type FakeEvaluationStore,
} from './eval-setup-testing';
import { ObsQualificationPageComponent } from './qualification-page.component';
import { calibrationLine, ObsReviewsPageComponent } from './reviews-page.component';

const buttons = (root: ParentNode, text: string): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll('button')).filter((button) => button.textContent?.includes(text)) as HTMLButtonElement[];

const setValue = (el: HTMLElement, id: string, value: string): void => {
  const control = el.querySelector(`#${id}`) as HTMLInputElement | HTMLSelectElement;
  control.value = value;
  control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
};

describe('Human reviews and judge qualification (OBS-Q-13, OBS-Q-14, OBS-Q-15)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function render<T>(component: Type<T>, store: FakeEvaluationStore) {
    TestBed.configureTestingModule({ providers: evalSetupTestProviders(store) });
    const fixture = TestBed.createComponent(component);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  function reviewsStore(results: Record<string, unknown> = {}) {
    const store = fakeEvaluationStore({
      data: {
        datasets: page([aDataset()]), suites: page([aSuite()]), results: page([aResult()]), calibrations: page([aCalibration(), aCalibration({ calibrationId: 'tool-calibration', eligibility: 'ineligible', sampleCount: 40, agreementRate: 0.72 })]),
        reviews: page([aReview()]),
      },
      results,
    });
    store.inspectResult = (async (resultId: string) => {
      store.calls.push({ method: 'inspectResult', args: [resultId] });
      store.selectedResult.set(aResult());
      store.data.update((data) => ({ ...data, scores: page([aScore()]) }));
    }) as typeof store.inspectResult;
    return store;
  }

  it('calibration line wording', () => {
    expect(calibrationLine(aCalibration())).toBe('120 of your labels · judge agreed 91% of the time');
    expect(calibrationLine(aCalibration({ eligibility: 'ineligible' }))).toContain('needs more agreement');
  });

  it('reviews: lists reviews and calibration cards, and keeps Record review visible with the approval reason', async () => {
    const store = reviewsStore();
    const { fixture, el } = render(ObsReviewsPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('You said Pass · judge was close');
    expect(el.textContent).toContain('Accepted');
    expect(el.textContent).toContain('120 of your labels · judge agreed 91% of the time');
    expect(el.textContent).toContain('Can be trusted');
    expect(el.textContent).toContain('Not yet');
    setValue(el, 'review-result', IDS.result);
    await settle(fixture);
    setValue(el, 'review-score-pick', IDS.score);
    setValue(el, 'review-calibration', 'answer-quality-calibration');
    await settle(fixture);
    expect(el.textContent).toContain('Add your owner approval ID to record a review.');
    const record = buttons(el, 'Record review')[0];
    expect(record.getAttribute('aria-disabled')).toBe('true');
    (el.querySelector('obs-reviews-form form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle(fixture);
    expect(store.calls.some((call) => call.method === 'submitReview')).toBe(false);
  });

  it('reviews: records the exact request and toasts; a failure keeps the answers', async () => {
    const store = reviewsStore({ submitReview: false });
    const { fixture, el } = render(ObsReviewsPageComponent, store);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    setValue(el, 'review-result', IDS.result);
    await settle(fixture);
    setValue(el, 'review-score-pick', IDS.score);
    setValue(el, 'review-calibration', 'answer-quality-calibration');
    setValue(el, 'review-value', '0.9');
    setValue(el, 'review-outcome', 'fail');
    setValue(el, 'review-label', 'needs_review');
    setValue(el, 'review-approval', IDS.approval);
    await settle(fixture);
    (el.querySelector('obs-reviews-form form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle(fixture);
    const request = store.calls.find((call) => call.method === 'submitReview')?.args[0];
    expect(request).toMatchObject({
      reviewVersion: '1.0.0', calibration: { calibrationId: 'answer-quality-calibration', calibrationVersion: '2.0.0' }, caseId: IDS.case1,
      resultId: IDS.result, scoreId: IDS.score, reviewScore: 0.9, reviewOutcome: 'fail', reviewLabel: 'needs_review', disagreement: 'none',
      authorizationRecordId: IDS.approval, retentionMode: 'manual_only', provenance: aDataset().provenance,
    });
    expect(el.textContent).toContain("Couldn't record your review");
    expect((el.querySelector('#review-approval') as HTMLInputElement).value).toBe(IDS.approval);
    expect(toast).not.toHaveBeenCalled();
  });

  it('reviews: empty list', async () => {
    const store = fakeEvaluationStore({ data: { reviews: page([]), results: page([]), calibrations: page([]) } });
    const { fixture, el } = render(ObsReviewsPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('No human reviews yet');
    expect(el.textContent).toContain('There are no check runs to review yet.');
  });

  function qualificationStore(results: Record<string, unknown> = {}) {
    const judge = anEvaluator({ kind: 'local_judge', metric: 'answer_quality' });
    return fakeEvaluationStore({
      data: {
        datasets: page([aDataset()]), suites: page([aSuite()]), evaluators: page([judge]), calibrations: page([aCalibration()]),
        artifacts: page([anArtifact(), anArtifact({ artifactId: 'rubric-1', purpose: 'judge_rubric' })]),
        qualifications: page([aQualification(), aQualification({ qualificationId: 'old', state: 'revoked', scoreDisposition: 'advisory_only' })]),
      },
      results,
    });
  }

  it('qualification: disabled with the approval reason, history rows, revoke needs the approval', async () => {
    const store = qualificationStore();
    const { fixture, el } = render(ObsQualificationPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('Answer quality judge');
    expect(el.textContent).toContain('Its scores count on Quality');
    expect(el.textContent).toContain('Trusted');
    expect(el.textContent).toContain('Advice only, not counted');
    setValue(el, 'qualify-calibration', 'answer-quality-calibration');
    setValue(el, 'qualify-model', 'qwen3:8b');
    setValue(el, 'qualify-prompt', IDS.artifact);
    setValue(el, 'qualify-rubric', 'rubric-1');
    await settle(fixture);
    expect((el.querySelector('#qualify-judgeDefinitionId') as HTMLInputElement).value).toBe(IDS.judge);
    expect(el.textContent).toContain('Add your owner approval ID to qualify or revoke a judge.');
    expect(buttons(el, 'Qualify judge')[0].getAttribute('aria-disabled')).toBe('true');
    buttons(el, 'Revoke')[0].click();
    await settle(fixture);
    expect((el.querySelector('dialog') as HTMLDialogElement).hasAttribute('open')).toBe(false);
  });

  it('qualification: confirms, then qualifies with the exact request', async () => {
    const store = qualificationStore();
    const { fixture, el } = render(ObsQualificationPageComponent, store);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    setValue(el, 'qualify-calibration', 'answer-quality-calibration');
    setValue(el, 'qualify-model', 'qwen3:8b');
    setValue(el, 'qualify-prompt', IDS.artifact);
    setValue(el, 'qualify-rubric', 'rubric-1');
    setValue(el, 'qualify-approval', IDS.approval);
    setValue(el, 'qualify-calibrationResultId', IDS.result);
    setValue(el, 'qualify-modelVersion', '2025.10.0');
    setValue(el, 'qualify-modelDigest', 'e'.repeat(64));
    await settle(fixture);
    (el.querySelector('obs-qualification-form form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Trust this AI judge?');
    buttons(dialog, 'Qualify judge')[0].click();
    await settle(fixture);
    const request = store.calls.find((call) => call.method === 'qualifyJudge')?.args[0];
    expect(request).toMatchObject({
      action: 'qualify', actionMode: 'manual_owner_action', dataset: { id: IDS.dataset, version: '1.3.0' }, suite: { id: IDS.suite, version: '1.4.0' },
      evaluator: { evaluatorId: IDS.evaluator, evaluatorVersion: '1.2.0', kind: 'local_judge' },
      judgeDefinition: { judgeDefinitionId: IDS.judge, judgeDefinitionVersion: '1.0.0' },
      model: { provider: 'local_ollama', modelName: 'qwen3:8b', modelVersion: '2025.10.0', modelDigest: 'e'.repeat(64) },
      prompt: { artifactId: IDS.artifact, purpose: 'judge_prompt' }, rubric: { artifactId: 'rubric-1', purpose: 'judge_rubric' },
      calibrationResultId: IDS.result, calibrationEligibility: 'eligible', authorizationRecordId: IDS.approval, scoreDisposition: 'calibrated_enabled',
    });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Answer quality judge is now trusted.' }));
  });

  it('qualification: revoke asks "Stop trusting this judge?" and keeps errors in the dialog; empty history', async () => {
    const store = qualificationStore({ revokeQualification: new Error('down') });
    const { fixture, el } = render(ObsQualificationPageComponent, store);
    await settle(fixture);
    setValue(el, 'qualify-approval', IDS.approval);
    await settle(fixture);
    buttons(el, 'Revoke')[0].click();
    await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Stop trusting this judge?');
    expect(dialog.textContent).toContain('This qualification only');
    buttons(dialog, 'Revoke')[0].click();
    await settle(fixture);
    expect(store.calls.find((call) => call.method === 'revokeQualification')?.args).toEqual([
      IDS.qualification, expect.objectContaining({ action: 'revoke', authorizationRecordId: IDS.approval }),
    ]);
    expect(dialog.textContent).toContain("Couldn't revoke the judge");
    store.data.update((data) => ({ ...data, qualifications: page([]) }));
    await settle(fixture);
    expect(el.textContent).toContain('No qualification history');
  });
});
