import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { CardComponent } from './card.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('CardComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('applies variant and padding classes', () => {
    const fixture = TestBed.createComponent(CardComponent);
    fixture.componentRef.setInput('variant', 'interactive');
    fixture.componentRef.setInput('padding', 'sm');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.classList).toContain('variant-interactive');
    expect(host.classList).toContain('padding-sm');
  });
});
