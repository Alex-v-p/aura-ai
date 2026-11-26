import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorStateComponent } from './error-state.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [ErrorStateComponent],
  template: `<aura-error-state title="Couldn't load documents" message="Nothing was lost." />`,
})
class StaticTitleHostComponent {}

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(ErrorStateComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('ErrorStateComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('is an alert with a default title that emits retry', () => {
    const { fixture, el } = render({ message: 'Nothing was lost.' });
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(el.querySelector('h2')?.textContent).toContain('Something went wrong');
    let retries = 0;
    fixture.componentInstance.retry.subscribe(() => retries++);
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Try again')) as HTMLButtonElement;
    button.click();
    expect(retries).toBe(1);
  });

  it('hides retry when not retryable and shows details', () => {
    const { el } = render({ retryable: false, details: 'REF-42', compact: true });
    expect(el.textContent).not.toContain('Try again');
    expect(el.querySelector('code')?.textContent).toBe('REF-42');
    expect(el.querySelector('section')?.classList).toContain('is-compact');
  });

  it('does not turn a static title into a host tooltip', () => {
    const fixture = TestBed.createComponent(StaticTitleHostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-error-state')?.hasAttribute('title')).toBe(false);
    expect(el.querySelector('aura-state-panel')?.hasAttribute('title')).toBe(false);
    expect(el.querySelector('h2')?.textContent).toContain("Couldn't load documents");
  });
});
