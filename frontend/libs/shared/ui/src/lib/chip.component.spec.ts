import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ChipComponent } from './chip.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({ standalone: true, imports: [ChipComponent], template: '<button auraChip icon="filter" [selected]="on()">Unread</button>' })
class HostComponent { readonly on = signal(false); }

describe('ChipComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('reflects selected as aria-pressed', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const chip = (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(chip.getAttribute('type')).toBe('button');
    fixture.componentInstance.on.set(true);
    fixture.detectChanges();
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(chip.classList).toContain('on');
  });
});
