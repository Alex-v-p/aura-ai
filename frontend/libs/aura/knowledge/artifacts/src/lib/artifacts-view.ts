import type { AuraTab } from '@aura/shared/ui';
import type {
  DeletedGeneratedArtifactTombstone,
  GeneratedArtifactDetail,
  GeneratedArtifactKind,
  GeneratedArtifactRevision,
  GeneratedArtifactSummary,
} from '@aura/aura-api-client';

/** Library hub tabs (contract: Files · Research · Made by Aura). Local on purpose: no cross-library imports. */
export const LIBRARY_TABS: AuraTab[] = [
  { id: 'files', label: 'Files', route: '/documents' },
  { id: 'research', label: 'Research', route: '/research' },
  { id: 'made', label: 'Made by Aura', route: '/artifacts' },
];

export const LIBRARY_DESCRIPTION = 'Your files, research reports and things Aura made for you.';
export const MADE_INTRO = 'Reports and files Aura creates for you. Each one shows where it came from.';

/** Type chips map to backend kinds, not media types (coverage MADE-02). */
export const KIND_FILTERS: ReadonlyArray<{ readonly value: 'all' | GeneratedArtifactKind; readonly label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'research_report', label: 'Reports' },
  { value: 'research_source_manifest', label: 'Source lists' },
  { value: 'generated_text', label: 'Notes' },
  { value: 'generated_data', label: 'Data' },
];

export const TIME_FILTERS: ReadonlyArray<{ readonly value: 'all' | '7d' | '30d' | '90d'; readonly label: string }> = [
  { value: 'all', label: 'Any time' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
];

const KIND_LABELS: Record<GeneratedArtifactKind, string> = {
  research_report: 'Report',
  research_source_manifest: 'Source list',
  generated_text: 'Notes',
  generated_data: 'Data',
};

/** Card and detail kind label: Report · Source list · Notes · Data. */
export function kindLabel(kind: GeneratedArtifactKind): string { return KIND_LABELS[kind] ?? 'Item'; }

/** The noun used in sentences: "Aura removes this report…". */
export function kindNoun(kind: GeneratedArtifactKind): string {
  return kind === 'research_report' ? 'report' : kind === 'research_source_manifest' ? 'source list' : 'item';
}

export function isDeleted(item: GeneratedArtifactSummary | GeneratedArtifactDetail): item is DeletedGeneratedArtifactTombstone {
  return item.contentState !== 'active';
}

/** Status words for deleted placeholder cards and the tombstone heading pill. */
export function deletedStatusLabel(state: DeletedGeneratedArtifactTombstone['contentState']): string {
  return state === 'deleted' ? 'Deleted' : state === 'cleanup_unknown' ? 'Not sure it finished' : state === 'deletion_failed' ? "Didn't finish" : 'Deleting…';
}

/** Placeholder card pill: the card says 'Checking…' where the drawer says 'Not sure it finished'. */
export function deletedCardLabel(state: DeletedGeneratedArtifactTombstone['contentState']): string {
  return state === 'cleanup_unknown' ? 'Checking…' : deletedStatusLabel(state);
}

export interface MadeFrom {
  /** "research" or "a chat": the design's wording without the source title (no title lookup in the API). */
  readonly label: string;
  readonly kind: 'research' | 'chat';
  /** Router link to the source, or null when only the kind is known. */
  readonly link: ReadonlyArray<string> | null;
}

/**
 * Where an item came from. Lineage only has ids (backend-assumptions › Library), so the design's
 * quoted titles ('Made from research "…"') fall back to 'Made from research' / 'Made from a chat'.
 * List summaries have no lineage: research kinds still say 'Made from research'; others show nothing.
 */
export function madeFrom(item: GeneratedArtifactSummary | GeneratedArtifactDetail): MadeFrom | null {
  const lineage = 'lineage' in item ? item.lineage : null;
  if (lineage?.taskId && (item.kind === 'research_report' || item.kind === 'research_source_manifest' || !lineage.conversationId)) {
    return { label: 'research', kind: 'research', link: ['/research', lineage.taskId] };
  }
  if (lineage?.conversationId) return { label: 'a chat', kind: 'chat', link: ['/conversation', lineage.conversationId] };
  if (item.kind === 'research_report' || item.kind === 'research_source_manifest') return { label: 'research', kind: 'research', link: null };
  return null;
}

/** "Markdown file", "text file", "JSON file" for 'Downloads as a Markdown file (14 KB).' */
export function fileKindLabel(mediaType: string | null): string {
  const media = (mediaType ?? '').split(';', 1)[0].trim().toLowerCase();
  return media === 'text/markdown' ? 'Markdown file' : media === 'application/json' ? 'JSON file' : 'text file';
}

export function isMarkdown(mediaType: string | null): boolean {
  return (mediaType ?? '').toLowerCase().startsWith('text/markdown');
}

/** 14 KB, 820 bytes, 1.2 MB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const WEEKDAY_DAY_MONTH = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Board dates: "Today 11:20", "Yesterday", "Monday 23 Nov" (this week), "19 Nov" (this year),
 * "19 Nov 2025". `lower` gives "today 11:20" for mid-sentence use ("updated today 11:20").
 */
export function friendlyDate(iso: string, now: Date = new Date(), lower = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  let text: string;
  if (days === 0) text = `Today ${TIME.format(date)}`;
  else if (days === 1) text = 'Yesterday';
  else if (days > 1 && days < 7) text = WEEKDAY_DAY_MONTH.format(date).replace(',', '');
  else if (date.getFullYear() === now.getFullYear()) text = DAY_MONTH.format(date);
  else text = DAY_MONTH_YEAR.format(date);
  return lower && (days === 0 || days === 1) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function startOfDay(date: Date): number { return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); }

/**
 * Download file name: the title with only safe characters, plus the extension for the media
 * type; older versions get " (version N)". Used for the 'Saved "…" to your downloads.' toast too.
 */
export function artifactFilename(title: string | null, mediaType: string | null, olderRevision: number | null = null): string {
  const printable = Array.from(title ?? '', (character) => (character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? ' ' : character)).join('');
  const base = printable
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 100)
    .trim() || 'Made by Aura';
  const media = (mediaType ?? '').toLowerCase();
  const extension = media.startsWith('application/json') ? '.json' : media.startsWith('text/markdown') ? '.md' : '.txt';
  // A title that already ends in the extension ("Research report.md") doesn't get it twice.
  const stem = base.toLowerCase().endsWith(extension) && base.length > extension.length ? base.slice(0, -extension.length).trimEnd() : base;
  return `${stem}${olderRevision === null ? '' : ` (version ${olderRevision})`}${extension}`;
}

/** Stable support reference for a deleted item (shown under Advanced). */
export function supportReference(detail: Pick<DeletedGeneratedArtifactTombstone, 'id' | 'version'>): string {
  let hash = 2166136261;
  for (const character of `artifact:${detail.id}:${detail.version}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return `AR-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/** A shortened hash for display: "9f2c4a71e0b83d5c…". */
export function shortHash(sha256: string, length = 16): string {
  return sha256.length > length ? `${sha256.slice(0, length)}…` : sha256;
}

/** A shortened id for Advanced: "task_7Hq2…Lm9" style. */
export function shortId(id: string): string { return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id; }

/** Preview texts up to this length fit the drawer and read 'Complete'; longer ones read 'Showing the start'. */
export const DRAWER_PREVIEW_CHARS = 700;

/** Core's creator for a version saved by "Restore this version". */
export const RESTORE_CREATOR = 'aura.artifacts.restore@1';

/**
 * What made a version, in plain words: "Made by research", "Saved from a chat", "Restored from
 * version 1" or "Made by Aura". Core records only the creator, so the restored-from number is the
 * earliest older version with exactly the same content (same SHA-256).
 */
export function revisionOrigin(entry: GeneratedArtifactRevision, all: ReadonlyArray<GeneratedArtifactRevision>): string {
  if (entry.creatorComponent.startsWith('aura.artifacts.restore@')) {
    const source = all
      .filter((other) => other.revision < entry.revision && other.sha256 === entry.sha256)
      .sort((a, b) => a.revision - b.revision)[0];
    return source ? `Restored from version ${source.revision}` : 'Restored an earlier version';
  }
  if (entry.creatorComponent.startsWith('aura.research.')) return 'Made by research';
  if (entry.creatorComponent.startsWith('aura.interaction.')) return 'Saved from a chat';
  return 'Made by Aura';
}
