import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowStep } from '@aura/aura-api-client';
import type { WorkflowAuthoringDraft } from './workflow-models';
import { WorkflowStepCardComponent } from './workflow-step-card.component';
import { editorIds } from './workflow-editor-copy';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const draft: WorkflowAuthoringDraft = {
  displayName: 'Friday wrap-up',
  inputFields: [{ name: 'Notes', valueType: 'bounded_text' }],
  steps: [{ kind: 'owner_approval' }, { kind: 'wait_until', dueAt: { source: 'instance_input', field: '' } }, { kind: 'owner_notification', content: { source: 'instance_input', field: 'Notes' } }],
};

function render(step: WorkflowStep, index: number, options: { expanded?: boolean; readonly?: boolean } = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(WorkflowStepCardComponent);
  fixture.componentRef.setInput('step', step);
  fixture.componentRef.setInput('index', index);
  fixture.componentRef.setInput('draft', draft);
  fixture.componentRef.setInput('expanded', options.expanded ?? false);
  fixture.componentRef.setInput('readonly', options.readonly ?? false);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('WorkflowStepCardComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('summarizes a step in plain words with Edit and a More menu', () => {
    const { root } = render(draft.steps[2], 2);
    expect(root.textContent).toContain('Send me an update');
    expect(root.textContent).toContain('Message: Your answer to "Notes"');
    expect(root.querySelector('button[aria-label="Edit step 3"]')).not.toBeNull();
    expect(root.querySelector('button[aria-label^="More for step 3"]')?.getAttribute('aria-haspopup')).toBe('menu');
  });

  it('says what Ask me first does, including the 7-day stop', () => {
    const { root } = render(draft.steps[0], 0, { expanded: true });
    expect(root.textContent).toContain("If you decline, or don't answer in 7 days, the run stops here and later steps don't run.");
  });

  it('offers to add a date-and-time question when a wait has nothing to pick', () => {
    const { fixture, root } = render(draft.steps[1], 1, { expanded: true });
    const added = vi.fn();
    fixture.componentInstance.addInstantInput.subscribe(added);
    expect(root.textContent).toContain('No date-and-time questions yet');
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Add a date-and-time question')) as HTMLButtonElement).click();
    expect(added).toHaveBeenCalledOnce();
  });

  it('sends a changed step when the message source is picked', () => {
    const { fixture, root } = render({ kind: 'owner_notification', content: { source: 'instance_input', field: '' } }, 2, { expanded: true });
    const changed = vi.fn();
    fixture.componentInstance.changed.subscribe(changed);
    const select = root.querySelector(`#${editorIds.source(2)}`) as HTMLSelectElement;
    select.value = 'step:1:decision';
    select.dispatchEvent(new Event('change'));
    expect(changed).toHaveBeenCalledWith({ kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'decision' } });
  });

  it('shows no editing controls when read only', () => {
    const { root } = render(draft.steps[2], 2, { readonly: true });
    expect(root.querySelectorAll('button')).toHaveLength(0);
  });
});
