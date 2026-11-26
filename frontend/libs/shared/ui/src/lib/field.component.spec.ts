import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AuraInputDirective, FieldComponent } from './field.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [FieldComponent, AuraInputDirective],
  template: '<aura-field label="Name" for="name" [help]="help()" [error]="error()" optional><input auraInput id="name" aria-describedby="extra" /></aura-field>',
})
class HostComponent { readonly help = signal<string | null>('Shown to others'); readonly error = signal<string | null>(null); }

describe('FieldComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('labels the control and wires help and error onto it', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector('input') as HTMLInputElement;
    expect(input.classList).toContain('aura-input');
    expect(root.querySelector('label')?.getAttribute('for')).toBe('name');
    expect(root.querySelector('label')?.textContent).toContain('(optional)');
    expect(input.getAttribute('aria-describedby')).toBe('extra name-help');
    expect(input.hasAttribute('aria-invalid')).toBe(false);

    fixture.componentInstance.error.set('Enter a name');
    fixture.detectChanges();
    expect(input.getAttribute('aria-describedby')).toBe('extra name-help name-error');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('#name-error')?.textContent).toContain('Enter a name');

    fixture.componentInstance.error.set(null);
    fixture.componentInstance.help.set(null);
    fixture.detectChanges();
    expect(input.getAttribute('aria-describedby')).toBe('extra');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });
});
