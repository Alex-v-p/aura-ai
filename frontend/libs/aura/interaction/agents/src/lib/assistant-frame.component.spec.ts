import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistantFrameComponent, type AssistantSection } from './assistant-frame.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [AssistantFrameComponent],
  template: `
    <aura-assistant-frame [agentId]="agentId()" [active]="active()" [showSections]="showSections()" sectionsLabel="Home helper">
      <h2 assistantTitle>Home helper</h2>
      <button assistantActions type="button">Action</button>
      @if (notice()) { <p assistantNotice>Notice</p> }
      <p class="body">Panel body</p>
    </aura-assistant-frame>
  `,
})
class HostComponent {
  readonly agentId = signal('home');
  readonly active = signal<AssistantSection>('basics');
  readonly showSections = signal(true);
  readonly notice = signal(false);
}

function setup() {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, host: fixture.componentInstance };
}

describe('AssistantFrameComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the hub header, back link, title row, section tabs and the panel', () => {
    const { el } = setup();
    expect(el.querySelector('h1')?.textContent).toContain('Assistants');
    expect(el.querySelector('a.crumb')?.getAttribute('href')).toBe('/agents');
    expect(el.querySelector('.assistant-title h2')?.textContent).toBe('Home helper');
    expect(el.querySelector('.assistant-actions button')?.textContent).toBe('Action');
    expect(Array.from(el.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())).toEqual(['Basics', 'What it can use', 'What it remembers', 'History']);
    const panel = el.querySelector('.assistant-panel') as HTMLElement;
    expect(panel.getAttribute('role')).toBe('tabpanel');
    expect(panel.id).toBe('assistant-section-basics');
    expect(panel.querySelector('.body')?.textContent).toBe('Panel body');
  });

  it('projects the notice between the title row and the tabs', () => {
    const { fixture, el, host } = setup();
    expect(el.querySelector('[assistantNotice]')).toBeNull();
    host.notice.set(true);
    fixture.detectChanges();
    const notice = el.querySelector('.assistant-notice [assistantNotice]');
    expect(notice?.textContent).toBe('Notice');
  });

  it('keeps the same panel content when the sections are hidden', () => {
    const { fixture, el, host } = setup();
    const body = el.querySelector('.body');
    host.showSections.set(false);
    fixture.detectChanges();
    expect(el.querySelector('[role="tab"]')).toBeNull();
    expect(el.querySelector('.assistant-panel')?.getAttribute('role')).toBeNull();
    expect(el.querySelector('.body')).toBe(body);
  });

  it('offers New assistant in the hub header on assistant pages only', () => {
    const { fixture, el, host } = setup();
    expect(el.querySelector('aura-page-header a[href="/agents/new"]')?.textContent).toContain('New assistant');
    host.agentId.set('');
    fixture.detectChanges();
    expect(el.querySelector('aura-page-header a[href="/agents/new"]')).toBeNull();
  });

  it('puts focus back on the section tab after navigating from the tab strip', () => {
    const { fixture, el, host } = setup();
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    document.body.appendChild(fixture.nativeElement);
    const basics = el.querySelector<HTMLElement>('#assistant-section-tab-basics') as HTMLElement;
    basics.focus();
    (el.querySelector('#assistant-section-tab-tools') as HTMLElement).click();
    basics.focus(); // as if the old page kept focus until the route changed
    host.active.set('tools'); // the new page's frame renders with the new section
    fixture.detectChanges();
    expect(document.activeElement?.id).toBe('assistant-section-tab-tools');
    fixture.nativeElement.remove();
  });

  it('routes each section tab', () => {
    const { el } = setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const tab = (label: string) => Array.from(el.querySelectorAll<HTMLElement>('[role="tab"]')).find((item) => item.textContent?.trim() === label) as HTMLElement;
    tab('What it can use').click();
    expect(navigate).toHaveBeenLastCalledWith(['/agents', 'home', 'tools']);
    tab('History').click();
    expect(navigate).toHaveBeenLastCalledWith(['/agents', 'home'], { fragment: 'versions' });
  });
});
