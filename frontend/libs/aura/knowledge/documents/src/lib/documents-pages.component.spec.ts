import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { readFileSync } from 'node:fs';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router, type ParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import type { DocumentDetail, DocumentPage } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeDocumentCollectionsApi, provideFakeDocumentCollections } from './document-collections-testing';
import { DocumentsDetailComponent } from './documents-detail.component';
import { DocumentsListComponent } from './documents-list.component';
import type { DocumentApi } from './documents-models';
import { DocumentsPageComponent } from './documents-pages.component';
import { DocumentsStore } from './documents-store';
import { DocumentsStoreState } from './documents-store-state';
import { DocumentsUploadComponent } from './documents-upload.component';

const template = readFileSync('libs/aura/knowledge/documents/src/lib/documents-pages.component.html', 'utf8');
const styles = readFileSync('libs/aura/knowledge/documents/src/lib/documents-pages.component.css', 'utf8');

const detail = (id: string, status: DocumentDetail['status'] = 'ready'): DocumentDetail => ({ id, filename: `${id}.txt`, mediaType: 'text/plain', byteCount: 12, status, failure: null, version: 1, extractedTextLength: 0, chunkCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' });
const emptyPage = (): DocumentPage => ({ items: [], nextCursor: null });

function fakeApi(): DocumentApi {
  return {
    list: vi.fn().mockResolvedValue(emptyPage()), search: vi.fn().mockResolvedValue({ items: [], nextCursor: null }), get: vi.fn().mockResolvedValue(detail('doc-1')),
    preview: vi.fn().mockResolvedValue({ documentId: 'doc-1', text: 'preview', truncated: false, totalCharacters: 7 }), createUpload: vi.fn(), uploadContent: vi.fn(), download: vi.fn(),
    retry: vi.fn(), delete: vi.fn(), startLogin: vi.fn(),
  } as unknown as DocumentApi;
}

/** The child parts are built separately; the shell spec renders them empty so it only depends on their public interface. */
const emptyPart = { template: '', templateUrl: undefined, styleUrl: undefined, styleUrls: undefined, styles: [], imports: [] };

function setup(options: { id?: string | null; query?: Record<string, string>; store?: (store: DocumentsStoreState) => void } = {}) {
  const params = new BehaviorSubject<ParamMap>(convertToParamMap(options.id ? { id: options.id } : {}));
  const queryParamMap = convertToParamMap(options.query ?? {});
  const store = new DocumentsStoreState(fakeApi());
  vi.spyOn(store, 'load').mockResolvedValue(undefined);
  vi.spyOn(store, 'loadDetail').mockResolvedValue(undefined);
  vi.spyOn(store, 'signIn');
  options.store?.(store);
  const toast = { show: vi.fn().mockReturnValue({ id: 1, dismissed: Promise.resolve('timeout') }) };
  TestBed.configureTestingModule({
    imports: [DocumentsPageComponent],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params.asObservable(), queryParamMap: new BehaviorSubject<ParamMap>(queryParamMap).asObservable(), snapshot: { queryParamMap } } },
      provideFakeDocumentCollections(new FakeDocumentCollectionsApi()),
      { provide: DocumentsStore, useValue: store },
      { provide: AuraToastService, useValue: toast },
    ],
  });
  TestBed.overrideComponent(DocumentsPageComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styles: [styles] } });
  TestBed.overrideComponent(DocumentsUploadComponent, { set: emptyPart });
  TestBed.overrideComponent(DocumentsListComponent, { set: emptyPart });
  TestBed.overrideComponent(DocumentsDetailComponent, { set: emptyPart });
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(DocumentsPageComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const buttons = (): HTMLButtonElement[] => Array.from(el.querySelectorAll('button'));
  const button = (label: string): HTMLButtonElement | undefined => buttons().find((b) => b.textContent?.trim().includes(label));
  return { fixture, el, store, toast, navigate, params, button };
}

beforeAll(() => resolveComponentResources(async (url) => readFileSync(`libs/aura/knowledge/documents/src/lib/${url.replace(/^\.\//, '')}`, 'utf8')));

describe('DocumentsPageComponent (Library › Files shell)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  it('renders the Library heading and the three Library tabs as links', () => {
    const { el, store } = setup();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Library');
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('nav a')).map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
    expect(links).toEqual([
      ['Files', '/documents'],
      ['Research', '/research'],
      ['Made by Aura', '/artifacts'],
    ]);
    expect(store.load).toHaveBeenCalled();
    expect(el.querySelector('aura-documents-upload')).not.toBeNull();
    expect(el.querySelector('aura-documents-list')).not.toBeNull();
  });

  it('opens the file picker from Upload files', () => {
    const openPicker = vi.spyOn(DocumentsUploadComponent.prototype, 'openPicker').mockImplementation(() => undefined);
    const { button } = setup();
    const upload = button('Upload files');
    expect(upload).toBeDefined();
    upload!.click();
    expect(openPicker).toHaveBeenCalledTimes(1);
  });

  it('shows the session-ended gate with Sign in again and hides Upload files', () => {
    const { el, store, button, fixture } = setup();
    store.authRequired.set(true);
    fixture.detectChanges();
    expect(el.textContent).toContain('Your session ended');
    expect(el.textContent).toContain('Sign in again to see your files. Nothing was changed.');
    expect(button('Upload files')).toBeUndefined();
    expect(el.querySelector('aura-documents-list')).toBeNull();
    expect(el.querySelector('aura-documents-detail')).toBeNull();
    button('Sign in again')!.click();
    expect(store.signIn).toHaveBeenCalledTimes(1);
  });

  it('shows the no-access state without Upload files when the library is denied', () => {
    const { el, store, button, fixture } = setup();
    store.permissionDenied.set(true);
    fixture.detectChanges();
    expect(el.textContent).toContain("You don't have access to these files");
    expect(button('Upload files')).toBeUndefined();
    expect(el.querySelector('aura-documents-upload')).toBeNull();
    expect(el.querySelector('aura-documents-list')).toBeNull();
  });

  it('loads the routed file and toasts "File deleted." then returns to Files when the open file is deleted', async () => {
    const { store, toast, navigate, fixture } = setup({ id: 'doc-1' });
    expect(store.loadDetail).toHaveBeenCalledWith('doc-1');
    store.lastDeleted.set({ id: 'doc-1', filename: 'doc-1.txt', seq: 1 });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(toast.show).toHaveBeenCalledWith({ message: 'File deleted.' });
    expect(navigate).toHaveBeenCalledWith(['/documents'], { queryParamsHandling: 'preserve' });
  });

  it('consumes "File deleted." once, so a rebuilt page (drawer open/close) does not toast it again', async () => {
    const { store, toast, fixture } = setup({ id: 'doc-1' });
    store.lastDeleted.set({ id: 'doc-1', filename: 'doc-1.txt', seq: 1 });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(store.lastDeleted()).toBeNull();
    const rebuilt = TestBed.createComponent(DocumentsPageComponent);
    rebuilt.detectChanges();
    await rebuilt.whenStable();
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('enters through ensureLoaded so a rebuilt page keeps the loaded rows', () => {
    const ensureLoaded = vi.spyOn(DocumentsStoreState.prototype, 'ensureLoaded');
    setup();
    expect(ensureLoaded).toHaveBeenCalledTimes(1);
  });

  it('sets the collection from ?collection= before the first load, so a deep link loads only the filtered list', () => {
    const ensureLoaded = vi.spyOn(DocumentsStoreState.prototype, 'ensureLoaded');
    const { store } = setup({ query: { collection: 'c-trip' } });
    expect(ensureLoaded).not.toHaveBeenCalled();
    expect(store.collectionFilter()).toBe('c-trip');
    expect(store.load).toHaveBeenCalledTimes(1);
  });

  it('loads again after an outside session reset, but not after its own 401', async () => {
    const { store, fixture } = setup();
    const ensureLoaded = vi.spyOn(store, 'ensureLoaded');
    store.resetSessionState();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(ensureLoaded).toHaveBeenCalledTimes(1);
    store.resetSessionState();
    store.authRequired.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(ensureLoaded).toHaveBeenCalledTimes(1);
  });

  const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  it('moves focus back to the closed file table row link, not another link to the same file', async () => {
    const { fixture, el, params } = setup({ id: 'doc-1' });
    const queueOpen = document.createElement('a');
    queueOpen.setAttribute('href', '/documents/doc-1');
    queueOpen.textContent = 'Open';
    const row = document.createElement('a');
    row.setAttribute('href', '/documents/doc-1');
    row.setAttribute('data-file-row-link', '');
    row.dataset['documentId'] = 'doc-1';
    row.textContent = 'doc-1.txt';
    el.append(queueOpen, row);
    fixture.componentInstance.closeDetail();
    params.next(convertToParamMap({}));
    fixture.detectChanges();
    await settle();
    expect(document.activeElement).toBe(row);
  });

  it('returns focus on browser Back too (id → none without closeDetail)', async () => {
    const { fixture, el, params } = setup({ id: 'doc-1' });
    const row = document.createElement('a');
    row.setAttribute('href', '/documents/doc-1');
    row.setAttribute('data-file-row-link', '');
    row.dataset['documentId'] = 'doc-1';
    el.append(row);
    params.next(convertToParamMap({}));
    fixture.detectChanges();
    await settle();
    expect(document.activeElement).toBe(row);
  });

  it('falls back to the files section when the closed row is gone', async () => {
    const { fixture, el, params } = setup({ id: 'gone' });
    params.next(convertToParamMap({}));
    fixture.detectChanges();
    await settle(500);
    expect(document.activeElement).toBe(el.querySelector('.files-section'));
  });

  it('forgets the loaded rows when leaving Files, but keeps them for a drawer open/close', () => {
    const first = setup();
    const forget = vi.spyOn(first.store, 'forgetLoaded');
    const router = TestBed.inject(Router);
    const toDocuments = router.parseUrl('/documents/doc-1');
    const current = vi.spyOn(router, 'currentNavigation').mockReturnValue({ finalUrl: toDocuments, extractedUrl: toDocuments } as never);
    first.fixture.destroy();
    expect(forget).not.toHaveBeenCalled();
    current.mockReturnValue({ finalUrl: router.parseUrl('/today'), extractedUrl: router.parseUrl('/today') } as never);
    const second = TestBed.createComponent(DocumentsPageComponent);
    second.detectChanges();
    second.destroy();
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it('toasts but stays put when a different file was deleted', async () => {
    const { store, toast, navigate, fixture } = setup({ id: 'doc-2' });
    store.lastDeleted.set({ id: 'doc-1', filename: 'doc-1.txt', seq: 1 });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(toast.show).toHaveBeenCalledWith({ message: 'File deleted.' });
    expect(navigate).not.toHaveBeenCalled();
  });
});
