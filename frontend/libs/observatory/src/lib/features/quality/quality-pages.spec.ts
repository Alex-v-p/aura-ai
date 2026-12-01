import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';
import { ObsCheckHistoryPageComponent } from './check-history-page.component';
import { ObsCheckResultPageComponent } from './check-result-page.component';
import { ObsQualityDataBannerComponent, qualityBannerModel } from './quality-data-banner.component';
import { ObsQualityPageComponent } from './quality-page.component';
import {
  aDataset,
  aDecision,
  aHistoryEntry,
  aJob,
  aJudge,
  aResult,
  aRollup,
  aScore,
  aSuite,
  caseId,
  fakeGateway,
  LIMITS,
  page,
  QIDS,
  qualityProviders,
  settle,
} from './quality-testing';
import { ObsQualityRegressionPageComponent } from './regression-page.component';
import { ObsQualityRegressionQuestionsPageComponent } from './regression-questions-page.component';
import { ObsRunChecksDialogComponent } from './run-checks-dialog.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

type Handlers = Parameters<typeof fakeGateway>[0];

/** A small but complete Observatory: one suite, one judge, one run with 3 scores, one Got worse entry. */
function observatory(overrides: Handlers = {}): Handlers {
  return {
    getQualityRollup: () => aRollup(),
    listEvaluationSuites: () => page([aSuite()]),
    listEvaluationEvaluators: () => page([aJudge(), aJudge({ evaluatorId: QIDS.otherJudge, metric: 'exact_answer' })]),
    listEvaluationDatasets: () => page([aDataset()]),
    listEvaluationJobs: () => page([aJob()]),
    listEvaluationResults: () => page([aResult()]),
    listEvaluationHistory: () => page([aHistoryEntry()]),
    listEvaluationCases: () => page([{ schemaVersion: 1, resourceType: 'case', caseId: caseId(1), caseVersion: '1.0.0', dataset: { resourceId: QIDS.dataset, resourceVersion: '1.3.0' }, sourceKind: 'owner_supplied', scopeIds: ['environment'], captureClassification: 'metadata_only', artifactIds: [], retentionMode: 'manual_only', provenance: { createdByComponent: 'observatory-ui', createdByVersion: '0.9.0', sourceDigest: 'a'.repeat(64) }, createdAt: '2026-11-26T06:00:00.000Z' }]),
    listRegressions: () => page([aDecision()]),
    getRegressionAttribution: () => ({ availability: 'available', candidates: [{ rank: 1, bindingKind: 'model', componentId: null, beforeRevision: 'gpt-5', afterRevision: 'qwen3:8b', affectedCohortIds: [], unaffectedCohortIds: [], evidence: [] }] }),
    getEvaluationResult: () => aResult(),
    listEvaluationScores: (input) => page(input.path['result_id'] === QIDS.baselineResult
      ? [aScore({ caseId: caseId(1), outcome: 'pass', resultId: QIDS.baselineResult }), aScore({ caseId: caseId(2), outcome: 'pass', resultId: QIDS.baselineResult })]
      : [aScore({ caseId: caseId(1), outcome: 'fail', value: 0 }), aScore({ caseId: caseId(2), outcome: 'pass' }), aScore({ caseId: caseId(3), outcome: null, value: null, metric: 'answer_quality', scoreDisposition: 'advisory_only' })]),
    ...overrides,
  };
}

function setup<T>(component: new (...args: never[]) => T, handlers: Handlers = observatory(), withStore = true) {
  const fake = fakeGateway(handlers);
  TestBed.configureTestingModule({ providers: qualityProviders(fake.gateway, withStore ? [EvaluationWorkspaceStore] : []) });
  // obs-stat-tile uses signal inputs, which the vitest JIT renderer cannot bind: stub it as an element.
  TestBed.overrideComponent(ObsCheckResultPageComponent, { remove: { imports: [ObsStatTileComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
  const fixture = TestBed.createComponent(component as never) as ReturnType<typeof TestBed.createComponent<T>>;
  document.body.appendChild(fixture.nativeElement);
  return { fixture, host: fixture.nativeElement as HTMLElement, calls: fake.calls };
}

const text = (host: HTMLElement) => host.textContent?.replace(/\s+/g, ' ') ?? '';

afterEach(() => {
  TestBed.resetTestingModule();
  document.body.innerHTML = '';
});

describe('Quality page (OBS-Q-01/02/18)', () => {
  it('shows the pass rate, trend, Got worse with its panel, Latest checks and Advanced', async () => {
    const { fixture, host } = setup(ObsQualityPageComponent);
    await settle(fixture, 5);
    const content = text(host);
    expect(host.querySelector('h1')?.textContent).toContain('Quality');
    expect(content).toContain('92% passing');
    expect(content).toContain('was 94% on 20 Nov · Slightly worse');
    expect(host.querySelector('obs-trend-chart [role="img"]')?.getAttribute('aria-label')).toContain('93, 94, 92 percent');
    expect(content).toContain('Got worse');
    expect(content).toContain('Right tool used: what changed');
    expect(content).toContain('88% → 81%');
    expect(content).toContain('The AI model used for these questions changed.');
    expect(content).toContain('1 newly failing');
    expect(content).toContain('Question 1 · Right tool used');
    expect(content).toContain('See all 1 questions');
    expect(content).toContain('Open a run behind it in Problems');
    expect(host.querySelector('a[href="/problems/run-4711"]')).not.toBeNull();
    expect(content).toContain('Latest checks');
    expect(host.querySelector(`obs-quality-latest-checks a[href="/quality/runs/${QIDS.result}"]`)?.textContent).toContain('Using tools');
    expect(content).toContain('Advanced');
    expect(host.querySelector('a[href="/more/experiments"]')).not.toBeNull();
    expect(content).toContain('needs_review');
  });

  it('says "No check runs yet" with Run checks now when nothing ran', async () => {
    const { fixture, host } = setup(ObsQualityPageComponent, observatory({
      getQualityRollup: () => aRollup({ series: [], gotWorse: [], overall: { passRate: null, passed: 0, failed: 0, inconclusive: 0 } }),
    }));
    await settle(fixture, 4);
    expect(text(host)).toContain('No check runs yet');
    expect(text(host)).toContain('Set up test questions in More');
  });

  it('shows the error banner with Try again and keeps the last good result', async () => {
    let fail = false;
    const { fixture, host, calls } = setup(ObsQualityPageComponent, observatory({
      getQualityRollup: () => { if (fail) throw new Error('Observatory request failed (503)'); return aRollup(); },
    }));
    await settle(fixture, 4);
    fail = true;
    (fixture.componentInstance as ObsQualityPageComponent).reload();
    await settle(fixture, 4);
    expect(text(host)).toContain("Couldn't load the latest checks");
    expect(text(host)).toContain('Below is the last good result.');
    expect(text(host)).toContain('May be out of date');
    fail = false;
    const before = calls.filter((call) => call.operation === 'getQualityRollup').length;
    (Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    await settle(fixture, 4);
    expect(calls.filter((call) => call.operation === 'getQualityRollup').length).toBe(before + 1);
    expect(text(host)).not.toContain("Couldn't load the latest checks");
  });

  it('opens Run checks now from ?run=checks', async () => {
    const { fixture, host } = setup(ObsQualityPageComponent);
    fixture.componentRef.setInput('run', 'checks');
    await settle(fixture, 4);
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(text(host)).toContain('Runs one check suite now.');
  });
});

describe('Run checks now dialog (OBS-Q-06)', () => {
  async function openDialog(handlers: Handlers = observatory()) {
    const ctx = setup(ObsRunChecksDialogComponent, handlers);
    const store = TestBed.inject(EvaluationWorkspaceStore);
    await store.load();
    ctx.fixture.componentRef.setInput('open', true);
    await settle(ctx.fixture, 4);
    return { ...ctx, store };
  }
  const start = (host: HTMLElement) => Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Start checks')) as HTMLButtonElement;

  it('preselects the suite, its judge and the last runner details, then allows Start', async () => {
    const { host, store } = await openDialog();
    expect(store.selectedSuite()?.suiteId).toBe(QIDS.suite);
    expect(store.selectedEvaluator()?.evaluatorId).toBe(QIDS.judge);
    expect(store.selectedDataset()?.datasetId).toBe(QIDS.dataset);
    expect(store.jobBindings()?.deploymentRevision).toBe('deploy-42');
    expect(text(host)).toContain('Filled in from the last check of this suite.');
    expect(start(host).disabled).toBe(false);
  });

  it('keeps Start off with a plain reason next to the judge', async () => {
    const { fixture, host, store } = await openDialog();
    store.selectEvaluator(aJudge({ evaluatorId: QIDS.otherJudge, metric: 'exact_answer' }));
    await settle(fixture, 1);
    expect(start(host).disabled).toBe(true);
    expect(text(host)).toContain("This judge isn't part of “Using tools”. Pick one of its judges.");
    expect(text(host)).toContain("Can't start yet: this judge isn't part of");
  });

  it('asks for runner details when no earlier job exists and opens the disclosure', async () => {
    const { host } = await openDialog(observatory({ listEvaluationJobs: () => page([]) }));
    expect(start(host).disabled).toBe(true);
    expect(text(host)).toContain('Runner details are missing. Fill them in under Advanced runner details.');
    expect(host.querySelector('details.advanced')?.hasAttribute('open')).toBe(true);
    expect(host.querySelectorAll('details.advanced input')).toHaveLength(8);
  });

  it('says when the question set has no questions loaded', async () => {
    const { host } = await openDialog(observatory({ listEvaluationCases: () => page([]) }));
    expect(text(host)).toContain('The test question set has no questions loaded. Open it in More to check.');
  });

  it('picks the suite and loads its questions when opened before the store has loaded (deep link)', async () => {
    const ctx = setup(ObsRunChecksDialogComponent, observatory());
    const store = TestBed.inject(EvaluationWorkspaceStore);
    ctx.fixture.componentRef.setInput('open', true);
    await settle(ctx.fixture, 1);
    expect(store.selectedSuite()).toBeNull();
    await store.load();
    await settle(ctx.fixture, 4);
    expect(store.selectedSuite()?.suiteId).toBe(QIDS.suite);
    expect(store.selectedDataset()?.datasetId).toBe(QIDS.dataset);
    expect(store.state()).toBe('ready');
    expect(start(ctx.host).disabled).toBe(false);
  });

  it('keeps the runner details bound by Run again on a setup page', async () => {
    const ctx = setup(ObsRunChecksDialogComponent, observatory());
    const store = TestBed.inject(EvaluationWorkspaceStore);
    await store.load();
    store.selectSuite(aSuite());
    store.setJobAdmissionBindings({ model: { modelId: 'gpt-5', modelVersion: '2.0.0', modelDigest: 'e'.repeat(64) }, deploymentRevision: 'deploy-7', reproducibility: { seed: 1, clockMode: 'fixed', timeZone: 'UTC', locale: 'en-US', fixtureRevision: 'fx-1', promptRevision: 'p-1', policyRevision: 'pol-1' }, limits: LIMITS });
    ctx.fixture.componentRef.setInput('open', true);
    await settle(ctx.fixture, 4);
    expect(store.jobBindings()?.deploymentRevision).toBe('deploy-7');
    expect(text(ctx.host)).toContain('Filled in from the run you chose.');
  });

  it('starts the checks, shows the toast and closes', async () => {
    const { fixture, host } = await openDialog(observatory({ submitEvaluationJob: () => aJob({ jobId: '5c2a8f13-5555-4555-8555-000000000009', status: 'queued' }) }));
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    const closed = vi.fn();
    (fixture.componentInstance as ObsRunChecksDialogComponent).closed.subscribe(closed);
    start(host).click();
    await settle(fixture, 3);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Checks started on Using tools.', actionLabel: 'See progress' }));
    expect(closed).toHaveBeenCalled();
  });

  it("says Couldn't start the checks and keeps the choices when the service fails", async () => {
    const { fixture, host, store } = await openDialog(observatory({ submitEvaluationJob: () => { throw new Error('Observatory request failed (503)'); } }));
    start(host).click();
    await settle(fixture, 3);
    expect(text(host)).toContain("Couldn't start the checks");
    expect(store.selectedSuite()?.suiteId).toBe(QIDS.suite);
  });
});

describe('Got worse deep links (OBS-Q-02/03)', () => {
  it('renders the what-changed page for /quality/regressions/:id', async () => {
    const { fixture, host } = setup(ObsQualityRegressionPageComponent, observatory(), false);
    fixture.componentRef.setInput('regressionId', QIDS.regression);
    await settle(fixture, 5);
    expect(host.querySelector('h1')?.textContent).toContain('Right tool used: what changed');
    expect(text(host)).toContain('Back to Quality');
    expect(text(host)).toContain('Question 1 · Right tool used');
  });

  it("says We can't find this change for an unknown id", async () => {
    const { fixture, host } = setup(ObsQualityRegressionPageComponent, observatory(), false);
    fixture.componentRef.setInput('regressionId', QIDS.baseline);
    await settle(fixture, 4);
    expect(text(host)).toContain("We can't find this change");
  });

  it('lists all changed questions with Back to what changed', async () => {
    const { fixture, host } = setup(ObsQualityRegressionQuestionsPageComponent, observatory(), false);
    fixture.componentRef.setInput('regressionId', QIDS.regression);
    await settle(fixture, 6);
    expect(host.querySelector('h1')?.textContent).toContain('1 question now fails in Right tool used');
    expect(text(host)).toContain('Back to what changed');
    expect(text(host)).toContain('Showing 1 of 1 questions');
    expect(text(host)).toContain('Technical details');
  });

  it('says No questions changed when every question kept its result', async () => {
    const { fixture, host } = setup(ObsQualityRegressionQuestionsPageComponent, observatory({ listEvaluationScores: () => page([aScore({ caseId: caseId(1) })]) }), false);
    fixture.componentRef.setInput('regressionId', QIDS.regression);
    await settle(fixture, 6);
    expect(text(host)).toContain('No questions changed');
  });
});

describe('Check run results (OBS-Q-05)', () => {
  it('shows the summary tiles, plain score table and How this run was made', async () => {
    const { fixture, host } = setup(ObsCheckResultPageComponent, observatory());
    fixture.componentRef.setInput('resultId', QIDS.result);
    await settle(fixture, 5);
    const content = text(host);
    expect(host.querySelector('h1')?.textContent).toMatch(/Using tools · Thu 26 Nov/);
    expect(content).toContain('Finished in 4m 00s · marked by Rule-based judge 1.2.0');
    const tiles = Array.from(host.querySelectorAll('obs-stat-tile')) as unknown as Array<{ label: string; value: string; note: string | null }>;
    expect(tiles.map((tile) => tile.value)).toEqual(['50%', 'Complete', 'Yes', '3 questions']);
    expect(tiles[0].note).toBe('1 of 2 passed · 1 not sure');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(content).toContain('Advice only');
    expect(host.querySelector('td[title="Key: answer_quality"]')?.textContent).toContain('Answer quality');
    expect(content).toContain('How this run was made');
    expect(content).toContain('4127 · fixed clock');
  });

  it("says We can't find this check run on 404", async () => {
    const { fixture, host } = setup(ObsCheckResultPageComponent, observatory({ getEvaluationResult: () => { throw new Error('Observatory request failed (404)'); } }));
    fixture.componentRef.setInput('resultId', QIDS.result);
    await settle(fixture, 4);
    expect(text(host)).toContain("We can't find this check run");
  });

  it('keeps the summary when only the scores fail, and says when there are none', async () => {
    const failing = setup(ObsCheckResultPageComponent, observatory({ listEvaluationScores: () => { throw new Error('Observatory request failed (503)'); } }));
    failing.fixture.componentRef.setInput('resultId', QIDS.result);
    await settle(failing.fixture, 4);
    expect(text(failing.host)).toContain("Couldn't load the scores");
    expect(text(failing.host)).toContain('The summary above is still correct.');
    TestBed.resetTestingModule();
    const empty = setup(ObsCheckResultPageComponent, observatory({ listEvaluationScores: () => page([]) }));
    empty.fixture.componentRef.setInput('resultId', QIDS.result);
    await settle(empty.fixture, 4);
    expect(text(empty.host)).toContain('This run has no scores');
  });
});

describe('Check history (OBS-Q-04)', () => {
  it('lists check runs by day and switches to Setup changes', async () => {
    const { fixture, host } = setup(ObsCheckHistoryPageComponent);
    await settle(fixture, 5);
    expect(host.querySelector('h1')?.textContent).toContain('Check history');
    expect(host.querySelector(`a[href="/quality/runs/${QIDS.result}"]`)?.textContent).toContain('Using tools');
    expect(text(host)).toContain("Pass rate per run isn't tracked yet.");
    const setupChip = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Setup changes')) as HTMLButtonElement;
    setupChip.click();
    await settle(fixture, 1);
    expect(setupChip.getAttribute('aria-pressed')).toBe('true');
    expect(text(host)).toContain('Check suite: Using tools 1.4.0');
    expect(text(host)).toContain('Created');
  });

  it('says History could not be loaded with Retry history and Retry all when results are refused', async () => {
    const { fixture, host } = setup(ObsCheckHistoryPageComponent, observatory({ listEvaluationResults: () => { throw new Error('Observatory request failed (403)'); } }));
    await settle(fixture, 5);
    expect(text(host)).toContain('History could not be loaded');
    expect(text(host)).toContain('Retry history');
    expect(text(host)).toContain('Retry all');
    expect(text(host)).not.toContain("Check results couldn't be loaded");
  });

  it('says No check runs yet when there are none', async () => {
    const { fixture, host } = setup(ObsCheckHistoryPageComponent, observatory({ listEvaluationResults: () => page([]) }));
    await settle(fixture, 5);
    expect(text(host)).toContain('No check runs yet');
  });
});

describe('Missing check data banner (OBS-Q-17)', () => {
  const base = { state: 'ready' as const, unavailable: [], rejected: [], busyAction: null, lastUpdatedAt: '2026-11-26T10:12:00.000Z' };

  it('hides while the data is fine', () => {
    expect(qualityBannerModel(base)).toBeNull();
    expect(qualityBannerModel({ ...base, state: 'loading' })).toBeNull();
  });

  it('words partial, refused, many parts and retrying', () => {
    const one = qualityBannerModel({ ...base, state: 'partial', unavailable: ['history'] });
    expect(one).toMatchObject({ tone: 'warning', title: 'Some check data is unavailable: history', body: 'Everything else on this page is up to date. Only the history part did not answer.' });
    expect(one?.actions.map((action) => action.label)).toEqual(['Retry all', 'Retry history']);
    const refused = qualityBannerModel({ ...base, state: 'rejected', rejected: ['history'] });
    expect(refused).toMatchObject({ tone: 'danger', title: "Check history couldn't be loaded" });
    const many = qualityBannerModel({ ...base, state: 'partial', unavailable: ['results', 'scores', 'history', 'reviews', 'calibrations'] });
    expect(many?.title).toBe('Some check data is unavailable: 5 parts');
    expect(many?.body).toBe('Check results, scores, history and 2 more did not answer. What is shown is still correct.');
    expect(many?.retryOne.map((action) => action.label)).toEqual(['Retry check results', 'Retry scores', 'Retry history', 'Retry human reviews', 'Retry calibration']);
    expect(qualityBannerModel({ ...base, state: 'partial', unavailable: ['history'], busyAction: 'retry:history' })).toMatchObject({ title: 'Retrying history…', busy: true });
  });

  it('words disconnected, AI judge, stale, session ended and error', () => {
    expect(qualityBannerModel({ ...base, state: 'disconnected' })?.title).toBe('Live updates paused');
    expect(qualityBannerModel({ ...base, state: 'disconnected' })?.body).toMatch(/^Showing what was loaded at \d\d:\d\d|^Showing what was loaded at 26 Nov/);
    expect(qualityBannerModel({ ...base, state: 'provider-unavailable' })?.title).toBe("The AI judge isn't running");
    expect(qualityBannerModel({ ...base, state: 'stale' })?.actions[0]).toMatchObject({ label: 'Refresh', action: 'refresh' });
    expect(qualityBannerModel({ ...base, state: 'unauthorized' })?.actions[0]).toMatchObject({ label: 'Sign in', action: 'sign-in' });
    expect(qualityBannerModel({ ...base, state: 'error' })?.title).toBe("Couldn't load the check data");
    expect(qualityBannerModel({ ...base, state: 'error', hasData: true })?.title).toBe("Some check data couldn't be refreshed");
    expect(qualityBannerModel({ ...base, state: 'rejected', rejected: ['history'] })?.title).toBe("Check history couldn't be loaded");
  });

  it('renders the banner and retries one part', async () => {
    const { fixture, host } = setup(ObsQualityDataBannerComponent, observatory());
    const store = TestBed.inject(EvaluationWorkspaceStore);
    const retry = vi.spyOn(store, 'retryScope').mockResolvedValue();
    store.unavailableScopes.set(['history']);
    store.state.set('partial');
    await settle(fixture, 1);
    expect(text(host)).toContain('Some check data is unavailable: history');
    (Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Retry history')) as HTMLButtonElement).click();
    expect(retry).toHaveBeenCalledWith('history');
  });
});
