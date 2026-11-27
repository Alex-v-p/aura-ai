/**
 * Shared client-side text diff for "Compare versions" (personalities PERS-12, assistants ASST-21).
 * Pure functions, no Angular. Exported from the personas index so the agents library can import it.
 *
 * `diffText(before, after)` returns segments that are the same, added (only in `after`) or removed
 * (only in `before`). It diffs words (whitespace and punctuation are their own tokens) with a
 * longest-common-subsequence table. Very long texts fall back to a line diff, and beyond that to
 * "everything in the middle changed", so the browser never builds a huge table.
 */
export type DiffKind = 'same' | 'added' | 'removed';

export interface DiffSegment {
  readonly kind: DiffKind;
  readonly text: string;
}

export interface DiffSides {
  /** The older text: same + removed segments. */
  readonly before: ReadonlyArray<DiffSegment>;
  /** The newer text: same + added segments. */
  readonly after: ReadonlyArray<DiffSegment>;
  readonly changed: boolean;
}

/** @deprecated Use `DiffSides`. */
export type WordDiff = DiffSides;

/** Above this many table cells (tokens × tokens) the word diff falls back to lines. */
export const MAX_DIFF_CELLS = 1_000_000;

const TOKEN = /\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_'’-]/gu;

export function tokenizeWords(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

export function tokenizeLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

export function diffText(before: string, after: string, maxCells = MAX_DIFF_CELLS): DiffSegment[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : [];
  const words = diffTokens(tokenizeWords(before), tokenizeWords(after), maxCells);
  if (words) return merge(words);
  const lines = diffTokens(tokenizeLines(before), tokenizeLines(after), maxCells);
  if (lines) return merge(lines);
  return merge(replaceMiddle(tokenizeLines(before), tokenizeLines(after)));
}

/** Split a diff into the two columns of the compare view. */
export function diffSides(before: string, after: string, maxCells = MAX_DIFF_CELLS): DiffSides {
  const segments = diffText(before, after, maxCells);
  return {
    before: side(segments, 'removed'),
    after: side(segments, 'added'),
    changed: segments.some((segment) => segment.kind !== 'same'),
  };
}

/** @deprecated Same as `diffSides`; kept for the personality compare panel. */
export const diffWords = diffSides;

function side(segments: ReadonlyArray<DiffSegment>, change: 'added' | 'removed'): DiffSegment[] {
  const kept = segments.filter((segment) => segment.kind === 'same' || segment.kind === change);
  // Whitespace between two changed words belongs to the change, so "book a slot" reads as one mark.
  const joined = kept.map((segment, index) => {
    const isGap = segment.kind === 'same' && /^\s+$/.test(segment.text);
    return isGap && kept[index - 1]?.kind === change && kept[index + 1]?.kind === change ? { kind: change, text: segment.text } : segment;
  });
  return merge(joined);
}

function merge(segments: ReadonlyArray<DiffSegment>): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const segment of segments) {
    if (!segment.text) continue;
    const last = out.at(-1);
    if (last && last.kind === segment.kind) out[out.length - 1] = { kind: last.kind, text: last.text + segment.text };
    else out.push(segment);
  }
  return out;
}

/** Token diff with common prefix/suffix trimmed. Returns null when the table would be too big. */
function diffTokens(a: ReadonlyArray<string>, b: ReadonlyArray<string>, maxCells: number): DiffSegment[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > maxCells) return null;

  const prefix = a.slice(0, start).map((text): DiffSegment => ({ kind: 'same', text }));
  const suffix = a.slice(endA).map((text): DiffSegment => ({ kind: 'same', text }));
  return [...prefix, ...lcs(midA, midB), ...suffix];
}

function lcs(a: ReadonlyArray<string>, b: ReadonlyArray<string>): DiffSegment[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ kind: 'added', text }));
  if (m === 0) return a.map((text) => ({ kind: 'removed', text }));
  // table[i][j] = LCS length of a[i..] and b[j..], flattened.
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i++; j++; }
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) { out.push({ kind: 'removed', text: a[i] }); i++; }
    else { out.push({ kind: 'added', text: b[j] }); j++; }
  }
  while (i < n) out.push({ kind: 'removed', text: a[i++] });
  while (j < m) out.push({ kind: 'added', text: b[j++] });
  return out;
}

function replaceMiddle(a: ReadonlyArray<string>, b: ReadonlyArray<string>): DiffSegment[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  return [
    { kind: 'same', text: a.slice(0, start).join('') },
    { kind: 'removed', text: a.slice(start, endA).join('') },
    { kind: 'added', text: b.slice(start, endB).join('') },
    { kind: 'same', text: a.slice(endA).join('') },
  ];
}

export interface VersionTexts {
  readonly displayName: string;
  readonly description: string;
}

/** Plain-language line under the columns about the fields that are not diffed. */
export function otherFieldsSummary(before: VersionTexts, after: VersionTexts): string {
  const nameChanged = before.displayName.trim() !== after.displayName.trim();
  const descriptionChanged = before.description.trim() !== after.description.trim();
  if (!nameChanged && !descriptionChanged) return 'Name and description: no change.';
  if (nameChanged && descriptionChanged) return `Name changed from "${before.displayName}" to "${after.displayName}". Description changed too.`;
  if (nameChanged) return `Name changed from "${before.displayName}" to "${after.displayName}". Description: no change.`;
  return 'Description changed. Name: no change.';
}
