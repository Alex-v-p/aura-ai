import '@angular/compiler';
import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { PageHeaderComponent } from './page-header.component';
import type { AuraTab } from './tabs.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [PageHeaderComponent],
  template: `<aura-page-header title="Settings" description="Your preferences" [tabs]="tabs()" />`,
})
class StaticTitleHostComponent {
  readonly tabs = signal<ReadonlyArray<AuraTab>>([]);
}

describe('PageHeaderComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the title as the h1 without a native title tooltip on the host', () => {
    const fixture = TestBed.createComponent(StaticTitleHostComponent);
    fixture.detectChanges();
    const header = (fixture.nativeElement as HTMLElement).querySelector('aura-page-header') as HTMLElement;
    const heading = header.querySelector('h1');
    expect(heading?.textContent?.trim()).toBe('Settings');
    expect(heading?.id).toMatch(/^page-title-\d+$/);
    expect(header.hasAttribute('title')).toBe(false);
    expect(header.querySelector('.description')?.textContent).toBe('Your preferences');
  });

  it('renders aura-tabs only when tabs are given', () => {
    const fixture = TestBed.createComponent(StaticTitleHostComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('aura-tabs')).toBeNull();

    fixture.componentInstance.tabs.set([{ id: 'general', label: 'General' }, { id: 'appearance', label: 'Appearance' }]);
    fixture.detectChanges();
    const tabs = root.querySelector('aura-tabs');
    expect(tabs).not.toBeNull();
    expect(tabs?.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Settings sections');
    expect(tabs?.querySelectorAll('[role="tab"]').length).toBe(2);
  });
});
