import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DocumentCollectionDialogsComponent, type CollectionDialogMode } from './document-collection-dialogs.component';
import { DocumentCollectionsStore } from './document-collections-store';
import { FakeDocumentCollectionsApi, collectionFixture, provideFakeDocumentCollections } from './document-collections-testing';

const trip = collectionFixture({ id: 'c-trip', name: 'Trip planning' });
const recipes = collectionFixture({ id: 'c-recipes', name: 'Recipes' });

interface Setup {
  fixture: ComponentFixture<DocumentCollectionDialogsComponent>;
  api: FakeDocumentCollectionsApi;
  store: DocumentCollectionsStore;
  el: HTMLElement;
  events: { closed: ReturnType<typeof vi.fn>; created: ReturnType<typeof vi.fn>; renamed: ReturnType<typeof vi.fn>; deleted: ReturnType<typeof vi.fn> };
}

async function setup(mode: CollectionDialogMode, collection = trip): Promise<Setup> {
  const api = new FakeDocumentCollectionsApi({ collections: [trip, recipes] });
  TestBed.configureTestingModule({ imports: [DocumentCollectionDialogsComponent], providers: [provideFakeDocumentCollections(api)] });
  const store = TestBed.inject(DocumentCollectionsStore);
  await store.load();
  const fixture = TestBed.createComponent(DocumentCollectionDialogsComponent);
  const events = { closed: vi.fn(), created: vi.fn(), renamed: vi.fn(), deleted: vi.fn() };
  fixture.componentInstance.closed.subscribe(events.closed);
  fixture.componentInstance.created.subscribe(events.created);
  fixture.componentInstance.renamed.subscribe(events.renamed);
  fixture.componentInstance.deleted.subscribe(events.deleted);
  fixture.componentRef.setInput('collection', mode === 'create' ? null : collection);
  fixture.componentRef.setInput('mode', mode);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, api, store, el: fixture.nativeElement as HTMLElement, events };
}

const input = (el: HTMLElement): HTMLInputElement => el.querySelector('input') as HTMLInputElement;
const button = (el: HTMLElement, label: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
const title = (el: HTMLElement): string => el.querySelector('dialog h2')?.textContent?.trim() ?? '';
const fieldError = (el: HTMLElement): string => el.querySelector('aura-field .error')?.textContent?.trim() ?? '';

function type(fixture: ComponentFixture<unknown>, value: string): void {
  const field = input(fixture.nativeElement as HTMLElement);
  field.value = value;
  field.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

async function submit(fixture: ComponentFixture<unknown>): Promise<void> {
  const form = (fixture.nativeElement as HTMLElement).querySelector('form') as HTMLFormElement;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('DocumentCollectionDialogsComponent', () => {
  beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ } });
  afterEach(() => TestBed.resetTestingModule());

  it('opens "New collection" with a labelled, empty, focused Name field', async () => {
    const { el } = await setup('create');
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(title(el)).toBe('New collection');
    const field = input(el);
    expect(el.querySelector(`label[for="${field.id}"]`)?.textContent?.trim()).toBe('Name');
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('maxlength')).toBe('80');
    expect(el.querySelector('aura-field .help')?.textContent).toBe('Up to 80 characters.');
    expect(button(el, 'Create collection')?.getAttribute('form')).toBe(el.querySelector('form')?.id);
  });

  it('checks the name rules after the first try and keeps checking while typing', async () => {
    const { fixture, el, api } = await setup('create');
    expect(fieldError(el)).toBe('');
    await submit(fixture);
    expect(fieldError(el)).toBe('Give the collection a name.');
    expect(input(el).getAttribute('aria-invalid')).toBe('true');
    type(fixture, '  recipes ');
    expect(fieldError(el)).toBe('You already have a collection with this name.');
    type(fixture, 'Garden');
    expect(fieldError(el)).toBe('');
    expect(api.calls.some((call) => call.method === 'create')).toBe(false);
  });

  it('says a name is too long as soon as it is', async () => {
    const { fixture, el } = await setup('create');
    type(fixture, 'x'.repeat(81));
    expect(fieldError(el)).toBe('Use 80 characters or fewer.');
    type(fixture, 'x'.repeat(80));
    expect(fieldError(el)).toBe('');
  });

  it('creates the collection with the trimmed name, then emits created and closed', async () => {
    const { fixture, api, events } = await setup('create');
    type(fixture, '  Garden plans  ');
    await submit(fixture);
    expect(api.calls.find((call) => call.method === 'create')?.args).toEqual(['Garden plans']);
    expect(events.created).toHaveBeenCalledWith(expect.objectContaining({ name: 'Garden plans' }));
    expect(events.closed).toHaveBeenCalledTimes(1);
  });

  it('shows a server name refusal under the field', async () => {
    const { fixture, api, el, events } = await setup('create');
    api.failNext('create', 409, 'collection name already used');
    type(fixture, 'Garden plans');
    await submit(fixture);
    expect(fieldError(el)).toBe('You already have a collection with this name.');
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(events.closed).not.toHaveBeenCalled();
  });

  it('shows other refusals below the field, keeps the name, and clears them when typing', async () => {
    const { fixture, api, el, events } = await setup('create');
    api.failNext('create', 409, 'collection limit reached');
    type(fixture, 'Garden plans');
    await submit(fixture);
    expect(fieldError(el)).toBe('');
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('You can have up to 100 collections. Delete one to make room.');
    expect(input(el).value).toBe('Garden plans');
    expect(events.closed).not.toHaveBeenCalled();
    type(fixture, 'Garden plans 2');
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the saving state and ignores Escape while saving', async () => {
    const { fixture, api, el, events } = await setup('create');
    const release = api.pause();
    type(fixture, 'Garden plans');
    const form = el.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
    const save = button(el, 'Creating…');
    expect(save?.disabled).toBe(true);
    expect(save?.getAttribute('aria-busy')).toBe('true');
    expect(button(el, 'Cancel')?.disabled).toBe(true);
    el.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(events.closed).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(events.closed).toHaveBeenCalledTimes(1));
  });

  it('closes on Escape and Cancel', async () => {
    const { el, events } = await setup('create');
    el.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(events.closed).toHaveBeenCalledTimes(1);
    button(el, 'Cancel')?.click();
    expect(events.closed).toHaveBeenCalledTimes(2);
  });

  it('renames: starts from the current name, closes without a call when unchanged, saves a new one', async () => {
    const { fixture, api, el, events } = await setup('rename');
    expect(title(el)).toBe('Rename collection');
    expect(input(el).value).toBe('Trip planning');
    expect(button(el, 'Save name')).toBeDefined();
    await submit(fixture);
    expect(api.calls.some((call) => call.method === 'rename')).toBe(false);
    expect(events.closed).toHaveBeenCalledTimes(1);
    type(fixture, 'TRIP PLANNING 2027');
    await submit(fixture);
    expect(api.calls.find((call) => call.method === 'rename')?.args).toEqual(['c-trip', 'TRIP PLANNING 2027']);
    expect(events.renamed).toHaveBeenCalledWith('TRIP PLANNING 2027');
  });

  it('lets a rename change only the case of its own name but not take another name', async () => {
    const { fixture, el } = await setup('rename');
    type(fixture, 'trip planning');
    await submit(fixture);
    expect(fieldError(el)).toBe('');
    type(fixture, 'Recipes');
    await submit(fixture);
    expect(fieldError(el)).toBe('You already have a collection with this name.');
  });

  it('confirms a delete with the board copy, focuses Cancel, and deletes only the collection', async () => {
    const { fixture, api, el, events } = await setup('delete');
    expect(title(el)).toBe('Delete "Trip planning"?');
    expect(el.querySelector('dialog')?.getAttribute('role')).toBe('alertdialog');
    expect(el.textContent).toContain('The files stay in your library. Only the collection goes away.');
    expect(document.activeElement).toBe(button(el, 'Cancel'));
    button(el, 'Delete collection')?.click();
    await fixture.whenStable();
    expect(api.calls.find((call) => call.method === 'delete')?.args).toEqual(['c-trip']);
    expect(events.deleted).toHaveBeenCalledWith(trip);
    expect(events.closed).toHaveBeenCalledTimes(1);
  });

  it('keeps the delete dialog open with the reason when the delete fails', async () => {
    const { fixture, api, el, events } = await setup('delete');
    api.failNext('delete', 503);
    button(el, 'Delete collection')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Aura couldn't save that. Try again.");
    expect(events.deleted).not.toHaveBeenCalled();
    expect(events.closed).not.toHaveBeenCalled();
  });
});
