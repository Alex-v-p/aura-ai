import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { EmptyStateComponent } from './empty-state.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [EmptyStateComponent],
  template: `<aura-empty-state title="No documents yet" message="Add files to use in chats." [headingLevel]="3"><button type="button">Upload a file</button></aura-empty-state>`,
})
class HostComponent {}

describe('EmptyStateComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the filtered defaults and emits clearFilters', () => {
    const fixture = TestBed.createComponent(EmptyStateComponent);
    fixture.componentRef.setInput('filtered', true);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2')?.textContent).toContain('Nothing matches these filters');
    expect(el.textContent).toContain('Try fewer filters, or clear them to see everything.');
    let cleared = 0;
    fixture.componentInstance.clearFilters.subscribe(() => cleared++);
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Clear filters')) as HTMLButtonElement;
    button.click();
    expect(cleared).toBe(1);
  });

  it('projects the primary action, never uses an error tone', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h3')?.textContent).toContain('No documents yet');
    expect(el.querySelector('.state-actions button')?.textContent).toContain('Upload a file');
    expect(el.querySelector('section')?.className).not.toContain('danger');
    expect(el.querySelector('section')?.hasAttribute('role')).toBe(false);
  });

  it('does not turn a static title into a host tooltip', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-empty-state')?.hasAttribute('title')).toBe(false);
    expect(el.querySelector('aura-state-panel')?.hasAttribute('title')).toBe(false);
  });
});
