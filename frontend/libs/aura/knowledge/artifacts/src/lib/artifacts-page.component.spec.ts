import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ActiveGeneratedArtifactDetail, DeletedGeneratedArtifactTombstone, GeneratedArtifactDetail } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtifactsPageComponent } from './artifacts-page.component';
import { ArtifactsStore } from './artifacts-store';
import { MadeAccessStateComponent } from './made-access-state.component';
import { MadeDeleteDialogComponent } from './made-delete-dialog.component';
import { MadeDetailComponent } from './made-detail.component';
import { MadeListComponent } from './made-list.component';
import { MadeTombstoneComponent } from './made-tombstone.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

// The children have their own specs; here they are stubs so only the page's logic is under test.
@Component({ selector: 'aura-made-list', standalone: true, template: '<p data-testid="list">list</p>' })
class StubListComponent {}

@Component({ selector: 'aura-made-access-state', standalone: true, template: '<p data-testid="access">{{ kind }}</p>' })
class StubAccessStateComponent { @Input() kind = ''; }

@Component({
  selector: 'aura-made-detail',
  standalone: true,
  template: '<p data-testid="detail">{{ detail?.title }}</p><button type="button" data-testid="ask-delete" (click)="deleteRequested.emit()">Delete</button>',
})
class StubDetailComponent {
  @Input() detail: ActiveGeneratedArtifactDetail | null = null;
  @Output() readonly deleteRequested = new EventEmitter<void>();
}

@Component({ selector: 'aura-made-tombstone', standalone: true, template: '<p data-testid="tombstone">{{ detail?.contentState }}</p>' })
class StubTombstoneComponent { @Input() detail: DeletedGeneratedArtifactTombstone | null = null; }

@Component({
  selector: 'aura-made-delete-dialog',
  standalone: true,
  template: '@if (open) { <p data-testid="delete-dialog">{{ detail?.id }}</p><button type="button" data-testid="keep" (click)="closed.emit()">Keep it</button> }',
})
class StubDeleteDialogComponent {
  @Input() open = false;
  @Input() detail: ActiveGeneratedArtifactDetail | null = null;
  @Output() readonly closed = new EventEmitter<void>();
}

const LINEAGE = { taskId: null, runId: null, conversationId: null, workspaceId: null };

function active(id: string): ActiveGeneratedArtifactDetail {
  return {
    id, kind: 'research_report', title: `Report ${id}`, mediaType: 'text/markdown; charset=utf-8', contentState: 'active', currentRevision: 1, version: 1,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:00:00Z', lineage: LINEAGE,
    revision: { revision: 1, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount: 5, creatorComponent: 'research', previousRevision: null, createdAt: '2026-11-26T10:00:00Z' },
  };
}

function tombstone(id: string, contentState: DeletedGeneratedArtifactTombstone['contentState']): DeletedGeneratedArtifactTombstone {
  return {
    id, kind: 'research_report', title: null, mediaType: null, contentState, currentRevision: 1, version: 2,
    capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: contentState === 'cleanup_unknown' },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:00:00Z', lineage: LINEAGE,
    integrity: { revision: 1, sha256: 'a'.repeat(64), byteCount: 5, createdAt: '2026-11-26T10:00:00Z' }, deletionAuditId: 'audit-1',
  };
}

function fakeStore() {
  return {
    signedOut: signal(false),
    notFound: signal(false),
    noAccess: signal(false),
    detailError: signal<string | null>(null),
    detailLoading: signal(false),
    selected: signal<GeneratedArtifactDetail | null>(null),
    ensureList: vi.fn(async () => undefined),
    loadDetail: vi.fn(async () => undefined),
    clearSelection: vi.fn(),
    clearRouteState: vi.fn(),
  };
}

type FakeStore = ReturnType<typeof fakeStore>;

async function open(url: string): Promise<{ harness: RouterTestingHarness; store: FakeStore; root: HTMLElement; page: ArtifactsPageComponent }> {
  const store = fakeStore();
  TestBed.configureTestingModule({
    providers: [
      { provide: ArtifactsStore, useValue: store },
      provideRouter([
        { path: 'artifacts', component: ArtifactsPageComponent },
        { path: 'artifacts/:id', component: ArtifactsPageComponent },
        { path: 'research', children: [] },
        { path: 'documents', children: [] },
      ]),
    ],
  });
  TestBed.overrideComponent(ArtifactsPageComponent, {
    remove: { imports: [MadeListComponent, MadeDetailComponent, MadeDeleteDialogComponent, MadeTombstoneComponent, MadeAccessStateComponent] },
    add: { imports: [StubListComponent, StubDetailComponent, StubDeleteDialogComponent, StubTombstoneComponent, StubAccessStateComponent] },
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(url, ArtifactsPageComponent);
  harness.detectChanges();
  return { harness, store, root: harness.routeNativeElement as HTMLElement, page };
}

function drawer(root: HTMLElement): HTMLElement | null { return root.querySelector('aside[role="dialog"]'); }
function testId(root: HTMLElement, id: string): HTMLElement | null { return root.querySelector(`[data-testid="${id}"]`); }
function headerButton(root: HTMLElement): HTMLAnchorElement { return root.querySelector('.page-actions a') as HTMLAnchorElement; }

afterEach(() => TestBed.resetTestingModule());

describe('ArtifactsPageComponent', () => {
  it('shows the Library header with Made by Aura as the current tab', async () => {
    const { root } = await open('/artifacts');
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Library');
    expect(root.querySelector('h1')?.id).toBe('library-heading');
    expect(root.textContent).toContain('Your files, research reports and things Aura made for you.');
    expect(root.querySelector('.intro')?.textContent).toBe('Reports and files Aura creates for you. Each one shows where it came from.');
    const nav = root.querySelector('nav[aria-label="Library sections"]') as HTMLElement;
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Files', 'Research', 'Made by Aura']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/documents', '/research', '/artifacts']);
    expect(links[2]?.getAttribute('aria-current')).toBe('page');
    expect(links[0]?.getAttribute('aria-current')).toBeNull();
    expect(headerButton(root).textContent?.trim()).toBe('New research');
    expect(headerButton(root).getAttribute('href')).toBe('/research');
    expect(headerButton(root).classList).toContain('variant-primary');
  });

  it('loads the list and clears the selection on /artifacts', async () => {
    const { store, root } = await open('/artifacts');
    expect(store.ensureList).toHaveBeenCalledTimes(1);
    expect(store.clearSelection).toHaveBeenCalledTimes(1);
    expect(store.loadDetail).not.toHaveBeenCalled();
    expect(testId(root, 'list')).not.toBeNull();
    expect(drawer(root)).toBeNull();
  });

  it('opens the drawer and loads the item on /artifacts/:id', async () => {
    const { store, root, page } = await open('/artifacts/a1');
    expect(store.ensureList).toHaveBeenCalledTimes(1);
    expect(store.loadDetail).toHaveBeenCalledWith('a1');
    expect(store.clearSelection).not.toHaveBeenCalled();
    expect(page.selectedId()).toBe('a1');
    expect(drawer(root)).not.toBeNull();
    expect(testId(root, 'list')).not.toBeNull();
  });

  it('shows a loading skeleton, then the detail with its title', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.detailLoading.set(true);
    harness.detectChanges();
    expect(drawer(root)?.querySelector('h2')?.textContent).toBe('Made by Aura');
    expect(drawer(root)?.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(drawer(root)?.textContent).toContain('Loading details');
    store.selected.set(active('a1'));
    store.detailLoading.set(false);
    harness.detectChanges();
    expect(drawer(root)?.querySelector('h2')?.textContent).toBe('Report a1');
    expect(testId(root, 'detail')?.textContent).toBe('Report a1');
    expect(drawer(root)?.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('labels the drawer with the title id', async () => {
    const { root } = await open('/artifacts/a1');
    expect(drawer(root)?.getAttribute('aria-labelledby')).toBe('made-drawer-heading');
    expect(drawer(root)?.querySelector('h2')?.id).toBe('made-drawer-heading');
  });

  it('loads the new item when the id changes', async () => {
    const { store, harness, page } = await open('/artifacts/a1');
    page.openDelete();
    await harness.navigateByUrl('/artifacts/a2');
    expect(store.loadDetail).toHaveBeenLastCalledWith('a2');
    expect(store.ensureList).toHaveBeenCalledTimes(2);
    expect(page.selectedId()).toBe('a2');
    expect(page.deleteOpen()).toBe(false);
  });

  it('shows not found in the drawer', async () => {
    const { store, root, harness } = await open('/artifacts/missing');
    store.notFound.set(true);
    harness.detectChanges();
    expect(testId(drawer(root) as HTMLElement, 'access')?.textContent).toBe('not-found');
    expect(testId(root, 'detail')).toBeNull();
  });

  it('shows no access in the drawer for a 403 item', async () => {
    const { store, root, harness } = await open('/artifacts/theirs');
    store.noAccess.set(true);
    harness.detectChanges();
    expect(testId(drawer(root) as HTMLElement, 'access')?.textContent).toBe('no-access');
    expect(testId(root, 'detail')).toBeNull();
  });

  it('shows a detail error with a retry that reloads the item', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.detailError.set('Artifact details are unavailable.');
    harness.detectChanges();
    const panel = drawer(root) as HTMLElement;
    expect(panel.textContent).toContain('Details are unavailable');
    expect(panel.textContent).toContain("Aura couldn't load this item.");
    const retry = Array.from(panel.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement;
    retry.click();
    expect(store.loadDetail).toHaveBeenCalledTimes(2);
    expect(store.loadDetail).toHaveBeenLastCalledWith('a1');
  });

  it('keeps showing the item when a later error comes with a loaded detail', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.selected.set(active('a1'));
    store.detailError.set('Something else failed.');
    harness.detectChanges();
    expect(testId(root, 'detail')).not.toBeNull();
    expect(drawer(root)?.textContent).not.toContain('Details are unavailable');
  });

  it('shows the tombstone for a deleted item', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.selected.set(tombstone('a1', 'deletion_pending'));
    harness.detectChanges();
    expect(drawer(root)?.querySelector('h2')?.textContent).toBe('Deleted item');
    expect(testId(root, 'tombstone')?.textContent).toBe('deletion_pending');
    expect(testId(root, 'detail')).toBeNull();
    expect(headerButton(root).classList).toContain('variant-primary');
  });

  it('makes New research secondary while the delete outcome is unknown', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.selected.set(tombstone('a1', 'cleanup_unknown'));
    harness.detectChanges();
    expect(headerButton(root).classList).toContain('variant-secondary');
    expect(headerButton(root).classList).not.toContain('variant-primary');
  });

  it('shows the signed-out state instead of the list and the drawer', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.signedOut.set(true);
    harness.detectChanges();
    expect(testId(root, 'access')?.textContent).toBe('signed-out');
    expect(testId(root, 'list')).toBeNull();
    expect(root.querySelector('.intro')).toBeNull();
    expect(drawer(root)).toBeNull();
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Library');
  });

  it('opens and closes the delete dialog from the detail', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    store.selected.set(active('a1'));
    harness.detectChanges();
    expect(testId(root, 'delete-dialog')).toBeNull();
    testId(root, 'ask-delete')?.click();
    harness.detectChanges();
    expect(testId(root, 'delete-dialog')?.textContent).toBe('a1');
    testId(root, 'keep')?.click();
    harness.detectChanges();
    expect(testId(root, 'delete-dialog')).toBeNull();
  });

  it('does not render the delete dialog for a deleted item', async () => {
    const { store, root, harness, page } = await open('/artifacts/a1');
    store.selected.set(tombstone('a1', 'deleted'));
    page.openDelete();
    harness.detectChanges();
    expect(root.querySelector('aura-made-delete-dialog')).toBeNull();
  });

  it('goes back to /artifacts when the drawer closes and keeps the list for the next visit', async () => {
    const { store, root, harness } = await open('/artifacts/a1');
    const close = drawer(root)?.querySelector('button[aria-label="Close"]') as HTMLButtonElement;
    close.click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/artifacts'));
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(store.clearRouteState).toHaveBeenCalled();
    expect(store.clearSelection).toHaveBeenCalled();
    expect(drawer(harness.routeNativeElement as HTMLElement)).toBeNull();
  });

  it('clears the route state when the page is left', async () => {
    const { store, harness } = await open('/artifacts');
    await harness.navigateByUrl('/research');
    expect(store.clearRouteState).toHaveBeenCalledTimes(1);
  });
});
