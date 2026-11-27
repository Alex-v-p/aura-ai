import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowStep } from '@aura/aura-api-client';
import { WorkflowStepPickerComponent } from './workflow-step-picker.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(steps: ReadonlyArray<WorkflowStep>) {
  const fixture = TestBed.createComponent(WorkflowStepPickerComponent);
  fixture.componentRef.setInput('steps', steps);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('WorkflowStepPickerComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens the kinds with plain descriptions and marks the assistant task as used', () => {
    const { fixture, root } = render([{ kind: 'agent_run', agentRevisionId: 'r', instructions: 'x', input: { source: 'instance_input', field: 'a' } }]);
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    (root.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Add a step: what happens next?');
    const kinds = Array.from(root.querySelectorAll<HTMLButtonElement>('button.kind'));
    expect(kinds).toHaveLength(4);
    expect(kinds[0].disabled).toBe(true);
    expect(kinds[0].textContent).toContain('Already used in step 1. A workflow can have one.');
    expect(root.textContent).toContain('1 of 8 steps used.');
    kinds[1].click();
    expect(picked).toHaveBeenCalledWith('owner_approval');
  });

  it('turns Add step off at 8 steps and says why', () => {
    const { root } = render(Array.from({ length: 8 }, () => ({ kind: 'owner_approval' as const })));
    expect((root.querySelector('button') as HTMLButtonElement).disabled).toBe(true);
    expect(root.textContent).toContain('8 of 8 steps. Remove a step to add another.');
  });
});
