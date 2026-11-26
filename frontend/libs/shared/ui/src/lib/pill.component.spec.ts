import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { BadgeComponent, PillComponent } from './pill.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('PillComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('applies tone and dot classes', () => {
    const fixture = TestBed.createComponent(PillComponent);
    fixture.componentRef.setInput('tone', 'success');
    fixture.componentRef.setInput('dot', false);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.classList).toContain('tone-success');
    expect(host.classList).not.toContain('dot');
  });
});

describe('BadgeComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('caps the count at max and is hidden from assistive tech without a label', () => {
    const fixture = TestBed.createComponent(BadgeComponent);
    fixture.componentRef.setInput('count', 120);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent?.trim()).toBe('99+');
    expect(host.getAttribute('aria-hidden')).toBe('true');
  });

  it('reads its label and renders NEW for kind new', () => {
    const fixture = TestBed.createComponent(BadgeComponent);
    fixture.componentRef.setInput('kind', 'new');
    fixture.componentRef.setInput('label', 'New item');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.hasAttribute('aria-hidden')).toBe(false);
    expect(host.querySelector('.sr-only')?.textContent).toBe('New item');
    expect(host.textContent).toContain('NEW');
  });
});
