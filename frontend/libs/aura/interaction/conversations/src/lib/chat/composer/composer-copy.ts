import type { DocumentUploadItem } from '@aura/aura/knowledge/documents';
import { ATTACHMENT_MAX_IMAGES_PER_MESSAGE, ATTACHMENT_MAX_PER_MESSAGE, normalizeImageType, type AttachmentUploadItem } from '../../conversation-attachments';

/** Plain copy and small pure helpers shared by the composer, the Add files dialog and the image preview. */

export const ADD_FILES_LIMITS_COPY = 'Documents: PDF or Word (.docx), up to 100 MB. Images: PNG, JPEG or WebP, up to 25 MB.';
export const WRONG_TYPE_COPY = "This file type can't be added. Use PDF, Word, PNG, JPEG or WebP.";
export const LIMIT_COPY = `You can add up to ${ATTACHMENT_MAX_PER_MESSAGE} files to one message (${ATTACHMENT_MAX_IMAGES_PER_MESSAGE} images).`;
export const DOCUMENT_ACCEPT_TYPES = '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export type ComposerFileKind = 'document' | 'image' | 'unsupported';

/** PDF and Word go to Library › Files; PNG, JPEG and WebP are chat images; anything else is refused. */
export function composerFileKind(file: { readonly name: string; readonly type?: string }): ComposerFileKind {
  const name = file.name.toLowerCase();
  const type = (file.type ?? '').toLowerCase();
  if (name.endsWith('.pdf') || name.endsWith('.docx') || type === 'application/pdf' || type.includes('wordprocessingml')) return 'document';
  if (normalizeImageType(type, file.name)) return 'image';
  return 'unsupported';
}

/** "2.4 MB", "820 KB", "96 KB", "512 bytes". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1).replace(/\.0$/u, '')} MB`;
}

/** "PDF", "Word", "JPEG"… for file meta lines. */
export function fileTypeLabel(mediaType: string, filename = ''): string {
  const type = mediaType.toLowerCase();
  const name = filename.toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'PDF';
  if (type.includes('wordprocessingml') || name.endsWith('.docx')) return 'Word';
  if (type === 'text/markdown' || name.endsWith('.md')) return 'Markdown';
  if (type === 'text/plain') return 'Text';
  if (type === 'image/png') return 'PNG';
  if (type === 'image/jpeg') return 'JPEG';
  if (type === 'image/webp') return 'WebP';
  return 'File';
}

/** One upload row the composer and the Add files dialog both draw. */
export interface UploadRow {
  readonly key: string;
  readonly source: 'document' | 'image' | 'rejected';
  readonly filename: string;
  readonly phase: 'working' | 'reading' | 'ready' | 'failed';
  readonly progress: number | null;
  readonly text: string;
  readonly canRetry: boolean;
}

const UPLOAD_STOPPED = 'Upload stopped. Check your connection.';
const READING = "Reading… you can send once it's ready";
const READY = 'Ready · added to your message';

export function documentUploadRow(upload: DocumentUploadItem): UploadRow {
  const base = { key: upload.key, source: 'document' as const, filename: upload.filename };
  switch (upload.state) {
    case 'validating':
    case 'creating': return { ...base, phase: 'working', progress: null, text: 'Getting ready…', canRetry: false };
    case 'uploading': return { ...base, phase: 'working', progress: upload.progress, text: `Uploading… ${Math.round(upload.progress)}%`, canRetry: false };
    case 'queued':
    case 'processing': return { ...base, phase: 'reading', progress: null, text: READING, canRetry: false };
    case 'ready':
    case 'duplicate': return { ...base, phase: 'ready', progress: null, text: READY, canRetry: false };
    case 'canceled': return { ...base, phase: 'failed', progress: null, text: 'Upload canceled.', canRetry: Boolean(upload.file) };
    default: return { ...base, phase: 'failed', progress: null, text: upload.message || UPLOAD_STOPPED, canRetry: Boolean(upload.file || upload.retryable) };
  }
}

export function imageUploadRow(upload: AttachmentUploadItem): UploadRow {
  const base = { key: upload.key, source: 'image' as const, filename: upload.filename };
  switch (upload.state) {
    case 'validating': return { ...base, phase: 'working', progress: null, text: 'Checking the image…', canRetry: false };
    case 'uploading': return { ...base, phase: 'working', progress: upload.progress, text: `Uploading… ${Math.round(upload.progress)}%`, canRetry: false };
    case 'processing': return { ...base, phase: 'reading', progress: null, text: READING, canRetry: false };
    case 'ready': return { ...base, phase: 'ready', progress: null, text: READY, canRetry: false };
    default: return { ...base, phase: 'failed', progress: null, text: upload.message || UPLOAD_STOPPED, canRetry: Boolean(upload.file) };
  }
}

export function rejectedUploadRow(key: string, filename: string): UploadRow {
  return { key, source: 'rejected', filename, phase: 'failed', progress: null, text: WRONG_TYPE_COPY, canRetry: false };
}

/** "1 ready · 2 on the way". Empty when there is nothing to report. */
export function uploadSummary(rows: ReadonlyArray<UploadRow>): string {
  const ready = rows.filter((row) => row.phase === 'ready').length;
  const pending = rows.filter((row) => row.phase === 'working' || row.phase === 'reading').length;
  return [ready ? `${ready} ready` : '', pending ? `${pending} on the way` : ''].filter(Boolean).join(' · ');
}

/** Vision hint under the composer; model names stay out of the text (they go in a tooltip). */
export function visionHint(assistantName: string): string {
  return `${assistantName || 'This assistant'} can't look at images. Choose a model that can in Chat options › Advanced, or remove the image.`;
}

/** "Add 2 files", "Add 1 image", "Done" when nothing is selected. */
export function addFilesLabel(files: number, images: number): string {
  const total = files + images;
  if (total === 0) return 'Done';
  if (files === 0) return `Add ${images} ${images === 1 ? 'image' : 'images'}`;
  return `Add ${total} ${total === 1 ? 'file' : 'files'}`;
}

/** Model option text inside Advanced: the name, plus "can see images" for vision models. */
export function modelOptionText(model: { readonly displayName: string; readonly selectable: boolean; readonly capabilities: ReadonlyArray<string> }, isDefault = false): string {
  const parts = [model.displayName];
  if (model.capabilities.includes('vision')) parts.push('can see images');
  let text = parts.join(' · ');
  if (isDefault) text += ' (default)';
  if (!model.selectable) text += ' (not available)';
  return text;
}
