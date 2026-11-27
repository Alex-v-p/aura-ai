import { Injectable, computed, inject, signal, type Signal } from '@angular/core';
import { AuraDocumentCollectionsApi } from './document-collections-api';
import {
  COLLECTION_LOAD_FAILED,
  COLLECTION_SESSION_EXPIRED,
  COLLECTION_FORBIDDEN,
  DOCUMENT_COLLECTION_API,
  DOCUMENT_COLLECTION_MEMBER_MAX_PAGES,
  DOCUMENT_COLLECTION_MEMBER_PAGE,
  collectionErrorMessage,
  collectionFailureReason,
  sortCollections,
  validateCollectionName,
  type DocumentCollection,
  type DocumentCollectionApi,
} from './document-collections-models';

/** Undecorated state core for fast unit tests; `DocumentCollectionsStore` supplies Angular DI. */
export class DocumentCollectionsStoreState {
  private readonly api: DocumentCollectionApi;
  /** Bumped by every load and every successful mutation, so an older list response never wins. */
  private listGeneration = 0;
  /** Bumped by reset(): results that started before a sign-out are dropped. */
  private sessionGeneration = 0;
  private readonly pending = signal(0);
  private readonly items = signal<ReadonlyArray<DocumentCollection>>([]);
  private readonly loadingState = signal(false);
  private readonly loadedState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private readonly dialogErrorState = signal<string | null>(null);
  private sessionResetHandler: ((status?: 401 | 403) => void) | null = null;

  /** Collections ordered like the API: name ignoring case, then id. */
  readonly collections: Signal<ReadonlyArray<DocumentCollection>> = this.items.asReadonly();
  /** A list load is in flight. */
  readonly loading: Signal<boolean> = this.loadingState.asReadonly();
  /** At least one list load succeeded. */
  readonly loaded: Signal<boolean> = this.loadedState.asReadonly();
  /** The last list load failed (friendly text). */
  readonly error: Signal<string | null> = this.errorState.asReadonly();
  /** A create/rename/delete/add/remove call is in flight. */
  readonly saving: Signal<boolean> = computed(() => this.pending() > 0);
  /** Friendly text for the last failed change; cleared when the next change starts. */
  readonly dialogError: Signal<string | null> = this.dialogErrorState.asReadonly();

  constructor(api: DocumentCollectionApi) { this.api = api; }

  async load(): Promise<void> {
    const generation = ++this.listGeneration; const session = this.sessionGeneration;
    this.loadingState.set(true); this.errorState.set(null);
    try {
      const list = await this.api.list();
      if (!this.isCurrentList(generation, session)) return;
      this.items.set(sortCollections(list.items)); this.loadedState.set(true);
    } catch (error: unknown) {
      if (!this.isCurrentList(generation, session)) return;
      const reason = collectionFailureReason(error);
      if (reason === 'session' || reason === 'forbidden') this.dropSession(reason);
      this.errorState.set(reason === 'session' ? COLLECTION_SESSION_EXPIRED : reason === 'forbidden' ? COLLECTION_FORBIDDEN : COLLECTION_LOAD_FAILED);
    } finally {
      if (this.isCurrentList(generation, session)) this.loadingState.set(false);
    }
  }

  byId(id: string): DocumentCollection | undefined { return this.items().find((collection) => collection.id === id); }

  async create(name: string): Promise<DocumentCollection | null> {
    const invalid = validateCollectionName(name, this.items());
    if (invalid) { this.dialogErrorState.set(invalid); return null; }
    const created = await this.mutate(() => this.api.create(name.trim()));
    if (created) this.upsert(created);
    return created;
  }

  async rename(id: string, name: string): Promise<boolean> {
    const invalid = validateCollectionName(name, this.items(), id);
    if (invalid) { this.dialogErrorState.set(invalid); return false; }
    const renamed = await this.mutate(() => this.api.rename(id, name.trim()), id);
    if (renamed) this.upsert(renamed);
    return renamed !== null;
  }

  /** Deletes the collection only; its files stay in the library. A collection already gone counts as deleted. */
  async remove(id: string): Promise<boolean> {
    const done = await this.mutate(async () => { await this.api.delete(id); return true; }, id, true);
    if (done) this.drop(id);
    return done !== null;
  }

  async addDocuments(id: string, documentIds: ReadonlyArray<string>): Promise<boolean> {
    const ids = [...new Set(documentIds)];
    if (!ids.length) return true;
    const updated = await this.mutate(() => this.api.addDocuments(id, ids), id);
    if (updated) this.upsert(updated);
    return updated !== null;
  }

  async removeDocument(id: string, documentId: string): Promise<boolean> {
    const updated = await this.mutate(() => this.api.removeDocument(id, documentId), id);
    if (updated) this.upsert(updated);
    return updated !== null;
  }

  /** Every member file id (pages through `listDocuments?collectionId`). Empty, with `dialogError` set, when it fails. */
  async memberIds(id: string): Promise<ReadonlyArray<string>> {
    const session = this.sessionGeneration; const ids: string[] = []; const seen = new Set<string>(); let cursor: string | undefined;
    try {
      for (let pageNumber = 0; pageNumber < DOCUMENT_COLLECTION_MEMBER_MAX_PAGES; pageNumber += 1) {
        const page = await this.api.listDocuments(id, { limit: DOCUMENT_COLLECTION_MEMBER_PAGE, ...(cursor ? { cursor } : {}) });
        if (session !== this.sessionGeneration) return [];
        ids.push(...page.items.map((item) => item.id)); cursor = page.nextCursor ?? undefined;
        // Stop at the last page, or if the server ever hands back a cursor it already gave.
        if (!cursor || seen.has(cursor)) break;
        seen.add(cursor);
      }
      return [...new Set(ids)];
    } catch (error: unknown) { if (session === this.sessionGeneration) this.readFailed(error, id); return []; }
  }

  /** Up to `limit` ready member file ids (`listDocuments?collectionId&status=ready&limit`). */
  async readyDocumentIds(id: string, limit: number): Promise<ReadonlyArray<string>> {
    const session = this.sessionGeneration; const size = Math.max(1, Math.min(DOCUMENT_COLLECTION_MEMBER_PAGE, Math.floor(limit)));
    try {
      const page = await this.api.listDocuments(id, { status: 'ready', limit: size });
      if (session !== this.sessionGeneration) return [];
      return page.items.filter((item) => item.status === 'ready').slice(0, size).map((item) => item.id);
    } catch (error: unknown) { if (session === this.sessionGeneration) this.readFailed(error, id); return []; }
  }

  clearDialogError(): void { this.dialogErrorState.set(null); }

  /** The shell's AURA_MANAGEMENT_SESSION hook, called after this store resets itself on 401/403. */
  registerSessionResetHandler(handler: ((status?: 401 | 403) => void) | null): void { this.sessionResetHandler = handler; }

  /** Sign-out or session change (AURA_MANAGEMENT_SESSION): forget every collection and drop in-flight results. */
  resetSessionState(): void {
    ++this.sessionGeneration; ++this.listGeneration; this.pending.set(0);
    this.api.clearSession?.();
    this.items.set([]); this.loadingState.set(false); this.loadedState.set(false); this.errorState.set(null); this.dialogErrorState.set(null);
  }

  /**
   * Runs one change. Returns its result, or null after a failure (dialogError set).
   * A 404 for the collection removes it from the list; `goneIsSuccess` treats that as done (delete).
   */
  private async mutate<T>(action: () => Promise<T>, collectionId?: string, goneIsSuccess = false): Promise<T | null> {
    const session = this.sessionGeneration;
    this.dialogErrorState.set(null); this.pending.update((count) => count + 1);
    try {
      const result = await action();
      if (session !== this.sessionGeneration) return null;
      this.afterMutation();
      return result;
    } catch (error: unknown) {
      if (session !== this.sessionGeneration) return null;
      const reason = collectionFailureReason(error);
      if (reason === 'collection_not_found' && collectionId) {
        this.drop(collectionId); this.afterMutation();
        if (goneIsSuccess) return true as T;
      }
      if (reason === 'session' || reason === 'forbidden') this.dropSession(reason);
      this.dialogErrorState.set(collectionErrorMessage(reason));
      return null;
    } finally {
      if (session === this.sessionGeneration) this.pending.update((count) => Math.max(0, count - 1));
    }
  }

  /** A list load that started before this change would overwrite it: drop that response and load again. */
  private afterMutation(): void {
    if (!this.loadingState()) return;
    void this.load();
  }

  private readFailed(error: unknown, collectionId: string): void {
    const reason = collectionFailureReason(error);
    if (reason === 'collection_not_found') this.drop(collectionId);
    if (reason === 'session' || reason === 'forbidden') this.dropSession(reason);
    this.dialogErrorState.set(collectionErrorMessage(reason));
  }

  /** 401/403: the cached CSRF token belongs to the old session. */
  /** 401/403, like DocumentsStore: forget private state (and the stale CSRF token), then tell the shell to reset every store. */
  private dropSession(reason: 'session' | 'forbidden'): void { this.resetSessionState(); this.sessionResetHandler?.(reason === 'session' ? 401 : 403); }
  private upsert(collection: DocumentCollection): void { this.items.update((items) => sortCollections([...items.filter((item) => item.id !== collection.id), collection])); }
  private drop(id: string): void { this.items.update((items) => items.filter((item) => item.id !== id)); }
  private isCurrentList(generation: number, session: number): boolean { return generation === this.listGeneration && session === this.sessionGeneration; }
}

@Injectable({ providedIn: 'root' })
export class DocumentCollectionsStore extends DocumentCollectionsStoreState {
  constructor() { super(inject(DOCUMENT_COLLECTION_API, { optional: true }) ?? inject(AuraDocumentCollectionsApi)); }
}
