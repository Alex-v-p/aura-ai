import { describe, expect, it } from 'vitest';
import {
  confidenceWord, fadeWord, isDeleteWord, provenanceIcon, provenanceNote, provenanceTitle, relationWord, scopeWord, shortText, statusDialogCopy, statusWord,
  validWord, withCurrent, CONFIDENCE_OPTIONS,
} from './memory-detail-words';

describe('memory detail words', () => {
  it('maps every status to a plain word', () => {
    expect(['active', 'disabled', 'archived', 'dormant', 'superseded', 'disputed'].map((status) => statusWord(status as never)))
      .toEqual(['Active', 'Turned off', 'Archived', 'Not used lately', 'Replaced', 'Contradicted']);
  });

  it('accepts DELETE in any case and nothing else', () => {
    expect(isDeleteWord(' delete ')).toBe(true);
    expect(isDeleteWord('DELETE')).toBe(true);
    expect(isDeleteWord('PURGE MEMORY')).toBe(false);
    expect(isDeleteWord('')).toBe(false);
  });

  it('uses plain scope, confidence, fade and validity words', () => {
    expect(scopeWord({ type: 'user' }, null)).toBe('All my assistants');
    expect(scopeWord({ type: 'agent', agentProfileId: 'a' }, 'Home helper')).toBe('Only Home helper');
    expect(scopeWord({ type: 'agent', agentProfileId: 'a' }, null)).toBe('Only one assistant');
    expect(confidenceWord(1)).toBe('Certain');
    expect(confidenceWord(0.92)).toBe('Very sure');
    expect(fadeWord(90)).toBe('About 90 days unless used');
    expect(fadeWord(365)).toBe('About a year unless used');
    expect(validWord(null, null)).toBe('Always (no start or end date)');
    expect(validWord('2026-11-12T09:00:00Z', null)).toBe('From 12 Nov 2026, no end date');
  });

  it('keeps an exact current value among the word options', () => {
    expect(withCurrent(CONFIDENCE_OPTIONS, 0.9, String)).toBe(CONFIDENCE_OPTIONS);
    expect(withCurrent(CONFIDENCE_OPTIONS, 0.92, (value) => `x${value}`)[0]).toEqual({ value: 0.92, label: 'x0.92 (current)' });
  });

  it('reads a supersede link on a replaced memory as Replaced by', () => {
    const relation = { type: 'supersedes' as const, memoryId: 'm2', createdAt: '' };
    expect(relationWord(relation, { status: 'superseded' })).toBe('Replaced by');
    expect(relationWord(relation, { status: 'active' })).toBe('Replaces');
    expect(relationWord({ ...relation, type: 'disputes' }, { status: 'disputed' })).toBe('Contradicts');
  });

  it('names where a memory came from, reading approved chat suggestions (run) as a chat', () => {
    const types = ['conversation_message', 'run', 'manual', 'import', 'system'] as const;
    expect(types.map(provenanceTitle)).toEqual(['From a chat', 'From a chat', 'Added by you', 'Imported', 'Added by Aura']);
    expect(types.map(provenanceIcon)).toEqual(['message-circle', 'message-circle', 'user', 'upload', 'sparkles']);
  });

  it('notes a chat it cannot link to, and nothing once the chat is known', () => {
    expect(provenanceNote('conversation_message')).toBe("Aura can't show which chat this came from yet.");
    expect(provenanceNote('run', null)).toBe("Aura can't show which chat this came from yet.");
    expect(provenanceNote('conversation_message', 'chat-7')).toBeNull();
    expect(provenanceNote('manual')).toBeNull();
  });

  it('shortens on a word boundary', () => {
    expect(shortText('Prefers trains over short flights', 28)).toBe('Prefers trains over short…');
    expect(shortText('Short', 28)).toBe('Short');
  });

  it('has confirm copy that says nothing is deleted', () => {
    expect(statusDialogCopy('disabled', 'Budget for a new e-bike', 'active').body).toContain('Nothing is deleted.');
    expect(statusDialogCopy('active', 'x', 'archived').confirm).toBe('Bring back');
    expect(statusDialogCopy('active', 'x', 'disabled').toast).toBe('Turned back on.');
  });
});
