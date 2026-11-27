import { describe, expect, it } from 'vitest';
import type { CitationSource } from './citation-models';
import {
  bestSupportingSpan, citationDay, citationHost, citationLocatorLabel, citationOriginLabel, documentPassageToReady, endsMidText,
  evidencePassagesToReady, safeCitationUrl, sentenceRanges, startsMidText,
} from './citation-text';

const slice = (excerpts: string[], span: ReturnType<typeof bestSupportingSpan>) => span && excerpts[span.excerptIndex].slice(span.start, span.end);

describe('sentenceRanges', () => {
  it('splits on sentence ends and line breaks and trims each sentence', () => {
    const text = '  Tides rise twice a day. Why? Because of the moon!\nNew line here';
    expect(sentenceRanges(text).map((r) => text.slice(r.start, r.end))).toEqual(['Tides rise twice a day.', 'Why?', 'Because of the moon!', 'New line here']);
  });

  it('keeps decimals and abbreviations without a following space together', () => {
    const text = 'Version 2.5 shipped today. It was fine.';
    expect(sentenceRanges(text).map((r) => text.slice(r.start, r.end))).toEqual(['Version 2.5 shipped today.', 'It was fine.']);
  });
});

describe('bestSupportingSpan', () => {
  const excerpts = [
    'The harbour opened in 1902. Fishing boats used it every morning.',
    'Ferries to the island leave hourly. The ferry crossing takes forty minutes in calm weather.',
  ];

  it('returns null without excerpts or when all are empty', () => {
    expect(bestSupportingSpan([], 'anything')).toBeNull();
    expect(bestSupportingSpan(['', '   '], 'anything')).toBeNull();
  });

  it('picks the sentence that shares the most words with the claim, across excerpts', () => {
    const span = bestSupportingSpan(excerpts, 'The ferry crossing takes about forty minutes.');
    expect(span?.excerptIndex).toBe(1);
    expect(slice(excerpts, span)).toBe('The ferry crossing takes forty minutes in calm weather.');
  });

  it('ignores case, punctuation, short words and stop words', () => {
    const span = bestSupportingSpan(excerpts, 'HARBOUR, 1902!');
    expect(slice(excerpts, span)).toBe('The harbour opened in 1902.');
    // "the", "in" and "it" alone don't count as overlap, so the whole first excerpt comes back.
    expect(slice(excerpts, bestSupportingSpan(excerpts, 'it is in the'))).toBe(excerpts[0]);
  });

  it('widens to the neighbouring sentence only when that clearly adds support', () => {
    const text = ['Solar panels convert sunlight. Output drops sharply during cloudy winter afternoons. Unrelated closing remark.'];
    const span = bestSupportingSpan(text, 'Solar panels convert sunlight, but output drops on cloudy winter afternoons.');
    expect(slice(text, span)).toBe('Solar panels convert sunlight. Output drops sharply during cloudy winter afternoons.');
    const single = bestSupportingSpan(text, 'Output drops on cloudy winter afternoons.');
    expect(slice(text, single)).toBe('Output drops sharply during cloudy winter afternoons.');
  });

  it('returns the whole first non-empty excerpt without a claim or any overlap', () => {
    const list = ['  ', '  Second excerpt text.  ', 'Third.'];
    expect(bestSupportingSpan(list, null)).toEqual({ excerptIndex: 1, start: 2, end: 22 });
    expect(slice(list, bestSupportingSpan(list, 'zebra quantum'))).toBe('Second excerpt text.');
  });
});

describe('passage converters', () => {
  it('turns a document passage into a ready passage with the file name as title', () => {
    expect(documentPassageToReady({ documentId: 'd1', filename: 'Garden plan.pdf', locator: 'section:3', before: 'Before. ', text: 'Plant in March.', after: ' After.' }))
      .toEqual({ status: 'ready', before: 'Before. ', passage: 'Plant in March.', after: ' After.', title: 'Garden plan.pdf' });
  });

  it('cuts the best web excerpt into before, passage and after, and keeps the others under more', () => {
    const passage = evidencePassagesToReady({
      sourceId: 's1', label: 'Ferry times', url: 'https://example.org/ferry', publisher: null, retrievedAt: '2026-11-23T10:00:00Z', locator: null,
      excerpts: ['Tickets cost five pounds.', 'Ferries leave hourly. The crossing takes forty minutes. Bikes travel free.', ' '],
      truncated: true,
    }, 'The crossing takes forty minutes.');
    expect(passage).toEqual({
      status: 'ready', before: 'Ferries leave hourly. ', passage: 'The crossing takes forty minutes.', after: ' Bikes travel free.',
      title: 'Ferry times', more: ['Tickets cost five pounds.'], truncated: true,
    });
  });

  it('marks a web source without excerpts as unavailable', () => {
    expect(evidencePassagesToReady({ sourceId: 's1', label: 'x', url: 'https://example.org', publisher: null, retrievedAt: '', locator: null, excerpts: [], truncated: false }, 'claim'))
      .toEqual({ status: 'unavailable' });
  });
});

describe('text helpers', () => {
  it('detects text cut mid-sentence', () => {
    expect(startsMidText('and then it rained. ')).toBe(true);
    expect(startsMidText('It rained. ')).toBe(false);
    expect(startsMidText('')).toBe(false);
    expect(endsMidText(' and the next day')).toBe(true);
    expect(endsMidText(' The end.')).toBe(false);
  });

  it('reads hosts, safe URLs and locators', () => {
    expect(citationHost('https://www.example.org/a?b=1')).toBe('example.org');
    expect(citationHost('not a url')).toBe('');
    expect(citationHost(null)).toBe('');
    expect(safeCitationUrl('https://example.org/page')).toBe('https://example.org/page');
    expect(safeCitationUrl('http://example.org/page')).toBeNull();
    expect(safeCitationUrl('javascript:alert(1)')).toBeNull();
    expect(safeCitationUrl('data:text/html,hi')).toBeNull();
    expect(citationLocatorLabel('section:3')).toBe('section 3');
    expect(citationLocatorLabel('page:12')).toBe('page 12');
    expect(citationLocatorLabel('chunk:abc')).toBe('');
  });

  it('formats days in en-GB', () => {
    const now = new Date(2026, 10, 27, 15, 0);
    expect(citationDay(new Date(2026, 10, 23, 9, 30).toISOString(), now)).toBe('Monday 23 Nov');
    expect(citationDay(new Date(2026, 10, 27, 9, 5).toISOString(), now)).toBe('today at 09:05');
    expect(citationDay(new Date(2025, 0, 6, 12).toISOString(), now)).toBe('Monday 6 Jan 2025');
    expect(citationDay('nope', now)).toBe('');
  });
});

describe('citationOriginLabel', () => {
  const now = new Date(2026, 10, 27, 15, 0);
  const source = (ref: CitationSource['ref'], extra: Partial<CitationSource> = {}): CitationSource => ({ key: 'k', number: 1, title: 'T', ref, ...extra });

  it('says where each kind of source came from', () => {
    expect(citationOriginLabel(source({ kind: 'file', documentId: 'd', locator: 'section:3' }), now)).toBe('File in your Library · section 3');
    expect(citationOriginLabel(source({ kind: 'file', documentId: 'd', locator: 'odd' }), now)).toBe('File in your Library');
    expect(citationOriginLabel(source({ kind: 'web', sourceId: 's', url: 'https://www.example.org/x', researchId: 'r', taskId: null }, { retrievedAt: new Date(2026, 10, 23, 9).toISOString() }), now))
      .toBe('Web page · example.org · read Monday 23 Nov');
    expect(citationOriginLabel(source({ kind: 'web', sourceId: 's', url: null, researchId: 'r', taskId: null }), now)).toBe('Web page');
    expect(citationOriginLabel(source({ kind: 'memory', memoryId: 'm', candidateId: 'c' }), now)).toBe('Saved memory');
    expect(citationOriginLabel(source({ kind: 'memory', memoryId: null, candidateId: 'c' }), now)).toBe('Suggested memory');
    expect(citationOriginLabel(source({ kind: 'memory', memoryId: null, candidateId: null }), now)).toBe('Something Aura remembers');
    expect(citationOriginLabel(source({ kind: 'gone' }), now)).toBe('No longer available');
  });
});
