import { describe, expect, it } from 'vitest';
import type { MemoryProvenance, MemorySource } from '@aura/aura-api-client';
import { fakeRevision } from './memory-detail-testing';
import { memoryDetailSource, memorySourceFromProvenance, memorySourceView } from './memory-source';

const now = new Date('2026-11-27T12:00:00Z');
const source = (overrides: Partial<MemorySource> = {}): MemorySource => ({
  type: 'conversation_message', conversationId: 'chat-7', messageId: 'msg-3', runId: null, observedAt: '2026-11-12T09:00:00Z', ...overrides,
});
const provenance = (overrides: Partial<MemoryProvenance> = {}): MemoryProvenance => ({
  id: 'p1', memoryRevisionId: 'revision-1', type: 'conversation_message', sourceId: 'msg-3', sourceContentDigest: null, evidence: null,
  observedAt: null, createdAt: '2026-11-12T09:00:00Z', ...overrides,
});

describe('memorySourceView', () => {
  it('links a chat source to the chat at the message', () => {
    expect(memorySourceView(source(), now)).toEqual({
      icon: 'message-circle', label: 'From a chat', date: '12 Nov',
      link: { commands: ['/conversation', 'chat-7'], queryParams: { message: 'msg-3' } },
    });
  });

  it('links to the chat without a message when only the chat is known', () => {
    expect(memorySourceView(source({ messageId: null }), now)?.link).toEqual({ commands: ['/conversation', 'chat-7'], queryParams: {} });
  });

  it('reads an approved chat suggestion (run) as a chat too', () => {
    const view = memorySourceView(source({ type: 'run', runId: 'run-1' }), now);
    expect(view?.label).toBe('From a chat');
    expect(view?.icon).toBe('message-circle');
  });

  it('uses plain words and no link for the other origins', () => {
    const manual = memorySourceView(source({ type: 'manual', conversationId: null, messageId: null }), now);
    expect(manual).toEqual({ icon: 'user', label: 'Added by you', link: null, date: '12 Nov' });
    expect(memorySourceView(source({ type: 'import', conversationId: null }), now)?.label).toBe('Imported');
    expect(memorySourceView(source({ type: 'system', conversationId: null }), now)?.label).toBe('Added by Aura');
    expect(memorySourceView(source({ type: 'system', conversationId: null }), now)?.icon).toBe('sparkles');
  });

  it('has no view without a source, and no date for an unreadable one', () => {
    expect(memorySourceView(null)).toBeNull();
    expect(memorySourceView(undefined)).toBeNull();
    expect(memorySourceView(source({ observedAt: 'not a date' }), now)?.date).toBeNull();
  });

  it('shows the year for an older source', () => {
    expect(memorySourceView(source({ observedAt: '2025-03-02T09:00:00Z' }), now)?.date).toBe('2 Mar 2025');
  });
});

describe('memorySourceFromProvenance', () => {
  it('reuses the provenance ids and falls back to when it was recorded', () => {
    expect(memorySourceFromProvenance(provenance({ conversationId: 'chat-7', messageId: 'msg-3' }))).toEqual({
      type: 'conversation_message', conversationId: 'chat-7', messageId: 'msg-3', observedAt: '2026-11-12T09:00:00Z',
    });
    expect(memorySourceFromProvenance(provenance({ type: 'manual', observedAt: '2026-11-10T09:00:00Z' }))).toEqual({
      type: 'manual', conversationId: null, messageId: null, observedAt: '2026-11-10T09:00:00Z',
    });
  });
});

describe('memoryDetailSource', () => {
  const revisions = [fakeRevision({ id: 'revision-2', revision: 2 }), fakeRevision({ id: 'revision-1', revision: 1 })];

  it('prefers the memory source, and has nothing without source or provenance', () => {
    const own = source();
    expect(memoryDetailSource({ source: own, provenance: [provenance({ type: 'manual' })], revisions })).toBe(own);
    expect(memoryDetailSource({ provenance: [], revisions })).toBeNull();
  });

  it('follows Core: provenance on the lowest revision wins, even when a later one is older', () => {
    const onFirst = provenance({ id: 'p2', memoryRevisionId: 'revision-1', conversationId: 'chat-1', createdAt: '2026-11-20T09:00:00Z' });
    const onSecond = provenance({ id: 'p1', memoryRevisionId: 'revision-2', type: 'manual', createdAt: '2026-11-02T09:00:00Z' });
    expect(memoryDetailSource({ source: null, provenance: [onSecond, onFirst], revisions })?.conversationId).toBe('chat-1');
  });

  it('takes the earliest observed on that revision, then the lowest id', () => {
    const late = provenance({ id: 'p1', memoryRevisionId: 'revision-1', type: 'manual', observedAt: '2026-11-20T09:00:00Z' });
    const early = provenance({ id: 'p3', memoryRevisionId: 'revision-1', conversationId: 'chat-early', observedAt: '2026-11-05T09:00:00Z' });
    const tie = provenance({ id: 'p2', memoryRevisionId: 'revision-1', conversationId: 'chat-tie', observedAt: '2026-11-05T09:00:00Z' });
    expect(memoryDetailSource({ provenance: [late, early, tie], revisions })?.conversationId).toBe('chat-tie');
  });

  it('falls back to the earliest provenance overall when none is on a revision', () => {
    const later = provenance({ id: 'p2', memoryRevisionId: 'gone', type: 'manual', createdAt: '2026-11-20T09:00:00Z' });
    const earlier = provenance({ id: 'p1', memoryRevisionId: 'gone', conversationId: 'chat-1', createdAt: '2026-11-02T09:00:00Z' });
    expect(memoryDetailSource({ source: null, provenance: [later, earlier], revisions })?.conversationId).toBe('chat-1');
  });
});
