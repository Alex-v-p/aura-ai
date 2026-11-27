import type { CitationSource } from '../../citations/citation-models';
import { safePublicHttpsUrl, visibleMemoryActivities, type ConversationTurn, type ConversationWebCitation, type DocumentCitation } from '../../conversation-store';
import { citationMarkerPattern, stripCitationMarkers } from '../../safe-markdown';

/**
 * Source citations for one chat answer: the list behind `aura-citations-panel`, and the marker
 * numbers the answer text and the sources under it show. Pure functions so they are easy to test.
 *
 * Numbering: files 1..F in `citations` order, then web sources F+1.. in `webCitations` order.
 * Memories Aura used are listed after them, unnumbered.
 */

/** A fresh global matcher for "[source:<uuid>]" markers in research answers; group 1 is the source id. */
export const CITATION_MARKER = citationMarkerPattern;

export const MEMORY_SOURCE_TITLE = 'Something Aura remembers';
export const GONE_SOURCE_TITLE = 'Source no longer available';

export function fileCitationKey(citation: DocumentCitation): string {
  return `file:${citation.documentId}:${citation.locator}`;
}

export function webCitationKey(citation: ConversationWebCitation): string {
  return `web:${citation.sourceId}`;
}

/** Plain text of one Markdown line or paragraph: no markers, list bullet, heading or quote prefix, emphasis or link syntax. */
function claimText(unit: string): string {
  return stripCitationMarkers(unit)
    .replace(/^\s*(?:>\s*)*/u, '')
    .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/u, '')
    .replace(/^\s*#{1,6}\s+/u, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\*\*|__|`/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

const LIST_ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d{1,9}[.)])\s+/u;
const FENCE = /^\s*(?:```|~~~)/u;

/**
 * The claim each marker supports: the list item, or the paragraph, it sits in, as plain text.
 * Keys are lowercased source ids; the first claim for a source wins. Markers in code are ignored.
 */
export function citationClaims(text: string): Map<string, string> {
  const claims = new Map<string, string>();
  const units: string[] = [];
  let current: string[] = [];
  let inFence = false;
  const flush = (): void => { if (current.length) units.push(current.join(' ')); current = []; };
  for (const line of text.split(/\r?\n/u)) {
    if (FENCE.test(line)) { flush(); inFence = !inFence; continue; }
    if (inFence) continue;
    if (!line.trim()) { flush(); continue; }
    if (LIST_ITEM.test(line) || /^\s*#{1,6}\s/u.test(line)) flush();
    current.push(line);
  }
  flush();
  for (const unit of units) {
    const ids = Array.from(unit.matchAll(citationMarkerPattern()), (match) => match[1].toLowerCase());
    if (!ids.length) continue;
    const claim = claimText(unit);
    for (const id of ids) if (claim && !claims.has(id)) claims.set(id, claim);
  }
  return claims;
}

/** Marker number per lowercased web source id, for the "[source:<uuid>]" markers in the answer text. */
export function citationNumbers(turn: ConversationTurn): ReadonlyMap<string, number> {
  const offset = turn.citations?.length ?? 0;
  const numbers = new Map<string, number>();
  (turn.webCitations ?? []).forEach((citation, index) => {
    const id = citation.sourceId.toLowerCase();
    if (!numbers.has(id)) numbers.set(id, offset + index + 1);
  });
  return numbers;
}

/** The panel key of the web source a marker points at, or null when the answer doesn't list it. */
export function citationKeyForMarker(turn: ConversationTurn, sourceId: string): string | null {
  const id = sourceId.toLowerCase();
  const citation = (turn.webCitations ?? []).find((item) => item.sourceId.toLowerCase() === id);
  return citation ? webCitationKey(citation) : null;
}

/**
 * Every source of one answer, in marker order: files, web sources, then memories Aura used.
 * `memoryText` gives a recalled memory's loaded text (null or undefined: still loading).
 */
export function chatCitationSources(
  turn: ConversationTurn,
  memoryText: (activityId: string) => string | null | undefined,
): CitationSource[] {
  const files = turn.citations ?? [];
  const claims = (turn.webCitations?.length ?? 0) > 0 ? citationClaims(turn.text) : new Map<string, string>();
  const taskId = turn.taskRefs?.[0]?.taskId ?? null;
  const fileSources = files.map((citation, index): CitationSource => ({
    key: fileCitationKey(citation),
    number: index + 1,
    title: citation.displayLabel,
    ref: { kind: 'file', documentId: citation.documentId, locator: citation.locator },
  }));
  const webSources = (turn.webCitations ?? []).map((citation, index): CitationSource => {
    const number = files.length + index + 1;
    if (citation.kind !== 'web') return { key: webCitationKey(citation), number, title: GONE_SOURCE_TITLE, ref: { kind: 'gone' } };
    return {
      key: webCitationKey(citation),
      number,
      title: citation.label,
      // Already checked when the answer loaded; checked again so only a public https link reaches the panel.
      ref: { kind: 'web', sourceId: citation.sourceId, url: safePublicHttpsUrl(citation.url), researchId: null, taskId },
      claim: claims.get(citation.sourceId.toLowerCase()) ?? null,
      retrievedAt: citation.retrievedAt,
    };
  });
  const memorySources = visibleMemoryActivities(turn.memoryActivities ?? [])
    .filter((activity) => activity.action === 'recalled')
    .map((activity): CitationSource => ({
      key: `memory:${activity.id}`,
      number: null,
      title: MEMORY_SOURCE_TITLE,
      ref: { kind: 'memory', memoryId: activity.memoryId, candidateId: activity.candidateId },
      inlinePassage: memoryText(activity.id) ?? null,
    }));
  return [...fileSources, ...webSources, ...memorySources];
}

/** True when the answer has anything the citations panel can show. */
export function hasCitationSources(turn: ConversationTurn): boolean {
  return Boolean(turn.citations?.length || turn.webCitations?.length || (turn.memoryActivities ?? []).some((activity) => activity.action === 'recalled'));
}
