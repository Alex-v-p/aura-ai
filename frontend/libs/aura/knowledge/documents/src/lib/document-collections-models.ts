import { InjectionToken } from '@angular/core';
import type { DocumentCollection, DocumentCollectionList, DocumentPage, DocumentStatus } from '@aura/aura-api-client';
import { ApiError } from '@aura/aura-http';

/** Longest collection name the API accepts (after trimming). */
export const DOCUMENT_COLLECTION_NAME_MAX = 80;
/** Most files one chat message can attach ("Ask about this collection"). */
export const ASK_ABOUT_MAX_FILES = 8;
/** Page size used when reading a collection's member files. */
export const DOCUMENT_COLLECTION_MEMBER_PAGE = 100;
/** Safety cap for paging a collection's members (100 x 50 = 5,000 files). */
export const DOCUMENT_COLLECTION_MEMBER_MAX_PAGES = 50;

/** Options for listing the files in one collection (`GET /documents?collectionId=`). */
export interface DocumentCollectionMemberQuery {
  readonly cursor?: string;
  readonly status?: DocumentStatus;
  readonly limit?: number;
}

/** Transport seam for collections; `AuraDocumentCollectionsApi` in the app, `FakeDocumentCollectionsApi` in specs. */
export interface DocumentCollectionApi {
  clearSession?(): void;
  list(): Promise<DocumentCollectionList>;
  create(name: string): Promise<DocumentCollection>;
  rename(id: string, name: string): Promise<DocumentCollection>;
  delete(id: string): Promise<void>;
  addDocuments(id: string, documentIds: ReadonlyArray<string>): Promise<DocumentCollection>;
  removeDocument(id: string, documentId: string): Promise<DocumentCollection>;
  listDocuments(id: string, query?: DocumentCollectionMemberQuery): Promise<DocumentPage>;
}

export const DOCUMENT_COLLECTION_API = new InjectionToken<DocumentCollectionApi>('AURA_DOCUMENT_COLLECTION_API');

export const COLLECTION_NAME_REQUIRED = 'Give the collection a name.';
export const COLLECTION_NAME_TOO_LONG = 'Use 80 characters or fewer.';
export const COLLECTION_NAME_TAKEN = 'You already have a collection with this name.';
export const COLLECTION_LIMIT_REACHED = 'You can have up to 100 collections. Delete one to make room.';
export const COLLECTION_GONE = 'This collection no longer exists.';
export const COLLECTION_FILE_GONE = 'One of those files is no longer in your library. Refresh and try again.';
export const COLLECTION_SAVE_FAILED = "Aura couldn't save that. Try again.";
export const COLLECTION_LOAD_FAILED = "Aura couldn't load your collections. Try again.";
export const COLLECTION_SESSION_EXPIRED = 'Your session has expired. Sign in again.';
export const COLLECTION_FORBIDDEN = 'You do not have permission to change collections.';

/** Close to the server's uniqueness key (trimmed, `str.casefold()`, no Unicode normalization); the server stays authoritative. */
export function collectionNameKey(name: string): string {
  return name.trim().toLocaleLowerCase('und').replace(/ß/g, 'ss').replace(/ς/g, 'σ');
}

/** Length in code points, like the server's `len(str)` (an emoji counts once). */
export function collectionNameLength(name: string): number {
  return [...name.trim()].length;
}

/** Name rules: trimmed, 1..80 characters, unique per owner ignoring case. Returns the message or null. */
export function validateCollectionName(name: string, existing: ReadonlyArray<DocumentCollection>, exceptId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return COLLECTION_NAME_REQUIRED;
  if (collectionNameLength(trimmed) > DOCUMENT_COLLECTION_NAME_MAX) return COLLECTION_NAME_TOO_LONG;
  const key = collectionNameKey(trimmed);
  if (existing.some((collection) => collection.id !== exceptId && collectionNameKey(collection.name) === key)) return COLLECTION_NAME_TAKEN;
  return null;
}

/** API order: name ignoring case, then id. */
export function compareCollections(left: DocumentCollection, right: DocumentCollection): number {
  const a = collectionNameKey(left.name);
  const b = collectionNameKey(right.name);
  if (a !== b) return a < b ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export function sortCollections(items: ReadonlyArray<DocumentCollection>): ReadonlyArray<DocumentCollection> {
  return [...items].sort(compareCollections);
}

/** Machine-readable reason behind a collection API failure (from the FastAPI `detail`). */
export type DocumentCollectionErrorCode = 'name_taken' | 'limit_reached' | 'collection_not_found' | 'document_not_found' | 'unavailable' | 'session' | 'forbidden' | 'invalid' | 'unknown';

export function collectionErrorCode(status: number | null, detail = ''): DocumentCollectionErrorCode {
  const text = detail.toLowerCase();
  if (status === 401) return 'session';
  if (status === 403) return 'forbidden';
  if (status === 404) return text.includes('document') ? 'document_not_found' : 'collection_not_found';
  if (status === 409) return text.includes('limit') ? 'limit_reached' : 'name_taken';
  if (status === 422) return 'invalid';
  if (status === null || status === 0 || status >= 500) return 'unavailable';
  return 'unknown';
}

/** Friendly text for a failed collection change. */
export function collectionErrorMessage(code: DocumentCollectionErrorCode): string {
  switch (code) {
    case 'session': return COLLECTION_SESSION_EXPIRED;
    case 'forbidden': return COLLECTION_FORBIDDEN;
    case 'name_taken': return COLLECTION_NAME_TAKEN;
    case 'limit_reached': return COLLECTION_LIMIT_REACHED;
    case 'collection_not_found': return COLLECTION_GONE;
    case 'document_not_found': return COLLECTION_FILE_GONE;
    default: return COLLECTION_SAVE_FAILED;
  }
}

/** The error every collection API call throws; `message` is safe to show. */
export class DocumentCollectionApiError extends ApiError {
  declare readonly status: number | null;
  readonly reason: DocumentCollectionErrorCode;

  constructor(status: number | null, detail = '') {
    const reason = collectionErrorCode(status, detail);
    super(status, collectionErrorMessage(reason), { code: reason, retryable: reason === 'unavailable' });
    this.name = 'DocumentCollectionApiError';
    this.reason = reason;
  }
}

/** Reason for any thrown value (API error, plain `{ status }` object, network TypeError). */
export function collectionFailureReason(error: unknown): DocumentCollectionErrorCode {
  if (error instanceof DocumentCollectionApiError) return error.reason;
  const failure = error as { readonly status?: number | null; readonly message?: string } | null;
  return collectionErrorCode(typeof failure?.status === 'number' ? failure.status : null, failure?.message ?? '');
}

export type { DocumentCollection, DocumentCollectionList };
