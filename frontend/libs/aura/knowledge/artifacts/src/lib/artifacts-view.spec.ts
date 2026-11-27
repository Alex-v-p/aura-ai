import type {
  ActiveGeneratedArtifactDetail,
  ActiveGeneratedArtifactSummary,
  DeletedGeneratedArtifactTombstone,
  GeneratedArtifactKind,
  GeneratedArtifactLineage,
  GeneratedArtifactRevision,
} from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import {
  KIND_FILTERS,
  LIBRARY_TABS,
  TIME_FILTERS,
  artifactFilename,
  deletedStatusLabel,
  fileKindLabel,
  formatBytes,
  friendlyDate,
  isDeleted,
  isMarkdown,
  kindLabel,
  kindNoun,
  madeFrom,
  revisionOrigin,
  shortHash,
  shortId,
  supportReference,
} from './artifacts-view';

const NO_LINEAGE: GeneratedArtifactLineage = { taskId: null, runId: null, conversationId: null, workspaceId: null };

function summary(kind: GeneratedArtifactKind): ActiveGeneratedArtifactSummary {
  return {
    id: 'a1', kind, title: 'Item', mediaType: 'text/markdown; charset=utf-8', contentState: 'active', currentRevision: 1, version: 1,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z',
  };
}

function detail(kind: GeneratedArtifactKind, lineage: Partial<GeneratedArtifactLineage>): ActiveGeneratedArtifactDetail {
  return {
    ...summary(kind),
    lineage: { ...NO_LINEAGE, ...lineage },
    revision: { revision: 1, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount: 5, creatorComponent: 'research', previousRevision: null, createdAt: '2026-11-20T10:00:00Z' },
  };
}

function tombstone(contentState: DeletedGeneratedArtifactTombstone['contentState']): DeletedGeneratedArtifactTombstone {
  return {
    id: 'a1', kind: 'research_report', title: null, mediaType: null, contentState, currentRevision: 1, version: 3,
    capabilities: { canPreview: false, canDownload: false, canDelete: false, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', lineage: NO_LINEAGE,
    integrity: { revision: 1, sha256: 'a'.repeat(64), byteCount: 5, createdAt: '2026-11-20T10:00:00Z' }, deletionAuditId: 'audit-1',
  };
}

describe('Made by Aura view helpers', () => {
  describe('LIBRARY_TABS and filters', () => {
    it('routes the Library tabs to Files, Research and Made by Aura', () => {
      expect(LIBRARY_TABS.map((tab) => [tab.id, tab.label, tab.route])).toEqual([
        ['files', 'Files', '/documents'],
        ['research', 'Research', '/research'],
        ['made', 'Made by Aura', '/artifacts'],
      ]);
    });

    it('labels the Type and Updated chips like the board', () => {
      expect(KIND_FILTERS.map((filter) => filter.label)).toEqual(['All', 'Reports', 'Source lists', 'Notes', 'Data']);
      expect(KIND_FILTERS.map((filter) => filter.value)).toEqual(['all', 'research_report', 'research_source_manifest', 'generated_text', 'generated_data']);
      expect(TIME_FILTERS.map((filter) => filter.label)).toEqual(['Any time', 'Last 7 days', 'Last 30 days', 'Last 90 days']);
    });
  });

  describe('friendlyDate', () => {
    // Thursday 26 Nov 2026, 15:00 local time.
    const now = new Date(2026, 10, 26, 15, 0);
    const at = (year: number, month: number, day: number, hour = 11, minute = 20) => new Date(year, month, day, hour, minute).toISOString();

    it('says Today with the time', () => {
      expect(friendlyDate(at(2026, 10, 26, 11, 20), now)).toBe('Today 11:20');
      expect(friendlyDate(at(2026, 10, 26, 9, 5), now)).toBe('Today 09:05');
    });

    it('says Yesterday without a time', () => {
      expect(friendlyDate(at(2026, 10, 25), now)).toBe('Yesterday');
    });

    it('gives the weekday within this week', () => {
      expect(friendlyDate(at(2026, 10, 23), now)).toBe('Monday 23 Nov');
    });

    it('gives day and month this year, and the year for older dates', () => {
      expect(friendlyDate(at(2026, 10, 19), now)).toBe('19 Nov');
      expect(friendlyDate(at(2026, 0, 3), now)).toBe('3 Jan');
      expect(friendlyDate(at(2025, 10, 19), now)).toBe('19 Nov 2025');
    });

    it('lowercases only today and yesterday when lower is set', () => {
      expect(friendlyDate(at(2026, 10, 26, 11, 20), now, true)).toBe('today 11:20');
      expect(friendlyDate(at(2026, 10, 25), now, true)).toBe('yesterday');
      expect(friendlyDate(at(2026, 10, 23), now, true)).toBe('Monday 23 Nov');
      expect(friendlyDate(at(2026, 10, 19), now, true)).toBe('19 Nov');
    });

    it('returns an empty string for an invalid date', () => {
      expect(friendlyDate('not a date', now)).toBe('');
    });
  });

  describe('formatBytes', () => {
    it('formats bytes, KB and MB', () => {
      expect(formatBytes(0)).toBe('0 bytes');
      expect(formatBytes(1)).toBe('1 byte');
      expect(formatBytes(820)).toBe('820 bytes');
      expect(formatBytes(1024)).toBe('1 KB');
      expect(formatBytes(1500)).toBe('1 KB');
      expect(formatBytes(14 * 1024)).toBe('14 KB');
      expect(formatBytes(1_258_291)).toBe('1.2 MB');
      expect(formatBytes(2 * 1024 * 1024)).toBe('2 MB');
    });

    it('returns an empty string for invalid sizes', () => {
      expect(formatBytes(-1)).toBe('');
      expect(formatBytes(Number.NaN)).toBe('');
      expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('');
    });
  });

  describe('artifactFilename', () => {
    it('adds the extension for the media type', () => {
      expect(artifactFilename('Heat pumps vs gas boilers', 'text/markdown; charset=utf-8')).toBe('Heat pumps vs gas boilers.md');
      expect(artifactFilename('Usage', 'application/json')).toBe('Usage.json');
      expect(artifactFilename('Notes', 'text/plain; charset=utf-8')).toBe('Notes.txt');
      expect(artifactFilename('Notes', null)).toBe('Notes.txt');
      expect(artifactFilename('Research report.md', 'text/markdown; charset=utf-8')).toBe('Research report.md');
      expect(artifactFilename('Research report.MD', 'text/markdown', 1)).toBe('Research report (version 1).md');
    });

    it('replaces unsafe and control characters and trims leading dots', () => {
      expect(artifactFilename('Heat pumps: a/b <test>?', 'text/markdown')).toBe('Heat pumps a b test.md');
      expect(artifactFilename('C:\\temp\\x|y*z"', 'text/plain')).toBe('C temp x y z.txt');
      expect(artifactFilename('line\u0007break\nnext\u007f', 'text/plain')).toBe('line break next.txt');
      expect(artifactFilename('...hidden', 'text/plain')).toBe('hidden.txt');
    });

    it('falls back to "Made by Aura" when nothing printable is left', () => {
      expect(artifactFilename(null, 'text/markdown')).toBe('Made by Aura.md');
      expect(artifactFilename('  //  ', 'application/json')).toBe('Made by Aura.json');
    });

    it('caps the name at 100 characters', () => {
      const name = artifactFilename('a'.repeat(150), 'text/markdown');
      expect(name).toBe(`${'a'.repeat(100)}.md`);
    });

    it('marks an older version', () => {
      expect(artifactFilename('Report', 'text/markdown', 1)).toBe('Report (version 1).md');
      expect(artifactFilename('Report', 'text/markdown', null)).toBe('Report.md');
    });
  });

  describe('madeFrom', () => {
    it('links research items to their research task', () => {
      expect(madeFrom(detail('research_report', { taskId: 't1', runId: 'r1' }))).toEqual({ label: 'research', kind: 'research', link: ['/research', 't1'] });
      expect(madeFrom(detail('research_source_manifest', { taskId: 't1', conversationId: 'c1' }))).toEqual({ label: 'research', kind: 'research', link: ['/research', 't1'] });
    });

    it('links chat items to their conversation', () => {
      expect(madeFrom(detail('generated_text', { conversationId: 'c1' }))).toEqual({ label: 'a chat', kind: 'chat', link: ['/conversation', 'c1'] });
      expect(madeFrom(detail('generated_data', { taskId: 't1', conversationId: 'c1' }))).toEqual({ label: 'a chat', kind: 'chat', link: ['/conversation', 'c1'] });
    });

    it('uses the task for a non-research item without a chat', () => {
      expect(madeFrom(detail('generated_text', { taskId: 't1' }))).toEqual({ label: 'research', kind: 'research', link: ['/research', 't1'] });
    });

    it('says research without a link for list summaries of research kinds', () => {
      expect(madeFrom(summary('research_report'))).toEqual({ label: 'research', kind: 'research', link: null });
      expect(madeFrom(summary('research_source_manifest'))).toEqual({ label: 'research', kind: 'research', link: null });
    });

    it('returns null when nothing is known', () => {
      expect(madeFrom(summary('generated_text'))).toBeNull();
      expect(madeFrom(summary('generated_data'))).toBeNull();
      expect(madeFrom(detail('generated_text', {}))).toBeNull();
    });
  });

  describe('labels', () => {
    it('labels each kind', () => {
      expect(kindLabel('research_report')).toBe('Report');
      expect(kindLabel('research_source_manifest')).toBe('Source list');
      expect(kindLabel('generated_text')).toBe('Notes');
      expect(kindLabel('generated_data')).toBe('Data');
      expect(kindLabel('unknown_kind' as GeneratedArtifactKind)).toBe('Item');
    });

    it('gives the noun used in sentences', () => {
      expect(kindNoun('research_report')).toBe('report');
      expect(kindNoun('research_source_manifest')).toBe('source list');
      expect(kindNoun('generated_text')).toBe('item');
    });

    it('labels deleted states', () => {
      expect(deletedStatusLabel('deleted')).toBe('Deleted');
      expect(deletedStatusLabel('cleanup_unknown')).toBe('Not sure it finished');
      expect(deletedStatusLabel('deletion_failed')).toBe("Didn't finish");
      expect(deletedStatusLabel('deletion_pending')).toBe('Deleting…');
    });

    it('tells deleted items from active ones', () => {
      expect(isDeleted(summary('generated_text'))).toBe(false);
      expect(isDeleted(tombstone('deletion_pending'))).toBe(true);
    });

    it('names the file kind and spots Markdown', () => {
      expect(fileKindLabel('text/markdown; charset=utf-8')).toBe('Markdown file');
      expect(fileKindLabel('application/json')).toBe('JSON file');
      expect(fileKindLabel('text/plain; charset=utf-8')).toBe('text file');
      expect(fileKindLabel(null)).toBe('text file');
      expect(isMarkdown('text/markdown; charset=utf-8')).toBe(true);
      expect(isMarkdown('text/plain')).toBe(false);
      expect(isMarkdown(null)).toBe(false);
    });
  });

  describe('Advanced helpers', () => {
    it('builds a stable support reference', () => {
      const reference = supportReference({ id: 'a1', version: 3 });
      expect(reference).toMatch(/^AR-[0-9a-f]{8}$/);
      expect(supportReference({ id: 'a1', version: 3 })).toBe(reference);
      expect(supportReference({ id: 'a1', version: 4 })).not.toBe(reference);
    });

    it('shortens hashes and ids', () => {
      expect(shortHash('9f2c4a71e0b83d5c'.padEnd(64, '0'))).toBe('9f2c4a71e0b83d5c…');
      expect(shortHash('abc')).toBe('abc');
      expect(shortId('task_7Hq2abcdefgLm9')).toBe('task_7Hq…gLm9');
      expect(shortId('short')).toBe('short');
    });
  });
});

describe('revisionOrigin', () => {
  const rev = (revision: number, creatorComponent: string, sha256: string): GeneratedArtifactRevision => ({
    revision, creatorComponent, sha256, mediaType: 'text/plain; charset=utf-8', byteCount: 1, previousRevision: null, createdAt: '2026-11-01T10:00:00Z',
  });
  const all = [rev(1, 'aura.research.synthesis@1', 'a'), rev(2, 'aura.interaction.conversation_persistence@1', 'b'), rev(3, 'aura.artifacts.restore@1', 'a'), rev(4, 'aura.artifacts.restore@1', 'z'), rev(5, 'aura.other@1', 'c')];

  it('says what made each version in plain words', () => {
    expect(all.map((entry) => revisionOrigin(entry, all))).toEqual([
      'Made by research', 'Saved from a chat', 'Restored from version 1', 'Restored an earlier version', 'Made by Aura',
    ]);
  });
});
