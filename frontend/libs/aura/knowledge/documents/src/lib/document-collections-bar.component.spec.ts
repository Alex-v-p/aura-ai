import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DocumentCollectionsBarComponent } from './document-collections-bar.component';
import { COLLECTION_FORBIDDEN, COLLECTION_LOAD_FAILED } from './document-collections-models';
import { DocumentCollectionsStore } from './document-collections-store';
import { FakeDocumentCollectionsApi, collectionDocumentFixture, collectionFixture, provideFakeDocumentCollections } from './document-collections-testing';

const longName = 'Everything about the summer trip to the lakes, including the cabin booking and the canoe rental notes';

function seededApi(): FakeDocumentCollectionsApi {
  return new FakeDocumentCollectionsApi({
    collections: [collectionFixture({ id: 'c-trip', name: 'Trip planning' }), collectionFixture({ id: 'c-long', name: longName })],
    documents: [collectionDocumentFixture('d1'), collectionDocumentFixture('d2'), collectionDocumentFixture('d3')],
    members: { 'c-trip': ['d1', 'd2'], 'c-long': ['d3'] },
  });
}

function render(api: FakeDocumentCollectionsApi, selectedId: string | null = null): { fixture: ComponentFixture<DocumentCollectionsBarComponent>; store: DocumentCollectionsStore; el: HTMLElement } {
  TestBed.configureTestingModule({ imports: [DocumentCollectionsBarComponent], providers: [provideFakeDocumentCollections(api)] });
  const fixture = TestBed.createComponent(DocumentCollectionsBarComponent);
  fixture.componentRef.setInput('selectedId', selectedId);
  fixture.detectChanges();
  return { fixture, store: TestBed.inject(DocumentCollectionsStore), el: fixture.nativeElement as HTMLElement };
}

const chips = (el: HTMLElement): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-collection-chip]'));
const button = (el: HTMLElement, label: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
const text = (el: HTMLElement): string => el.textContent?.replace(/\s+/g, ' ') ?? '';

describe('DocumentCollectionsBarComponent', () => {
  beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ } });
  afterEach(() => TestBed.resetTestingModule());

  it('labels the group "Collections" and shows skeleton chips during the first load', async () => {
    const api = seededApi();
    const release = api.pause();
    const { fixture, store, el } = render(api);
    const loading = store.load();
    fixture.detectChanges();
    const group = el.querySelector('[role="group"]');
    expect(document.getElementById(group?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Collections');
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Loading your collections');
    expect(el.querySelectorAll('aura-skeleton').length).toBe(4);
    expect(group?.getAttribute('aria-busy')).toBe('true');
    expect(chips(el)).toEqual([]);
    expect(button(el, 'New collection')).toBeDefined();
    release();
    await loading;
    fixture.detectChanges();
    expect(el.querySelector('aura-skeleton')).toBeNull();
  });

  it('renders "All files" and one toggle chip per collection with its file count', async () => {
    const { fixture, store, el } = render(seededApi(), 'c-trip');
    await store.load();
    fixture.detectChanges();
    const [all, ...rest] = chips(el);
    expect(all.textContent?.trim()).toBe('All files');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    const trip = rest.find((chip) => chip.dataset['collectionChip'] === 'c-trip');
    expect(trip?.getAttribute('aria-pressed')).toBe('true');
    expect(trip?.getAttribute('aria-label')).toBe('Trip planning, 2 files');
    expect(trip?.querySelector('.name')?.textContent).toBe('Trip planning');
    expect(trip?.querySelector('.n')?.textContent?.trim()).toBe('2');
  });

  it('keeps long names on one line with the full name as the tooltip', async () => {
    const { fixture, store, el } = render(seededApi());
    await store.load();
    fixture.detectChanges();
    const chip = chips(el).find((entry) => entry.dataset['collectionChip'] === 'c-long');
    expect(chip?.getAttribute('title')).toBe(longName);
    expect(chip?.querySelector('.name')?.textContent).toBe(longName);
    expect(chip?.getAttribute('aria-label')).toBe(`${longName}, 1 file`);
    expect(chip?.getAttribute('aria-pressed')).toBe('false');
  });

  it('emits the chosen collection, null for "All files", and nothing for the chip already shown', async () => {
    const { fixture, store, el } = render(seededApi(), 'c-trip');
    await store.load();
    fixture.detectChanges();
    const picked = vi.fn();
    fixture.componentInstance.selected.subscribe(picked);
    chips(el).find((chip) => chip.dataset['collectionChip'] === 'c-trip')?.click();
    expect(picked).not.toHaveBeenCalled();
    chips(el).find((chip) => chip.dataset['collectionChip'] === 'c-long')?.click();
    expect(picked).toHaveBeenLastCalledWith('c-long');
    chips(el)[0].click();
    expect(picked).toHaveBeenLastCalledWith(null);
  });

  it('shows a hint and "New collection" when there are no collections yet', async () => {
    const { fixture, store, el } = render(new FakeDocumentCollectionsApi());
    await store.load();
    fixture.detectChanges();
    const create = vi.fn();
    fixture.componentInstance.createRequested.subscribe(create);
    expect(chips(el)).toEqual([]);
    expect(text(el)).toContain('Group files that belong together');
    button(el, 'New collection')?.click();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('says when collections could not load and tries again', async () => {
    const api = seededApi();
    api.failNext('list', 503);
    const { fixture, store, el } = render(api);
    await store.load();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent?.trim()).toBe(COLLECTION_LOAD_FAILED);
    expect(el.querySelector('aura-skeleton')).toBeNull();
    button(el, 'Try again')?.click();
    await vi.waitFor(() => expect(store.loaded()).toBe(true));
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(chips(el).length).toBe(3);
  });

  it("shows the store's own reason, e.g. no permission", async () => {
    const api = seededApi();
    api.failNext('list', 403);
    const { fixture, store, el } = render(api);
    await store.load();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent?.trim()).toBe(COLLECTION_FORBIDDEN);
  });

  it('moves focus to a chip on request', async () => {
    const { fixture, store } = render(seededApi(), 'c-trip');
    await store.load();
    fixture.detectChanges();
    fixture.componentInstance.focusChip(null);
    expect(document.activeElement?.textContent?.trim()).toBe('All files');
    fixture.componentInstance.focusChip('c-trip');
    expect((document.activeElement as HTMLElement).dataset['collectionChip']).toBe('c-trip');
  });
});
