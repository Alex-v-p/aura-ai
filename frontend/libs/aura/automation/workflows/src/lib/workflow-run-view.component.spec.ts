import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import type { WorkflowInstance } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WORKFLOW_STUDIO_API } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WorkflowRunViewComponent } from './workflow-run-view.component';
import { WF, byText, fakeWorkflowApi, resolveWorkflowTemplates, runFixture, settle, step } from './workflow-run-fixtures.testing';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

async function render(run: WorkflowInstance | null, instanceId = run?.id ?? 'run-missing') {
  const api = fakeWorkflowApi(run ? [run] : []);
  TestBed.configureTestingModule({ imports: [WorkflowRunViewComponent], providers: [provideRouter([]), { provide: WORKFLOW_STUDIO_API, useValue: api }] });
  const router = TestBed.inject(Router); const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
  const fixture = TestBed.createComponent(WorkflowRunViewComponent);
  fixture.componentRef.setInput('workflowId', WF);
  fixture.componentRef.setInput('instanceId', instanceId);
  document.body.appendChild(fixture.nativeElement);
  await settle(fixture);
  return { api, fixture, el: fixture.nativeElement as HTMLElement, navigate, toast, store: TestBed.inject(WorkflowStore) };
}
const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ') ?? '';
const click = async (fixture: { detectChanges(): void; whenStable(): Promise<unknown> }, element: Element | undefined) => { expect(element).toBeTruthy(); (element as HTMLElement).click(); await settle(fixture); };

describe('WorkflowRunViewComponent', () => {
  beforeAll(() => resolveWorkflowTemplates());
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows a run waiting for your OK with plain words, the stop date and Open in Inbox', async () => {
    const { el } = await render(runFixture('run-1'));
    expect(text(el)).toContain('Back to Friday wrap-up');
    expect(el.querySelector('h2')?.textContent).toMatch(/^Run from (today|\w{3} \d{1,2} \w{3}), \d{2}:\d{2}$/);
    expect(text(el)).toContain('Needs you');
    expect(text(el)).toContain('Waiting for your OK');
    expect(text(el)).toMatch(/stops on .+ at \d{2}:\d{2} if you don't answer/);
    expect(byText<HTMLAnchorElement>(el, 'a', 'Open in Inbox')?.getAttribute('href')).toBe('/approvals');
    expect(text(el)).toContain('What it made');
    expect(text(el)).toContain('A short summary of the week.');
    expect(text(el)).toContain('Not started');
    expect(el.querySelectorAll('h1').length).toBe(0);
    const advanced = byText<HTMLDetailsElement>(el, 'details.advanced', 'Advanced');
    expect(advanced?.open).toBe(false);
    expect(text(advanced as HTMLElement)).toContain('waiting_for_approval');
    expect(byText<HTMLButtonElement>(el, 'button', 'Clear this run')?.disabled).toBe(true);
  });

  it('shows the run not-found page on a 404', async () => {
    const { el } = await render(null, 'run-gone');
    expect(text(el)).toContain("We can't find this run");
  });

  it('confirms Cancel run and then shows Cancelling… with Cancel run off', async () => {
    const { el, fixture, api } = await render(runFixture('run-1'));
    await click(fixture, byText(el, 'button', 'Cancel run'));
    expect(text(el)).toContain('Cancel this run?');
    expect(text(el)).toContain('Step 2 is waiting for your OK');
    const confirm = Array.from(el.querySelectorAll('dialog button')).find((button) => button.textContent?.trim() === 'Cancel run');
    await click(fixture, confirm);
    expect(api.cancelInstance).toHaveBeenCalledWith(WF, 'run-1', 6, expect.any(String));
    expect(text(el)).toContain('Cancelling…');
    expect((byText<HTMLButtonElement>(el, '.run-header button', 'Cancel run'))?.disabled).toBe(true);
  });

  it('offers Try step N again and Stop at step N on a failed step', async () => {
    const run = runFixture('run-1', { status: 'resolution_required', currentStepOrdinal: 1, steps: [step(1, 'agent_run', 'failed_replayable', { recoveryCapabilities: ['request_replay', 'settle_failed', 'cancel'] }), step(2, 'owner_approval', 'pending')] });
    const { el, fixture, api, toast } = await render(run);
    expect(text(el)).toContain('Failed');
    expect(text(el)).toContain("This step didn't finish. Nothing was changed.");
    expect(byText(el, 'button', 'Stop at step 1')).toBeTruthy();
    await click(fixture, byText(el, 'button', 'Try step 1 again'));
    expect(text(el)).toContain('Try step 1 again?');
    await click(fixture, byText(el, 'dialog button', 'Try again'));
    expect(api.resolveInstance).toHaveBeenCalledWith(WF, 'run-1', { action: 'request_replay', stepExecutionId: 'exec-1', expectedVersion: 6 }, expect.any(String));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Step 1 is running again.' }));
  });

  it('asks "Did step N finish?" under the step Advanced and sends the chosen answer', async () => {
    const run = runFixture('run-1', { status: 'resolution_required', currentStepOrdinal: 4, steps: [step(1, 'agent_run', 'completed'), step(4, 'owner_notification', 'resolution_required', { effectOutcome: 'unknown', recoveryCapabilities: ['reconcile'] })] });
    const { el, fixture, api } = await render(run);
    expect(text(el)).toContain('Not sure it finished');
    await click(fixture, byText(el, '.step-advanced button', 'Did step 4 finish?'));
    const confirm = byText<HTMLButtonElement>(el, 'dialog button', 'Confirm');
    expect(confirm?.disabled).toBe(true);
    await click(fixture, byText<HTMLLabelElement>(el, 'label.choice', 'It finished')?.querySelector('input') ?? undefined);
    await click(fixture, byText(el, 'dialog button', 'Confirm'));
    expect(api.resolveInstance).toHaveBeenCalledWith(WF, 'run-1', { action: 'reconcile_completed', stepExecutionId: 'exec-4', expectedVersion: 6 }, expect.any(String));
  });

  it('shows an expired run: Expired pill, the 7-day copy and later steps that did not run', async () => {
    const run = runFixture('run-1', { status: 'terminal', terminalOutcome: 'failed', currentStepOrdinal: 2, terminalAt: new Date().toISOString(), steps: [step(1, 'agent_run', 'completed'), step(2, 'owner_approval', 'expired'), step(3, 'wait_until', 'pending'), step(4, 'owner_notification', 'pending')] });
    const { el } = await render(run);
    expect(byText(el, '.title-line aura-pill', 'Expired')).toBeTruthy();
    expect(text(el)).toContain("You didn't answer in 7 days, so the run stopped.");
    expect(text(el)).toContain("Didn't run");
    expect(text(el)).toContain('Skipped because the run stopped');
    expect(byText(el, '.run-header button', 'Cancel run')).toBeUndefined();
  });

  it('clears a finished run part by part, the run itself last, then goes back to the workflow', async () => {
    const run = runFixture('run-1', { status: 'terminal', terminalOutcome: 'completed', currentStepOrdinal: null, terminalAt: new Date().toISOString(), result: { status: 'completed', output: 'Posted.' }, steps: [step(1, 'agent_run', 'completed'), step(2, 'owner_notification', 'completed')] });
    const { el, fixture, api, navigate } = await render(run);
    expect(text(el)).toContain('Done');
    expect(text(el)).toContain('All 2 steps finished');
    await click(fixture, byText(el, 'button', 'Clear this run'));
    expect(text(el)).toContain('Clear this run?');
    const boxes = Array.from(el.querySelectorAll<HTMLInputElement>('aura-workflow-run-clear-dialog input[type="checkbox"]'));
    expect(boxes.map((box) => box.checked)).toEqual([true, true, true, true]);
    expect(text(el)).toContain('The run itself');
    await click(fixture, byText(el, 'aura-workflow-run-clear-dialog button', 'Clear 4 parts'));
    expect(api.delete.mock.calls.map((call) => call[0])).toEqual(['terminal_instance_result', 'terminal_instance_history', 'terminal_instance_checkpoints', 'terminal_instance_state']);
    expect(api.delete).toHaveBeenCalledWith('terminal_instance_state', WF, 'run-1', 6, expect.any(String));
    expect(navigate).toHaveBeenCalledWith(['/workflows', WF]);
  });

  it('keeps unticked parts and records the run as partly cleared', async () => {
    const run = runFixture('run-1', { status: 'terminal', terminalOutcome: 'completed', currentStepOrdinal: null, terminalAt: new Date().toISOString(), steps: [step(1, 'agent_run', 'completed')] });
    const { el, fixture, api, store } = await render(run);
    await click(fixture, byText(el, 'button', 'Clear this run'));
    await click(fixture, byText<HTMLLabelElement>(el, 'aura-workflow-run-clear-dialog label', 'Results')?.querySelector('input') ?? undefined);
    await click(fixture, byText(el, 'aura-workflow-run-clear-dialog button', 'Clear 3 parts'));
    expect(api.delete.mock.calls.map((call) => call[0])).toEqual(['terminal_instance_history', 'terminal_instance_checkpoints', 'terminal_instance_state']);
    expect(store.partlyClearedRunsFor(WF).map((item) => item.kept)).toEqual([['terminal_instance_result']]);
  });
});
