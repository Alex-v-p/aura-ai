import { describe, expect, it } from 'vitest';
import { diffSides, diffText, diffWords, otherFieldsSummary, tokenizeLines, tokenizeWords, type DiffSegment } from './persona-versions-diff';

const join = (segments: ReadonlyArray<{ text: string }>) => segments.map((segment) => segment.text).join('');
const marked = (segments: ReadonlyArray<DiffSegment>): string =>
  segments.map((s) => (s.kind === 'added' ? `[+${s.text}]` : s.kind === 'removed' ? `[-${s.text}]` : s.text)).join('');

// Ported from agents/agent-history-diff.spec.ts (the algorithm moved here as the shared diff).
describe('shared text diff', () => {
  it('tokenizes words, spaces and punctuation separately', () => {
    expect(tokenizeWords("Use euros. It's fine")).toEqual(['Use', ' ', 'euros', '.', ' ', "It's", ' ', 'fine']);
    expect(tokenizeLines('a\nb\n\nc')).toEqual(['a\n', 'b\n', '\n', 'c']);
    expect(tokenizeWords('')).toEqual([]);
  });

  it('returns one same segment for equal texts and nothing for two empty texts', () => {
    expect(diffText('Same text', 'Same text')).toEqual([{ kind: 'same', text: 'Same text' }]);
    expect(diffText('', '')).toEqual([]);
  });

  it('marks added and removed words and keeps both texts reconstructable', () => {
    const before = 'Suggest who to call and book a slot. Use euros.';
    const after = 'Suggest who to call and draft the message. Use euros and metric units.';
    const segments = diffText(before, after);
    expect(join(segments.filter((s) => s.kind !== 'added'))).toBe(before);
    expect(join(segments.filter((s) => s.kind !== 'removed'))).toBe(after);
    expect(segments.some((s) => s.kind === 'removed' && s.text.includes('book'))).toBe(true);
    expect(segments.some((s) => s.kind === 'added' && s.text.includes('metric'))).toBe(true);
  });

  it('joins whitespace between changed words into one mark per side', () => {
    const sides = diffSides('Check my files first.', 'Check my bills and files first.');
    expect(sides.changed).toBe(true);
    expect(join(sides.before)).toBe('Check my files first.');
    expect(join(sides.after)).toBe('Check my bills and files first.');
    const added = sides.after.filter((s) => s.kind === 'added');
    expect(added).toHaveLength(1);
    expect(added[0].text).toContain('bills and');
    expect(sides.before.every((s) => s.kind === 'same')).toBe(true);
  });

  it('handles a text that was emptied or written from scratch', () => {
    expect(diffText('', 'New text')).toEqual([{ kind: 'added', text: 'New text' }]);
    expect(diffText('Old text', '')).toEqual([{ kind: 'removed', text: 'Old text' }]);
    expect(diffSides('a', 'a').changed).toBe(false);
  });

  it('falls back to lines, then to the whole middle, for very long texts', () => {
    // 5 × 5 changed words exceed the limit, 1 × 1 changed lines don't.
    const lines = diffText('one two\nthree four five\nsix', 'one two\nTHREE four FIVE\nsix', 2);
    expect(lines).toEqual([
      { kind: 'same', text: 'one two\n' },
      { kind: 'removed', text: 'three four five\n' },
      { kind: 'added', text: 'THREE four FIVE\n' },
      { kind: 'same', text: 'six' },
    ]);
    const whole = diffText('a\nb\nc\nd', 'w\nx\ny\nz', 1);
    expect(join(whole.filter((s) => s.kind !== 'added'))).toBe('a\nb\nc\nd');
    expect(join(whole.filter((s) => s.kind !== 'removed'))).toBe('w\nx\ny\nz');
  });
});

describe('personality compare', () => {
  it('keeps diffWords as an alias of diffSides', () => {
    expect(diffWords).toBe(diffSides);
  });

  it('shows how-it-talks changes per column', () => {
    const diff = diffSides(
      'Be warm and encouraging.\n\nCelebrate small wins and end with a question.',
      'Be calm and plain-spoken.\n\nCelebrate small wins. Ask one question at a time.',
    );
    expect(marked(diff.before)).toContain('[-warm]');
    expect(marked(diff.after)).toContain('[+calm]');
    expect(diff.before.every((s) => s.kind !== 'added')).toBe(true);
    expect(diff.after.every((s) => s.kind !== 'removed')).toBe(true);
  });

  it('summarises the name and description in plain words', () => {
    const base = { displayName: 'Calm', description: 'Short answers.' };
    expect(otherFieldsSummary(base, { ...base })).toBe('Name and description: no change.');
    expect(otherFieldsSummary(base, { ...base, displayName: 'Calm and practical' })).toBe('Name changed from "Calm" to "Calm and practical". Description: no change.');
    expect(otherFieldsSummary(base, { ...base, description: 'Longer.' })).toBe('Description changed. Name: no change.');
    expect(otherFieldsSummary(base, { displayName: 'X', description: 'Y' })).toContain('Description changed too.');
  });
});
