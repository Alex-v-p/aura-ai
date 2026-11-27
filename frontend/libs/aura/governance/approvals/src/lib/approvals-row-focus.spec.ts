import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// jsdom can't paint :focus-visible, so this guards the rule that draws the row ring at every width.
describe('Needs you row focus ring', () => {
  const source = readFileSync('libs/aura/governance/approvals/src/lib/approvals-page.component.ts', 'utf8');

  it('outlines the whole row with the shared focus token when its link has keyboard focus', () => {
    expect(source).toMatch(/\.request-row:has\(\.row-link:focus-visible\)\s*\{[^}]*outline: 2px solid var\(--focus\)/);
  });

  it('is not switched off at phone width', () => {
    const phoneRules = source.slice(source.indexOf('@media (max-width: 760px)'));
    expect(phoneRules).not.toMatch(/focus-visible[^}]*outline: none/);
  });
});
