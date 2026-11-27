import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkflowNotFoundComponent } from './workflow-not-found.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

function render(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ imports: [WorkflowNotFoundComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(WorkflowNotFoundComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('WorkflowNotFoundComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('explains a missing workflow and links back to the list', () => {
    const el = render({ kind: 'workflow' });
    expect(el.querySelector('h2')?.textContent).toContain("We can't find this workflow");
    expect(el.textContent).toContain('It may have been deleted, or the link is wrong.');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/workflows');
    expect(el.querySelector('a')?.textContent).toContain('All workflows');
  });

  it('links a missing run back to its workflow by name', () => {
    const el = render({ kind: 'run', workflowId: 'abc', workflowName: 'Friday wrap-up' });
    expect(el.querySelector('h2')?.textContent).toContain("We can't find this run");
    expect(el.textContent).toContain('The workflow is still there.');
    expect(el.textContent).toContain('cleared from Run history');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/workflows/abc');
    expect(el.querySelector('a')?.textContent).toContain('Back to Friday wrap-up');
  });

  it('does not claim the workflow exists when its name is unknown', () => {
    const el = render({ kind: 'run' });
    expect(el.textContent).not.toContain('The workflow is still there.');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/workflows');
  });
});
