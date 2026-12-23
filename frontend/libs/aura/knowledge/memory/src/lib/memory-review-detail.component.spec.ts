import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { MemoryCandidateDetail } from '@aura/aura-api-client';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryReviewDetailComponent, incompleteReason, type ReviewActionError } from './memory-review-detail.component';
import { MemoryReviewService } from './memory-review-service';
import { fakeCandidate, fakeReviewApi } from './memory-review-testing';
import { MEMORY_API } from './memory-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function setup(candidate: MemoryCandidateDetail, inputs: { error?: ReviewActionError | null; related?: { id: string; text: string | null; loading: boolean } | null } = {}) {
  TestBed.configureTestingModule({ imports: [MemoryReviewDetailComponent], providers: [provideRouter([]), MemoryReviewService, { provide: MEMORY_API, useValue: fakeReviewApi([]) }] });
  const fixture = TestBed.createComponent(MemoryReviewDetailComponent);
  fixture.componentRef.setInput('candidate', candidate);
  fixture.componentRef.setInput('position', 'Suggestion 2 of 4');
  if (inputs.error !== undefined) fixture.componentRef.setInput('error', inputs.error);
  if (inputs.related !== undefined) fixture.componentRef.setInput('related', inputs.related);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, root, button, component: fixture.componentInstance };
}

describe('MemoryReviewDetailComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the text, position, source and what keeping does, with ids only under Advanced', () => {
    const { root } = setup(fakeCandidate('b', 'Prefers vegetarian restaurants', { action: 'supersede', relatedMemoryId: 'memory-veg' }), { related: { id: 'memory-veg', text: 'Vegetarian', loading: false } });
    expect(root.querySelector('h2')?.textContent).toContain('Prefers vegetarian restaurants');
    expect(root.textContent).toContain('Suggestion 2 of 4');
    expect(root.textContent).toContain('Aura noticed this in a chat');
    expect(root.textContent).toContain('It replaces');
    expect(root.querySelector('a[href^="/memory/memory-veg"]')?.textContent).toContain('"Vegetarian"');
    expect(root.querySelector('a[href^="/memory/memory-veg"]')?.getAttribute('href')).toBe('/memory/memory-veg?scopeType=user');
    expect(root.textContent).toContain('All my assistants can use it.');
    expect(root.querySelector('details.advanced')?.textContent).toContain('Fairly sure (81%)');
    expect(root.querySelector('details.advanced')?.hasAttribute('open')).toBe(false);
  });

  it('emits Keep and switches to the Edit and keep and Don\'t keep forms', () => {
    const { fixture, root, button, component } = setup(fakeCandidate('a', 'Text'));
    let kept: unknown = 'none';
    component.kept.subscribe((value) => { kept = value; });
    button('Keep')?.click();
    expect(kept).toBeUndefined();
    button('Edit and keep')?.click();
    fixture.detectChanges();
    expect(root.querySelector('aura-memory-review-edit-form textarea')).not.toBeNull();
    button('Keep reviewing')?.click();
    fixture.detectChanges();
    button("Don't keep")?.click();
    fixture.detectChanges();
    expect(root.querySelector('aura-memory-review-reject-form label.on')?.textContent).toContain('Not worth keeping');
  });

  it('returns to the details view when another suggestion opens', () => {
    const { fixture, root, button } = setup(fakeCandidate('a', 'Text'));
    button('Edit and keep')?.click();
    fixture.detectChanges();
    fixture.componentRef.setInput('candidate', fakeCandidate('b', 'Other'));
    fixture.detectChanges();
    expect(root.querySelector('aura-memory-review-edit-form')).toBeNull();
    expect(button('Keep')).toBeDefined();
  });

  it('shows a keep error next to the actions', () => {
    const { root } = setup(fakeCandidate('a', 'Text'), { error: { kind: 'keep', message: 'Memory is busy right now.' } });
    expect(root.textContent).toContain("Couldn't keep this");
    expect(root.textContent).toContain('Memory is busy right now.');
  });

  it('offers only Don\'t keep and Skip for an incomplete suggestion', () => {
    const { root, button, component } = setup(fakeCandidate('x', null, { decisionReason: 'missing_content' }));
    let skipped = false;
    let reason = '';
    component.skipped.subscribe(() => { skipped = true; });
    component.rejected.subscribe((value) => { reason = value; });
    expect(root.textContent).toContain('This suggestion is incomplete');
    expect(root.textContent).toContain('Suggestion text is missing');
    expect(button('Keep')).toBeUndefined();
    expect(root.textContent).not.toContain('If you keep it');
    button('Skip')?.click();
    button("Don't keep")?.click();
    expect(skipped).toBe(true);
    expect(reason).toBe('Incomplete suggestion');
    expect(root.querySelector('details.advanced')?.textContent).toContain("Aura's answer had no text.");
  });

  it('words the incomplete reason plainly', () => {
    expect(incompleteReason('invalid_provider_output')).toContain('cut off');
    expect(incompleteReason(null)).toContain('Some details are missing');
  });
});
