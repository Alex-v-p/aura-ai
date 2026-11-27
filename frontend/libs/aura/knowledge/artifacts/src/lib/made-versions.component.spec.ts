import { type ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactPreview, GeneratedArtifactRevision } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ARTIFACTS_API, type ArtifactsApi } from './artifacts-models';
import { ArtifactsStore } from './artifacts-store';
import { MadeVersionsComponent, versionRows } from './made-versions.component';

const NOW = new Date().toISOString();
const SHA_1 = 'a'.repeat(64);
const SHA_2 = 'b'.repeat(64);

function revision(n: number, overrides: Partial<GeneratedArtifactRevision> = {}): GeneratedArtifactRevision {
  return { revision: n, mediaType: 'text/markdown; charset=utf-8', sha256: n === 1 ? SHA_1 : SHA_2, byteCount: 2048, creatorComponent: 'aura.research.synthesis@1', previousRevision: n > 1 ? n - 1 : null, createdAt: NOW, ...overrides };
}

function detail(overrides: Partial<ActiveGeneratedArtifactDetail> = {}): ActiveGeneratedArtifactDetail {
  return {
    id: 'art-1', kind: 'research_report', title: 'Weekly garden plan', mediaType: 'text/markdown; charset=utf-8',
    contentState: 'active', currentRevision: 2, version: 2,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: NOW, updatedAt: NOW, lineage: { taskId: null, runId: null, conversationId: null, workspaceId: null },
    revision: revision(2), ...overrides,
  };
}

function preview(rev: number, text: string, truncated = false): GeneratedArtifactPreview {
  return { artifactId: 'art-1', revision: rev, mediaType: 'text/markdown; charset=utf-8', text, truncated };
}

const TEXTS: Record<number, string> = { 1: 'Water the beans in the evening.', 2: 'Water the beans in the morning. Mulch the strawberries.' };

interface Harness { fixture: ComponentFixture<MadeVersionsComponent>; store: ArtifactsStore; toast: { show: ReturnType<typeof vi.fn> }; root: HTMLElement; render: () => Promise<void> }

async function setup(item = detail(), revisions = [revision(2), revision(1)]): Promise<Harness> {
  const toast = { show: vi.fn() };
  const api = {
    clearSession: vi.fn(), list: vi.fn(), get: vi.fn(async () => item), revisions: vi.fn(async () => revisions),
    preview: vi.fn(async (_id: string, rev?: number) => preview(rev ?? 2, TEXTS[rev ?? 2] ?? '')),
    download: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), restore: vi.fn(),
  } as unknown as ArtifactsApi;
  TestBed.configureTestingModule({ providers: [{ provide: ARTIFACTS_API, useValue: api }, { provide: AuraToastService, useValue: toast }] });
  const store = TestBed.inject(ArtifactsStore);
  await store.loadDetail(item.id);
  const fixture = TestBed.createComponent(MadeVersionsComponent);
  fixture.componentRef.setInput('detail', item);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const render = async () => { await fixture.whenStable(); fixture.detectChanges(); };
  return { fixture, store, toast, root, render };
}

const text = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const rows = (root: HTMLElement) => Array.from(root.querySelectorAll('.list > li'));
const button = (root: ParentNode, label: string): HTMLButtonElement | undefined =>
  Array.from(root.querySelectorAll('button')).find((entry) => text(entry) === label || entry.getAttribute('aria-label') === label);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('versionRows', () => {
  it('lists newest first with when, what made it and size, adding the current version if missing', () => {
    const list = versionRows(detail({ currentRevision: 3, revision: revision(3, { creatorComponent: 'aura.artifacts.restore@1', sha256: SHA_1 }) }), [revision(2), revision(1)]);
    expect(list.map((row) => [row.revision, row.current, row.origin, row.size])).toEqual([
      [3, true, 'Restored from version 1', '2 KB'],
      [2, false, 'Made by research', '2 KB'],
      [1, false, 'Made by research', '2 KB'],
    ]);
    expect(list[0].when).toMatch(/^Today \d\d:\d\d$/);
  });
});

describe('MadeVersionsComponent', () => {
  beforeAll(() => {
    getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  });
  afterEach(() => TestBed.resetTestingModule());

  it('shows every version with Current on the latest and Restore only on older ones', async () => {
    const { root } = await setup();
    const list = rows(root);
    expect(list).toHaveLength(2);
    expect(text(list[0])).toMatch(/^Version 2 ?Current ?Today \d\d:\d\d · Made by research · 2 KB ?View$/);
    expect(text(list[1])).toMatch(/^Version 1 ?Today \d\d:\d\d · Made by research · 2 KB ?View ?Restore this version$/);
    expect(list[0].querySelector('button[aria-label^="Restore"]')).toBeNull();
    const restore = list[1].querySelector('button[aria-label="Restore this version (version 1)"]');
    expect(restore).not.toBeNull();
  });

  it('says when there is only one version and hides Compare', async () => {
    const { root } = await setup(detail({ currentRevision: 1, revision: revision(1) }), [revision(1)]);
    expect(text(root)).toContain('Only one version so far.');
    expect(button(root, 'Compare versions')).toBeUndefined();
  });

  it('hides Restore without write access', async () => {
    const readOnly = detail({ capabilities: { canPreview: true, canDownload: true, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false } });
    const { root } = await setup(readOnly);
    expect(root.querySelector('button[aria-label^="Restore"]')).toBeNull();
  });

  it('shows ten versions, then "Show N older versions"', async () => {
    const many = Array.from({ length: 12 }, (_, index) => revision(12 - index));
    const { root, render } = await setup(detail({ currentRevision: 12, revision: revision(12) }), many);
    expect(rows(root)).toHaveLength(10);
    button(root, 'Show 2 older versions')?.click();
    await render();
    expect(rows(root)).toHaveLength(12);
  });

  it('opens the reader for View', async () => {
    const { root, store } = await setup();
    const open = vi.spyOn(store, 'openReader').mockResolvedValue(undefined);
    button(root, 'View version 1')?.click();
    expect(open).toHaveBeenCalledWith(1);
  });

  it('compares the previous and current version with marked additions and removals', async () => {
    const { root, fixture, render } = await setup();
    button(root, 'Compare versions')?.click();
    await flush();
    await render();
    const component = fixture.componentInstance;
    expect(component.leftPick()).toBe(1);
    expect(component.rightPick()).toBe(2);
    expect(component.compare().status).toBe('ready');
    const html = root.querySelector('.diff')?.innerHTML ?? '';
    expect(text(root.querySelector('.diff del'))).toContain('evening');
    expect(Array.from(root.querySelectorAll('.diff ins')).map((node) => text(node)).join(' ')).toContain('morning');
    expect(html).toContain('[Added: ');
    expect(text(root.querySelector('[data-compare-legend]'))).toContain('going from Version 1 to Version 2');
  });

  it('notes a partial comparison and an unchanged one', async () => {
    const { root, store, fixture, render } = await setup();
    vi.spyOn(store, 'revisionPreview').mockImplementation(async (rev) => preview(rev, 'Same text.', rev === 1));
    fixture.componentInstance.openCompare();
    await flush();
    await render();
    const legend = text(root.querySelector('[data-compare-legend]'));
    expect(legend).toContain('The two versions are the same.');
    expect(legend).toContain('Comparing the first part only');
  });

  it('offers Try again when a version cannot be loaded for Compare', async () => {
    const { root, store, fixture, render } = await setup();
    vi.spyOn(store, 'revisionPreview').mockResolvedValue(null);
    fixture.componentInstance.openCompare();
    await flush();
    await render();
    expect(fixture.componentInstance.compare().status).toBe('error');
    expect(text(root.querySelector('dialog'))).toContain("This version couldn't be loaded");
  });

  it('asks before restoring, then toasts the new version number without Undo', async () => {
    const { root, store, toast, fixture, render } = await setup();
    const restore = vi.spyOn(store, 'restore').mockResolvedValue({ status: 'restored', revision: 3 });
    root.querySelector<HTMLButtonElement>('button[aria-label="Restore this version (version 1)"]')?.click();
    await render();
    const component = fixture.componentInstance;
    expect(component.restoreTarget()).toBe(1);
    expect(component.restoreBody()).toBe('Aura saves a copy of version 1 as a new version 3. Nothing is lost: every version stays in this list.');
    expect(restore).not.toHaveBeenCalled();
    await component.confirmRestore();
    expect(restore).toHaveBeenCalledWith(1);
    expect(toast.show).toHaveBeenCalledWith({ message: "Restored version 1. It's now version 3.", tone: 'success' });
    expect(toast.show.mock.calls[0][0]).not.toHaveProperty('actionLabel');
    expect(component.restoreTarget()).toBeNull();
  });

  it("shows 'Version N wasn't restored' with Try again after a refused or unanswered restore", async () => {
    const { root, store, fixture, render } = await setup();
    const component = fixture.componentInstance;
    const restore = vi.spyOn(store, 'restore')
      .mockResolvedValueOnce({ status: 'failed' })
      .mockResolvedValueOnce({ status: 'unknown' })
      .mockResolvedValueOnce({ status: 'restored', revision: 3 });
    component.askRestore(1);
    await component.confirmRestore();
    await render();
    expect(component.restoreTarget()).toBeNull();
    const banner = () => text(root.querySelector('.problem'));
    expect(banner()).toContain("Version 1 wasn't restored");
    expect(banner()).toContain("Aura couldn't save it right now. Nothing changed.");
    button(root.querySelector('.problem') as HTMLElement, 'Try again')?.click();
    await flush();
    await render();
    expect(banner()).toContain("it won't restore twice");
    await component.retryRestore();
    await render();
    expect(root.querySelector('.problem')).toBeNull();
    expect(restore.mock.calls.map((call) => call[0])).toEqual([1, 1, 1]);
  });

  it('explains a version conflict without Try again', async () => {
    const { root, store, fixture, render } = await setup();
    vi.spyOn(store, 'restore').mockResolvedValue({ status: 'conflict' });
    const component = fixture.componentInstance;
    component.askRestore(1);
    await component.confirmRestore();
    await render();
    expect(component.restoreTarget()).toBeNull();
    expect(text(root.querySelector('.problem'))).toContain('This item changed since you opened it. Aura reloaded it; try again.');
    expect(button(root.querySelector('.problem') as HTMLElement, 'Try again')).toBeUndefined();
  });

  it('keeps the confirmation open while another save is still running', async () => {
    const { store, fixture } = await setup();
    vi.spyOn(store, 'restore').mockResolvedValue({ status: 'busy' });
    const component = fixture.componentInstance;
    component.askRestore(1);
    await component.confirmRestore();
    expect(component.restoreTarget()).toBe(1);
    expect(component.problem()).toBeNull();
  });

  it('puts Compare and the never-deletes note below the list', async () => {
    const { root } = await setup();
    const children = Array.from(root.querySelector('.versions')?.children ?? []).map((node) => node.tagName.toLowerCase() + (node.className ? '.' + String(node.className).split(' ')[0] : ''));
    expect(children.indexOf('ol.list')).toBeLessThan(children.findIndex((entry) => entry.startsWith('button')));
    expect(text(root)).toContain('Restoring never deletes anything: Aura adds the old content as a new version.');
  });

  it('never asks to restore the current version', async () => {
    const { fixture } = await setup();
    fixture.componentInstance.askRestore(2);
    expect(fixture.componentInstance.restoreTarget()).toBeNull();
  });
});
