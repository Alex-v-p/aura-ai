import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { SwitchComponent } from './switch.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('SwitchComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('toggles, reflects aria-checked and emits the new value', () => {
    const fixture = TestBed.createComponent(SwitchComponent);
    fixture.componentRef.setInput('label', 'Email me');
    fixture.detectChanges();
    const emitted: boolean[] = [];
    fixture.componentInstance.checkedChange.subscribe((value) => emitted.push(value));
    const root = fixture.nativeElement as HTMLElement;
    const button = root.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(root.querySelector('#' + button.getAttribute('aria-labelledby'))?.textContent).toBe('Email me');
    button.click();
    fixture.detectChanges();
    expect(emitted).toEqual([true]);
    expect(button.getAttribute('aria-checked')).toBe('true');
  });

  it('does not toggle when disabled and accepts an external label', () => {
    const fixture = TestBed.createComponent(SwitchComponent);
    fixture.componentRef.setInput('disabled', true);
    fixture.componentRef.setInput('labelledBy', 'outside');
    fixture.detectChanges();
    const emitted: boolean[] = [];
    fixture.componentInstance.checkedChange.subscribe((value) => emitted.push(value));
    fixture.componentInstance.toggle();
    expect(emitted).toEqual([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('button')?.getAttribute('aria-labelledby')).toBe('outside');
  });
});
