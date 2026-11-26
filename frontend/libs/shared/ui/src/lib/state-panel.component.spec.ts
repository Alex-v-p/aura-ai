import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AURA_ICONS } from './icon.component';
import { StatePanelComponent, resolveStateIcon, sanitizeReference } from './state-panel.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [StatePanelComponent],
  template: `<aura-state-panel title="Static title" /><aura-state-panel title="Second" />`,
})
class StaticTitleHostComponent {}

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(StatePanelComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('StatePanelComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  it('uses Lucide names and ignores legacy glyphs in favour of the tone icon', () => {
    expect(resolveStateIcon('lock', 'danger')).toBe('lock');
    expect(resolveStateIcon('!', 'danger')).toBe('circle-alert');
    expect(resolveStateIcon('i', 'neutral')).toBe('info');
    expect(resolveStateIcon(undefined, 'success')).toBe('circle-check');
    expect(resolveStateIcon('×', 'warning')).toBe('triangle-alert');
  });

  it('keeps title, alert role and heading link', () => {
    const { el } = render({ title: 'Observatory unavailable', icon: '!', tone: 'danger', mode: 'alert', headingId: 'h1x' });
    const section = el.querySelector('section') as HTMLElement;
    expect(section.getAttribute('role')).toBe('alert');
    expect(section.getAttribute('aria-live')).toBe('assertive');
    expect(section.getAttribute('aria-labelledby')).toBe('h1x');
    expect(el.querySelector('h2')?.textContent).toContain('Observatory unavailable');
    expect(el.querySelector('svg')?.children.length).toBe(AURA_ICONS['circle-alert'].length);
  });

  it('does not turn a static title into a host tooltip and gives each panel its own heading id', () => {
    const fixture = TestBed.createComponent(StaticTitleHostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const hosts = Array.from(el.querySelectorAll('aura-state-panel'));
    expect(hosts.every((h) => !h.hasAttribute('title'))).toBe(true);
    expect(hosts[0].querySelector('h2')?.textContent).toContain('Static title');
    const ids = hosts.map((h) => h.querySelector('h2')?.id ?? '');
    expect(ids.every((id) => /^state-panel-\d+$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(2);
    expect(hosts[0].querySelector('section')?.getAttribute('aria-labelledby')).toBe(ids[0]);
  });

  it('renders the centered layout and an h3 when asked', () => {
    const { el } = render({ title: 'No files yet', layout: 'centered', headingLevel: 3 });
    expect(el.querySelector('section')?.classList).toContain('layout-centered');
    expect(el.querySelector('h3')).not.toBeNull();
  });

  it('shows a sanitized reference with a working copy button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { fixture, el } = render({ title: 'Failed', details: 'ref:\u0007 ABC-123\n\n  x' });
    expect(el.querySelector('details summary')?.textContent).toContain('Details');
    expect(el.querySelector('code')?.textContent).toBe('ref: ABC-123 x');
    await fixture.componentInstance.copy();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('ref: ABC-123 x');
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Copied');
  });

  it('explains when copying is not possible', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const { fixture, el } = render({ details: 'ABC' });
    await fixture.componentInstance.copy();
    fixture.detectChanges();
    expect(el.querySelector('[role="status"]')?.textContent).toContain("Couldn't copy");
  });

  it('caps long references', () => {
    expect(sanitizeReference('a'.repeat(500)).length).toBe(240);
  });
});
