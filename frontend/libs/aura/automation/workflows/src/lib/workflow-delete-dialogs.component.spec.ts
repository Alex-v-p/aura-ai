import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkflowDeleteDialogsComponent, type WorkflowActionOutcome, type WorkflowDefinitionAction } from './workflow-delete-dialogs.component';
import { WorkflowAdvancedComponent } from './workflow-advanced.component';
import { WorkflowSaveReviewDialogComponent } from './workflow-save-review-dialog.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const buttons = (root: HTMLElement): string[] => Array.from(root.querySelectorAll('button')).map((button) => button.textContent?.trim() ?? '').filter(Boolean);

function dialog(action: WorkflowDefinitionAction, outcome: WorkflowActionOutcome = 'idle', versionNumber: number | null = 3) {
  const fixture = TestBed.createComponent(WorkflowDeleteDialogsComponent);
  fixture.componentRef.setInput('action', action);
  fixture.componentRef.setInput('workflowName', 'Friday wrap-up');
  fixture.componentRef.setInput('versionNumber', versionNumber);
  fixture.componentRef.setInput('hasStoredDraft', true);
  fixture.componentRef.setInput('outcome', outcome);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('workflow stop and delete dialogs', () => {
  beforeEach(() => { HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); }; });
  afterEach(() => TestBed.resetTestingModule());

  it('names what Discard draft removes and what keeps running', () => {
    const root = dialog('discard-draft');
    expect(root.textContent).toContain('Discard your draft?');
    expect(root.textContent).toContain('Your draft (version 4) is removed');
    expect(root.textContent).toContain('Version 3 keeps running as it is.');
    expect(buttons(root)).toEqual(['Keep editing', 'Discard draft']);
  });

  it('retries after a failure with the same danger button', () => {
    const root = dialog('delete-version', 'failed');
    expect(root.textContent).toContain("Couldn't delete version 3");
    expect(root.textContent).toContain("This can't be undone.");
    expect(buttons(root)).toContain('Delete version');
  });

  it('turns delete off and offers Refresh when it is not sure it worked', () => {
    const root = dialog('delete-version', 'unknown');
    expect(root.textContent).toContain("We're not sure it worked");
    expect(buttons(root)).not.toContain('Delete version');
    expect(buttons(root)).toContain('Refresh');
  });

  it('says what Stop for good means', () => {
    const root = dialog('stop');
    expect(root.textContent).toContain('Stop Friday wrap-up for good?');
    expect(root.textContent).toContain('You can copy it into a new draft later.');
    expect(buttons(root)).toEqual(expect.arrayContaining(['Keep it', 'Stop for good']));
  });
});

describe('WorkflowAdvancedComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows ids and only the delete actions the API allows', () => {
    const fixture = TestBed.createComponent(WorkflowAdvancedComponent);
    fixture.componentRef.setInput('workflow', { id: 'wf-1', displayName: 'Friday wrap-up', status: 'active', latestRevisionId: 'rev-1', version: 2, createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', retiredAt: null });
    fixture.componentRef.setInput('revision', { id: 'rev-1', workflowId: 'wf-1', revision: 4, displayName: 'Friday wrap-up', inputFields: [], steps: [], limits: {} as never, status: 'published', version: 1, publishedAt: '2026-11-20T10:00:00Z', retiredAt: null });
    fixture.componentRef.setInput('dirty', true);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('wf-1');
    expect(root.textContent).toContain('Version 4');
    expect(root.textContent).toContain('Changes not saved yet');
    expect(buttons(root)).toEqual(['Discard draft', 'Stop this workflow for good', 'Stop using version 4']);
  });
});

describe('WorkflowSaveReviewDialogComponent', () => {
  beforeEach(() => { HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); }; });
  afterEach(() => TestBed.resetTestingModule());

  it('lists the steps, questions and limits, with Save and use as the confirm', () => {
    const fixture = TestBed.createComponent(WorkflowSaveReviewDialogComponent);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('currentVersion', 4);
    fixture.componentRef.setInput('hasActiveRun', true);
    fixture.componentRef.setInput('draft', { displayName: 'Friday wrap-up', inputFields: [{ name: 'Send_at', valueType: 'instant' }], steps: [{ kind: 'owner_approval' }, { kind: 'wait_until', dueAt: { source: 'instance_input', field: 'Send_at' } }] });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('After you press Save and use, version 5 is what runs from now on. A run that is already going keeps using version 4.');
    expect(root.textContent).toContain('Friday wrap-up · 2 steps');
    expect(root.textContent).toContain('Wait until your answer to "Send at".');
    expect(root.textContent).toContain('Send at (date and time)');
    expect(root.textContent).toContain('Wait until can wait up to 30 days');
    expect(buttons(root)).toEqual(expect.arrayContaining(['Cancel', 'Save and use']));
  });
});
