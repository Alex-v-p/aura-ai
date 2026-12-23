import type { CitationSource } from '../../citations/citation-models';
import { safePublicHttpsUrl, visibleMemoryActivities, type ConversationTurn, type ConversationWebCitation, type DocumentCitation } from '../../conversation-store';
import { citationMarkerPattern, stripCitationMarkers } from '../../safe-markdown';

/**
 * Source citations for one chat answer: the list behind `aura-citations-panel`, and the marker
 * numbers the answer text and the sources under it show. Pure functions so they are easy to test.
 *
 * Numbering: files 1..F in `citations` order, then web sources F+1.. in `webCitations` order.
 * Memories Aura used are listed after them, unnumbered. Repeated web sources are listed once.
 */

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

/**
 * The answer's web sources without repeats (the first of each lowercased source id wins).
 * Every number, key and list below is built from this, so they always agree.
 */
export function uniqueWebCitations(turn: ConversationTurn): ReadonlyArray<ConversationWebCitation> {
  const seen = new Set<string>();
  return (turn.webCitations ?? []).filter((citation) => {
    const id = citation.sourceId.toLowerCase();
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Marker number per lowercased web source id, for the "[source:<uuid>]" markers in the answer text. */
export function citationNumbers(turn: ConversationTurn): ReadonlyMap<string, number> {
  const offset = turn.citations?.length ?? 0;
  return new Map(uniqueWebCitations(turn).map((citation, index) => [citation.sourceId.toLowerCase(), offset + index + 1]));
}

/** The panel key of the web source a marker points at, or null when the answer doesn't list it. */
export function citationKeyForMarker(turn: ConversationTurn, sourceId: string): string | null {
  const id = sourceId.toLowerCase();
  const citation = uniqueWebCitations(turn).find((item) => item.sourceId.toLowerCase() === id);
  return citation ? webCitationKey(citation) : null;
}

/** A recalled memory as the caller has it: its text once loaded, or why there is none yet. */
export interface MemoryPassage {
  /** The memory's text; null while it is loading or when it can't be shown. */
  readonly text: string | null;
  /** 'pending': still being saved; 'error': loading failed (the panel offers to try again). */
  readonly state?: 'pending' | 'error';
}

const MEMORY_TITLE_LENGTH = 80;

/** The memory itself, shortened, as its title; the generic title while it is loading. */
function memoryTitle(text: string | null): string {
  const plain = (text ?? '').replace(/\s+/gu, ' ').trim();
  if (!plain) return MEMORY_SOURCE_TITLE;
  const characters = Array.from(plain);
  return characters.length <= MEMORY_TITLE_LENGTH ? plain : `${characters.slice(0, MEMORY_TITLE_LENGTH - 1).join('').trimEnd()}…`;
}

/**
 * Every source of one answer, in marker order: files, web sources, then memories Aura used.
 * `memory` gives what the caller has loaded for a recalled memory activity.
 */
export function chatCitationSources(turn: ConversationTurn, memory: (activityId: string) => MemoryPassage): CitationSource[] {
  const files = turn.citations ?? [];
  const web = uniqueWebCitations(turn);
  const claims = web.length > 0 ? citationClaims(turn.text) : new Map<string, string>();
  // A research answer delivered to chat carries exactly one task ref: the research task whose
  // sourceId is the research id. Its sourceKind isn't known without fetching, so the first is used.
  const taskId = turn.taskRefs?.[0]?.taskId ?? null;
  const fileSources = files.map((citation, index): CitationSource => ({
    key: fileCitationKey(citation),
    number: index + 1,
    title: citation.displayLabel,
    ref: { kind: 'file', documentId: citation.documentId, locator: citation.locator },
  }));
  const webSources = web.map((citation, index): CitationSource => {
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
    .map((activity): CitationSource => {
      const passage = memory(activity.id);
      return {
        key: `memory:${activity.id}`,
        number: null,
        title: memoryTitle(passage.text),
        ref: { kind: 'memory', memoryId: activity.memoryId, candidateId: activity.candidateId },
        inlinePassage: passage.text,
        ...(passage.state ? { inlineState: passage.state } : {}),
      };
    });
  return [...fileSources, ...webSources, ...memorySources];
}
