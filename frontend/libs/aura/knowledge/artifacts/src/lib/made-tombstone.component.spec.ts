import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DeletedGeneratedArtifactTombstone } from './artifacts-models';
import { ArtifactsStore, type ArtifactCleanupOutcome } from './artifacts-store';
import { supportReference } from './artifacts-view';
import { MadeTombstoneComponent } from './made-tombstone.component';

type State = DeletedGeneratedArtifactTombstone['contentState'];

function tombstone(contentState: State, can = { retry: true, reconcile: true }): DeletedGeneratedArtifactTombstone {
  return {
    id: 'art-1', kind: 'research_report', title: null, mediaType: null, contentState, currentRevision: 2, version: 4,
    capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: can.retry, canReconcileCleanup: can.reconcile },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T11:44:00Z',
    lineage: { taskId: 'task-1', runId: null, conversationId: null, workspaceId: null },
    integrity: { revision: 2, sha256: 'a'.repeat(64), byteCount: 10, createdAt: '2026-11-26T10:00:00Z' },
    deletionAuditId: 'audit-1',
  };
}

function fakeStore() {
  return {
    saving: signal(false),
    cleanupRunning: signal<'retry' | 'reconcile' | null>(null),
    cleanupError: signal(false),
    retryCleanup: vi.fn(async (): Promise<ArtifactCleanupOutcome> => 'ok'),
    reconcileCleanup: vi.fn(async (): Promise<ArtifactCleanupOutcome> => 'ok'),
  };
}

function setup(item: DeletedGeneratedArtifactTombstone, store = fakeStore()) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ArtifactsStore, useValue: store }] });
  const fixture = TestBed.createComponent(MadeTombstoneComponent);
  fixture.componentRef.setInput('detail', item);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = () => root.textContent?.replace(/\s+/g, ' ') ?? '';
  const button = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  return { fixture, root, store, text, button };
}

describe('MadeTombstoneComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('takes focus when focus fell to the page after the delete, and leaves real focus alone', async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const first = setup(tombstone('deletion_pending'));
    document.body.appendChild(first.root);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(first.root.querySelector('.tombstone'));
    first.root.remove();
    TestBed.resetTestingModule();

    const elsewhere = document.createElement('button');
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    const second = setup(tombstone('deleted'));
    document.body.appendChild(second.root);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(elsewhere);
    second.root.remove();
    elsewhere.remove();
  });

  it('shows deleting with a way back and the support reference', () => {
    const item = tombstone('deletion_pending');
    const { root, text } = setup(item);
    expect(root.querySelector('.kind')?.textContent).toBe('Report');
    expect(root.querySelector('aura-pill')?.textContent?.trim()).toBe('Deleting…');
    expect(root.querySelector('aura-pill')?.className).toContain('tone-neutral');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Deleting this item');
    expect(text()).toContain('Preview and download are off. Aura is finishing the cleanup.');
    const back = Array.from(root.querySelectorAll('a')).find((a) => a.textContent?.includes('Back to Made by Aura'));
    expect(back?.getAttribute('href')).toBe('/artifacts');
    expect(text()).toContain(`Support reference ${supportReference(item)}`);
    expect(text()).not.toContain('Share this if you contact support');
    expect(root.querySelector('dl')).toBeNull();
  });

  it('offers Finish deleting when deleting did not finish', async () => {
    const { root, text, button, store } = setup(tombstone('deletion_failed'));
    expect(root.querySelector('aura-pill')?.className).toContain('tone-danger');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Deleting didn't finish");
    expect(text()).toContain('The content is hidden. Ask Aura to finish removing it.');
    expect(button('retry')?.textContent?.trim()).toBe('Finish deleting');
    button('retry')?.click();
    await Promise.resolve();
    expect(store.retryCleanup).toHaveBeenCalledOnce();
    expect(text()).toContain('. Share this if you contact support.');
    expect(root.querySelector('dl dt')?.textContent).toBe('Content state');
    expect(root.querySelector('dl dd')?.textContent).toBe('deletion_failed');
  });

  it('offers Check again when the delete cannot be confirmed', async () => {
    const { root, text, button, store } = setup(tombstone('cleanup_unknown'));
    expect(root.querySelector('aura-pill')?.className).toContain('tone-warning');
    expect(root.querySelector('aura-pill')?.textContent?.trim()).toBe('Not sure it finished');
    expect(text()).toContain("Aura can't confirm the delete finished");
    expect(text()).toContain("The content is hidden and can't be opened. Check again before doing anything else.");
    button('reconcile')?.click();
    await Promise.resolve();
    expect(store.reconcileCleanup).toHaveBeenCalledOnce();
    expect(root.querySelector('dl dd')?.textContent).toBe('cleanup_unknown');
  });

  it('hides the buttons without the capability', () => {
    expect(setup(tombstone('deletion_failed', { retry: false, reconcile: false })).button('retry')).toBeNull();
    TestBed.resetTestingModule();
    expect(setup(tombstone('cleanup_unknown', { retry: false, reconcile: false })).button('reconcile')).toBeNull();
  });

  it('shows busy text and disables the action while cleanup runs', () => {
    const { fixture, button, store, root } = setup(tombstone('deletion_failed'));
    store.saving.set(true);
    store.cleanupRunning.set('retry');
    fixture.detectChanges();
    expect(button('retry')?.disabled).toBe(true);
    expect(button('retry')?.textContent?.trim()).toBe('Retrying cleanup…');
    expect(root.querySelector('.sr-only[role="status"]')?.textContent).toBe('Retrying cleanup…');
  });

  it('keeps the state and says so when the cleanup could not be confirmed', () => {
    const { fixture, store, root, button } = setup(tombstone('cleanup_unknown'));
    store.cleanupError.set(true);
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="cleanup-error"]')?.textContent).toContain("Aura couldn't confirm that worked.");
    expect(button('reconcile')).not.toBeNull();
  });

  it('shows the deleted placeholder', () => {
    const { root, text } = setup(tombstone('deleted', { retry: false, reconcile: false }));
    expect(root.querySelector('aura-pill')?.textContent?.trim()).toBe('Deleted');
    expect(root.querySelector('h3')?.textContent).toBe('This item was deleted');
    expect(text()).toContain('Research and chats that made it keep a placeholder.');
    expect(root.querySelector('a')?.getAttribute('href')).toBe('/artifacts');
  });
});
