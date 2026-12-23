import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ActiveGeneratedArtifactDetail, ActiveGeneratedArtifactSummary, DeletedGeneratedArtifactTombstone, GeneratedArtifactKind, GeneratedArtifactSummary } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ARTIFACTS_API, type ArtifactsApi } from './artifacts-models';
import { ArtifactsStore } from './artifacts-store';
import { MadeListComponent } from './made-list.component';

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function active(id: string, kind: GeneratedArtifactKind, title: string, updatedAt = daysAgo(2)): ActiveGeneratedArtifactSummary {
  return { id, kind, title, mediaType: 'text/markdown; charset=utf-8', contentState: 'active', currentRevision: 1, version: 1, capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false }, createdAt: updatedAt, updatedAt };
}

function tombstone(id: string, state: DeletedGeneratedArtifactTombstone['contentState']): DeletedGeneratedArtifactTombstone {
  return { id, kind: 'research_report', title: null, mediaType: null, contentState: state, currentRevision: 1, version: 3, capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false }, createdAt: daysAgo(1), updatedAt: daysAgo(1), lineage: { taskId: null, runId: null, conversationId: null, workspaceId: null }, integrity: { revision: 1, sha256: 'a'.repeat(64), byteCount: 5, createdAt: daysAgo(1) }, deletionAuditId: 'audit-1' };
}

const ITEMS: GeneratedArtifactSummary[] = [
  active('r1', 'research_report', 'Heat pumps vs gas boilers for a 1970s house'),
  active('n1', 'generated_text', 'Board minutes, October: decisions and actions', daysAgo(40)),
  active('d1', 'generated_data', 'Monthly electricity use 2026', daysAgo(20)),
];

function fakeApi(): ArtifactsApi {
  return { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), get: vi.fn(), revisions: vi.fn(async () => []), preview: vi.fn(), download: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), restore: vi.fn() };
}

function configure(routes: Routes = []): ArtifactsStore {
  TestBed.configureTestingModule({ imports: [MadeListComponent], providers: [provideRouter(routes), { provide: ARTIFACTS_API, useValue: fakeApi() }] });
  return TestBed.inject(ArtifactsStore);
}

function loaded(store: ArtifactsStore, items: GeneratedArtifactSummary[], nextCursor: string | null = null): void {
  store.page.set({ items, nextCursor });
  store.listLoaded.set(true);
  store.loading.set(false);
}

function render(): { fixture: ComponentFixture<MadeListComponent>; el: HTMLElement } {
  const fixture = TestBed.createComponent(MadeListComponent);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

function button(el: HTMLElement, text: string): HTMLButtonElement {
  const found = Array.from(el.querySelectorAll('button')).find((candidate) => candidate.textContent?.trim() === text);
  if (!found) throw new Error(`No button "${text}"`);
  return found as HTMLButtonElement;
}

const cardTitles = (el: HTMLElement) => Array.from(el.querySelectorAll('a.card aura-truncate')).map((node) => node.textContent?.trim());

describe('MadeListComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('shows the empty state with Start research when nothing was made yet', () => {
    const store = configure();
    loaded(store, []);
    const { el } = render();
    expect(el.textContent).toContain('Things Aura makes for you show up here');
    expect(el.textContent).toContain('Reports from research, notes and data from chats. Start a research to get your first report.');
    const start = el.querySelector('a[href="/research"]');
    expect(start?.textContent?.trim()).toBe('Start research');
    expect(el.querySelector('[role="group"]')).toBeNull();
  });

  it('shows card skeletons while the first page loads', () => {
    const store = configure();
    store.loading.set(true);
    const { el } = render();
    expect(el.querySelectorAll('aura-skeleton').length).toBe(4);
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Loading what Aura made');
    expect(el.textContent).not.toContain('Things Aura makes for you show up here');
  });

  it('shows the error banner and retries the first page', () => {
    const store = configure();
    store.listLoaded.set(false);
    store.error.set('Artifacts are temporarily unavailable.');
    const load = vi.spyOn(store, 'load').mockResolvedValue();
    const { el } = render();
    const alert = el.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("We couldn't load what Aura made");
    expect(alert?.textContent).toContain('Nothing was lost. Try again in a moment.');
    button(el, 'Try again').click();
    expect(load).toHaveBeenCalledOnce();
  });

  it('keeps the cards when the next page fails and retries that page', () => {
    const store = configure();
    loaded(store, ITEMS, 'cursor-2');
    store.error.set('Artifacts are temporarily unavailable.');
    const loadMore = vi.spyOn(store, 'loadMore').mockResolvedValue();
    const { el } = render();
    expect(el.querySelectorAll('a.card').length).toBe(3);
    button(el, 'Try again').click();
    expect(loadMore).toHaveBeenCalledOnce();
  });

  it('renders cards with kind, title, made from, date and a link to the drawer', () => {
    const store = configure();
    loaded(store, ITEMS);
    const { el } = render();
    const section = el.querySelector('section[aria-label="Things Aura made"]');
    expect(section).not.toBeNull();
    const cards = Array.from(el.querySelectorAll<HTMLAnchorElement>('a.card'));
    expect(cards.map((card) => card.getAttribute('href'))).toEqual(['/artifacts/r1', '/artifacts/n1', '/artifacts/d1']);
    expect(cards[0].querySelector('.kind')?.textContent).toBe('Report');
    expect(cards[0].textContent).toContain('Made from research');
    expect(cards[0].querySelector('aura-truncate')?.getAttribute('title')).toBe('Heat pumps vs gas boilers for a 1970s house');
    expect(cards[1].querySelector('.kind')?.textContent).toBe('Notes');
    expect(cards[1].textContent).not.toContain('Made from');
    expect(cards[2].querySelector('.kind')?.textContent).toBe('Data');
    expect(cards[0].querySelectorAll('.meta > span').length).toBe(2);
    expect(cards.some((card) => card.getAttribute('aria-current'))).toBe(false);
  });

  it('marks the open item as the selected card', () => {
    const store = configure();
    loaded(store, ITEMS);
    const detail: ActiveGeneratedArtifactDetail = { ...active('n1', 'generated_text', 'Board minutes'), lineage: { taskId: null, runId: null, conversationId: null, workspaceId: null }, revision: { revision: 1, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount: 5, creatorComponent: 'chat', previousRevision: null, createdAt: daysAgo(2) } };
    store.selected.set(detail);
    const { el } = render();
    const current = el.querySelector('a.card[aria-current="true"]');
    expect(current?.getAttribute('href')).toBe('/artifacts/n1');
    expect(current?.classList.contains('selected')).toBe(true);
  });

  it('shows deleted items as placeholder cards that still open', () => {
    const store = configure();
    loaded(store, [tombstone('x1', 'deletion_pending'), tombstone('x2', 'deleted')]);
    const { el } = render();
    const cards = Array.from(el.querySelectorAll<HTMLAnchorElement>('a.card'));
    expect(cards[0].classList.contains('deleted')).toBe(true);
    expect(cards[0].querySelector('.kind')?.textContent).toBe('Deleted item');
    expect(cards[0].querySelector('aura-truncate')?.textContent?.trim()).toBe('Deleted item');
    expect(cards[0].querySelector('aura-pill')?.textContent?.trim()).toBe('Deleting…');
    expect(cards[0].querySelector('aura-pill')?.classList.contains('tone-neutral')).toBe(true);
    expect(cards[1].querySelector('aura-pill')?.textContent?.trim()).toBe('Deleted');
    expect(cards[0].getAttribute('href')).toBe('/artifacts/x1');
    expect(cards[0].textContent).not.toContain('Made from');
  });

  it('filters by type through the Type chips', () => {
    const store = configure();
    loaded(store, ITEMS);
    const { fixture, el } = render();
    const group = el.querySelector('[role="group"][aria-labelledby="made-type-label"]');
    expect(group?.textContent).toContain('Type');
    expect(Array.from(group?.querySelectorAll('button') ?? []).map((chip) => chip.textContent?.trim())).toEqual(['All', 'Reports', 'Source lists', 'Notes', 'Data']);
    button(el, 'Notes').click();
    fixture.detectChanges();
    expect(store.typeFilter()).toBe('generated_text');
    expect(button(el, 'Notes').getAttribute('aria-pressed')).toBe('true');
    expect(button(el, 'All').getAttribute('aria-pressed')).toBe('false');
    expect(cardTitles(el)).toEqual(['Board minutes, October: decisions and actions']);
  });

  it('filters by date through the Updated chips', () => {
    const store = configure();
    loaded(store, ITEMS);
    const { fixture, el } = render();
    const group = el.querySelector('[role="group"][aria-labelledby="made-time-label"]');
    expect(Array.from(group?.querySelectorAll('button') ?? []).map((chip) => chip.textContent?.trim())).toEqual(['Any time', 'Last 7 days', 'Last 30 days', 'Last 90 days']);
    button(el, 'Last 30 days').click();
    fixture.detectChanges();
    expect(cardTitles(el)).toEqual(['Heat pumps vs gas boilers for a 1970s house', 'Monthly electricity use 2026']);
    button(el, 'Last 7 days').click();
    fixture.detectChanges();
    expect(cardTitles(el)).toEqual(['Heat pumps vs gas boilers for a 1970s house']);
  });

  it('shows the filtered empty state and clears the filters', () => {
    const store = configure();
    loaded(store, ITEMS);
    store.setTypeFilter('research_source_manifest');
    const { fixture, el } = render();
    expect(el.textContent).toContain('Nothing matches these filters');
    expect(el.textContent).toContain('Try another type or a longer time range.');
    expect(el.querySelector('section[aria-label="Things Aura made"]')).toBeNull();
    button(el, 'Clear filters').click();
    fixture.detectChanges();
    expect(store.filtersActive()).toBe(false);
    expect(el.querySelectorAll('a.card').length).toBe(3);
  });

  it('says only loaded items were filtered and offers Load more', () => {
    const store = configure();
    loaded(store, ITEMS, 'cursor-2');
    store.setTypeFilter('generated_data');
    const loadMore = vi.spyOn(store, 'loadMore').mockResolvedValue();
    const { fixture, el } = render();
    expect(el.textContent).toContain('Showing matches from the 3 loaded items');
    expect(el.textContent).toContain('Older items may match too.');
    expect(el.textContent).not.toContain('Show more');
    button(el, 'Load more').click();
    expect(loadMore).toHaveBeenCalledOnce();
    store.loadingMore.set(true);
    fixture.detectChanges();
    expect(button(el, 'Loading…').getAttribute('aria-busy')).toBe('true');
  });

  it('hides the loaded-items notice when there is no next page', () => {
    const store = configure();
    loaded(store, ITEMS);
    store.setTypeFilter('generated_data');
    const { el } = render();
    expect(el.textContent).not.toContain('loaded items');
  });

  it('shows Show more under the grid and loads the next page', () => {
    const store = configure();
    loaded(store, ITEMS, 'cursor-2');
    const loadMore = vi.spyOn(store, 'loadMore').mockResolvedValue();
    const { fixture, el } = render();
    expect(el.querySelector('.more')?.textContent).toContain('Showing 3');
    button(el, 'Show more').click();
    expect(loadMore).toHaveBeenCalledOnce();
    store.loadingMore.set(true);
    fixture.detectChanges();
    expect(button(el, 'Loading…').getAttribute('aria-busy')).toBe('true');
  });

  it('puts focus back on the card when coming back from its drawer', async () => {
    const store = configure([{ path: 'artifacts', component: MadeListComponent }, { path: 'artifacts/:id', component: MadeListComponent }]);
    loaded(store, ITEMS);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/artifacts/n1');
    store.lastOpenedId.set('n1');
    await harness.navigateByUrl('/artifacts');
    harness.detectChanges();
    const focused = document.activeElement as HTMLElement | null;
    expect(focused?.getAttribute('href')).toBe('/artifacts/n1');
  });

  it('does not move focus on a fresh visit', async () => {
    const store = configure([{ path: 'artifacts', component: MadeListComponent }]);
    loaded(store, ITEMS);
    store.lastOpenedId.set('n1');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/artifacts');
    harness.detectChanges();
    expect((document.activeElement as HTMLElement | null)?.getAttribute('href')).not.toBe('/artifacts/n1');
  });
});
