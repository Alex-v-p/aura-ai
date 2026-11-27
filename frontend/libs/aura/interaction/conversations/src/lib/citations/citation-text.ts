import type { DocumentPassage, ResearchEvidencePassages } from '@aura/aura-api-client';
import type { CitationPassage, CitationSource } from './citation-models';

/** Character range inside one excerpt: `excerpts[excerptIndex].slice(start, end)`. */
export interface SupportingSpan {
  readonly excerptIndex: number;
  readonly start: number;
  readonly end: number;
}

/** A character range in a string: `text.slice(start, end)`. */
export type TextRange = { readonly start: number; readonly end: number };

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'all', 'any', 'can', 'had', 'has', 'have', 'her', 'his',
  'its', 'our', 'out', 'was', 'were', 'who', 'why', 'how', 'what', 'when', 'where', 'which', 'with', 'this', 'that',
  'these', 'those', 'from', 'into', 'than', 'then', 'them', 'they', 'their', 'there', 'here', 'been', 'being', 'also',
  'about', 'over', 'such', 'only', 'more', 'most', 'some', 'very', 'will', 'would', 'could', 'should', 'may', 'might',
  'must', 'does', 'did', 'doing', 'each', 'other', 'both', 'just', 'like', 'per', 'via', 'one', 'two', 'yes', 'she',
  'him', 'off', 'own', 'same', 'too', 'onto', 'upon', 'because', 'while', 'after', 'before', 'between', 'under',
]);

/** Lowercase letter/digit words of 3+ characters that aren't common stop words. */
function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => word.length >= 3 && !STOP_WORDS.has(word)));
}

function overlap(claimWords: ReadonlySet<string>, text: string): number {
  let score = 0;
  for (const word of contentWords(text)) if (claimWords.has(word)) score++;
  return score;
}

/** `text` with leading and trailing whitespace dropped, as a range; null when nothing is left. */
function trimmedRange(text: string, start: number, end: number): TextRange | null {
  while (start < end && /\s/u.test(text[start])) start++;
  while (end > start && /\s/u.test(text[end - 1])) end--;
  return end > start ? { start, end } : null;
}

/** Sentence ranges: ends after `.`, `!` or `?` (plus closing quotes/brackets) followed by space, or at a line break. */
export function sentenceRanges(text: string): ReadonlyArray<TextRange> {
  const ranges: TextRange[] = [];
  const boundary = /[.!?]+["'’”)\]]*(?=\s|$)|\n+/gu;
  let from = 0;
  for (const match of text.matchAll(boundary)) {
    const end = (match.index ?? 0) + match[0].length;
    const range = trimmedRange(text, from, end);
    if (range) ranges.push(range);
    from = end;
  }
  const rest = trimmedRange(text, from, text.length);
  if (rest) ranges.push(rest);
  return ranges;
}

/**
 * The part of the excerpts that best supports `claim`: the sentence sharing the most content words
 * with it, widened to its neighbour only when that adds at least two more shared words. Without a
 * claim or any shared word, the whole first non-empty excerpt. Null when every excerpt is empty.
 */
export function bestSupportingSpan(excerpts: ReadonlyArray<string>, claim: string | null | undefined): SupportingSpan | null {
  const firstIndex = excerpts.findIndex((excerpt) => excerpt.trim().length > 0);
  if (firstIndex < 0) return null;
  const whole = (): SupportingSpan => {
    const range = trimmedRange(excerpts[firstIndex], 0, excerpts[firstIndex].length) as TextRange;
    return { excerptIndex: firstIndex, ...range };
  };
  const claimWords = contentWords(claim ?? '');
  if (!claimWords.size) return whole();

  let best: SupportingSpan | null = null;
  let bestScore = 0;
  for (let excerptIndex = 0; excerptIndex < excerpts.length; excerptIndex++) {
    const excerpt = excerpts[excerptIndex];
    const sentences = sentenceRanges(excerpt);
    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i];
      const score = overlap(claimWords, excerpt.slice(sentence.start, sentence.end));
      if (score === 0) continue;
      let span: SupportingSpan = { excerptIndex, start: sentence.start, end: sentence.end };
      let spanScore = score;
      for (const neighbour of [sentences[i - 1], sentences[i + 1]]) {
        if (!neighbour) continue;
        const start = Math.min(sentence.start, neighbour.start);
        const end = Math.max(sentence.end, neighbour.end);
        const pairScore = overlap(claimWords, excerpt.slice(start, end));
        if (pairScore >= score + 2 && pairScore > spanScore) {
          span = { excerptIndex, start, end };
          spanScore = pairScore;
        }
      }
      if (spanScore > bestScore) {
        best = span;
        bestScore = spanScore;
      }
    }
  }
  return best ?? whole();
}

/** A Library file passage as the panel shows it; `text` is the highlighted part, the file name is the title. */
export function documentPassageToReady(passage: DocumentPassage): CitationPassage {
  return { status: 'ready', before: passage.before, passage: passage.text, after: passage.after, title: passage.filename || null };
}

/**
 * A web source's stored excerpts as the panel shows it: the part that best supports `claim` is
 * highlighted inside its excerpt, the other excerpts go under `more`. No usable excerpt: 'unavailable'.
 */
export function evidencePassagesToReady(evidence: ResearchEvidencePassages, claim: string | null | undefined): CitationPassage {
  const span = bestSupportingSpan(evidence.excerpts, claim);
  if (!span) return { status: 'unavailable' };
  const excerpt = evidence.excerpts[span.excerptIndex];
  const more = evidence.excerpts.filter((text, i) => i !== span.excerptIndex && text.trim().length > 0).map((text) => text.trim());
  return {
    status: 'ready',
    before: excerpt.slice(0, span.start).trimStart(),
    passage: excerpt.slice(span.start, span.end),
    after: excerpt.slice(span.end).trimEnd(),
    title: evidence.label || null,
    more,
    truncated: evidence.truncated,
  };
}

/** True when `before` text looks cut mid-sentence, so the panel prefixes "…". */
export function startsMidText(before: string): boolean {
  const text = before.trimStart();
  return text.length > 0 && /^[\p{Ll}\p{N},;:)\]]/u.test(text);
}

/** True when `after` text looks cut mid-sentence, so the panel appends "…". */
export function endsMidText(after: string): boolean {
  const text = after.trimEnd();
  return text.length > 0 && !/[.!?:"'’”)\]]$/u.test(text);
}

/** "example.org" from a URL (without "www."); empty when it can't be parsed. */
export function citationHost(url: string | null | undefined): string {
  if (!url) return '';
  try { return new URL(url).hostname.replace(/^www\./u, ''); } catch { return ''; }
}

/** The URL when it is a plain http(s) link, else null. The server already filters; this is a second guard. */
export function safeCitationUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** "section 3" or "page 2" from a DocumentCitation locator ("section:3"); empty for anything else. */
export function citationLocatorLabel(locator: string): string {
  const match = /^(page|section):(\d+)$/u.exec(locator.trim());
  return match ? `${match[1]} ${match[2]}` : '';
}

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "today at 11:20", "Monday 23 Nov", or "Monday 23 Nov 2025" outside this year; empty when invalid. */
export function citationDay(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return `today at ${TIME.format(date)}`;
  return (date.getFullYear() === now.getFullYear() ? DAY : DAY_YEAR).format(date).replace(',', '');
}

/**
 * Where a source came from, in plain English: "File in your Library · section 3",
 * "Web page · example.org · read Monday 23 Nov", "Something Aura remembers", "No longer available".
 */
export function citationOriginLabel(source: CitationSource, now: Date = new Date()): string {
  const ref = source.ref;
  switch (ref.kind) {
    case 'file': {
      const where = citationLocatorLabel(ref.locator);
      return where ? `File in your Library · ${where}` : 'File in your Library';
    }
    case 'web': {
      const parts = ['Web page'];
      const host = citationHost(ref.url);
      if (host) parts.push(host);
      const day = citationDay(source.retrievedAt, now);
      if (day) parts.push(`read ${day}`);
      return parts.join(' · ');
    }
    case 'memory':
      return ref.memoryId || !ref.candidateId ? 'Something Aura remembers' : 'Something Aura suggested remembering';
    case 'gone':
      return 'No longer available';
  }
}
