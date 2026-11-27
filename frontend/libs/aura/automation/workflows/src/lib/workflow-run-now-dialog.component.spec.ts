import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import type { WorkflowRevision } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WORKFLOW_STUDIO_API } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WorkflowRunNowDialogComponent } from './workflow-run-now-dialog.component';
import { WF, byText, fakeWorkflowApi, resolveWorkflowTemplates, revisionFixture, settle } from './workflow-run-fixtures.testing';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

async function render(revision: WorkflowRevision | null, listenToStarted = true) {
  const api = fakeWorkflowApi([], revision);
  TestBed.configureTestingModule({ imports: [WorkflowRunNowDialogComponent], providers: [provideRouter([]), { provide: WORKFLOW_STUDIO_API, useValue: api }] });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const store = TestBed.inject(WorkflowStore);
  await store.inspect(WF);
  const fixture = TestBed.createComponent(WorkflowRunNowDialogComponent);
  const started: string[] = []; let closed = 0;
  if (listenToStarted) fixture.componentInstance.started.subscribe((id) => started.push(id));
  fixture.componentInstance.closed.subscribe(() => { closed += 1; });
  fixture.componentRef.setInput('workflowId', WF);
  fixture.componentRef.setInput('open', true);
  document.body.appendChild(fixture.nativeElement);
  await settle(fixture);
  return { api, fixture, el: fixture.nativeElement as HTMLElement, navigate, started, closed: () => closed };
}
const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ') ?? '';
const type = (input: HTMLInputElement | HTMLTextAreaElement | null, value: string) => { expect(input).toBeTruthy(); (input as HTMLInputElement).value = value; input?.dispatchEvent(new Event('input')); };
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

describe('WorkflowRunNowDialogComponent', () => {
  beforeAll(() => resolveWorkflowTemplates());
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('asks each run input with separate local date and time fields and the version note', async () => {
    const { el } = await render(revisionFixture());
    expect(text(el)).toContain('Run Friday wrap-up now');
    expect(text(el)).toContain('Aura asks you these each time Friday wrap-up runs.');
    expect(el.querySelector('textarea#run-now-notes')).toBeTruthy();
    expect(el.querySelector('input#run-now-send_at-date[type="date"]')).toBeTruthy();
    expect(el.querySelector('input#run-now-send_at-time[type="time"]')).toBeTruthy();
    expect(text(el)).toMatch(/Your time \(.+\)\. Up to 30 days from now\./);
    expect(text(el)).toContain('This run uses version 4, the one you saved last.');
  });

  it('shows an error under each missing answer and sends nothing', async () => {
    const { el, fixture, api } = await render(revisionFixture());
    byText<HTMLButtonElement>(el, 'button', 'Start run')?.click();
    await settle(fixture);
    expect(text(el)).toContain('Write an answer before starting.');
    expect(text(el)).toContain('Pick a date and a time.');
    expect(el.querySelector('#run-now-notes')?.getAttribute('aria-invalid')).toBe('true');
    expect(api.startInstance).not.toHaveBeenCalled();
  });

  it('rejects a time in the past', async () => {
    const { el, fixture, api } = await render(revisionFixture());
    type(el.querySelector('#run-now-notes'), 'Quotes are in.');
    type(el.querySelector('#run-now-send_at-date'), localDate(new Date(Date.now() - 86400000)));
    type(el.querySelector('#run-now-send_at-time'), '09:00');
    byText<HTMLButtonElement>(el, 'button', 'Start run')?.click();
    await settle(fixture);
    expect(text(el)).toContain('Pick a time in the future.');
    expect(api.startInstance).not.toHaveBeenCalled();
  });

  it('converts the local date and time to an RFC 3339 instant and reports the new run', async () => {
    const { el, fixture, api, started, closed, navigate } = await render(revisionFixture());
    const tomorrow = new Date(Date.now() + 86400000);
    type(el.querySelector('#run-now-notes'), 'Quotes are in.');
    type(el.querySelector('#run-now-send_at-date'), localDate(tomorrow));
    type(el.querySelector('#run-now-send_at-time'), '09:30');
    byText<HTMLButtonElement>(el, 'button', 'Start run')?.click();
    await settle(fixture);
    const expected = new Date(`${localDate(tomorrow)}T09:30`).toISOString().replace(/\.\d{3}Z$/, 'Z');
    expect(api.startInstance).toHaveBeenCalledWith(WF, { revisionId: 'rev-1', input: { notes: 'Quotes are in.', send_at: expected } }, expect.any(String));
    expect(started).toEqual(['run-new']);
    expect(closed()).toBe(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('starts at once without a form when the workflow has no run inputs, then opens the run', async () => {
    const { el, api, navigate } = await render(revisionFixture([]), false);
    expect(api.startInstance).toHaveBeenCalledWith(WF, { revisionId: 'rev-1', input: {} }, expect.any(String));
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/workflows', WF, 'instances', 'run-new']);
  });

  it("says why it can't run before the workflow is saved and used", async () => {
    const { el, api } = await render(null);
    expect(text(el)).toContain("Can't run yet. Save the draft, then press Save and use.");
    expect(api.startInstance).not.toHaveBeenCalled();
  });
});
