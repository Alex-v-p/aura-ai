import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowInputFieldDefinition } from '@aura/aura-api-client';
import { WorkflowRunInputsComponent } from './workflow-run-inputs.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(fields: ReadonlyArray<WorkflowInputFieldDefinition>, readonly = false) {
  const fixture = TestBed.createComponent(WorkflowRunInputsComponent);
  fixture.componentRef.setInput('fields', fields);
  fixture.componentRef.setInput('readonly', readonly);
  fixture.detectChanges();
  const changed = vi.fn();
  fixture.componentInstance.changed.subscribe(changed);
  return { fixture, root: fixture.nativeElement as HTMLElement, changed };
}

describe('WorkflowRunInputsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('explains the empty state and adds a question', () => {
    const { root, changed } = render([]);
    expect(root.textContent).toContain('No questions yet.');
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Add input')) as HTMLButtonElement).click();
    expect(changed).toHaveBeenCalledWith([{ name: 'Question_1', valueType: 'bounded_text' }]);
  });

  it('shows names as questions and stores typed questions as names', () => {
    const { root, changed } = render([{ name: 'Send_at', valueType: 'instant' }]);
    const input = root.querySelector('#wf-input-0-name') as HTMLInputElement;
    expect(input.value).toBe('Send at');
    expect((root.querySelector('#wf-input-0-type') as HTMLSelectElement).selectedOptions[0].textContent).toBe('Date and time');
    input.value = 'Post it at';
    input.dispatchEvent(new Event('input'));
    expect(changed).toHaveBeenCalledWith([{ name: 'Post_it_at', valueType: 'instant' }]);
    expect(root.querySelector('button[aria-label="Remove input Send at"]')).not.toBeNull();
  });

  it('lists questions without controls when read only', () => {
    const { root } = render([{ name: 'Bike_models', valueType: 'bounded_text' }], true);
    expect(root.textContent).toContain('Bike models · Short text');
    expect(root.querySelector('input')).toBeNull();
  });
});
