import { describe, expect, it } from 'vitest';
import { returnToLabel, returnUrlWithPick, safeReturnTo } from './persona-create-return';

describe('persona create return trip', () => {
  it('accepts internal assistant paths', () => {
    expect(safeReturnTo('/agents/new')).toBe('/agents/new');
    expect(safeReturnTo('/agents/abc-123?tab=basics')).toBe('/agents/abc-123?tab=basics');
  });

  it('rejects anything that could leave the app or the assistants area', () => {
    for (const value of [null, undefined, '', '/agents', '/personas', 'https://evil.test/agents/new', '//evil.test/agents/new', '/agents//evil.test', '/agents/\\evil', '/agents/../settings', '/agents/new\n', 'javascript:alert(1)', `/agents/${'x'.repeat(600)}`]) {
      expect(safeReturnTo(value)).toBeNull();
    }
  });

  it('names where Save leads', () => {
    expect(returnToLabel('/agents/new')).toBe('New assistant');
    expect(returnToLabel('/agents/new?draft=1')).toBe('New assistant');
    expect(returnToLabel('/agents/abc')).toBe('the assistant');
  });

  it('adds the picked personality and keeps the rest of the url', () => {
    expect(returnUrlWithPick('/agents/new', 'r1')).toBe('/agents/new?personality=r1');
    expect(returnUrlWithPick('/agents/new?step=2#basics', 'r1')).toBe('/agents/new?step=2&personality=r1#basics');
    expect(returnUrlWithPick('/agents/new?personality=old', 'r1')).toBe('/agents/new?personality=r1');
  });
});
