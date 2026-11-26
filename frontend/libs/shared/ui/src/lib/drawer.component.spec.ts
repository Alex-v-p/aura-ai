import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { DrawerComponent } from './drawer.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [DrawerComponent],
  template: `
    <button type="button" id="opener">Open</button>
    <aura-drawer [open]="open()" title="Details" description="Extra" headingId="d1" (closed)="onClosed()">
      <p>Body</p><div drawerFooter><button type="button">Save</button></div>
    </aura-drawer>
  `,
})
class HostComponent {
  readonly open = signal(false);
  closes = 0;
  onClosed(): void { this.closes += 1; this.open.set(false); }
}

describe('DrawerComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders a labelled dialog, emits closed on Escape and restores focus', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const opener = root.querySelector('#opener') as HTMLButtonElement;
    opener.focus();
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    const aside = root.querySelector('aside[role="dialog"]') as HTMLElement;
    expect(aside.getAttribute('aria-labelledby')).toBe('d1');
    expect(aside.getAttribute('aria-describedby')).toBe('d1-description');
    expect(aside.style.width).toBe('420px');
    expect(root.querySelector('aura-drawer')?.hasAttribute('title')).toBe(false);
    expect(root.querySelector('.drawer-footer button')?.textContent).toBe('Save');
    aside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(root.querySelector('aside')).toBeNull();
    await Promise.resolve();
    expect(document.activeElement).toBe(opener);
  });
});
