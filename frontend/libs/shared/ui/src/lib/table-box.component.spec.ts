import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { TableBoxComponent } from './table-box.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('TableBoxComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('is a focusable, named scroll region', () => {
    const fixture = TestBed.createComponent(TableBoxComponent);
    fixture.componentRef.setInput('label', 'Recent runs');
    fixture.componentRef.setInput('maxHeight', '300px');
    fixture.detectChanges();
    const region = (fixture.nativeElement as HTMLElement).querySelector('[role="region"]') as HTMLElement;
    expect(region.getAttribute('aria-label')).toBe('Recent runs');
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.style.maxHeight).toBe('300px');
  });
});
