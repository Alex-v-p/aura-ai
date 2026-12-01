import { Component, EventEmitter, Input, Output } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuraToastService } from '@aura/shared/ui';
import type { AgentProfile, WorkflowDefinition, WorkflowDraft, WorkflowRevision, WorkflowStep } from '@aura/aura-api-client';
import { WORKFLOW_STUDIO_API, type WorkflowStudioApi } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WorkflowEditorComponent } from './workflow-editor.component';
import { WorkflowRunHistoryComponent } from './workflow-run-history.component';
import { WorkflowRunNowDialogComponent } from './workflow-run-now-dialog.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({ selector: 'aura-workflow-run-history', standalone: true, template: '<section>Run history</section>' })
class RunHistoryStub { @Input() workflowId = ''; }

@Component({ selector: 'aura-workflow-run-now-dialog', standalone: true, template: '@if (open) { <p class="run-now-open">Run now dialog</p> }' })
class RunNowStub { @Input() open = false; @Input() workflowId = ''; @Output() readonly closed = new EventEmitter<void>(); @Output() readonly started = new EventEmitter<string>(); }

const WF = '11111111-1111-4111-8111-111111111111';
const REV = '22222222-2222-4222-8222-222222222222';
const DRAFT = '33333333-3333-4333-8333-333333333333';
const steps: ReadonlyArray<WorkflowStep> = [
  { kind: 'agent_run', agentRevisionId: 'agent-rev-1', instructions: 'Write a short summary of my week.', input: { source: 'instance_input', field: 'Notes' } },
  { kind: 'owner_approval' },
  { kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'output' } },
];
const definition = (patch: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({ id: WF, displayName: 'Friday wrap-up', status: 'active', latestRevisionId: REV, version: 3, createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', retiredAt: null, ...patch });
const limits = { maxSteps: 8, maxAgentRuns: 1, agentRunDeadlineSeconds: 300, approvalLifetimeSeconds: 604800, waitHorizonSeconds: 2592000, instanceLifetimeSeconds: 2592000, maxDefinitionBytes: 65536, maxInstanceInputBytes: 32768, maxStepRecordBytes: 32768, maxCombinedValueBytes: 65536, maxCheckpointBytes: 8192, maxCheckpoints: 9, toolsEnabled: false, memoryEnabled: false, delegationEnabled: false, agentRunReplayEnabled: false } as const;
const revision = (patch: Partial<WorkflowRevision> = {}): WorkflowRevision => ({ id: REV, workflowId: WF, revision: 4, displayName: 'Friday wrap-up', inputFields: [{ name: 'Notes', valueType: 'bounded_text' }], steps, limits, status: 'published', version: 1, publishedAt: '2026-11-20T10:00:00Z', retiredAt: null, ...patch });
const draftOf = (patch: Partial<WorkflowDraft> = {}): WorkflowDraft => ({ id: DRAFT, workflowId: WF, displayName: 'Friday wrap-up', inputFields: [{ name: 'Notes', valueType: 'bounded_text' }], steps, version: 1, createdAt: '2026-11-26T15:40:00Z', updatedAt: '2026-11-26T15:40:00Z', ...patch });
const agents: ReadonlyArray<AgentProfile> = [
  { id: 'a1', status: 'active', version: 1, createdAt: '', updatedAt: '', currentRevision: { id: 'agent-rev-1', profileId: 'a1', revision: 1, displayName: 'Home helper', purpose: 'Everyday help', instructions: '', personaRevisionId: '', promptBundleRevisionId: '', modelPolicyRevisionId: '', createdAt: '' } },
  { id: 'a2', status: 'disabled', version: 1, createdAt: '', updatedAt: '', currentRevision: { id: 'agent-rev-2', profileId: 'a2', revision: 1, displayName: 'Writing coach', purpose: 'Writing', instructions: '', personaRevisionId: '', promptBundleRevisionId: '', modelPolicyRevisionId: '', createdAt: '' } },
];

function fakeApi(state: { workflow: WorkflowDefinition; revision: WorkflowRevision | null }) {
  return {
    list: vi.fn(async () => ({ items: [state.workflow], nextCursor: null })),
    get: vi.fn(async () => state.workflow),
    listAgents: vi.fn(async () => ({ items: agents })),
    createDraft: vi.fn(async (request) => draftOf({ ...request })),
    cloneDraft: vi.fn(async () => draftOf({ inputFields: state.revision?.inputFields ?? [], steps: state.revision?.steps ?? [] })),
    getDraft: vi.fn(async () => draftOf()),
    updateDraft: vi.fn(async (_w, _d, request) => draftOf({ displayName: request.displayName, inputFields: request.inputFields, steps: request.steps, version: request.expectedVersion + 1 })),
    validateDraft: vi.fn(async (_w, _d, version) => ({ valid: true, issues: [], validatedVersion: version })),
    publishDraft: vi.fn(async () => { state.revision = revision({ id: '44444444-4444-4444-8444-444444444444', revision: 5 }); return state.revision; }),
    getRevision: vi.fn(async () => { if (!state.revision) throw Object.assign(new Error('missing'), { status: 404 }); return state.revision; }),
    retireDefinition: vi.fn(async () => { state.workflow = definition({ status: 'retired', retiredAt: '2026-11-26T09:12:00Z' }); return state.workflow; }),
    retireRevision: vi.fn(async () => revision({ status: 'retired' })),
    listInstances: vi.fn(async () => ({ items: [], nextCursor: null })),
    startInstance: vi.fn(),
    getInstance: vi.fn(),
    cancelInstance: vi.fn(),
    resolveInstance: vi.fn(),
    delete: vi.fn(async (scope) => ({ scope, deleted: true, tombstoneRetained: true, deletedAt: '2026-11-26T10:00:00Z' })),
  } satisfies WorkflowStudioApi;
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
  await fixture.whenStable(); fixture.detectChanges();
}

function setup(workflowId: string, state = { workflow: definition(), revision: revision() as WorkflowRevision | null }, templateId: string | null = null) {
  const api = fakeApi(state);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: WORKFLOW_STUDIO_API, useValue: api }] });
  TestBed.overrideComponent(WorkflowEditorComponent, { remove: { imports: [WorkflowRunHistoryComponent, WorkflowRunNowDialogComponent] }, add: { imports: [RunHistoryStub, RunNowStub] } });
  const store = TestBed.inject(WorkflowStore);
  store.agents.set(agents);
  const toast = TestBed.inject(AuraToastService);
  const toastSpy = vi.spyOn(toast, 'show');
  const undoSpy = vi.spyOn(toast, 'undo');
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(WorkflowEditorComponent);
  fixture.componentRef.setInput('workflowId', workflowId);
  fixture.componentRef.setInput('templateId', templateId);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const visible = (element: Element): boolean => !element.closest('dialog:not([open])');
  const button = (label: string): HTMLButtonElement | undefined => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).filter(visible).find((item) => item.textContent?.trim() === label);
  const text = (): string => { const copy = root.cloneNode(true) as HTMLElement; copy.querySelectorAll('dialog:not([open])').forEach((node) => node.remove()); return copy.textContent?.replace(/\s+/g, ' ') ?? ''; };
  return { api, store, fixture, root, button, text, toastSpy, undoSpy, navigate };
}

describe('WorkflowEditorComponent', () => {
  beforeEach(() => { HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); }; HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); }; });
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('starts a new workflow from a template, offers only Save draft, and saves it as a draft (WF-04)', async () => {
    const { api, fixture, button, text, toastSpy, navigate, root } = setup('new', undefined, 'follow-up-later');
    await settle(fixture);
    expect((root.querySelector('#wf-name') as HTMLInputElement).value).toBe('Follow up later');
    expect(text()).toContain('Draft · not saved yet');
    expect(text()).toContain('Wait until');
    expect(text()).toContain('Started from the "Follow up later" template');
    expect(text()).toContain('How a workflow works');
    expect(root.querySelector('a[href="/workflows#wf-templates"]')?.textContent).toBe('Start from a template instead');
    expect(button('Save and use')).toBeUndefined();
    const runNow = button('Run now');
    expect(runNow?.getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector('#wf-run-blocked')?.textContent?.trim()).toBe("Can't run yet. Save the draft, then press Save and use.");
    button('Save draft')?.click();
    await settle(fixture);
    expect(api.createDraft).toHaveBeenCalledOnce();
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ message: "Draft saved. It won't run until you press Save and use." }));
    expect(navigate).toHaveBeenCalledWith(['/workflows', WF], { replaceUrl: true });
  });

  it('shows a name problem in a summary and keeps Save draft from creating an empty workflow (WF-11)', async () => {
    const { api, fixture, button, text, root } = setup('new');
    await settle(fixture);
    button('Save draft')?.click();
    await settle(fixture);
    expect(api.createDraft).not.toHaveBeenCalled();
    expect(text()).toContain('things to fix before saving');
    expect(text()).toContain('Name: give this workflow a name');
    expect(document.activeElement).toBe(root.querySelector('#wf-name'));
  });

  it('drops what was typed on Cancel', async () => {
    const { store, fixture, button, root, navigate } = setup('new');
    await settle(fixture);
    const name = root.querySelector('#wf-name') as HTMLInputElement;
    name.value = 'Typed'; name.dispatchEvent(new Event('input'));
    button('Cancel')?.click();
    expect(store.authoring().displayName).toBe('');
    expect(navigate).toHaveBeenCalledWith(['/workflows']);
  });

  it('follows the save model: All changes saved, Unsaved changes, then Draft not in use yet (WF-03)', async () => {
    const { api, fixture, button, text, root, toastSpy } = setup(WF);
    await settle(fixture);
    expect(text()).toContain('Friday wrap-up');
    expect(text()).toContain('All changes saved');
    expect(button('Run now')?.className).toContain('variant-primary');
    expect(button('Save draft')?.disabled).toBe(true);
    expect(button('Save and use')?.disabled).toBe(true);
    const name = root.querySelector('#wf-name') as HTMLInputElement;
    name.value = 'Friday wrap-up v2'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text()).toContain('Unsaved changes');
    expect(button('Save and use')?.className).toContain('variant-primary');
    button('Save draft')?.click();
    await settle(fixture);
    expect(api.cloneDraft).toHaveBeenCalledOnce();
    expect(api.updateDraft).toHaveBeenCalledWith(WF, DRAFT, expect.objectContaining({ displayName: 'Friday wrap-up v2' }), expect.any(String));
    expect(text()).toContain('Draft not in use yet');
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ message: 'Draft saved. Version 4 keeps running until you press Save and use.' }));
  });

  it('loads a saved workflow on a fresh visit: its name, steps and run inputs come from the saved version', async () => {
    const { api, fixture, root, text } = setup(WF);
    await settle(fixture);
    expect(api.getRevision).toHaveBeenCalledWith(WF, REV);
    expect((root.querySelector('#wf-name') as HTMLInputElement).value).toBe('Friday wrap-up');
    expect(root.querySelectorAll('aura-workflow-step-card')).toHaveLength(3);
    expect(text()).toContain('Home helper does a task');
    expect((root.querySelector('#wf-input-0-name') as HTMLInputElement).value).toBe('Notes');
    expect(text()).not.toContain("can't show this draft");
  });

  it('a saved draft that was never put in use loads from latestDraftId: name, steps and inputs, and Save and use works on it', async () => {
    const { api, fixture, root, text, button } = setup(WF, { workflow: definition({ latestRevisionId: null, latestDraftId: DRAFT }), revision: null });
    api.getDraft.mockResolvedValueOnce(draftOf({ displayName: 'Weekly order check' }));
    await settle(fixture);
    expect(api.getDraft).toHaveBeenCalledWith(WF, DRAFT);
    expect((root.querySelector('#wf-name') as HTMLInputElement).value).toBe('Weekly order check');
    expect(root.querySelectorAll('aura-workflow-step-card')).toHaveLength(3);
    expect((root.querySelector('#wf-input-0-name') as HTMLInputElement).value).toBe('Notes');
    expect(text()).toContain('Draft not in use yet');
    expect(text()).not.toContain("can't show this draft");
    expect(button('Save and use')?.disabled).toBe(false);
    button('Save and use')?.click();
    await settle(fixture);
    expect(api.validateDraft).toHaveBeenCalledWith(WF, DRAFT, 1, expect.any(String));
  });

  it('falls back to Start editing only when there is neither a saved version nor a draft', async () => {
    const { fixture, root, text, button, navigate, store } = setup(WF, { workflow: definition({ latestRevisionId: null, latestDraftId: null }), revision: null });
    await settle(fixture);
    expect(text()).toContain('Friday wrap-up');
    expect(text()).toContain("Aura can't show this draft's steps yet");
    expect(text()).toContain('Draft not in use yet');
    expect(root.querySelector('#wf-name')).toBeNull();
    expect(root.querySelector('aura-workflow-step-card')).toBeNull();
    button('Start editing')?.click();
    expect(navigate).toHaveBeenCalledWith(['/workflows/new'], { state: expect.objectContaining({ workflowCopyKind: 'restart', workflowCopyFrom: 'Friday wrap-up' }) });
    history.replaceState(navigate.mock.calls[0][1]?.state ?? null, '');
    fixture.componentRef.setInput('workflowId', 'new');
    await settle(fixture);
    expect((root.querySelector('#wf-name') as HTMLInputElement).value).toBe('Friday wrap-up');
    expect(text()).toContain('Starting again from "Friday wrap-up"');
    expect(store.authoring().steps).toHaveLength(0);
    history.replaceState(null, '');
  });

  it('checks, reviews and publishes with Save and use, then shows Saved and in use (WF-12, WF-13)', async () => {
    const { api, fixture, button, text, root } = setup(WF);
    await settle(fixture);
    const name = root.querySelector('#wf-name') as HTMLInputElement;
    name.value = 'Friday wrap-up v2'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save and use')?.click();
    await settle(fixture);
    expect(api.validateDraft).toHaveBeenCalledOnce();
    expect(text()).toContain('Check before saving');
    expect(text()).toContain('version 5 is what runs from now on');
    expect(text()).toContain('An assistant does a task. Home helper works from your answer to "Notes".');
    const confirm = Array.from(root.querySelectorAll<HTMLButtonElement>('aura-workflow-save-review-dialog button')).find((item) => item.textContent?.trim() === 'Save and use');
    confirm?.click();
    await settle(fixture);
    expect(api.publishDraft).toHaveBeenCalledOnce();
    expect(text()).toContain('Saved and in use');
    expect(text()).toContain('Version 5 is now the one that runs.');
    expect(text()).toContain('All changes saved');
    expect(button('Save draft')?.disabled).toBe(true);
    expect(button('Run now')?.className).toContain('variant-primary');
    button('Run it now')?.click();
    fixture.detectChanges();
    expect(root.querySelector('.run-now-open')).not.toBeNull();
  });

  it('removes a step after a confirm that names the consequence, with Undo (WF-08)', async () => {
    const { store, fixture, text, root, undoSpy } = setup(WF);
    await settle(fixture);
    fixture.componentInstance.removeIndex.set(1);
    fixture.detectChanges();
    expect(text()).toContain('Remove step 2?');
    expect(text()).toContain('Step 3 will no longer wait for you');
    const remove = Array.from(root.querySelectorAll<HTMLButtonElement>('aura-dialog button')).find((item) => item.textContent?.trim() === 'Remove step');
    remove?.click();
    fixture.detectChanges();
    expect(store.authoring().steps.map((step) => step.kind)).toEqual(['agent_run', 'owner_notification']);
    expect(store.authoring().steps[1]).toMatchObject({ content: { stepOrdinal: 1 } });
    expect(undoSpy).toHaveBeenCalledWith('Step 2 removed. Step 3 moved up.', expect.any(Function));
    (undoSpy.mock.calls[0][1] as () => void)();
    expect(store.authoring().steps.map((step) => step.kind)).toEqual(['agent_run', 'owner_approval', 'owner_notification']);
    expect(store.authoring().steps[2]).toMatchObject({ content: { stepOrdinal: 1 } });
  });

  it('restores a removed step only into the same workflow (WF-08)', async () => {
    const { store, fixture, undoSpy } = setup(WF);
    await settle(fixture);
    fixture.componentInstance.removeIndex.set(1);
    fixture.componentInstance.confirmRemoveStep();
    fixture.componentRef.setInput('workflowId', 'new');
    await settle(fixture);
    (undoSpy.mock.calls[0][1] as () => void)();
    expect(store.authoring().steps).toHaveLength(0);
  });

  it('after a 409, Refresh re-reads the draft, keeps the edits and the next save sends the new version', async () => {
    const { api, store, fixture, button, root, text } = setup(WF);
    await settle(fixture);
    const name = root.querySelector('#wf-name') as HTMLInputElement;
    name.value = 'First edit'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save draft')?.click();
    await settle(fixture);
    api.updateDraft.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409 }));
    name.value = 'Second edit'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save draft')?.click();
    await settle(fixture);
    expect(store.errorStatus()).toBe(409);
    api.getDraft.mockResolvedValueOnce(draftOf({ displayName: 'Changed elsewhere', version: 5 }));
    await fixture.componentInstance.onRefreshed();
    await settle(fixture);
    expect(api.getDraft).toHaveBeenCalledWith(WF, DRAFT);
    expect(store.authoring().displayName).toBe('Second edit');
    expect(text()).toContain('Your changes are kept on top of the latest version.');
    button('Save draft')?.click();
    await settle(fixture);
    expect(api.updateDraft).toHaveBeenLastCalledWith(WF, DRAFT, expect.objectContaining({ displayName: 'Second edit', expectedVersion: 5 }), expect.any(String));
  });

  it('Use the latest instead drops the kept edits and shows the server copy', async () => {
    const { api, store, fixture, button, root } = setup(WF);
    await settle(fixture);
    const name = root.querySelector('#wf-name') as HTMLInputElement;
    name.value = 'First edit'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save draft')?.click();
    await vi.waitFor(() => expect(store.draft()?.displayName).toBe('First edit'));
    await settle(fixture);
    name.value = 'Local edit'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    api.getDraft.mockResolvedValueOnce(draftOf({ displayName: 'Changed elsewhere', version: 5 }));
    await fixture.componentInstance.onRefreshed();
    await settle(fixture);
    expect(store.authoring().displayName).toBe('Local edit');
    button('Use the latest instead')?.click();
    await settle(fixture);
    expect(store.authoring().displayName).toBe('Changed elsewhere');
    expect(button('Use the latest instead')).toBeUndefined();
  });

  it('re-bases on the saved version, keeping edits, when the draft is gone (404) after Refresh', async () => {
    const { api, store, fixture, button, root, text } = setup(WF);
    await settle(fixture);
    const name = root.querySelector('#wf-name') as HTMLInputElement;
    name.value = 'First edit'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button('Save draft')?.click();
    await vi.waitFor(() => expect(store.draft()?.displayName).toBe('First edit'));
    await settle(fixture);
    name.value = 'Local edit'; name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    api.getDraft.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }));
    await fixture.componentInstance.onRefreshed();
    await settle(fixture);
    expect(store.draft()).toBeNull();
    expect(store.errorStatus()).toBeNull();
    expect(store.authoring().displayName).toBe('Local edit');
    expect(text()).toContain('Unsaved changes');
    expect(text()).toContain('Your changes are kept on top of the latest version.');
    button('Use the latest instead')?.click();
    await settle(fixture);
    expect(store.authoring().displayName).toBe('Friday wrap-up');
    expect(text()).toContain('All changes saved');
  });

  it('shows assistants loading and a retry when they fail, without "An earlier version" (WF-05)', async () => {
    const { store, fixture, root, text } = setup(WF);
    await settle(fixture);
    store.agents.set([]); store.agentsLoading.set(true);
    fixture.componentInstance.openStep(0);
    fixture.detectChanges();
    const select = root.querySelector('#wf-step-0-assistant') as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(select.options[0].textContent).toBe('Loading assistants…');
    expect(text()).not.toContain('An earlier version of an assistant');
    const retry = vi.spyOn(store, 'loadAgents').mockResolvedValue(undefined);
    store.agentsLoading.set(false); store.agentsFailed.set(true);
    fixture.detectChanges();
    expect(text()).toContain("Assistants couldn't load");
    (Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Try again') as HTMLButtonElement).click();
    expect(retry).toHaveBeenCalledOnce();
  });

  it('adds a step from the picker, open for editing, with the assistant task marked as used (WF-07)', async () => {
    const { store, fixture, button, root } = setup(WF);
    await settle(fixture);
    button('Add step')?.click();
    fixture.detectChanges();
    const kinds = Array.from(root.querySelectorAll<HTMLButtonElement>('button.kind'));
    expect(kinds.find((item) => item.textContent?.includes('An assistant does a task'))?.disabled).toBe(true);
    kinds.find((item) => item.textContent?.includes('Send me an update'))?.click();
    fixture.detectChanges();
    expect(store.authoring().steps).toHaveLength(4);
    expect(root.querySelector('[data-step-index="3"]')?.className).toContain('is-open');
  });

  it('lists turned-off assistants but does not let you pick them (WF-05)', async () => {
    const { fixture, root } = setup(WF);
    await settle(fixture);
    fixture.componentInstance.openStep(0);
    fixture.detectChanges();
    const options = Array.from(root.querySelectorAll<HTMLOptionElement>('#wf-step-0-assistant option'));
    expect(options.find((option) => option.textContent?.includes('Writing coach'))?.disabled).toBe(true);
    expect(options.find((option) => option.selected)?.textContent).toBe('Home helper');
    expect(root.querySelector('a[href="/agents/new"]')?.textContent).toBe('Create new assistant');
  });

  it('shows a stopped workflow read-only with Edit as new draft (WF-22)', async () => {
    const { api, store, fixture, button, text, navigate } = setup(WF, { workflow: definition({ status: 'retired', retiredAt: '2026-11-24T09:12:00Z' }), revision: revision() });
    await settle(fixture);
    expect(text()).toContain('This workflow is stopped');
    expect(text()).toContain('Stopped');
    expect(button('Save draft')).toBeUndefined();
    expect(button('Edit')).toBeUndefined();
    expect(button('Delete this workflow')).toBeDefined();
    button('Edit as new draft')?.click();
    expect(api.cloneDraft).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/workflows/new'], { state: expect.objectContaining({ workflowCopyFrom: 'Friday wrap-up', workflowCopy: expect.objectContaining({ displayName: 'Friday wrap-up (copy)' }) }) });
    history.replaceState({ workflowCopy: navigate.mock.calls[0][1]?.state?.['workflowCopy'], workflowCopyFrom: 'Friday wrap-up' }, '');
    fixture.componentRef.setInput('workflowId', 'new');
    await settle(fixture);
    expect(text()).toContain('Copied from "Friday wrap-up"');
    expect(store.authoring().steps).toHaveLength(3);
    history.replaceState(null, '');
  });

  it('stops a workflow for good from Advanced after a confirm (WF-21)', async () => {
    const { api, fixture, button, text, toastSpy } = setup(WF);
    await settle(fixture);
    button('Stop this workflow for good')?.click();
    fixture.detectChanges();
    expect(text()).toContain('Stop Friday wrap-up for good?');
    button('Stop for good')?.click();
    await settle(fixture);
    expect(api.retireDefinition).toHaveBeenCalledWith(WF, 3, expect.any(String));
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ message: 'Friday wrap-up stopped.' }));
    expect(text()).toContain('This workflow is stopped');
  });

  it('keeps Delete off until Refresh when the outcome is unknown (WF-21)', async () => {
    const { api, fixture, button, text } = setup(WF, { workflow: definition(), revision: revision({ status: 'retired' }) });
    api.delete.mockRejectedValueOnce(Object.assign(new Error('gateway'), { status: 504 }));
    await settle(fixture);
    button('Delete saved version 4')?.click();
    fixture.detectChanges();
    button('Delete version')?.click();
    await settle(fixture);
    expect(text()).toContain("We're not sure it worked");
    expect(button('Delete version')).toBeUndefined();
    expect(button('Refresh')).toBeDefined();
  });

  it('shows the not-found page for a 404 (WF-24)', async () => {
    const { api, fixture, text } = setup(WF);
    api.get.mockRejectedValueOnce(Object.assign(new Error('missing'), { status: 404 }));
    fixture.componentInstance.retryLoad();
    await settle(fixture);
    expect(text()).toContain("We can't find this workflow");
  });

  it('uses the step-by-step editor with tabs and a bottom bar on a phone (WF-09)', async () => {
    const matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      const { fixture, root, text, button } = setup(WF);
      await settle(fixture);
      expect(Array.from(root.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())).toEqual(['Steps', 'Run inputs', 'Runs', 'Details']);
      expect(text()).toContain('Step 1 of 3');
      expect(root.querySelector('.phone-bar button[aria-label="Run now"]')).not.toBeNull();
      button('Next')?.click();
      fixture.detectChanges();
      expect(text()).toContain('Step 2 of 3');
      expect(text()).toContain("If you decline, or don't answer in 7 days, the run stops here and later steps don't run.");
      button('Next')?.click(); fixture.detectChanges();
      button('Next')?.click(); fixture.detectChanges();
      expect(text()).toContain('Step 3 of 3');
      expect(text()).toContain('This is the last step.');
    } finally { vi.unstubAllGlobals(); }
  });
});
