import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { SegmentedComponent } from './segmented.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('SegmentedComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders named radios in a labelled group and emits the chosen value', () => {
    const fixture = TestBed.createComponent(SegmentedComponent);
    fixture.componentRef.setInput('label', 'View');
    fixture.componentRef.setInput('options', [{ value: 'list', label: 'List' }, { value: 'grid', label: 'Grid', icon: 'menu' }]);
    fixture.componentRef.setInput('value', 'list');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('View');
    const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.length).toBe(2);
    expect(radios[0].name).toBe(radios[1].name);
    expect(radios[0].checked).toBe(true);
    const emitted: string[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => emitted.push(value));
    radios[1].click();
    fixture.detectChanges();
    expect(emitted).toEqual(['grid']);
    expect(root.querySelectorAll('label.on').length).toBe(1);
  });
});
