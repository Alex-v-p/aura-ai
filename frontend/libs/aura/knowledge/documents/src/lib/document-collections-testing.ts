import type { DocumentCollection, DocumentCollectionList, DocumentPage, DocumentSummary } from '@aura/aura-api-client';
import {
  DOCUMENT_COLLECTION_API,
  DOCUMENT_COLLECTION_MEMBER_PAGE,
  DocumentCollectionApiError,
  collectionNameKey,
  collectionNameLength,
  sortCollections,
  type DocumentCollectionApi,
  type DocumentCollectionMemberQuery,
} from './document-collections-models';

/** Test data for collection specs (fictional content only). */
export function collectionFixture(partial: Partial<DocumentCollection> = {}): DocumentCollection {
  return {
    id: 'collection-1', name: 'Trip planning', documentCount: 0, readyDocumentCount: 0,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    ...partial,
  };
}

/** A minimal library row for the fake's member listings. */
export function collectionDocumentFixture(id: string, partial: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id, filename: `${id}.txt`, mediaType: 'text/plain', byteCount: 12, status: 'ready', failure: null, version: 1,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    ...partial,
  };
}

export type FakeCollectionMethod = 'list' | 'create' | 'rename' | 'delete' | 'addDocuments' | 'removeDocument' | 'listDocuments';

export interface FakeDocumentCollectionsSeed {
  readonly collections?: ReadonlyArray<DocumentCollection>;
  readonly documents?: ReadonlyArray<DocumentSummary>;
  /** collection id → member document ids */
  readonly members?: Readonly<Record<string, ReadonlyArray<string>>>;
}

const MAX_COLLECTIONS = 100;

/**
 * In-memory `DocumentCollectionApi` with the server rules (trimmed unique names ignoring case,
 * 100-collection limit, atomic adds, idempotent membership, counts skip "deleting" files, owner-less 404s).
 * Configure failures with `failNext`/`failAlways`, delays with `latencyMs`, and hold calls with `pause()`.
 */
export class FakeDocumentCollectionsApi implements DocumentCollectionApi {
  /** Every call in order, with its arguments. */
  readonly calls: Array<{ readonly method: FakeCollectionMethod; readonly args: ReadonlyArray<unknown> }> = [];
  /** Delay before every answer, in ms (0 answers on the next microtask). */
  latencyMs = 0;
  clearSessionCalls = 0;
  private collections = new Map<string, Omit<DocumentCollection, 'documentCount' | 'readyDocumentCount'>>();
  private documents = new Map<string, DocumentSummary>();
  private members = new Map<string, Set<string>>();
  private readonly failures = new Map<FakeCollectionMethod, Array<{ status: number | null; detail: string; always: boolean }>>();
  private gate: Promise<void> | null = null;
  private sequence = 0;
  private clock = Date.parse('2026-01-02T00:00:00Z');

  constructor(seed: FakeDocumentCollectionsSeed = {}) { this.seed(seed); }

  /** Replaces all data. Collection counts are derived from `documents` + `members`, not from the seed. */
  seed(seed: FakeDocumentCollectionsSeed): void {
    this.collections = new Map((seed.collections ?? []).map((item) => [item.id, { id: item.id, name: item.name, createdAt: item.createdAt, updatedAt: item.updatedAt }]));
    this.documents = new Map((seed.documents ?? []).map((document) => [document.id, document]));
    this.members = new Map([...this.collections.keys()].map((id) => [id, new Set(seed.members?.[id] ?? [])]));
  }

  /** Changes or adds a library file (e.g. set status "deleting" or "ready"). */
  setDocument(document: DocumentSummary): void { this.documents.set(document.id, document); }
  /** Removes a file from the library and from every collection, like a finished delete. */
  deleteDocument(id: string): void { this.documents.delete(id); this.members.forEach((set) => set.delete(id)); }
  /** Current server view of one collection (with counts), or undefined. */
  snapshot(id: string): DocumentCollection | undefined { const stored = this.collections.get(id); return stored ? this.withCounts(stored) : undefined; }
  memberIdsOf(id: string): ReadonlyArray<string> { return [...(this.members.get(id) ?? [])]; }

  /** The next call to `method` fails with this status (detail picks the 404/409 variant, e.g. "collection limit reached"). */
  failNext(method: FakeCollectionMethod, status: number | null, detail = ''): void { this.queueFailure(method, status, detail, false); }
  /** Every call to `method` fails until `clearFailures()`. */
  failAlways(method: FakeCollectionMethod, status: number | null, detail = ''): void { this.queueFailure(method, status, detail, true); }
  clearFailures(): void { this.failures.clear(); }

  /** Holds every call until the returned function runs (for loading/saving states). */
  pause(): () => void { let release!: () => void; this.gate = new Promise<void>((resolve) => { release = resolve; }); return () => { this.gate = null; release(); }; }

  clearSession(): void { this.clearSessionCalls += 1; }

  list(): Promise<DocumentCollectionList> {
    return this.answer('list', [], () => ({ items: sortCollections([...this.collections.values()].map((stored) => this.withCounts(stored))) }));
  }

  create(name: string): Promise<DocumentCollection> {
    return this.answer('create', [name], () => {
      const trimmed = this.checkName(name);
      if (this.collections.size >= MAX_COLLECTIONS) throw new DocumentCollectionApiError(409, 'collection limit reached');
      const now = this.now(); const id = `collection-new-${++this.sequence}`;
      const stored = { id, name: trimmed, createdAt: now, updatedAt: now };
      this.collections.set(id, stored); this.members.set(id, new Set());
      return this.withCounts(stored);
    });
  }

  rename(id: string, name: string): Promise<DocumentCollection> {
    return this.answer('rename', [id, name], () => {
      const stored = this.require(id); const trimmed = this.checkName(name, id);
      const next = { ...stored, name: trimmed, updatedAt: this.now() };
      this.collections.set(id, next);
      return this.withCounts(next);
    });
  }

  delete(id: string): Promise<void> {
    return this.answer('delete', [id], () => { this.require(id); this.collections.delete(id); this.members.delete(id); });
  }

  addDocuments(id: string, documentIds: ReadonlyArray<string>): Promise<DocumentCollection> {
    return this.answer('addDocuments', [id, [...documentIds]], () => {
      const stored = this.require(id);
      if (!documentIds.length || documentIds.length > 100 || new Set(documentIds).size !== documentIds.length) throw new DocumentCollectionApiError(422, 'invalid membership request');
      if (documentIds.some((documentId) => { const document = this.documents.get(documentId); return !document || document.status === 'deleting'; })) throw new DocumentCollectionApiError(404, 'document not found');
      const set = this.members.get(id) ?? new Set<string>(); documentIds.forEach((documentId) => set.add(documentId)); this.members.set(id, set);
      return this.touch(stored);
    });
  }

  removeDocument(id: string, documentId: string): Promise<DocumentCollection> {
    return this.answer('removeDocument', [id, documentId], () => { const stored = this.require(id); this.members.get(id)?.delete(documentId); return this.touch(stored); });
  }

  listDocuments(id: string, query: DocumentCollectionMemberQuery = {}): Promise<DocumentPage> {
    return this.answer('listDocuments', [id, { ...query }], () => {
      this.require(id);
      const limit = query.limit ?? DOCUMENT_COLLECTION_MEMBER_PAGE; const start = query.cursor ? Number(query.cursor) : 0;
      const rows = [...(this.members.get(id) ?? [])].map((documentId) => this.documents.get(documentId)).filter((document): document is DocumentSummary => Boolean(document)).filter((document) => !query.status || document.status === query.status);
      const items = rows.slice(start, start + limit); const next = start + limit;
      return { items, nextCursor: next < rows.length ? String(next) : null };
    });
  }

  private async answer<T>(method: FakeCollectionMethod, args: ReadonlyArray<unknown>, run: () => T): Promise<T> {
    this.calls.push({ method, args });
    if (this.gate) await this.gate;
    if (this.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.latencyMs)); else await Promise.resolve();
    const queue = this.failures.get(method);
    const failure = queue?.[0];
    if (failure) { if (!failure.always) queue.shift(); throw new DocumentCollectionApiError(failure.status, failure.detail); }
    return run();
  }

  private queueFailure(method: FakeCollectionMethod, status: number | null, detail: string, always: boolean): void {
    const queue = this.failures.get(method) ?? []; queue.push({ status, detail, always }); this.failures.set(method, queue);
  }

  private checkName(name: string, exceptId?: string): string {
    const trimmed = name.trim();
    if (!trimmed || collectionNameLength(trimmed) > 80) throw new DocumentCollectionApiError(422, 'invalid name');
    const key = collectionNameKey(trimmed);
    if ([...this.collections.values()].some((item) => item.id !== exceptId && collectionNameKey(item.name) === key)) throw new DocumentCollectionApiError(409, 'collection name already used');
    return trimmed;
  }

  private require(id: string): Omit<DocumentCollection, 'documentCount' | 'readyDocumentCount'> {
    const stored = this.collections.get(id);
    if (!stored) throw new DocumentCollectionApiError(404, 'collection not found');
    return stored;
  }

  private touch(stored: Omit<DocumentCollection, 'documentCount' | 'readyDocumentCount'>): DocumentCollection {
    const next = { ...stored, updatedAt: this.now() }; this.collections.set(stored.id, next); return this.withCounts(next);
  }

  private withCounts(stored: Omit<DocumentCollection, 'documentCount' | 'readyDocumentCount'>): DocumentCollection {
    const docs = [...(this.members.get(stored.id) ?? [])].map((id) => this.documents.get(id)).filter((document): document is DocumentSummary => Boolean(document));
    return { ...stored, documentCount: docs.filter((document) => document.status !== 'deleting').length, readyDocumentCount: docs.filter((document) => document.status === 'ready').length };
  }

  private now(): string { this.clock += 1000; return new Date(this.clock).toISOString(); }
}

/** Angular provider for component specs: `providers: [provideFakeDocumentCollections(fake)]`. */
export function provideFakeDocumentCollections(api: FakeDocumentCollectionsApi): { provide: typeof DOCUMENT_COLLECTION_API; useValue: DocumentCollectionApi } {
  return { provide: DOCUMENT_COLLECTION_API, useValue: api };
}
