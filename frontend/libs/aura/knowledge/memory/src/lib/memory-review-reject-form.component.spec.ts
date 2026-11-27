import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryReviewRejectFormComponent } from './memory-review-reject-form.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function setup(saving = false) {
  TestBed.configureTestingModule({ imports: [MemoryReviewRejectFormComponent] });
  const fixture = TestBed.createComponent(MemoryReviewRejectFormComponent);
  fixture.componentRef.setInput('saving', saving);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const reasons: string[] = [];
  fixture.componentInstance.confirmed.subscribe((reason) => reasons.push(reason));
  const submit = () => root.querySelector('form')?.dispatchEvent(new Event('submit'));
  const radios = () => Array.from(root.querySelectorAll<HTMLInputElement>('aura-segmented input[type="radio"]'));
  return { fixture, root, reasons, submit, radios };
}

describe('MemoryReviewRejectFormComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it("sends 'Not worth keeping' with one click", () => {
    const { root, reasons, submit, radios } = setup();
    expect(radios().map((radio) => radio.checked)).toEqual([true, false, false, false]);
    expect(root.querySelector('aura-segmented [role="radiogroup"]')?.getAttribute('aria-label')).toBe('Why not?');
    submit();
    expect(reasons).toEqual(['Not worth keeping']);
  });

  it('sends the chosen reason and the note', () => {
    const { fixture, root, reasons, submit, radios } = setup();
    radios()[1].click();
    fixture.detectChanges();
    expect(radios()[1].checked).toBe(true);
    const note = root.querySelector<HTMLInputElement>('input[placeholder="Anything to add"]');
    if (note) { note.value = 'old address'; note.dispatchEvent(new Event('input')); }
    submit();
    expect(reasons).toEqual(['Not true: old address']);
  });

  it('disables both buttons while saving', () => {
    const { root, reasons, submit } = setup(true);
    expect(Array.from(root.querySelectorAll('button[type="submit"], button[type="button"]')).filter((button) => button.closest('.actions')).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(root.textContent).toContain('Removing…');
    submit();
    expect(reasons).toEqual([]);
  });
});
