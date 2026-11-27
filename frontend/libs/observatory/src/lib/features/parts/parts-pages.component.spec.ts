import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ComponentHealth, ComponentSummary } from '@aura/observatory-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentCatalogueSelection, ObservatoryResourceState } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { PARTS, componentHealthFixture, topologyFixture } from './parts-fixtures';
import { ObsPartDetailPageComponent } from './part-detail-page.component';
import { ObsPartsCatalogueComponent } from './parts-catalogue.component';
import { ObsPartsPageComponent } from './parts-page.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const definition = {
  componentId: 'aura.integrations.calendar_sync',
  componentVersion: '1.4.0',
  owner: 'integrations',
  category: 'connector',
  inputSchemaId: 'calendar.sync.request.v2',
  outputSchemaId: 'calendar.sync.result.v2',
  measurements: ['calendar_sync_duration_ms', 'calendar_sync_outcome'],
  evaluators: [],
  dependencies: [],
};

function fakeStore(parts: ReadonlyArray<ComponentSummary> = PARTS, state: ObservatoryResourceState = 'ready') {
  const selectedComponent = signal<ComponentCatalogueSelection | null>(null);
  const componentHealthById = signal<Record<string, ComponentHealth>>({});
  const componentHealthErrors = signal<Record<string, string>>({});
  const components = signal(parts);
  const states = signal<ObservatoryResourceState>(state);
  return {
    components,
    states,
    selectedComponent,
    componentHealthById,
    componentHealthErrors,
    resourceState: () => states(),
    isComponentHealthLoading: () => false,
    load: vi.fn(async () => undefined),
    refreshCatalog: vi.fn(),
    closeComponent: vi.fn(() => selectedComponent.set(null)),
    componentHealth: vi.fn(async (id: string) => { componentHealthById.update((v) => ({ ...v, [id]: componentHealthFixture() })); return componentHealthFixture(); }),
    openComponent: vi.fn(async (componentId: string, componentVersion: string) => {
      selectedComponent.set({ componentId, componentVersion, definition: definition as never, topology: topologyFixture(), state: 'ready', error: null });
    }),
  };
}

type Store = ReturnType<typeof fakeStore>;

function configure(store: Store): void {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ObservatoryStore, useValue: store }] });
  // obs-stat-tile uses signal inputs, which this JIT test renderer can't bind; stub it out.
  TestBed.overrideComponent(ObsPartsCatalogueComponent, { remove: { imports: [ObsStatTileComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
}

const text = (fixture: ComponentFixture<unknown>) => (fixture.nativeElement as HTMLElement).textContent ?? '';
const el = (fixture: ComponentFixture<unknown>) => fixture.nativeElement as HTMLElement;

describe('ObsPartsPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  function render(store: Store) {
    configure(store);
    const fixture = TestBed.createComponent(ObsPartsPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('lists parts with trouble first, plain names and Open / No details', () => {
    const store = fakeStore();
    const fixture = render(store);
    expect(el(fixture).querySelector('h1')?.textContent).toContain('Parts of Aura');
    expect(el(fixture).querySelector('a.back')?.getAttribute('href')).toBe('/more');
    expect(store.refreshCatalog).toHaveBeenCalled();
    const names = Array.from(el(fixture).querySelectorAll('.name')).map((n) => n.textContent?.trim());
    expect(names).toEqual(['Web reader', 'Calendar sync', 'Extraction', 'Replies']);
    expect(el(fixture).querySelector('.name')?.getAttribute('title')).toContain('aura.tools.web_reader');
    expect(text(fixture)).toContain('No details');
    const open = Array.from(el(fixture).querySelectorAll('a')).find((a) => a.getAttribute('aria-label') === 'Open Calendar sync');
    expect(open?.getAttribute('href')).toBe('/more/parts/aura.integrations.calendar_sync/1.4.0');
    expect(text(fixture)).toContain('Showing 4 of 4');
  });

  it('reads ?search= into the search box', () => {
    configure(fakeStore());
    const fixture = TestBed.createComponent(ObsPartsPageComponent);
    fixture.componentRef.setInput('search', 'aura.integrations.calendar_sync');
    fixture.detectChanges();
    expect((el(fixture).querySelector('#parts-search') as HTMLInputElement).value).toBe('aura.integrations.calendar_sync');
    expect(Array.from(el(fixture).querySelectorAll('.name')).map((n) => n.textContent?.trim())).toEqual(['Calendar sync']);
  });

  it('changes the Open target with the version select', () => {
    const fixture = render(fakeStore());
    const select = el(fixture).querySelector('select[id^="part-version-"]') as HTMLSelectElement;
    select.value = '1.3.2';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const open = Array.from(el(fixture).querySelectorAll('a')).find((a) => a.getAttribute('aria-label') === 'Open Calendar sync');
    expect(open?.getAttribute('href')).toBe('/more/parts/aura.integrations.calendar_sync/1.3.2');
  });

  it('filters, shows no match and clears', () => {
    const fixture = render(fakeStore());
    const search = el(fixture).querySelector('#parts-search') as HTMLInputElement;
    search.value = 'zigbee';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text(fixture)).toContain('No parts match "zigbee"');
    const clear = Array.from(el(fixture).querySelectorAll('button')).find((b) => b.textContent?.includes('Clear search and filter')) as HTMLButtonElement;
    clear.click();
    fixture.detectChanges();
    expect(el(fixture).querySelectorAll('.name')).toHaveLength(4);

    const filter = el(fixture).querySelector('#parts-filter') as HTMLSelectElement;
    filter.value = 'missing';
    filter.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(text(fixture)).toContain('Description missing');
    expect(el(fixture).querySelectorAll('.name')).toHaveLength(1);
  });

  it('pages 10 at a time', () => {
    const many = Array.from({ length: 27 }, (_, i) => ({ ...PARTS[0], componentId: `aura.part.p${i}` }));
    const fixture = render(fakeStore(many));
    expect(el(fixture).querySelectorAll('.name')).toHaveLength(10);
    const more = Array.from(el(fixture).querySelectorAll('button')).find((b) => b.textContent?.includes('Load more')) as HTMLButtonElement;
    more.click();
    fixture.detectChanges();
    expect(el(fixture).querySelectorAll('.name')).toHaveLength(20);
  });

  it('shows loading, error, empty and stale states', () => {
    const store = fakeStore([], 'loading');
    const fixture = render(store);
    expect(el(fixture).querySelector('[aria-label="Loading parts of Aura"]')).not.toBeNull();
    store.states.set('error');
    fixture.detectChanges();
    expect(text(fixture)).toContain("We couldn't load the parts of Aura");
    store.states.set('empty');
    fixture.detectChanges();
    expect(text(fixture)).toContain('No parts recorded yet');
    store.components.set(PARTS);
    store.states.set('stale');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Showing the last list we could load');
    const retry = Array.from(el(fixture).querySelectorAll('button')).find((b) => b.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    expect(store.load).toHaveBeenCalled();
  });
});

describe('ObsPartDetailPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(store: Store, id = 'aura.integrations.calendar_sync', version = '1.4.0') {
    configure(store);
    const fixture = TestBed.createComponent(ObsPartDetailPageComponent);
    fixture.componentRef.setInput('componentId', id);
    fixture.componentRef.setInput('componentVersion', version);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('opens the part and shows outcomes, description and connections', async () => {
    const store = fakeStore();
    const fixture = await render(store);
    expect(store.refreshCatalog).toHaveBeenCalled();
    expect(store.openComponent).toHaveBeenCalledWith('aura.integrations.calendar_sync', '1.4.0');
    expect(store.componentHealth).toHaveBeenCalledWith('aura.integrations.calendar_sync');
    expect(el(fixture).querySelectorAll('h1')).toHaveLength(1);
    expect(el(fixture).querySelector('h1')?.textContent).toContain('Calendar sync');

    // Picking a version doesn't navigate; "Show version" links to it.
    const select = el(fixture).querySelector('#part-detail-version') as HTMLSelectElement;
    select.value = '1.3.2';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const show = Array.from(el(fixture).querySelectorAll('a')).find((a) => a.textContent?.includes('Show version 1.3.2'));
    expect(show?.getAttribute('href')).toBe('/more/parts/aura.integrations.calendar_sync/1.3.2');
    const page = text(fixture);
    expect(page).toContain('Recent outcomes');
    expect(page).toContain('318');
    expect(page).toContain('12%');
    expect(page).toContain('Description');
    expect(page).toContain('Connector');
    expect(page).toContain('None set up');
    expect(page).toContain('Uses (3)');
    expect(page).toContain('Used by (1)');
    expect(page).toContain('All connections (4)');
    expect(page).toContain('calendar.sync.request.v2');
    const card = Array.from(el(fixture).querySelectorAll('a.card')).find((a) => a.textContent?.includes('Settings store'));
    expect(card?.getAttribute('href')).toBe('/more/parts/aura.settings.settings_store/1.1.0');
    expect(el(fixture).querySelector('a.back')?.getAttribute('href')).toBe('/more/parts');
    fixture.destroy();
    expect(store.closeComponent).toHaveBeenCalled();
  });

  it('shows the error state with Try again', async () => {
    const store = fakeStore();
    store.openComponent.mockImplementation(async (componentId: string, componentVersion: string) => {
      store.selectedComponent.set({ componentId, componentVersion, definition: null, topology: null, state: 'error', error: 'down' });
    });
    const fixture = await render(store);
    expect(text(fixture)).toContain("We couldn't load this part's details");
    const retry = Array.from(el(fixture).querySelectorAll('button')).find((b) => b.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    expect(store.openComponent).toHaveBeenCalledTimes(2);
  });

  it('names what is missing in a partial load', async () => {
    const store = fakeStore();
    store.openComponent.mockImplementation(async (componentId: string, componentVersion: string) => {
      store.selectedComponent.set({ componentId, componentVersion, definition: definition as never, topology: null, state: 'partial', error: 'Some component details are unavailable: dependencies.' });
    });
    store.componentHealthErrors.set({ 'aura.integrations.calendar_sync': 'no health' });
    const fixture = await render(store);
    expect(text(fixture)).toContain('Some details are missing');
    expect(text(fixture)).toContain('How parts connect and Recent outcomes');
    expect(text(fixture)).toContain("We couldn't load the connections");
    expect(text(fixture)).toContain('Not available right now.');
  });

  it('shows the empty version state with a link to the running version', async () => {
    const store = fakeStore();
    store.openComponent.mockImplementation(async (componentId: string, componentVersion: string) => {
      store.selectedComponent.set({ componentId, componentVersion, definition: null, topology: null, state: 'ready', error: null });
    });
    const fixture = await render(store, 'aura.integrations.calendar_sync', '1.3.2');
    expect(text(fixture)).toContain('No description or connections for version 1.3.2');
    const show = Array.from(el(fixture).querySelectorAll('a')).find((a) => a.textContent?.includes('Show 1.4.0'));
    expect(show?.getAttribute('href')).toBe('/more/parts/aura.integrations.calendar_sync/1.4.0');
  });
});
