import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { WorkflowInstance, WorkflowRevision } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WORKFLOW_STUDIO_API } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WorkflowRunHistoryComponent } from './workflow-run-history.component';
import { WF, byText, fakeWorkflowApi, resolveWorkflowTemplates, revisionFixture, runFixture, settle, step } from './workflow-run-fixtures.testing';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

async function render(runs: WorkflowInstance[], revision: WorkflowRevision | null = revisionFixture(), inspect = true) {
  const api = fakeWorkflowApi(runs, revision);
  TestBed.configureTestingModule({ imports: [WorkflowRunHistoryComponent], providers: [provideRouter([]), { provide: WORKFLOW_STUDIO_API, useValue: api }] });
  const store = TestBed.inject(WorkflowStore);
  if (inspect) await store.inspect(WF);
  const fixture = TestBed.createComponent(WorkflowRunHistoryComponent);
  fixture.componentRef.setInput('workflowId', WF);
  document.body.appendChild(fixture.nativeElement);
  await settle(fixture);
  return { api, fixture, store, el: fixture.nativeElement as HTMLElement };
}
const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ') ?? '';
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
const finished = (id: string, hours: number, patch: Partial<WorkflowInstance> = {}) => runFixture(id, { status: 'terminal', terminalOutcome: 'completed', currentStepOrdinal: null, admittedAt: hoursAgo(hours), terminalAt: hoursAgo(hours - 1), steps: [step(1, 'agent_run', 'completed'), step(2, 'owner_notification', 'completed')], ...patch });

describe('WorkflowRunHistoryComponent', () => {
  beforeAll(() => resolveWorkflowTemplates());
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows a timeline skeleton until the workflow is loaded', async () => {
    const { el } = await render([], revisionFixture(), false);
    expect(text(el)).toContain('Loading run history…');
  });

  it('explains how to get a first run, by save state', async () => {
    const saved = await render([]);
    expect(text(saved.el)).toContain('No runs yet. Use Run now to try it.');
    expect(byText(saved.el, 'button', 'Run now')).toBeTruthy();
    TestBed.resetTestingModule(); document.body.innerHTML = '';
    const draft = await render([], null);
    expect(text(draft.el)).toContain('No runs yet. Press Save and use, then Run now.');
  });

  it('lists runs newest first with a plain step timeline and row actions', async () => {
    const waiting = runFixture('run-wait', { admittedAt: hoursAgo(1) });
    const failed = runFixture('run-fail', { status: 'resolution_required', currentStepOrdinal: 1, admittedAt: hoursAgo(48), steps: [step(1, 'agent_run', 'failed_replayable', { recoveryCapabilities: ['request_replay', 'cancel'] }), step(2, 'owner_approval', 'pending')] });
    const expired = finished('run-exp', 96, { terminalOutcome: 'failed', steps: [step(1, 'agent_run', 'completed'), step(2, 'owner_approval', 'expired'), step(3, 'wait_until', 'pending')] });
    const { el } = await render([expired, waiting, failed]);
    const rows = Array.from(el.querySelectorAll<HTMLElement>('li.run'));
    expect(rows.map((row) => row.querySelector('aura-pill')?.textContent?.trim())).toEqual(['Needs you', 'Failed', 'Expired']);
    expect(text(rows[0])).toContain('Step 1 done: An assistant does a task');
    expect(byText<HTMLAnchorElement>(rows[0], 'a', 'Open in Inbox')?.getAttribute('href')).toBe('/approvals');
    expect(text(rows[0])).toContain('2 more steps');
    expect(byText(rows[0], 'button', 'Cancel run')).toBeTruthy();
    expect(rows[1].classList).toContain('is-failed');
    expect(text(rows[1])).toContain("Step 1 stopped: This step didn't finish. Nothing was changed.");
    expect(byText(rows[1], 'button', 'Try step 1 again')).toBeTruthy();
    expect(text(rows[2])).toContain("You didn't answer in 7 days, so the run stopped.");
    expect(byText<HTMLAnchorElement>(rows[2], 'a', 'Details')?.getAttribute('href')).toBe(`/workflows/${WF}/instances/run-exp`);
  });

  it('pages older runs inline: 5 first, then 10 more', async () => {
    const runs = Array.from({ length: 7 }, (_, index) => finished(`run-${index}`, 24 * (index + 1)));
    const { el, fixture, api } = await render(runs);
    expect(el.querySelectorAll('li.run').length).toBe(5);
    // Done rows read from the summary; no per-run fetch.
    expect(api.getInstance).not.toHaveBeenCalled();
    expect(text(el)).toContain('Showing 5 of 7 runs');
    byText<HTMLButtonElement>(el, 'button', 'Show older runs')?.click();
    await settle(fixture);
    expect(el.querySelectorAll('li.run').length).toBe(7);
    expect(byText(el, 'button', 'Show older runs')).toBeUndefined();
  });

  it('cancels a run from its row after the confirm', async () => {
    const { el, fixture, api } = await render([runFixture('run-wait')]);
    byText<HTMLButtonElement>(el, 'li.run button', 'Cancel run')?.click();
    await settle(fixture);
    expect(text(el)).toContain('Cancel this run?');
    byText<HTMLButtonElement>(el, 'dialog button', 'Cancel run')?.click();
    await settle(fixture);
    expect(api.cancelInstance).toHaveBeenCalledWith(WF, 'run-wait', 6, expect.any(String));
    expect(byText(el, 'li.run aura-pill', 'Cancelling…')).toBeTruthy();
  });

  it('shows a partly cleared run the store knows about and clears the rest', async () => {
    const run = finished('run-old', 72);
    const { el, fixture, store, api } = await render([run]);
    store.partlyClearedRuns.set([{ workflowId: WF, instanceId: 'run-old', version: 6, admittedAt: run.admittedAt, kept: ['terminal_instance_result', 'terminal_instance_checkpoints'], epoch: store.resetEpoch() }]);
    await settle(fixture);
    expect(byText(el, 'li.run aura-pill', 'Partly cleared')).toBeTruthy();
    expect(text(el)).toContain('This run was cleared. Some parts are still kept: results, saved progress points.');
    byText<HTMLButtonElement>(el, 'button', 'Clear the rest')?.click();
    await settle(fixture);
    expect(text(el)).toContain('Clear the rest of this run?');
    expect(el.querySelectorAll('aura-workflow-run-clear-dialog input[type="checkbox"]').length).toBe(2);
    byText<HTMLButtonElement>(el, 'aura-workflow-run-clear-dialog button', 'Clear 2 parts')?.click();
    await settle(fixture);
    expect(api.delete.mock.calls.map((call) => call[0])).toEqual(['terminal_instance_result', 'terminal_instance_checkpoints']);
    expect(byText(el, 'li.run aura-pill', 'Partly cleared')).toBeUndefined();
  });
});
