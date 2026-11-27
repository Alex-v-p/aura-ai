import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeSelectComponent, type ThemePreference } from './theme-select.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('ThemeSelectComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  function create(variant: 'segmented' | 'cards', value: ThemePreference) {
    const fixture = TestBed.createComponent(ThemeSelectComponent);
    fixture.componentRef.setInput('variant', variant);
    fixture.componentRef.setInput('value', value);
    fixture.detectChanges();
    const emitted: ThemePreference[] = [];
    fixture.componentInstance.preferenceChange.subscribe((preference) => emitted.push(preference));
    return { fixture, emitted, root: fixture.nativeElement as HTMLElement };
  }

  it('segmented variant emits only valid, changed preferences', () => {
    const { fixture, emitted, root } = create('segmented', 'system');
    expect(root.querySelector('aura-segmented')).not.toBeNull();

    fixture.componentInstance.chooseValue('sepia');
    fixture.componentInstance.chooseValue('system');
    fixture.componentInstance.chooseValue('dark');

    expect(emitted).toEqual(['dark']);
  });

  it('cards variant renders three radios with the current preference checked', () => {
    const { root } = create('cards', 'light');
    const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.length).toBe(3);
    expect(radios.filter((radio) => radio.checked).map((radio) => radio.value)).toEqual(['light']);
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1);
    expect(radios[0].name).toMatch(/^aura-theme-\d+$/);
  });
});
