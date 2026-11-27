import { describe, expect, it } from 'vitest';
import {
  actionErrorMessage, confidenceLabel, isIncompleteSuggestion, keepEffect, nextSuggestionId, positionText, rejectReason, relativeTime,
  scopeLabel, sessionIssue, sourceLine, suggestionPills, suggestionText, validToFromInput, dateInputValue,
} from './memory-review-labels';
import { fakeCandidate } from './memory-review-testing';

describe('memory review labels', () => {
  it('shows pills only when the data says something', () => {
    expect(suggestionPills(fakeCandidate('a', 'Plain'))).toEqual([]);
    expect(suggestionPills(fakeCandidate('b', 'Peanuts', { sensitivity: 'health' }))).toEqual([{ label: 'Health', tone: 'warning' }]);
    expect(suggestionPills(fakeCandidate('c', 'Veg', { action: 'supersede', relatedMemoryId: 'm1' }))).toEqual([{ label: 'Updates a memory', tone: 'info' }]);
    expect(suggestionPills(fakeCandidate('d', null))).toEqual([{ label: 'Incomplete', tone: 'danger' }]);
  });

  it('treats a review candidate without content, kind or scope as incomplete', () => {
    expect(isIncompleteSuggestion(fakeCandidate('a', null))).toBe(true);
    expect(isIncompleteSuggestion(fakeCandidate('b', 'Text', { scope: null }))).toBe(true);
    expect(isIncompleteSuggestion(fakeCandidate('c', 'Text'))).toBe(false);
    expect(suggestionText(fakeCandidate('d', '  '))).toBe('Suggestion text is missing');
  });

  it('builds a reason that is never empty and fits Core', () => {
    expect(rejectReason('Not true', '')).toBe('Not true');
    expect(rejectReason('', '  ')).toBe('Not worth keeping');
    expect(rejectReason('Out of date', ' moved   house ')).toBe('Out of date: moved house');
    expect(rejectReason('Too personal', 'x'.repeat(200))).toHaveLength(64);
  });

  it('words time, confidence, scope and source plainly', () => {
    const now = new Date('2026-11-26T14:00:00Z');
    expect(relativeTime('2026-11-26T12:00:00Z', now)).toBe('2 hours ago');
    expect(relativeTime('2026-11-26T13:59:30Z', now)).toBe('Just now');
    expect(relativeTime('2026-11-25T09:00:00Z', now)).toBe('Yesterday');
    expect(relativeTime('not a date', now)).toBe('');
    expect(sourceLine(fakeCandidate('a', 'x', { createdAt: '2026-11-26T12:00:00Z' }), now)).toBe('From a chat · 2 hours ago');
    expect(confidenceLabel(0.81)).toBe('Fairly sure (81%)');
    expect(confidenceLabel(0.2)).toBe('Unsure (20%)');
    expect(scopeLabel({ type: 'user' }, () => null)).toBe('All my assistants');
    expect(scopeLabel({ type: 'agent', agentProfileId: 'home' }, () => 'Home helper')).toBe('Only Home helper');
    expect(scopeLabel({ type: 'agent', agentProfileId: 'gone' }, () => null)).toBe('Only one assistant');
  });

  it('counts the queue honestly', () => {
    expect(positionText(1, 4, false)).toBe('Suggestion 2 of 4');
    expect(positionText(1, 20, true)).toBe('Suggestion 2');
    expect(positionText(-1, 4, false)).toBe('');
  });

  it('opens the next suggestion in the same slot, else the one before', () => {
    expect(nextSuggestionId(['a', 'b', 'c'], 'b')).toBe('c');
    expect(nextSuggestionId(['a', 'b', 'c'], 'c')).toBe('b');
    expect(nextSuggestionId(['a'], 'a')).toBeNull();
    expect(nextSuggestionId(['a', 'b'], 'z')).toBe('a');
  });

  it('explains what keeping does and maps errors and sessions', () => {
    expect(keepEffect('create', false)).toBe('It becomes a new memory.');
    expect(keepEffect('supersede', true)).toBe('It replaces');
    expect(actionErrorMessage(409)).toMatch(/changed somewhere else/);
    expect(actionErrorMessage(null)).toBe('Something went wrong.');
    expect(sessionIssue(true, 401)).toBe('session');
    expect(sessionIssue(false, 403)).toBe('forbidden');
    expect(sessionIssue(true, 503)).toBe('error');
    expect(sessionIssue(false, null)).toBe('none');
  });

  it('round-trips the valid-until date input', () => {
    expect(dateInputValue('2027-03-01T10:00:00Z')).toBe('2027-03-01');
    expect(dateInputValue(null)).toBe('');
    expect(validToFromInput('2027-03-01')).toBe('2027-03-01T23:59:59.000Z');
    expect(validToFromInput('')).toBeNull();
  });
});
