import { Component, type Type } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { ObsBaselineComparePageComponent } from './baseline-compare-page.component';
import { ObsBaselinesPageComponent } from './baselines-page.component';
import { ObsExperimentHistoryPageComponent } from './experiment-history-page.component';
import {
  baseline,
  CANDIDATE_ID,
  fakeExperimentGateway,
  flush,
  historyEntry,
  page,
  PROMOTED_ID,
  regression,
  REGRESSION_ID,
  RESULT_A,
  RESULT_B,
  workspaceData,
} from './experiment-fixtures.spec-utils';
import { ObsExperimentsHubPageComponent } from './experiments-hub-page.component';
import { ObsExperimentsListPageComponent } from './experiments-list-page.component';
import { ObsNewBaselinePageComponent } from './new-baseline-page.component';
import { ObsNewExperimentPageComponent } from './new-experiment-page.component';
import { ObsRegressionDetailPageComponent } from './regression-detail-page.component';
import { ObsRegressionsPageComponent } from './regressions-page.component';

type Fake = ReturnType<typeof fakeExperimentGateway>;

@Component({ standalone: true, template: '' })
class BlankPageComponent {}

async function render<T>(component: Type<T>, fake: Fake = fakeExperimentGateway(), inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', component: BlankPageComponent }]), { provide: OBSERVATORY_GATEWAY, useValue: fake.gateway }],
  });
  const fixture: ComponentFixture<T> = TestBed.createComponent(component);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await settle(fixture);
  return { fixture, el: fixture.nativeElement as HTMLElement, fake };
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let index = 0; index < 3; index += 1) {
    await flush();
    fixture.detectChanges();
  }
}

const text = (el: Element | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (el: HTMLElement, label: string): HTMLButtonElement => {
  const found = Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((item) => text(item) === label || text(item).startsWith(label));
  if (!found) throw new Error(`No button "${label}"`);
  return found;
};
const typeInto = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event('input'));
};
const choose = (select: HTMLSelectElement, value: string): void => {
  select.value = value;
  select.dispatchEvent(new Event('change'));
};

describe('Experiments pages', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
  });

  describe('hub (OBS-Q-19)', () => {
    it('shows the four group cards with counts and links to every section', async () => {
      const { el } = await render(ObsExperimentsHubPageComponent);
      expect(el.querySelectorAll('h1')).toHaveLength(1);
      const cards = Array.from(el.querySelectorAll('.cards > li')).map(text);
      expect(cards).toHaveLength(4);
      expect(cards[0]).toContain('Test setup');
      expect(cards[0]).toContain('1 check suite');
      expect(cards[3]).toContain('1 experiment');
      expect(cards[3]).toContain('1 baseline in use');
      expect(cards[3]).toContain('1 got worse');
      const hrefs = Array.from(el.querySelectorAll('a')).map((link) => link.getAttribute('href'));
      for (const path of ['datasets', 'suites', 'judges', 'artifacts', 'jobs', 'reviews', 'qualification', 'list', 'baselines', 'compare', 'regressions', 'history', 'new']) {
        expect(hrefs).toContain(`/more/experiments/${path}`);
      }
      expect(text(el.querySelector('.activity'))).toContain('Comparison 1.0.0 recorded');
    });

    it('shows the empty guidance when nothing exists yet', async () => {
      const { el } = await render(ObsExperimentsHubPageComponent, fakeExperimentGateway(workspaceData({ empty: true })));
      expect(text(el)).toContain('No experiments yet');
    });

    it('shows one banner naming the sources that did not answer', async () => {
      const fail = (): never => { throw new Error('down'); };
      const { el } = await render(ObsExperimentsHubPageComponent, fakeExperimentGateway(workspaceData(), { listEvaluationHistory: fail, listRegressions: fail }));
      expect(text(el)).toContain('Some sources are unavailable: regressions, history');
      expect(el.querySelectorAll('aura-status-message')).toHaveLength(1);
    });

    it('shows an error with Try again when nothing loads', async () => {
      const fail = (): never => { throw new Error('down'); };
      const all = Object.fromEntries(['listExperiments', 'listBaselines', 'listRegressions', 'listEvaluationHistory', 'listEvaluationSuites', 'listEvaluationEvaluators', 'listEvaluationResults', 'listDeployments'].map((name) => [name, fail]));
      const { el } = await render(ObsExperimentsHubPageComponent, fakeExperimentGateway(workspaceData(), all));
      expect(text(el)).toContain("Couldn't load experiments and baselines");
      expect(text(el)).toContain('Try again');
    });
  });

  describe('experiments list (OBS-Q-23)', () => {
    it('lists experiments with a plain title and keeps ids under Advanced', async () => {
      const { el } = await render(ObsExperimentsListPageComponent);
      expect(text(el.querySelector('.row-title'))).toBe('gpt-5 vs qwen3:8b');
      expect(text(el.querySelector('.row'))).toContain('2 versions · 2 question groups');
      expect(text(el.querySelector('details.advanced'))).toContain('metadata_only');
      const candidate = el.querySelector<HTMLAnchorElement>('.row a[href*="baselines/new"]');
      expect(candidate?.getAttribute('href')).toContain('experiment=');
    });

    it('shows the empty state', async () => {
      const { el } = await render(ObsExperimentsListPageComponent, fakeExperimentGateway(workspaceData({ empty: true })));
      expect(text(el)).toContain('No experiments yet');
    });
  });

  describe('baselines and Make baseline (OBS-Q-24, OBS-Q-25)', () => {
    it('lists candidates first with Make baseline…, and In use rows as locked', async () => {
      const { el } = await render(ObsBaselinesPageComponent);
      const rows = Array.from(el.querySelectorAll('.row')).map(text);
      expect(rows[0]).toContain('Candidate');
      expect(rows[0]).toContain('Make baseline…');
      expect(rows[1]).toContain('In use');
      expect(rows[1]).toContain('Locked');
    });

    it('enables Make baseline only after "make baseline" is typed and sends the exact API confirmation', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { promoteBaseline: () => baseline('promoted', { baselineId: CANDIDATE_ID }) });
      const { el, fixture } = await render(ObsBaselinesPageComponent, fake);
      button(el, 'Make baseline…').click();
      fixture.detectChanges();
      const dialog = el.querySelector('dialog') as HTMLDialogElement;
      expect(text(dialog)).toContain('Make “current-gpt5 1.1.0” the baseline?');
      expect(text(dialog)).toContain('Right tool used at least 0.85');
      const confirm = button(dialog, 'Make baseline');
      expect(confirm.disabled).toBe(true);
      typeInto(dialog.querySelector('#promote-confirm') as HTMLInputElement, 'make baseline');
      fixture.detectChanges();
      expect(confirm.disabled).toBe(false);
      confirm.click();
      await settle(fixture);
      const call = fake.calls.find((item) => item.operation === 'promoteBaseline');
      expect((call?.input as { headers: Record<string, string> }).headers['X-Observatory-Confirmation']).toBe('PROMOTE_IMMUTABLE_BASELINE');
    });

    it('offers Retry safely when the outcome is unknown', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { promoteBaseline: () => { throw new Error('connection dropped'); } });
      const { el, fixture } = await render(ObsBaselinesPageComponent, fake);
      button(el, 'Make baseline…').click();
      fixture.detectChanges();
      const dialog = el.querySelector('dialog') as HTMLDialogElement;
      typeInto(dialog.querySelector('#promote-confirm') as HTMLInputElement, 'Make baseline');
      fixture.detectChanges();
      button(dialog, 'Make baseline').click();
      await settle(fixture);
      expect(text(dialog)).toContain("We're not sure it worked");
      expect(text(dialog)).toContain('Retry safely');
    });

    it('shows the empty state with New candidate', async () => {
      const { el } = await render(ObsBaselinesPageComponent, fakeExperimentGateway(workspaceData({ empty: true })));
      expect(text(el)).toContain('No baselines yet');
    });
  });

  describe('compare with baseline (OBS-Q-26)', () => {
    it('compares a version with a baseline in use and shows the result inline', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { createRegressionComparison: () => regression() });
      const { el, fixture } = await render(ObsBaselineComparePageComponent, fake, { baseline: `${PROMOTED_ID}@1.0.0` });
      choose(el.querySelector('#compare-variant') as HTMLSelectElement, 'try-qwen3');
      fixture.detectChanges();
      const runs = Array.from(el.querySelectorAll<HTMLInputElement>('fieldset.scroll input[type="checkbox"]'));
      expect(runs).toHaveLength(2);
      runs.forEach((box) => box.click());
      fixture.detectChanges();
      (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      await settle(fixture);
      const call = fake.calls.find((item) => item.operation === 'createRegressionComparison');
      const body = (call?.input as { body: { variantId: string; candidateResultIds: string[]; cohortIds: string[] } }).body;
      expect(body.variantId).toBe('try-qwen3');
      expect(body.candidateResultIds.sort()).toEqual([RESULT_A, RESULT_B].sort());
      expect(body.cohortIds).toEqual(['tools-core', 'tools-calendar']);
      expect(text(el.querySelector('.result'))).toContain('try-qwen3 got worse than the baseline');
      expect(text(el.querySelector('.result'))).toContain('Right tool used');
      expect(el.querySelector(`.result a[href="/more/experiments/regressions/${REGRESSION_ID}"]`)).not.toBeNull();
    });

    it('explains what is missing instead of sending an incomplete comparison', async () => {
      const fake = fakeExperimentGateway();
      const { el, fixture } = await render(ObsBaselineComparePageComponent, fake);
      (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      await settle(fixture);
      expect(text(el)).toContain('Pick a baseline in use.');
      expect(fake.calls.some((item) => item.operation === 'createRegressionComparison')).toBe(false);
    });

    it('says there is no baseline yet', async () => {
      const data = { ...workspaceData(), baselines: page([baseline('candidate')]) };
      const { el } = await render(ObsBaselineComparePageComponent, fakeExperimentGateway(data));
      expect(text(el)).toContain('No baseline to compare with yet');
    });
  });

  describe('regressions (OBS-Q-27)', () => {
    const attribution = {
      attributionId: 'a7000000-0000-4000-8000-000000000002', attributionVersion: '1.0.0', regression: { resourceId: REGRESSION_ID, resourceVersion: '1.0.0' },
      availability: 'available', capturePolicy: 'metadata_only', createdAt: '2026-11-26T09:41:00Z',
      candidates: [
        { rank: 2, bindingKind: 'deployment', componentId: null, beforeRevision: '41', afterRevision: '42', affectedCohortIds: ['tools-core', 'tools-calendar'], unaffectedCohortIds: [], evidence: [] },
        { rank: 1, bindingKind: 'model', componentId: null, beforeRevision: 'gpt-5', afterRevision: 'qwen3:8b', affectedCohortIds: ['tools-core'], unaffectedCohortIds: ['tools-calendar'], evidence: [{ kind: 'result', id: RESULT_A, version: '1.0.0' }] },
      ],
    };

    it('shows the detail with measures, likely cause ranked and the Quality link', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { getRegressionAttribution: () => attribution });
      const { el } = await render(ObsRegressionDetailPageComponent, fake, { regressionId: REGRESSION_ID });
      expect(text(el.querySelector('h1'))).toBe('try-qwen3 vs baseline 1.0.0');
      expect(text(el)).toContain('try-qwen3 got worse');
      expect(text(el)).toContain('Right tool used');
      const causes = Array.from(el.querySelectorAll('.candidates > li')).map(text);
      expect(causes[0]).toContain('The model changed: gpt-5 → qwen3:8b');
      expect(causes[0]).toContain('Affects tools-core · not tools-calendar');
      expect(el.querySelector(`a[href="/quality/regressions/${REGRESSION_ID}"]`)).not.toBeNull();
      expect(fake.calls.some((item) => item.operation === 'getRegressionAttribution')).toBe(true);
    });

    it('says when there is not enough evidence to name a cause', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { getRegressionAttribution: () => ({ ...attribution, availability: 'insufficient_evidence', candidates: [] }) });
      const { el } = await render(ObsRegressionDetailPageComponent, fake, { regressionId: REGRESSION_ID });
      expect(text(el)).toContain('Not enough evidence to name a cause');
    });

    it("says it can't find an unknown comparison", async () => {
      const { el } = await render(ObsRegressionDetailPageComponent, fakeExperimentGateway(), { regressionId: 'missing' });
      expect(text(el)).toContain("We can't find this comparison");
      expect(el.querySelector('a[href="/more/experiments/regressions"]')).not.toBeNull();
    });

    it('lists comparisons and shows the newest beside the list', async () => {
      const { el } = await render(ObsRegressionsPageComponent, fakeExperimentGateway(workspaceData(), { getRegressionAttribution: () => attribution }));
      expect(text(el.querySelector('.list'))).toContain('try-qwen3 vs baseline 1.0.0');
      expect(text(el.querySelector('.list'))).toContain('Got worse');
      expect(text(el)).toContain("That's the only one");
      expect(el.querySelector('obs-regression-detail-view')).not.toBeNull();
    });

    it('shows the empty state', async () => {
      const { el } = await render(ObsRegressionsPageComponent, fakeExperimentGateway(workspaceData({ empty: true })));
      expect(text(el)).toContain('No regressions yet');
    });
  });

  describe('history (OBS-Q-28)', () => {
    it('orders rows newest first and keeps exact versions under Advanced', async () => {
      const data = {
        ...workspaceData(),
        history: page([
          historyEntry({ historyId: 'h1', occurredAt: '2026-11-25T18:02:00Z', resourceType: 'baseline', resourceId: PROMOTED_ID, resourceVersion: '1.0.0', change: 'promoted', state: 'promoted' }),
          historyEntry({ historyId: 'h2', occurredAt: '2026-11-26T09:40:00Z' }),
        ]),
      };
      const { el } = await render(ObsExperimentHistoryPageComponent, fakeExperimentGateway(data));
      const rows = Array.from(el.querySelectorAll('.rows > li')).map(text);
      expect(rows[0]).toContain('Comparison 1.0.0 recorded');
      expect(rows[1]).toContain('Baseline "current-gpt5 1.0.0" made the baseline');
      expect(rows[1]).toContain('In use');
      const advanced = text(el.querySelector('details.advanced'));
      expect(advanced).toContain('Version 1 · current-gpt5');
      expect(advanced).toContain('model gpt-5 2025-08 · deployment 41 · config cfg-12 · prompt p-17 · policy pol-9 · component aura-tools 3.2.0');
      expect(advanced).toContain('tool_call_match ≥ 0.85');
    });

    it('says history may be incomplete when a source failed', async () => {
      const fail = (): never => { throw new Error('down'); };
      const { el } = await render(ObsExperimentHistoryPageComponent, fakeExperimentGateway(workspaceData(), { listRegressions: fail }));
      expect(text(el)).toContain('History may be incomplete');
    });
  });

  describe('new experiment (OBS-Q-20, OBS-Q-21)', () => {
    async function fillSuite(el: HTMLElement, fixture: ComponentFixture<unknown>): Promise<void> {
      const suiteSelect = el.querySelector('#exp-suite') as HTMLSelectElement;
      choose(suiteSelect, suiteSelect.options[1].value);
      await settle(fixture);
    }

    it('creates an experiment from two versions based on different check runs', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { createExperiment: (input) => (input as { body: unknown }).body });
      const { el, fixture } = await render(ObsNewExperimentPageComponent, fake);
      await fillSuite(el, fixture);
      typeInto(el.querySelector('#exp-cohort') as HTMLInputElement, 'tools-core');
      button(el, 'Select all').click();
      typeInto(el.querySelector('#exp-version-0-name') as HTMLInputElement, 'current-gpt5');
      choose(el.querySelector('#exp-version-0-run') as HTMLSelectElement, '8a120000-0000-4000-8000-00000000c001');
      typeInto(el.querySelector('#exp-version-1-name') as HTMLInputElement, 'try-qwen3');
      choose(el.querySelector('#exp-version-1-run') as HTMLSelectElement, RESULT_A);
      fixture.detectChanges();
      expect(text(el)).toContain('gpt-5 · prompt rev p-17 · policy rev pol-9 · deployment 41');
      (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      await settle(fixture);
      const call = fake.calls.find((item) => item.operation === 'createExperiment');
      expect((fixture.componentInstance as ObsNewExperimentPageComponent).problems().map((item) => item.title)).toEqual([]);
      const body = (call?.input as { body: { variants: { variantId: string }[]; cohorts: { cohortId: string; caseIds: string[] }[] } }).body;
      expect(body.variants.map((item) => item.variantId)).toEqual(['current-gpt5', 'try-qwen3']);
      expect(body.cohorts).toEqual([{ cohortId: 'tools-core', caseIds: ['c1', 'c2'] }]);
    });

    it('stops when two versions use the same check run', async () => {
      const fake = fakeExperimentGateway();
      const { el, fixture } = await render(ObsNewExperimentPageComponent, fake);
      await fillSuite(el, fixture);
      typeInto(el.querySelector('#exp-cohort') as HTMLInputElement, 'tools-core');
      button(el, 'Select all').click();
      typeInto(el.querySelector('#exp-version-0-name') as HTMLInputElement, 'a');
      choose(el.querySelector('#exp-version-0-run') as HTMLSelectElement, RESULT_A);
      typeInto(el.querySelector('#exp-version-1-name') as HTMLInputElement, 'b');
      choose(el.querySelector('#exp-version-1-run') as HTMLSelectElement, RESULT_A);
      (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      await settle(fixture);
      expect(text(el)).toContain('Each version needs its own check run');
      expect(text(el)).toContain('Version 1 and Version 2 use the same run.');
      expect(fake.calls.some((item) => item.operation === 'createExperiment')).toBe(false);
    });

    it('asks before removing a version, inline, and keeps it on Keep it', async () => {
      const { el, fixture } = await render(ObsNewExperimentPageComponent);
      button(el, 'Add version').click();
      fixture.detectChanges();
      expect(el.querySelectorAll('obs-new-experiment-version')).toHaveLength(3);
      const removeButtons = Array.from(el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove version"]'));
      removeButtons[2].click();
      fixture.detectChanges();
      expect(text(el)).toContain('Remove version 3? You can add it back with the same check run.');
      button(el, 'Keep it').click();
      fixture.detectChanges();
      expect(el.querySelectorAll('obs-new-experiment-version')).toHaveLength(3);
      Array.from(el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove version"]'))[2].click();
      fixture.detectChanges();
      button(el, 'Remove version').click();
      fixture.detectChanges();
      expect(el.querySelectorAll('obs-new-experiment-version')).toHaveLength(2);
      expect(Array.from(el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove version"]')).every((item) => item.disabled)).toBe(true);
    });

    it('explains there is nothing to compare yet', async () => {
      const { el } = await render(ObsNewExperimentPageComponent, fakeExperimentGateway(workspaceData({ empty: true })));
      expect(text(el)).toContain('Nothing to compare yet');
    });
  });

  describe('new baseline candidate (OBS-Q-22)', () => {
    it('creates a candidate from picked runs, judge and pass mark', async () => {
      const fake = fakeExperimentGateway(workspaceData(), { createBaselineCandidate: () => baseline('candidate') });
      const { el, fixture } = await render(ObsNewBaselinePageComponent, fake, { experiment: '2c7e0000-0000-4000-8000-000000006b88@1.0.0' });
      choose(el.querySelector('#cand-variant') as HTMLSelectElement, 'try-qwen3');
      fixture.detectChanges();
      Array.from(el.querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]')).forEach((box) => box.click());
      const judge = el.querySelector('#cand-judge') as HTMLSelectElement;
      choose(judge, judge.options[1].value);
      fixture.detectChanges();
      expect(text(el.querySelector('.readonly'))).toContain('Right tool used');
      typeInto(el.querySelector('#cand-threshold') as HTMLInputElement, '0.85');
      (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      await settle(fixture);
      const call = fake.calls.find((item) => item.operation === 'createBaselineCandidate');
      const body = (call?.input as { body: { variantId: string; sourceResultIds: string[]; thresholds: { metric: string; thresholdValue: number }[] } }).body;
      expect(body.variantId).toBe('try-qwen3');
      expect(body.sourceResultIds.sort()).toEqual([RESULT_A, RESULT_B].sort());
      expect(body.thresholds[0]).toMatchObject({ metric: 'tool_call_match', thresholdValue: 0.85 });
    });

    it('asks for at least one check run', async () => {
      const fake = fakeExperimentGateway();
      const { el, fixture } = await render(ObsNewBaselinePageComponent, fake, { experiment: '2c7e0000-0000-4000-8000-000000006b88@1.0.0' });
      choose(el.querySelector('#cand-variant') as HTMLSelectElement, 'try-qwen3');
      (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
      await settle(fixture);
      expect(text(el)).toContain('Pick at least one check run');
      expect(fake.calls.some((item) => item.operation === 'createBaselineCandidate')).toBe(false);
    });

    it('asks to create an experiment first', async () => {
      const { el } = await render(ObsNewBaselinePageComponent, fakeExperimentGateway(workspaceData({ empty: true })));
      expect(text(el)).toContain('Create an experiment first');
    });
  });
});
