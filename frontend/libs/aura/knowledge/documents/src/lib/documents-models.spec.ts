import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_SEARCH_LIMIT,
  EphemeralDocumentOperationKeys,
  LIBRARY_TABS,
  documentBadge,
  documentFailureReason,
  documentFileRejection,
  documentLocatorLabel,
  documentRejectionCopy,
  documentSearchRequest,
  documentStatusPill,
  documentTypeLabel,
  documentTypeName,
  formatDocumentSize,
  highlightParts,
  matchesTypeFilter,
  mediaTypeForFile,
  validateDocumentFile,
} from './documents-models';

const PDF = 'application/pdf' as const;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const;

function file(name: string, size: number, type = ''): File { return new File([new Uint8Array(Math.max(1, Math.min(size, 16)))], name, { type }); }
function sized(name: string, size: number, type = ''): File { return { name, size, type } as File; }

describe('document upload guidance', () => {
  it('accepts supported formats and maps their media types', () => {
    expect(mediaTypeForFile(file('guide.pdf', 20, 'application/pdf'))).toBe('application/pdf');
    expect(mediaTypeForFile(file('notes.md', 20, 'text/markdown'))).toBe('text/markdown');
    expect(validateDocumentFile(file('notes.txt', 20, 'text/plain'))).toBeNull();
  });
  it('enforces the exact 100 MB browser boundary', () => {
    const oversized = { name: 'large.txt', size: DOCUMENT_MAX_BYTES + 1, type: 'text/plain' } as File;
    expect(validateDocumentFile(oversized)).toContain('100 MB');
    expect(validateDocumentFile({ name: 'exact.txt', size: DOCUMENT_MAX_BYTES, type: 'text/plain' } as File)).toBeNull();
  });
  it('keeps labels and sizes readable', () => {
    expect(documentTypeLabel('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('DOCX');
    expect(formatDocumentSize(1024 * 1024)).toBe('1.0 MB');
  });
  it('keeps mutation idempotency keys stable until the owner operation is reconciled', () => {
    const keys = new EphemeralDocumentOperationKeys();
    const first = keys.get('delete:document-1');
    expect(keys.get('delete:document-1')).toBe(first);
    keys.forget('delete:document-1');
    expect(keys.get('delete:document-1')).not.toBe(first);
    keys.clear();
    expect(keys.get('retry:document-1')).not.toBe(first);
  });
  it('builds an in-contract bounded search body', () => {
    const request = documentSearchRequest('  private notes  ', 'next-page');
    expect(request).toEqual({ query: 'private notes', limit: DOCUMENT_SEARCH_LIMIT, cursor: 'next-page' });
    expect(request.limit).toBeLessThanOrEqual(20);
  });
});

describe('rejected files (FILE-02)', () => {
  it('classifies why the browser refuses a file', () => {
    expect(documentFileRejection(file('notes.txt', 20, 'text/plain'))).toBeNull();
    expect(documentFileRejection(file('notes.md', 20, 'text/plain'))).toBeNull();
    expect(documentFileRejection(new File([], 'empty.txt', { type: 'text/plain' }))).toBe('empty');
    expect(documentFileRejection(sized('huge.pdf', DOCUMENT_MAX_BYTES + 1, PDF))).toBe('size');
    expect(documentFileRejection(sized('exact.pdf', DOCUMENT_MAX_BYTES, PDF))).toBeNull();
    expect(documentFileRejection(file('clip.mov', 20, 'video/quicktime'))).toBe('type');
    expect(documentFileRejection(file('report.pdf', 20, 'text/plain'))).toBe('mismatch');
  });

  it('uses the exact board copy for each rejection', () => {
    expect(documentRejectionCopy('type', 'clip.mov', 20)).toEqual({ pill: "Can't add", message: 'Aura can read PDF, Word (DOCX), Markdown and plain text files.' });
    expect(documentRejectionCopy('size', 'huge.pdf', 150 * 1024 * 1024)).toEqual({ pill: 'Too big', message: 'This file is 150 MB. Files can be up to 100 MB.' });
    expect(documentRejectionCopy('empty', 'empty.txt', 0)).toEqual({ pill: 'Empty file', message: "This file is empty, so there's nothing to read." });
    expect(documentRejectionCopy('mismatch', 'report.pdf', 20)).toEqual({ pill: "Type doesn't match", message: "This file's content doesn't match its name (.pdf). Save it again as a real PDF." });
    expect(documentRejectionCopy('mismatch', 'Plan.DOCX', 20).message).toBe("This file's content doesn't match its name (.docx). Save it again as a real Word (DOCX) file.");
    expect(documentRejectionCopy('mismatch', 'notes.md', 20).message).toContain('a real Markdown file.');
    expect(documentRejectionCopy('mismatch', 'notes.txt', 20).message).toContain('a real text file.');
  });
});

describe('couldn\'t read this file reasons (FILE-10)', () => {
  it('explains a timeout and lets retryable decide the advice', () => {
    const retryable = documentFailureReason({ code: 'timeout', retryable: true });
    expect(retryable).toEqual({
      title: 'Aura stopped reading this file before it finished',
      message: "Aura's reader was busy and gave up partway. Nothing is wrong with your file, so trying again usually works.",
      rowHint: 'Reading stopped before it finished.',
      retryable: true,
    });
    const final = documentFailureReason({ code: 'timeout', retryable: false });
    expect(final.retryable).toBe(false);
    expect(final.message).toBe("Aura's reader gave up partway. Delete the file, then upload it again later.");
    expect(documentFailureReason({ code: 'reader_timeout', retryable: true }).title).toBe(retryable.title);
  });

  it('explains a parse failure', () => {
    const reason = documentFailureReason({ code: 'parse_failed', retryable: false });
    expect(reason.title).toBe("Aura couldn't read the text in this file");
    expect(reason.message).toBe('The file may be damaged or protected with a password. Save it again without a password, then upload it again.');
    expect(reason.rowHint).toBe("Aura couldn't read the text.");
    expect(reason.retryable).toBe(false);
  });

  it('falls back to the generic reason for an unknown code', () => {
    expect(documentFailureReason({ code: 'something_new', retryable: true })).toEqual({
      title: "Aura couldn't read this file",
      message: 'Something went wrong while Aura was reading it. Trying again usually works.',
      rowHint: "Aura couldn't read this file.",
      retryable: true,
    });
    expect(documentFailureReason({ code: 'something_new', retryable: false }).message).toBe("Aura can't read this file. Delete it, then upload it again if you need it.");
  });
});

describe('library labels', () => {
  it('names types for the table and badges', () => {
    expect(documentTypeName(PDF)).toBe('PDF');
    expect(documentTypeName(DOCX)).toBe('Word');
    expect(documentTypeName('text/markdown')).toBe('Markdown');
    expect(documentTypeName('text/plain')).toBe('Text');
    expect(documentBadge(PDF)).toEqual({ label: 'PDF', tone: 'pdf' });
    expect(documentBadge(DOCX)).toEqual({ label: 'DOC', tone: 'doc' });
    expect(documentBadge(null, 'notes.markdown')).toEqual({ label: 'MD', tone: 'md' });
    expect(documentBadge(null, 'notes.txt')).toEqual({ label: 'TXT', tone: 'plain' });
    expect(documentBadge(null, 'holiday.MOV')).toEqual({ label: 'MOV', tone: 'plain' });
    expect(documentBadge(null, 'clip.mov')).toEqual({ label: 'MOV', tone: 'plain' });
    expect(documentBadge(null, 'README')).toEqual({ label: 'FILE', tone: 'plain' });
  });

  it('filters by type chip', () => {
    expect(matchesTypeFilter(PDF, 'all')).toBe(true);
    expect(matchesTypeFilter(PDF, 'pdf')).toBe(true);
    expect(matchesTypeFilter(PDF, 'word')).toBe(false);
    expect(matchesTypeFilter(DOCX, 'word')).toBe(true);
    expect(matchesTypeFilter('text/markdown', 'markdown')).toBe(true);
    expect(matchesTypeFilter('text/markdown', 'text')).toBe(false);
    expect(matchesTypeFilter('text/plain', 'text')).toBe(true);
  });

  it('maps every status to its pill', () => {
    expect(documentStatusPill('ready')).toEqual({ label: 'Ready', tone: 'success' });
    expect(documentStatusPill('failed')).toEqual({ label: "Couldn't read this file", tone: 'danger' });
    expect(documentStatusPill('deleting')).toEqual({ label: 'Deleting…', tone: 'neutral' });
    expect(documentStatusPill('queued')).toEqual({ label: 'Waiting', tone: 'neutral' });
    expect(documentStatusPill('uploading')).toEqual({ label: 'Uploading', tone: 'info' });
    expect(documentStatusPill('processing')).toEqual({ label: 'Reading…', tone: 'info' });
  });

  it('labels search locators', () => {
    expect(documentLocatorLabel({ kind: 'page', pageNumber: 4 } as never)).toBe('Page 4');
    expect(documentLocatorLabel({ kind: 'section', sectionOrdinal: 2, heading: 'Deposits' } as never)).toBe('Section: Deposits');
    expect(documentLocatorLabel({ kind: 'section', sectionOrdinal: 3, heading: null } as never)).toBe('Section 3');
  });

  it('routes the three Library tabs', () => {
    expect(LIBRARY_TABS.map((tab) => [tab.label, tab.route])).toEqual([
      ['Files', '/documents'],
      ['Research', '/research'],
      ['Made by Aura', '/artifacts'],
    ]);
  });
});

describe('highlightParts', () => {
  it('marks matched words case-insensitively and keeps the text intact', () => {
    const parts = highlightParts('The Deposit is due; deposit again later.', 'deposit');
    expect(parts.map((part) => part.text).join('')).toBe('The Deposit is due; deposit again later.');
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(['Deposit', 'deposit']);
  });

  it('treats regex special characters in the query as plain text', () => {
    const text = 'Pay $5 (refund) or 1+1 now.';
    const parts = highlightParts(text, '(refund) $5 1+1 .*');
    expect(parts.map((part) => part.text).join('')).toBe(text);
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(['$5', '(refund)', '1+1']);
    expect(() => highlightParts(text, '[unclosed (group')).not.toThrow();
  });

  it('returns the whole text unmatched for an empty or one-letter query', () => {
    expect(highlightParts('Anything', '   ')).toEqual([{ text: 'Anything', match: false }]);
    expect(highlightParts('a b c', 'a')).toEqual([{ text: 'a b c', match: false }]);
  });
});
