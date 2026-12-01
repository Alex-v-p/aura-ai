import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { MemoryCandidateDetail, MemoryCandidateEdit } from '@aura/aura-api-client';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryReviewEditFormComponent } from './memory-review-edit-form.component';
import { MEMORY_API } from './memory-models';
import { MemoryReviewService } from './memory-review-service';
import { fakeCandidate, fakeReviewApi } from './memory-review-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function setup(candidate: MemoryCandidateDetail, error: string | null = null) {
  TestBed.configureTestingModule({ imports: [MemoryReviewEditFormComponent], providers: [MemoryReviewService, { provide: MEMORY_API, useValue: fakeReviewApi([]) }] });
  const fixture = TestBed.createComponent(MemoryReviewEditFormComponent);
  fixture.componentRef.setInput('candidate', candidate);
  fixture.componentRef.setInput('agentOptions', [{ id: 'home', name: 'Home helper' }]);
  fixture.componentRef.setInput('error', error);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const kept: MemoryCandidateEdit[] = [];
  fixture.componentInstance.kept.subscribe((edit) => kept.push(edit));
  const submit = () => { root.querySelector('form')?.dispatchEvent(new Event('submit')); fixture.detectChanges(); };
  const type = (selector: string, value: string) => { const el = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector); if (el) { el.value = value; el.dispatchEvent(new Event('input')); } fixture.detectChanges(); };
  return { fixture, root, kept, submit, type };
}

describe('MemoryReviewEditFormComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('starts from the suggestion and keeps it with the edits', () => {
    const { root, kept, submit, type } = setup(fakeCandidate('a', 'Prefers vegetarian restaurants', { validTo: '2027-03-01T10:00:00Z' }));
    expect(root.querySelector('textarea')?.value).toBe('Prefers vegetarian restaurants');
    expect(root.querySelector<HTMLInputElement>('input[type="radio"][value="user"]')?.checked).toBe(true);
    type('textarea', 'Prefers vegetarian restaurants with two veggie mains');
    submit();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ content: 'Prefers vegetarian restaurants with two veggie mains', action: 'create', kind: 'preference', scope: { type: 'user' }, confidence: 0.81, importance: 0.5, halfLifeDays: 30, validTo: '2027-03-01T10:00:00Z', relatedMemoryId: null });
  });

  it('asks for text and an assistant before keeping', () => {
    const { fixture, root, kept, submit, type } = setup(fakeCandidate('a', 'Text'));
    type('textarea', '   ');
    root.querySelector<HTMLInputElement>('input[type="radio"][value="agent"]')?.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    submit();
    expect(kept).toHaveLength(0);
    expect(root.textContent).toContain('Write what Aura should remember.');
    expect(root.textContent).toContain('Choose the assistant that can use it.');
    expect(root.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('needs a related memory to replace one, opening Advanced and focusing the first invalid field', async () => {
    const { root, kept, submit } = setup(fakeCandidate('a', 'Text', { action: 'supersede' }));
    submit();
    expect(kept).toHaveLength(0);
    expect(root.textContent).toContain('Choose the memory this one changes.');
    expect(root.querySelector('details')?.open).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement?.textContent?.trim()).toBe('Change…');
  });

  it('leaves Advanced as the user set it', () => {
    const { fixture, root, type } = setup(fakeCandidate('a', 'Text'));
    const details = root.querySelector('details');
    if (details) { details.open = true; details.dispatchEvent(new Event('toggle')); }
    type('textarea', 'Edited');
    fixture.detectChanges();
    expect(root.querySelector('details')?.open).toBe(true);
  });

  it('keeps the edits and shows the error with Try again', () => {
    const { root } = setup(fakeCandidate('a', 'Text'), 'Memory is busy right now.');
    expect(root.textContent).toContain("Couldn't keep this");
    expect(root.textContent).toContain('Your edits are still here.');
    expect(Array.from(root.querySelectorAll('button')).some((button) => button.textContent?.includes('Try again'))).toBe(true);
  });
});
