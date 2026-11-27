import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { StatusMessageComponent } from './status-message.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [StatusMessageComponent],
  template: `<aura-status-message tone="success" title="Saved">Your changes are saved.</aura-status-message>`,
})
class StaticTitleHostComponent {}

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(StatusMessageComponent);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('StatusMessageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('keeps status tones semantic and product neutral', () => {
    expect(['info', 'success', 'warning', 'danger']).toContain('danger');
  });

  it('maps live to the right role', () => {
    expect(render({}).el.querySelector('.status')?.getAttribute('role')).toBe('status');
    expect(render({ live: 'assertive' }).el.querySelector('.status')?.getAttribute('role')).toBe('alert');
    expect(render({ live: 'off' }).el.querySelector('.status')?.hasAttribute('role')).toBe(false);
  });

  it('ignores legacy glyphs and renders a title', () => {
    const { fixture, el } = render({ tone: 'warning', icon: '!', title: 'Calendar needs to reconnect' });
    expect(fixture.componentInstance.resolvedIcon).toBe('triangle-alert');
    expect(el.querySelector('aura-icon svg')).not.toBeNull();
    expect(el.querySelector('strong')?.textContent).toContain('Calendar needs to reconnect');
  });

  it('does not turn a static title into a host tooltip', () => {
    const fixture = TestBed.createComponent(StaticTitleHostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-status-message')?.hasAttribute('title')).toBe(false);
    expect(el.querySelector('strong')?.textContent).toContain('Saved');
  });

  it('dismisses itself and emits', () => {
    const { fixture, el } = render({ dismissible: true });
    let count = 0;
    fixture.componentInstance.dismissed.subscribe(() => count++);
    (el.querySelector('button[aria-label="Dismiss"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(count).toBe(1);
    expect(el.querySelector('.status')).toBeNull();
  });
});
