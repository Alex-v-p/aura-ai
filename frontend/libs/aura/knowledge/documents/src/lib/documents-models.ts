import { InjectionToken } from '@angular/core';
import type { AuraTab } from '@aura/shared/ui';
import type {
  CreateDocumentUploadRequest,
  DocumentDetail,
  DocumentFailure,
  DocumentLocator,
  DocumentMediaType,
  DocumentPage,
  DocumentPreview,
  DocumentSearchResultPage,
  DocumentStatus,
  DocumentSummary,
  DocumentTransitionRequest,
  DocumentUploadReceipt,
  DocumentUploadSession,
} from '@aura/aura-api-client';

export const DOCUMENT_MAX_BYTES = 100_000_000;
export const DOCUMENT_SEARCH_LIMIT = 20;
/** Library list page size ("pages of 50"). */
export const DOCUMENT_PAGE_SIZE = 50;
/** Upload rows shown before "Show N more uploads". */
export const DOCUMENT_QUEUE_VISIBLE = 3;
export const DOCUMENT_PREVIEW_MAX_CHARS = 20_000;
export const DOCUMENT_ACCEPT = '.pdf,.docx,.md,.markdown,.txt,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const DOCUMENT_MEDIA_TYPES: Readonly<Record<string, DocumentMediaType>> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain',
};

export interface DocumentApi {
  clearSession?(): void;
  startLogin?(): void;
  /** `collectionId` limits the page to one collection's files (404 when that collection is gone). */
  list(cursor?: string, collectionId?: string): Promise<DocumentPage>;
  search(query: string, cursor?: string): Promise<DocumentSearchResultPage>;
  get(id: string): Promise<DocumentDetail>;
  preview(id: string): Promise<DocumentPreview>;
  createUpload(body: CreateDocumentUploadRequest, idempotencyKey: string, signal?: AbortSignal): Promise<DocumentUploadSession>;
  uploadContent(session: DocumentUploadSession, file: File, onProgress: (loaded: number, total: number) => void, idempotencyKey: string, signal?: AbortSignal): Promise<DocumentUploadReceipt>;
  download(id: string, signal?: AbortSignal): Promise<{ readonly body: ReadableStream<Uint8Array>; readonly contentType: string; readonly contentLength: number; readonly contentDisposition: string }>;
  retry(id: string, body: DocumentTransitionRequest, idempotencyKey: string): Promise<DocumentDetail>;
  delete(id: string, body: DocumentTransitionRequest, idempotencyKey: string): Promise<{ readonly documentId: string; readonly status: 'deleting'; readonly version: number; readonly acceptedAt: string }>;
}

export const DOCUMENT_API = new InjectionToken<DocumentApi>('AURA_DOCUMENT_API');

/** In-memory idempotency ownership for one authenticated feature session. */
export class EphemeralDocumentOperationKeys {
  private readonly keys = new Map<string, string>();
  get(operation: string): string { const current = this.keys.get(operation); if (current) return current; const key = this.newKey(); this.keys.set(operation, key); return key; }
  forget(operation: string): void { this.keys.delete(operation); }
  clear(): void { this.keys.clear(); }
  private newKey(): string { return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `operation-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

export interface DocumentUploadItem {
  readonly key: string;
  readonly filename: string;
  readonly byteCount: number;
  readonly mediaType: DocumentMediaType | null;
  readonly progress: number;
  readonly state: 'validating' | 'creating' | 'uploading' | 'queued' | 'processing' | 'ready' | 'duplicate' | 'failed' | 'canceled';
  readonly message: string | null;
  readonly documentId: string | null;
  readonly documentVersion: number | null;
  readonly retryable: boolean;
  readonly file?: File;
  /** Set when the browser refused the file before anything was sent (FILE-02 rejected rows). */
  readonly rejection?: DocumentRejection | null;
  /** Set when the file was uploaded but Aura couldn't read it (FILE-03 "Couldn't read this file"). */
  readonly failure?: DocumentFailure | null;
}

export function mediaTypeForFile(file: File): DocumentMediaType | null {
  const extension = file.name.toLowerCase().split('.').pop() ?? '';
  return DOCUMENT_MEDIA_TYPES[extension] ?? null;
}

export function validateDocumentFile(file: File): string | null {
  if (file.size < 1) return 'Choose a file with content.';
  if (file.size > DOCUMENT_MAX_BYTES) return 'Files must be 100 MB or smaller.';
  const mediaType = mediaTypeForFile(file);
  if (!mediaType) return 'Aura supports PDF, DOCX, Markdown, and plain text files.';
  if (file.type && file.type !== mediaType && !(mediaType === 'text/markdown' && file.type === 'text/plain')) return 'The file type does not match its extension.';
  return null;
}

export function formatDocumentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function documentTypeLabel(mediaType: DocumentMediaType): string {
  return mediaType === 'application/pdf' ? 'PDF' : mediaType.includes('wordprocessingml') ? 'DOCX' : mediaType === 'text/markdown' ? 'Markdown' : 'Plain text';
}

export function documentSearchRequest(query: string, cursor?: string): { query: string; limit: number; cursor?: string } {
  return { query: query.trim().slice(0, 200), limit: DOCUMENT_SEARCH_LIMIT, ...(cursor ? { cursor } : {}) };
}

/** Library hub tabs (FILE-00). Each Library area keeps its own copy; no cross-library imports. */
export const LIBRARY_TABS: ReadonlyArray<AuraTab> = [
  { id: 'files', label: 'Files', route: '/documents' },
  { id: 'research', label: 'Research', route: '/research' },
  { id: 'artifacts', label: 'Made by Aura', route: '/artifacts' },
];
export const LIBRARY_DESCRIPTION = 'Your files, research reports and things Aura made for you.';

/** File type filter chips (FILE-05); client-side over the loaded rows. */
export type DocumentTypeFilter = 'all' | 'pdf' | 'word' | 'markdown' | 'text';
export const DOCUMENT_TYPE_FILTERS: ReadonlyArray<{ readonly value: DocumentTypeFilter; readonly label: string; readonly mediaType: DocumentMediaType | null }> = [
  { value: 'all', label: 'All', mediaType: null },
  { value: 'pdf', label: 'PDF', mediaType: 'application/pdf' },
  { value: 'word', label: 'Word', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { value: 'markdown', label: 'Markdown', mediaType: 'text/markdown' },
  { value: 'text', label: 'Text', mediaType: 'text/plain' },
];
export function matchesTypeFilter(mediaType: DocumentMediaType, filter: DocumentTypeFilter): boolean {
  if (filter === 'all') return true;
  return DOCUMENT_TYPE_FILTERS.find((option) => option.value === filter)?.mediaType === mediaType;
}

/** Table "Type" column words: PDF, Word, Markdown, Text. */
export function documentTypeName(mediaType: DocumentMediaType): string {
  return mediaType === 'application/pdf' ? 'PDF' : mediaType.includes('wordprocessingml') ? 'Word' : mediaType === 'text/markdown' ? 'Markdown' : 'Text';
}

/** Small square type badge (`.ftype`): PDF / DOC / MD / TXT, or the extension (e.g. MOV) for unsupported files. */
export interface DocumentBadge { readonly label: string; readonly tone: 'pdf' | 'doc' | 'md' | 'plain' }
export function documentBadge(mediaType: DocumentMediaType | null, filename = ''): DocumentBadge {
  const type = mediaType ?? DOCUMENT_MEDIA_TYPES[filename.toLowerCase().split('.').pop() ?? ''] ?? null;
  if (type === 'application/pdf') return { label: 'PDF', tone: 'pdf' };
  if (type?.includes('wordprocessingml')) return { label: 'DOC', tone: 'doc' };
  if (type === 'text/markdown') return { label: 'MD', tone: 'md' };
  if (type === 'text/plain') return { label: 'TXT', tone: 'plain' };
  const extension = filename.includes('.') ? (filename.split('.').pop() ?? '') : '';
  return { label: extension.slice(0, 4).toUpperCase() || 'FILE', tone: 'plain' };
}

/** Why the browser refused a file before upload (FILE-02). */
export type DocumentRejection = 'type' | 'size' | 'empty' | 'mismatch';
export function documentFileRejection(file: File): DocumentRejection | null {
  if (file.size < 1) return 'empty';
  if (file.size > DOCUMENT_MAX_BYTES) return 'size';
  const mediaType = mediaTypeForFile(file);
  if (!mediaType) return 'type';
  if (file.type && file.type !== mediaType && !(mediaType === 'text/markdown' && file.type === 'text/plain')) return 'mismatch';
  return null;
}

/** Exact board copy for a rejected row: pill + reason line. */
export function documentRejectionCopy(rejection: DocumentRejection, filename: string, byteCount: number): { readonly pill: string; readonly message: string } {
  // The limit is 100,000,000 bytes; just over it the binary size would read "95 MB", so fall back to decimal MB there.
  if (rejection === 'size') return { pill: 'Too big', message: `This file is ${byteCount > 100 * 1024 * 1024 ? formatDocumentSize(byteCount) : `${Math.max(101, Math.ceil(byteCount / 1_000_000))} MB`}. Files can be up to 100 MB.` };
  if (rejection === 'empty') return { pill: 'Empty file', message: "This file is empty, so there's nothing to read." };
  if (rejection === 'mismatch') {
    const extension = filename.toLowerCase().split('.').pop() ?? '';
    const media = DOCUMENT_MEDIA_TYPES[extension];
    const real = media === 'application/pdf' ? 'a real PDF' : media?.includes('wordprocessingml') ? 'a real Word (DOCX) file' : media === 'text/markdown' ? 'a real Markdown file' : 'a real text file';
    return { pill: "Type doesn't match", message: `This file's content doesn't match its name (.${extension}). Save it again as ${real}.` };
  }
  return { pill: "Can't add", message: 'Aura can read PDF, Word (DOCX), Markdown and plain text files.' };
}

/**
 * Plain-language reason for a file Aura couldn't read (FILE-10), from the real DocumentFailure codes
 * (aura-core documents `_error_code`: timeout, parse_failed, validation_failed, object_storage_failed,
 * processing_failed, upload_cleanup_retryable). Unknown codes get the generic reason. Whether
 * "Try reading again" shows comes from `failure.retryable`, never from the code.
 */
export interface DocumentFailureReason { readonly title: string; readonly message: string; readonly rowHint: string; readonly retryable: boolean }
export function documentFailureReason(failure: DocumentFailure): DocumentFailureReason {
  const retryable = failure.retryable;
  switch (failure.code) {
    case 'timeout':
    case 'reader_timeout':
      return { title: 'Aura stopped reading this file before it finished', message: retryable ? "Aura's reader was busy and gave up partway. Nothing is wrong with your file, so trying again usually works." : "Aura's reader gave up partway. Delete the file, then upload it again later.", rowHint: 'Reading stopped before it finished.', retryable };
    case 'parse_failed':
      return { title: "Aura couldn't read the text in this file", message: retryable ? 'The file may be damaged or protected with a password. If it opens fine on your device, trying again can help.' : 'The file may be damaged or protected with a password. Save it again without a password, then upload it again.', rowHint: "Aura couldn't read the text.", retryable };
    case 'validation_failed':
      return { title: "This file didn't pass Aura's checks", message: retryable ? "Its content doesn't look like a PDF, Word (DOCX), Markdown or plain text file. Trying again can help if the file is fine." : "Its content doesn't look like a PDF, Word (DOCX), Markdown or plain text file. Save it again in one of those formats, then upload it again.", rowHint: "The file didn't pass Aura's checks.", retryable };
    case 'object_storage_failed':
      return { title: "Aura couldn't open the stored file", message: retryable ? "Aura's file storage didn't answer while reading it. Your file is safe. Trying again usually works." : "Aura's file storage didn't answer while reading it. Delete the file, then upload it again.", rowHint: "Aura couldn't open the stored file.", retryable };
    default:
      return { title: "Aura couldn't read this file", message: retryable ? 'Something went wrong while Aura was reading it. Trying again usually works.' : "Aura can't read this file. Delete it, then upload it again if you need it.", rowHint: "Aura couldn't read this file.", retryable };
  }
}

/** Status pill for a library row or the detail (FILE-01/06/09/10). */
export function documentStatusPill(status: DocumentStatus): { readonly label: string; readonly tone: 'neutral' | 'info' | 'success' | 'danger' } {
  if (status === 'ready') return { label: 'Ready', tone: 'success' };
  if (status === 'failed') return { label: "Couldn't read this file", tone: 'danger' };
  if (status === 'deleting') return { label: 'Deleting…', tone: 'neutral' };
  if (status === 'queued') return { label: 'Waiting', tone: 'neutral' };
  if (status === 'uploading') return { label: 'Uploading', tone: 'info' };
  return { label: 'Reading…', tone: 'info' };
}

/** Search locator: "Page N" for PDFs, "Section: heading" or "Section N" otherwise. */
export function documentLocatorLabel(locator: DocumentLocator): string {
  if (locator.kind === 'page') return `Page ${locator.pageNumber}`;
  return locator.heading ? `Section: ${locator.heading}` : `Section ${locator.sectionOrdinal}`;
}

/** Splits an excerpt into plain and matched parts for on-device highlighting (rendered as text, never HTML). */
export function highlightParts(text: string, query: string): ReadonlyArray<{ readonly text: string; readonly match: boolean }> {
  const words = query.trim().split(/\s+/).filter((word) => word.length > 1).map((word) => word.toLowerCase());
  if (!words.length) return [{ text, match: false }];
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.split(new RegExp(`(${escaped.join('|')})`, 'gi')).filter((part) => part.length > 0).map((part) => ({ text: part, match: words.includes(part.toLowerCase()) }));
}

export type { DocumentDetail, DocumentPage, DocumentPreview, DocumentSearchResultPage, DocumentSummary };
