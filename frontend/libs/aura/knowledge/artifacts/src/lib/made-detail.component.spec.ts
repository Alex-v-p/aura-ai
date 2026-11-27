import { type ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { AuraPreferencesService, AuraToastService } from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactRevision } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ARTIFACTS_API, type ArtifactsApi } from './artifacts-models';
import { ArtifactsStore } from './artifacts-store';
import { MadeDetailComponent } from './made-detail.component';

const NOW = new Date().toISOString();
const SHA = '9f2c4a71e0b83d5c' + '0'.repeat(48);

function revision(n: number, overrides: Partial<GeneratedArtifactRevision> = {}): GeneratedArtifactRevision {
  return { revision: n, mediaType: 'text/markdown; charset=utf-8', sha256: SHA, byteCount: 14 * 1024, creatorComponent: 'research', previousRevision: n > 1 ? n - 1 : null, createdAt: NOW, ...overrides };
}

function detail(overrides: Partial<ActiveGeneratedArtifactDetail> = {}): ActiveGeneratedArtifactDetail {
  return {
    id: 'art-1', kind: 'research_report', title: 'Heat pumps vs gas boilers for a 1970s house', mediaType: 'text/markdown; charset=utf-8',
    contentState: 'active', currentRevision: 2, version: 3,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: NOW, updatedAt: NOW,
    lineage: { taskId: 'task_7Hq2abcdefLm9', runId: 'run_c41e123456702a', conversationId: null, workspaceId: null },
    revision: revision(2), ...overrides,
  };
}

const fakeApi = (): ArtifactsApi => ({
  clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), get: vi.fn(), revisions: vi.fn(async () => []),
  preview: vi.fn(), download: vi.fn(), delete: vi.fn(), retryCleanup: vi.fn(), reconcileCleanup: vi.fn(), restore: vi.fn(),
});

interface Harness { fixture: ComponentFixture<MadeDetailComponent>; store: ArtifactsStore; toast: { show: ReturnType<typeof vi.fn> }; root: HTMLElement; render: () => void }

function setup(item: ActiveGeneratedArtifactDetail = detail(), prepare?: (store: ArtifactsStore) => void): Harness {
  const toast = { show: vi.fn() };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ARTIFACTS_API, useValue: fakeApi() }, { provide: AuraToastService, useValue: toast }],
  });
  const store = TestBed.inject(ArtifactsStore);
  store.selected.set(item);
  store.revisions.set([revision(2), revision(1, { byteCount: 12 * 1024 })]);
  prepare?.(store);
  const fixture = TestBed.createComponent(MadeDetailComponent);
  fixture.componentRef.setInput('detail', item);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, store, toast, root, render: () => fixture.detectChanges() };
}

const text = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (root: HTMLElement, label: string): HTMLButtonElement | undefined =>
  Array.from(root.querySelectorAll('button')).find((entry) => text(entry) === label);
const preview = (id: string, value: string, extra: { truncated?: boolean; mediaType?: 'text/markdown; charset=utf-8' | 'application/json' | 'text/plain; charset=utf-8' } = {}) =>
  ({ artifactId: id, revision: 2, mediaType: extra.mediaType ?? 'text/markdown; charset=utf-8', text: value, truncated: extra.truncated ?? false } as const);

describe('MadeDetailComponent', () => {
  beforeAll(() => {
    getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  });
  afterEach(() => TestBed.resetTestingModule());

  it('starts with the kind and where it came from, without repeating the title', () => {
    const { root } = setup(detail(), (store) => store.preview.set(preview('art-1', '# Short answer\n\nA hybrid heat pump.')));
    expect(text(root.querySelector('.kind'))).toBe('Report');
    expect(text(root.querySelector('.made-from'))).toMatch(/^Made from research · updated today \d\d:\d\d$/);
    expect(root.querySelector('.made-from a')?.getAttribute('href')).toBe('/research/task_7Hq2abcdefLm9');
    const body = root.querySelector('.detail') as HTMLElement;
    expect(body.querySelector('h2')).toBeNull();
    expect(body.textContent).not.toContain('Heat pumps vs gas boilers for a 1970s house');
  });

  it('says "Made from a chat" with a chat link, and nothing when the origin is unknown', () => {
    const chat = setup(detail({ kind: 'generated_text', lineage: { taskId: null, runId: null, conversationId: 'conv-9', workspaceId: null } }));
    expect(text(chat.root.querySelector('.made-from'))).toMatch(/^Made from a chat · updated/);
    expect(chat.root.querySelector('.made-from a')?.getAttribute('href')).toBe('/conversation/conv-9');
    TestBed.resetTestingModule();
    const unknown = setup(detail({ kind: 'generated_data', lineage: { taskId: null, runId: null, conversationId: null, workspaceId: null } }));
    expect(text(unknown.root.querySelector('.made-from'))).toMatch(/^updated /);
  });

  it('shows a short preview as Complete and a long one as the start with Open full', () => {
    const short = setup(detail(), (store) => store.preview.set(preview('art-1', 'A short note.')));
    expect(text(short.root.querySelector('.preview-state'))).toBe('Complete');
    expect(button(short.root, 'Open full')).toBeUndefined();
    TestBed.resetTestingModule();

    const long = setup(detail(), (store) => store.preview.set(preview('art-1', 'x'.repeat(800))));
    expect(text(long.root.querySelector('.preview-state'))).toBe('Showing the start · Open full');
    expect(long.root.querySelector('.preview.clamped')).not.toBeNull();
    const spy = vi.spyOn(long.store, 'openReader').mockResolvedValue(undefined);
    button(long.root, 'Open full')?.click();
    expect(spy).toHaveBeenCalledWith();
    TestBed.resetTestingModule();

    const cut = setup(detail(), (store) => store.preview.set(preview('art-1', 'short', { truncated: true })));
    expect(text(cut.root.querySelector('.preview-state'))).toContain('Showing the start');
  });

  it('renders sanitized markdown and keeps JSON as plain text', () => {
    const md = setup(detail(), (store) => store.preview.set(preview('art-1', '## Costs\n\n<script>alert(1)</script><img src="x" onerror="alert(2)">\n\n- Hybrid')));
    const body = md.root.querySelector('.preview.md') as HTMLElement;
    expect(body.querySelector('h2')?.textContent).toBe('Costs');
    expect(body.querySelector('li')?.textContent).toBe('Hybrid');
    expect(body.querySelector('script')).toBeNull();
    expect(body.querySelector('img')).toBeNull();
    expect(body.innerHTML).not.toContain('onerror');
    TestBed.resetTestingModule();

    const json = setup(detail({ kind: 'generated_data', mediaType: 'application/json' }), (store) => store.preview.set(preview('art-1', '{"a":"<b>1</b>"}', { mediaType: 'application/json' })));
    const pre = json.root.querySelector('pre.preview') as HTMLElement;
    expect(pre.textContent).toBe('{"a":"<b>1</b>"}');
    expect(pre.querySelector('b')).toBeNull();
  });

  it('shows loading, error with Try again, and the no-preview message', () => {
    const loading = setup(detail(), (store) => store.previewLoading.set(true));
    expect(loading.root.querySelector('.preview[aria-busy="true"]')).not.toBeNull();
    loading.store.previewError.set(true);
    loading.render();
    expect(text(loading.root.querySelector('.error-title'))).toBe("The preview couldn't be loaded.");
    expect(loading.root.textContent).toContain('The item itself is fine; you can still download it.');
    const retry = vi.spyOn(loading.store, 'retryPreview').mockResolvedValue(undefined);
    button(loading.root, 'Try again')?.click();
    expect(retry).toHaveBeenCalled();
    TestBed.resetTestingModule();

    const none = setup(detail({ capabilities: { canPreview: false, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false } }));
    expect(none.root.textContent).toContain("There's no preview for this item. Download it to open it.");
  });

  it('downloads with a toast and shows the file kind and size', async () => {
    const { root, store, toast, render } = setup();
    expect(text(root.querySelector('.file-line'))).toBe('Downloads as a Markdown file (14 KB).');
    const download = vi.spyOn(store, 'download').mockResolvedValue({ ok: true, filename: 'Heat pumps vs gas boilers for a 1970s house.md' });
    button(root, 'Download')?.click();
    expect(download).toHaveBeenCalledWith(undefined);
    await vi.waitFor(() => expect(toast.show).toHaveBeenCalledWith({ message: 'Saved "Heat pumps vs gas boilers for a 1970s house.md" to your downloads.', tone: 'success' }));
    store.downloading.set(true);
    render();
    expect(button(root, 'Downloading…')?.disabled).toBe(true);
  });

  it('shows both download error banners with Try again', () => {
    const { root, store, render } = setup();
    const download = vi.spyOn(store, 'download').mockResolvedValue({ ok: false, filename: null });
    store.downloadError.set('unavailable');
    render();
    expect(text(root.querySelector('.download-error'))).toContain('Download unavailable');
    expect(text(root.querySelector('.download-error'))).toContain("Aura couldn't get the file right now. Try again.");
    store.downloadError.set('mismatch');
    render();
    const banner = text(root.querySelector('.download-error'));
    expect(banner).toContain("The download didn't match what Aura saved");
    expect(banner).toContain("Aura stopped it so you don't get a broken file. Try again; if it keeps happening, check Advanced › Integrity check.");
    (root.querySelector('.download-error button') as HTMLButtonElement).click();
    expect(download).toHaveBeenCalled();
  });

  it('hides Download and Delete without the capabilities', () => {
    const { root } = setup(detail({ capabilities: { canPreview: true, canDownload: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false } }));
    expect(button(root, 'Download')).toBeUndefined();
    expect(button(root, 'Delete')).toBeUndefined();
    expect(root.querySelector('.file-line')).toBeNull();
    expect(root.textContent).toContain('You can read this item, but not download or delete it.');
  });

  it('emits deleteRequested from Delete', () => {
    const { root, fixture } = setup();
    const emitted = vi.fn();
    fixture.componentInstance.deleteRequested.subscribe(emitted);
    button(root, 'Delete')?.click();
    expect(emitted).toHaveBeenCalledOnce();
  });

  it('has Details and Versions tabs; Versions shows the version list instead of the preview', () => {
    const item = detail({ currentRevision: 5, revision: revision(5) });
    const { root, render } = setup(item, (s) => s.revisions.set([1, 2, 3, 4, 5].map((n) => revision(n))));
    const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
    expect(text(tabs[0])).toBe('Details');
    expect(text(tabs[1])).toMatch(/^Versions ?5/);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('#made-detail-details')?.getAttribute('aria-labelledby')).toBe('made-detail-tab-details');
    expect(root.querySelector('aura-made-versions')).toBeNull();
    expect(text(root.querySelector('.advanced summary'))).toBe('Advanced Checks, origin, cleanup');

    (tabs[1] as HTMLButtonElement).click();
    render();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.id).toBe('made-detail-tab-versions');
    expect(root.querySelector('#made-detail-versions aura-made-versions')).not.toBeNull();
    expect(root.querySelector('.preview-section')).toBeNull();
    expect(root.querySelectorAll('#made-detail-versions li')).toHaveLength(5);
  });

  it('goes back to Details when another item opens', () => {
    const { root, fixture, render } = setup();
    (root.querySelectorAll('[role="tab"]')[1] as HTMLButtonElement).click();
    render();
    expect(root.querySelector('aura-made-versions')).not.toBeNull();
    fixture.componentRef.setInput('detail', detail({ id: 'art-2' }));
    render();
    expect(root.querySelector('aura-made-versions')).toBeNull();
    expect(root.querySelector('.preview-section')).not.toBeNull();
  });

  it('shows the integrity check states', () => {
    const { root, store, render } = setup(detail(), (prepared) => prepared.integrityCheckAvailable.set(true));
    const section = () => text(root.querySelector('[aria-labelledby="made-integrity-heading"]'));
    expect(section()).toContain('SHA-256 9f2c4a71e0b83d5c…');
    expect(section()).toContain('each time you download it');
    store.integrity.set({ status: 'match', revision: 2 });
    render();
    expect(section()).toContain('Matches');
    expect(section()).toContain('The file is exactly what Aura saved.');
    store.integrity.set({ status: 'mismatch', revision: 2, expected: SHA, actual: '41aa07c9d2' + 'f'.repeat(54) });
    render();
    expect(section()).toContain("Doesn't match");
    expect(section()).toContain('The file differs from what Aura saved.');
    expect(section()).toContain("Don't rely on this copy. Ask Aura to make it again from the research.");
    expect(section()).toContain('Expected SHA-256 9f2c4a71e0b8… · got 41aa07c9d2…');
    store.integrity.set({ status: 'not-checked', revision: 2 });
    render();
    expect(section()).toContain('Not checked');
    expect(section()).toContain("This connection doesn't allow the check");
    expect(section()).not.toContain('Matches');
  });

  it("doesn't claim a check this connection can't run", () => {
    const { root, store, render } = setup();
    store.integrityCheckAvailable.set(false);
    render();
    const section = text(root.querySelector('[aria-labelledby="made-integrity-heading"]'));
    expect(section).toContain("Not checked: this connection doesn't allow it.");
    expect(section).not.toContain('each time you download it');
  });

  it('shows where it came from, with Task and Run ids only with technical details on', () => {
    const { root, render } = setup();
    const preferences = TestBed.inject(AuraPreferencesService);
    preferences.showTechnicalDetails.set(false);
    render();
    const origin = root.querySelector('[aria-labelledby="made-origin-heading"]') as HTMLElement;
    expect(origin.querySelector('a')?.getAttribute('href')).toBe('/research/task_7Hq2abcdefLm9');
    expect(text(origin.querySelector('a'))).toBe('Open the research');
    expect(text(origin)).not.toContain('task_7Hq…fLm9');
    expect(text(origin)).not.toContain('run_c41e…702a');
    preferences.showTechnicalDetails.set(true);
    render();
    expect(text(origin)).toContain('task_7Hq…fLm9');
    expect(text(origin)).toContain('run_c41e…702a');
    preferences.showTechnicalDetails.set(false);
  });

  it('disables cleanup buttons when there is nothing to clean up and wires them otherwise', () => {
    const idle = setup();
    expect(button(idle.root, 'Retry cleanup')?.disabled).toBe(true);
    expect(button(idle.root, 'Check cleanup status')?.disabled).toBe(true);
    expect(idle.root.textContent).toContain('Nothing to clean up right now.');
    TestBed.resetTestingModule();

    const ready = setup(detail({ capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: true, canReconcileCleanup: true } }));
    expect(ready.root.textContent).not.toContain('Nothing to clean up right now.');
    const retry = vi.spyOn(ready.store, 'retryCleanup').mockResolvedValue('ok');
    const reconcile = vi.spyOn(ready.store, 'reconcileCleanup').mockResolvedValue('ok');
    button(ready.root, 'Retry cleanup')?.click();
    button(ready.root, 'Check cleanup status')?.click();
    expect(retry).toHaveBeenCalled();
    expect(reconcile).toHaveBeenCalled();
    ready.store.cleanupRunning.set('retry');
    ready.render();
    expect(text(ready.root.querySelector('[aria-labelledby="made-cleanup-heading"] [role="status"]'))).toBe('Retrying cleanup…');
    ready.store.cleanupRunning.set(null);
    ready.store.cleanupError.set(true);
    ready.render();
    expect(ready.root.textContent).toContain("Cleanup didn't finish");
  });
});
