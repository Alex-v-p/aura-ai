import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AURA_ICONS, IconComponent } from './icon.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('IconComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the named Lucide icon as decorative SVG', () => {
    const fixture = TestBed.createComponent(IconComponent);
    fixture.componentRef.setInput('name', 'inbox');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const svg = host.querySelector('svg');
    expect(svg?.getAttribute('stroke-width')).toBe('1.8');
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.children.length).toBe(AURA_ICONS.inbox.length);
  });

  it('becomes an image with a name when labelled, and re-renders on change', () => {
    const fixture = TestBed.createComponent(IconComponent);
    fixture.componentRef.setInput('name', 'x');
    fixture.componentRef.setInput('label', 'Close');
    fixture.detectChanges();
    fixture.componentRef.setInput('name', 'plus');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('role')).toBe('img');
    expect(host.getAttribute('aria-label')).toBe('Close');
    expect(host.querySelectorAll('svg').length).toBe(1);
  });
});
