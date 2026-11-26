import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { TruncateComponent } from './truncate.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('TruncateComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('puts the full text in the title and clamps by lines', () => {
    const text = 'A very long conversation title about comparing energy contracts';
    const fixture = TestBed.createComponent(TruncateComponent);
    fixture.componentRef.setInput('text', text);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.getAttribute('title')).toBe(text);
    expect(el.querySelector('span')?.className).toBe('single');
    fixture.componentRef.setInput('lines', 2);
    fixture.detectChanges();
    const span = el.querySelector('span') as HTMLElement;
    expect(span.className).toBe('clamp');
    expect(span.textContent).toBe(text);
  });
});
