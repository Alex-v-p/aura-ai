import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { DialogComponent } from './dialog.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [DialogComponent],
  template: `
    <button type="button" id="opener">Open</button>
    <aura-dialog [open]="open()" title="Delete file?" description="This cannot be undone." [dismissible]="dismissible()" (closed)="onClosed()">
      <p>Body</p><div dialogActions><button type="button">Delete</button></div>
    </aura-dialog>
  `,
})
class HostComponent {
  readonly open = signal(false);
  readonly dismissible = signal(true);
  closes = 0;
  onClosed(): void { this.closes += 1; this.open.set(false); }
}

function setup() {
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const dialog = root.querySelector('dialog') as HTMLDialogElement;
  const open = () => { fixture.componentInstance.open.set(true); fixture.detectChanges(); };
  return { fixture, root, dialog, open };
}

describe('DialogComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens with labelled semantics and restores focus when closed', () => {
    const { fixture, root, dialog, open } = setup();
    const opener = root.querySelector('#opener') as HTMLButtonElement;
    opener.focus();
    expect(dialog.hasAttribute('open')).toBe(false);
    open();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Delete file?');
    expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent).toBe('This cannot be undone.');
    const close = root.querySelector('button[aria-label="Close"]') as HTMLButtonElement;
    close.focus();
    close.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('turns Escape (cancel) into a closed event and keeps the parent in control', () => {
    const { fixture, dialog, open } = setup();
    open();
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.closes).toBe(1);
  });

  it('ignores Escape and the scrim when not dismissible', () => {
    const { fixture, root, dialog, open } = setup();
    fixture.componentInstance.dismissible.set(false);
    open();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.click();
    expect(fixture.componentInstance.closes).toBe(0);
    expect(root.querySelector('button[aria-label="Close"]')).toBeNull();
  });
});
