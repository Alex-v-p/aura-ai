import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { MemoryPage } from '@aura/aura-api-client';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_API } from './memory-models';
import { MemoryReviewRelatedPickerComponent, type RelatedMemoryChoice } from './memory-review-related-picker.component';
import { MemoryReviewService } from './memory-review-service';
import { fakeReviewApi } from './memory-review-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('MemoryReviewRelatedPickerComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('removes the related memory and picks another from a text search', async () => {
    const api = fakeReviewApi([]);
    const queries: Array<string | undefined> = [];
    api.listMemories = (_cursor, filters) => {
      queries.push(filters?.q);
      return Promise.resolve({ items: [{ id: 'memory-veg', currentRevision: { content: 'Vegetarian at home' } }], nextCursor: null } as unknown as MemoryPage);
    };
    TestBed.configureTestingModule({ imports: [MemoryReviewRelatedPickerComponent], providers: [MemoryReviewService, { provide: MEMORY_API, useValue: api }] });
    const fixture = TestBed.createComponent(MemoryReviewRelatedPickerComponent);
    fixture.componentRef.setInput('value', { id: 'memory-old', text: 'Old memory' });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const changes: Array<RelatedMemoryChoice | null> = [];
    fixture.componentInstance.changed.subscribe((value) => changes.push(value));
    expect(root.textContent).toContain('Old memory');
    root.querySelector<HTMLButtonElement>('button[aria-label="Remove related memory"]')?.click();
    expect(changes).toEqual([null]);

    Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Change…'))?.click();
    fixture.detectChanges();
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    if (search) { search.value = 'veg'; search.dispatchEvent(new Event('input')); }
    await new Promise((resolve) => setTimeout(resolve, 300));
    fixture.detectChanges();
    expect(queries).toContain('veg');
    Array.from(root.querySelectorAll<HTMLButtonElement>('.result')).find((button) => button.textContent?.includes('Vegetarian at home'))?.click();
    expect(changes[1]).toEqual({ id: 'memory-veg', text: 'Vegetarian at home' });
  });
});
