import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactPreview, GeneratedArtifactRevision } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ARTIFACTS_API, type ArtifactsApi } from './artifacts-models';
import { ArtifactsStore, type ArtifactReaderState } from './artifacts-store';
import { MadeReaderComponent } from './made-reader.component';

const NOW = new Date().toISOString();

function revision(n: number, byteCount: number): GeneratedArtifactRevision {
  return { revision: n, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount, creatorComponent: 'research', previousRevision: n > 1 ? n - 1 : null, createdAt: NOW };
}

const ITEM: ActiveGeneratedArtifactDetail = {
  id: 'art-1', kind: 'research_report', title: 'Heat pumps vs gas boilers for a 1970s house', mediaType: 'text/markdown; charset=utf-8',
  contentState: 'active', currentRevision: 2, version: 3,
  capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
  createdAt: NOW, updatedAt: NOW, lineage: { taskId: 'task-1', runId: null, conversationId: null, workspaceId: null },
  revision: revision(2, 14 * 1024),
};

const fakeApi = (): ArtifactsApi => ({
  clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), get: vi.fn(), revisions: vi.fn(async () => []),
  preview: vi.fn(), download: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), restore: vi.fn(),
});

const page = (rev: number, text: string, truncated = false): GeneratedArtifactPreview =>
  ({ artifactId: 'art-1', revision: rev, mediaType: 'text/markdown; charset=utf-8', text, truncated });

function setup(reader: ArtifactReaderState | null, item: ActiveGeneratedArtifactDetail = ITEM) {
  const toast = { show: vi.fn() };
  TestBed.configureTestingModule({ providers: [{ provide: ARTIFACTS_API, useValue: fakeApi() }, { provide: AuraToastService, useValue: toast }] });
  const store = TestBed.inject(ArtifactsStore);
  store.selected.set(item);
  store.revisions.set([revision(2, 14 * 1024), revision(1, 12 * 1024)]);
  store.reader.set(reader);
  const fixture = TestBed.createComponent(MadeReaderComponent);
  fixture.componentRef.setInput('detail', item);
  fixture.detectChanges();
  return { fixture, store, toast, root: fixture.nativeElement as HTMLElement, render: () => fixture.detectChanges() };
}

const text = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (root: HTMLElement, label: string): HTMLButtonElement | undefined =>
  Array.from(root.querySelectorAll('button')).find((entry) => text(entry) === label);

describe('MadeReaderComponent', () => {
  beforeAll(() => {
    getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  });
  afterEach(() => TestBed.resetTestingModule());

  it('renders nothing inside the dialog while the reader is closed', () => {
    const { root } = setup(null);
    expect(root.querySelector('.reader')).toBeNull();
  });

  it('shows the current version complete, with Download and the saved toast', async () => {
    const { root, store, toast } = setup({ revision: 2, current: true, preview: page(2, '## Short answer\n\nA hybrid heat pump.'), loading: false, error: false });
    expect(text(root.querySelector('.title'))).toBe('Heat pumps vs gas boilers for a 1970s house');
    expect(text(root.querySelector('.description'))).toBe('Report · version 2 (current) · 14 KB');
    expect(root.querySelector('.md h2')?.textContent).toBe('Short answer');
    expect(text(root.querySelector('.note'))).toBe('Complete report.');
    const download = vi.spyOn(store, 'download').mockResolvedValue({ ok: true, filename: 'Heat pumps.md' });
    button(root, 'Download')?.click();
    expect(download).toHaveBeenCalledWith(undefined);
    await vi.waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message: 'Saved "Heat pumps.md" to your downloads.', tone: 'success' }));
  });

  it('says Showing the start when the preview is truncated', () => {
    const { root } = setup({ revision: 2, current: true, preview: page(2, 'start', true), loading: false, error: false });
    expect(text(root.querySelector('.note'))).toContain('Showing the start.');
  });

  it('shows an older version with the banner, Back to the current version and Download version N', () => {
    const { root, store } = setup({ revision: 1, current: false, preview: page(1, 'Older text'), loading: false, error: false });
    expect(text(root.querySelector('.description'))).toBe('Report · version 1 of 2 · 12 KB');
    const banner = text(root.querySelector('aura-status-message'));
    expect(banner).toContain("You're looking at an older version");
    expect(banner).toMatch(/Version 1 from today \d\d:\d\d\. The current version is 2, from \d\d:\d\d\./);
    expect(text(root.querySelector('.note'))).toBe('Complete preview of version 1.');
    const open = vi.spyOn(store, 'openReader').mockResolvedValue(undefined);
    button(root, 'Back to the current version')?.click();
    expect(open).toHaveBeenCalledWith();
    const download = vi.spyOn(store, 'download').mockResolvedValue({ ok: false, filename: null });
    button(root, 'Download version 1')?.click();
    expect(download).toHaveBeenCalledWith(1);
  });

  it('shows loading, then an error with Try again for that version', () => {
    const { root, store, render } = setup({ revision: 1, current: false, preview: null, loading: true, error: false });
    expect(root.querySelector('.body[aria-busy="true"]')).not.toBeNull();
    store.reader.set({ revision: 1, current: false, preview: null, loading: false, error: true });
    render();
    expect(root.textContent).toContain("The preview couldn't be loaded.");
    const open = vi.spyOn(store, 'openReader').mockResolvedValue(undefined);
    button(root, 'Try again')?.click();
    expect(open).toHaveBeenCalledWith(1);
  });

  it('keeps the full view sanitized', () => {
    const { root } = setup({ revision: 2, current: true, preview: page(2, 'Hi <script>alert(1)</script><img src="x" onerror="alert(2)"> [x](javascript:alert(3))'), loading: false, error: false });
    const body = root.querySelector('.md') as HTMLElement;
    expect(body.querySelector('script')).toBeNull();
    expect(body.querySelector('img')).toBeNull();
    expect(body.innerHTML).not.toContain('javascript:');
  });

  it('closes through the store', () => {
    const { root, store } = setup({ revision: 2, current: true, preview: page(2, 'x'), loading: false, error: false });
    const close = vi.spyOn(store, 'closeReader');
    (root.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    expect(close).toHaveBeenCalled();
  });
});
