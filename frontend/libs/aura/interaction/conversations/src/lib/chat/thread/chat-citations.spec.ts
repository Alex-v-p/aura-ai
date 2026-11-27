import type { MemoryActivity } from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import type { ConversationTurn } from '../../conversation-store';
import { chatCitationSources, citationClaims, citationKeyForMarker, citationNumbers, uniqueWebCitations } from './chat-citations';

const A = '0a1b2c3d-0000-4000-8000-00000000000a';
const B = '0a1b2c3d-0000-4000-8000-00000000000b';
const C = '0a1b2c3d-0000-4000-8000-00000000000c';
const memory = (id: string, action: MemoryActivity['action'], extra: Partial<MemoryActivity> = {}): MemoryActivity =>
  ({ id, action, status: 'applied', scope: { type: 'user' }, candidateId: null, memoryId: `mem-${id}`, memoryRevisionId: null, policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'settled', occurredAt: '', ...extra } as unknown as MemoryActivity);

const turn: ConversationTurn = {
  id: 'm2', role: 'assistant',
  text: [
    'Here is what I found about the harbour ferry.',
    '',
    `- The **summer** timetable starts in May [source:${A}]`,
    `- Tickets are cheaper online [source:${B.toUpperCase()}] [source:${A}]`,
    '',
    `Prices went up last year. Families pay less [source:${C}]`,
    '',
    '```',
    `[source:${B}] is literal here`,
    '```',
  ].join('\n'),
  citations: [
    { documentId: 'doc-1', displayLabel: 'Trip plan.pdf', locator: 'section:2' },
    { documentId: 'doc-2', displayLabel: 'Document source', locator: 'page:4' },
  ],
  webCitations: [
    { kind: 'web', sourceId: A, label: 'Ferry timetable', url: 'https://ferry.example/timetable', retrievedAt: '2026-11-01T10:00:00Z', locator: 'Summer' },
    { kind: 'web', sourceId: B, label: 'Ticket prices', url: 'https://ferry.example/tickets', retrievedAt: '2026-11-01T10:05:00Z', locator: null },
    { kind: 'deleted_research', sourceId: C, label: 'Research source deleted' },
  ],
  taskRefs: [{ taskId: 'task-1' }, { taskId: 'task-2' }],
  memoryActivities: [memory('act-1', 'recalled'), memory('act-2', 'created'), memory('act-3', 'recalled', { memoryId: null, candidateId: 'cand-3' })],
};

describe('chat citations', () => {
  it('finds the claim each marker belongs to, without markers, bullets or emphasis', () => {
    const claims = citationClaims(turn.text);
    expect(claims.get(A)).toBe('The summer timetable starts in May');
    expect(claims.get(B)).toBe('Tickets are cheaper online');
    expect(claims.get(C)).toBe('Prices went up last year. Families pay less');
    expect(claims.size).toBe(3);
  });

  it('ignores markers in code and keeps a paragraph over several lines together', () => {
    const claims = citationClaims(['```', `x [source:${A}]`, '```', '', 'First line', `second line [source:${B}]`, '', `1. Numbered [link](https://ferry.example) [source:${C}]`].join('\n'));
    expect(claims.has(A)).toBe(false);
    expect(claims.get(B)).toBe('First line second line');
    expect(claims.get(C)).toBe('Numbered link');
  });

  it('numbers files first, then web sources, and lists recalled memories last without a number', () => {
    const sources = chatCitationSources(turn, (id) => ({ text: id === 'act-1' ? 'You prefer morning ferries.' : null }));
    expect(sources.map((source) => [source.key, source.number])).toEqual([
      ['file:doc-1:section:2', 1],
      ['file:doc-2:page:4', 2],
      [`web:${A}`, 3],
      [`web:${B}`, 4],
      [`web:${C}`, 5],
      ['memory:act-1', null],
      ['memory:act-3', null],
    ]);
    expect(sources[0]).toMatchObject({ title: 'Trip plan.pdf', ref: { kind: 'file', documentId: 'doc-1', locator: 'section:2' } });
    expect(sources[2]).toMatchObject({
      title: 'Ferry timetable', claim: 'The summer timetable starts in May', retrievedAt: '2026-11-01T10:00:00Z',
      ref: { kind: 'web', sourceId: A, url: 'https://ferry.example/timetable', researchId: null, taskId: 'task-1' },
    });
    expect(sources[4]).toMatchObject({ title: 'Source no longer available', ref: { kind: 'gone' } });
    // A loaded memory is titled by what it says; one still loading by the generic title.
    expect(sources[5]).toMatchObject({ title: 'You prefer morning ferries.', ref: { kind: 'memory', memoryId: 'mem-act-1', candidateId: null }, inlinePassage: 'You prefer morning ferries.' });
    expect(sources[6]).toMatchObject({ title: 'Something Aura remembers', ref: { kind: 'memory', memoryId: null, candidateId: 'cand-3' }, inlinePassage: null });
    expect(sources[6].inlineState).toBeUndefined();
  });

  it('never hands the panel an unsafe web link', () => {
    const unsafe: ConversationTurn = { id: 'm', role: 'assistant', text: '', webCitations: [{ kind: 'web', sourceId: A, label: 'Internal', url: 'https://user:secret@ferry.example/x', retrievedAt: '2026-11-01T10:00:00Z', locator: null }] };
    const [source] = chatCitationSources(unsafe, () => ({ text: null }));
    expect(source.ref).toMatchObject({ kind: 'web', url: null, taskId: null });
    expect(source.claim).toBeNull();
  });

  it('gives marker numbers by lowercased source id and finds the key a marker opens', () => {
    expect([...citationNumbers(turn)]).toEqual([[A, 3], [B, 4], [C, 5]]);
    expect(citationKeyForMarker(turn, A.toUpperCase())).toBe(`web:${A}`);
    expect(citationKeyForMarker(turn, '0a1b2c3d-0000-4000-8000-0000000000ff')).toBeNull();
  });

  it('shortens a long memory for its title and passes on why a memory has no text', () => {
    const long = 'You like to travel early in the morning, before the harbour gets busy, and you always sit on the upper deck.';
    const sources = chatCitationSources(turn, (id) => (id === 'act-1' ? { text: long } : { text: null, state: 'error' }));
    const title = sources.find((source) => source.key === 'memory:act-1')?.title ?? '';
    expect(Array.from(title).length).toBeLessThanOrEqual(80);
    expect(title.endsWith('…')).toBe(true);
    expect(long.startsWith(title.slice(0, -1).trimEnd())).toBe(true);
    expect(sources.find((source) => source.key === 'memory:act-3')).toMatchObject({ inlinePassage: null, inlineState: 'error' });
    const pending = chatCitationSources(turn, () => ({ text: null, state: 'pending' }));
    expect(pending.find((source) => source.key === 'memory:act-1')).toMatchObject({ title: 'Something Aura remembers', inlineState: 'pending' });
  });

  it('lists a repeated web source once and numbers the rest without gaps', () => {
    const [first, ...rest] = turn.webCitations ?? [];
    const repeated: ConversationTurn = { ...turn, webCitations: [first, { kind: 'web', sourceId: A.toUpperCase(), label: 'Copy', url: 'https://ferry.example/copy', retrievedAt: '2026-11-01T10:00:00Z', locator: null }, ...rest] };
    expect(uniqueWebCitations(repeated).map((citation) => citation.sourceId)).toEqual([A, B, C]);
    const web = chatCitationSources(repeated, () => ({ text: null })).filter((source) => source.key.startsWith('web:'));
    expect(web.map((source) => [source.key, source.number, source.title])).toEqual([
      [`web:${A}`, 3, 'Ferry timetable'], [`web:${B}`, 4, 'Ticket prices'], [`web:${C}`, 5, 'Source no longer available'],
    ]);
    expect([...citationNumbers(repeated)]).toEqual([[A, 3], [B, 4], [C, 5]]);
  });
});
