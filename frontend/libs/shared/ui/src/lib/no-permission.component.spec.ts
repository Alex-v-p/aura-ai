import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { NoPermissionComponent } from './no-permission.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(NoPermissionComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('NoPermissionComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('names the action, has no retry', () => {
    const el = render({ action: 'connect a calendar' });
    expect(el.querySelector('h2')?.textContent).toContain("You can't connect a calendar");
    expect(el.textContent).toContain('Only the owner of this Aura can do this.');
    expect(el.querySelector('button')).toBeNull();
    expect(el.querySelector('section')?.classList).toContain('layout-centered');
  });

  it('shows Needs approval and the approval message', () => {
    const el = render({ action: 'publish this workflow', needsApproval: true, compact: true });
    expect(el.querySelector('.pill')?.textContent).toContain('Needs approval');
    expect(el.textContent).toContain('Aura will ask the owner before doing this.');
    expect(el.querySelector('section')?.classList).toContain('layout-inline');
  });
});
