import type { Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { artifactBelongsTo, ObsEvalArtifactsPageComponent } from './artifacts-page.component';
import { aDataset, aJob, anArtifact, aSuite, evalSetupTestProviders, fakeEvaluationStore, IDS, page, settle, type FakeEvaluationStore } from './eval-setup-testing';
import { ObsJobsPageComponent } from './jobs-page.component';
import { jobRow, newlyFinished } from './jobs.utils';

const buttons = (root: ParentNode, text: string): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll('button')).filter((button) => button.textContent?.includes(text)) as HTMLButtonElement[];

describe('Check jobs and check files (OBS-Q-11, OBS-Q-12, OBS-Q-15)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function render<T>(component: Type<T>, store: FakeEvaluationStore) {
    TestBed.configureTestingModule({ providers: evalSetupTestProviders(store) });
    const fixture = TestBed.createComponent(component);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  const base = () => ({ datasets: page([aDataset()]), suites: page([aSuite()]) });

  it('builds plain job rows: progress, waiting, failed cause, ran out of time', () => {
    const suites = [aSuite()];
    const datasets = [aDataset()];
    const running = jobRow(aJob(), suites, datasets);
    expect(running.label).toBe('Your question set checks');
    expect(running.progress?.label).toBe('46 of 100 questions');
    expect(running.meta).toContain('1st try');
    expect(jobRow(aJob({ status: 'queued' }), suites, datasets).pill.label).toBe('Waiting');
    const failed = jobRow(aJob({ status: 'failed', attemptCount: 2, failureCode: 'model_timeout' }), suites, datasets);
    expect(failed.meta).toContain('2 tries · The model took too long to reply.');
    expect(failed.finishedBadly).toBe(true);
    expect(jobRow(aJob({ status: 'deadline' }), suites, datasets).pill.label).toBe('Ran out of time');
    expect(jobRow(aJob({ status: 'failed', failureCode: 'secret_internal_code' }), suites, datasets).cause).toBe("We don't know why it stopped.");
    expect(newlyFinished(new Map([[IDS.job, 'running']]), [aJob({ status: 'succeeded' })])).toHaveLength(1);
    expect(newlyFinished(new Map([[IDS.job, 'succeeded']]), [aJob({ status: 'succeeded' })])).toHaveLength(0);
  });

  it('jobs: empty state links Run checks to the Quality dialog', async () => {
    const store = fakeEvaluationStore({ data: { ...base(), jobs: page([]) } });
    const { fixture, el } = render(ObsJobsPageComponent, store);
    await settle(fixture);
    expect(el.textContent).toContain('No check jobs yet');
    expect(el.querySelectorAll('a[href="/quality?runChecks=1"]').length).toBe(2);
  });

  it('jobs: running row shows progress and Stop checks asks first, errors stay in the dialog', async () => {
    const store = fakeEvaluationStore({ data: { ...base(), jobs: page([aJob()]) }, results: { cancelJob: new Error('down') } });
    const { fixture, el } = render(ObsJobsPageComponent, store);
    await settle(fixture);
    const progress = el.querySelector('progress') as HTMLProgressElement;
    expect(progress.getAttribute('max')).toBe('100');
    expect(progress.getAttribute('value')).toBe('46');
    expect(el.textContent).toContain('46 of 100 questions');
    buttons(el, 'Cancel')[0].click();
    await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Stop checks on “Your question set checks”?');
    expect(dialog.textContent).toContain('Results so far are kept.');
    buttons(dialog, 'Stop checks')[0].click();
    await settle(fixture);
    expect(store.calls.some((call) => call.method === 'cancelJob')).toBe(true);
    expect(dialog.textContent).toContain("Couldn't stop the checks");
  });

  it('jobs: failed row explains what happened, runs again and deletes', async () => {
    const failed = aJob({ status: 'failed', attemptCount: 2, failureCode: 'model_timeout' });
    const store = fakeEvaluationStore({ data: { ...base(), jobs: page([failed]) } });
    const { fixture, el } = render(ObsJobsPageComponent, store);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    const what = buttons(el, 'What happened')[0];
    what.click();
    await settle(fixture);
    expect(what.getAttribute('aria-expanded')).toBe('true');
    expect(el.textContent).toContain('Why “Your question set checks” failed');
    expect(el.querySelector('a[href="/problems/slow"]')).not.toBeNull();
    buttons(el, 'Run again')[0].click();
    await settle(fixture);
    expect(store.calls.find((call) => call.method === 'prepareRerun')?.args[0]).toBe(failed);
    expect(navigate).toHaveBeenCalledWith(['/quality'], { queryParams: { runChecks: 1 } });
    buttons(el, 'Delete')[0].click();
    await settle(fixture);
    buttons(el.querySelector('dialog') as HTMLElement, 'Delete job')[0].click();
    await settle(fixture);
    expect(store.calls.find((call) => call.method === 'delete')?.args).toEqual(['job', IDS.job]);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Check job deleted.' }));
  });

  it('jobs: run again shows the reason when the setup is gone, and a finished job toasts', async () => {
    const store = fakeEvaluationStore({ data: { ...base(), jobs: page([aJob({ status: 'cancelled' })]) }, results: { prepareRerun: 'The check suite this job used is no longer listed.' } });
    const { fixture, el } = render(ObsJobsPageComponent, store);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    await settle(fixture);
    buttons(el, 'Run again')[0].click();
    await settle(fixture);
    expect(el.textContent).toContain('The check suite this job used is no longer listed.');
    store.data.update((data) => ({ ...data, jobs: page([aJob({ jobId: 'other', status: 'running' })]) }));
    await settle(fixture);
    store.data.update((data) => ({ ...data, jobs: page([aJob({ jobId: 'other', status: 'succeeded' })]) }));
    await settle(fixture);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Checks on Your question set checks finished.', actionLabel: 'See results' }));
  });

  it('files: belongs-to wording', () => {
    expect(artifactBelongsTo(anArtifact(), [], [], [])).toBe('Judge setup');
    expect(artifactBelongsTo(anArtifact({ purpose: 'evidence', jobId: null }), [], [], [])).toBe('Not linked');
    expect(artifactBelongsTo(anArtifact({ purpose: 'evidence', jobId: IDS.job }), [aJob()], [aSuite()], [aDataset()])).toContain('Your question set checks · ');
  });

  it('files: read-only table with plain type, size, fingerprint tooltip and status; empty state', async () => {
    const artifact = anArtifact();
    const store = fakeEvaluationStore({ data: { ...base(), artifacts: page([artifact, anArtifact({ artifactId: 'x', purpose: 'review_comment', mediaType: 'text/plain', deletionStatus: 'deletion_failed', byteCount: 410 })]) } });
    const { fixture, el } = render(ObsEvalArtifactsPageComponent, store);
    await settle(fixture);
    expect(el.querySelector('h1')?.textContent).toContain('Check files');
    const firstRow = el.querySelector('tbody tr') as HTMLTableRowElement;
    expect(firstRow.textContent).toContain('Judge instructions');
    expect(firstRow.textContent).toContain('Markdown');
    expect(firstRow.textContent).toContain('3.1 KB');
    expect(firstRow.querySelector(`[title="${artifact.digest}"]`)?.textContent).toBe('a3f2…9c10');
    expect(el.textContent).toContain("Couldn't delete");
    expect(el.querySelector('a[href="/more/storage"]')).not.toBeNull();
    expect(el.querySelector('button[auraButton]:not([aria-label])')?.textContent ?? '').not.toContain('Delete');
    store.data.update((data) => ({ ...data, artifacts: page([]) }));
    await settle(fixture);
    expect(el.textContent).toContain('No check files yet');
  });
});
