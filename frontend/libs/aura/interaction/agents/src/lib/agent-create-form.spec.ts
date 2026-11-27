import { describe, expect, it } from 'vitest';
import { discardMessage, firstInvalidField, isAgentDraftDirty, validateAgentDraft } from './agent-create-form';

const blank = { displayName: '', purpose: '', behavioralInstructions: '', personaRevisionId: '' };

describe('agent create form helpers', () => {
  it('reports plain inline errors in focus order', () => {
    const errors = validateAgentDraft(blank);
    expect(errors.displayName).toBe('Give your assistant a name.');
    expect(errors.purpose).toBe("Say in one sentence what it's for.");
    expect(firstInvalidField(errors)).toBe('displayName');
    expect(firstInvalidField(validateAgentDraft({ ...blank, displayName: 'Helper', purpose: 'Plans', behavioralInstructions: 'Do it' }))).toBe('personaRevisionId');
    expect(validateAgentDraft({ displayName: 'Helper', purpose: 'Plans', behavioralInstructions: 'Do it', personaRevisionId: 'p1' })).toEqual({});
  });

  it('knows when there is something to lose and says what', () => {
    expect(isAgentDraftDirty(blank)).toBe(false);
    expect(isAgentDraftDirty({ ...blank, initialToolGrants: [{ toolId: 'memory.search', toolVersion: 1 }] })).toBe(true);
    expect(discardMessage({ ...blank, displayName: 'Move-out helper', purpose: 'Plans the move', behavioralInstructions: 'Keep a box list' }))
      .toBe(`You've filled in a name, what it's for and instructions for "Move-out helper". If you leave now, they're gone.`);
    expect(discardMessage({ ...blank, purpose: 'Plans' })).toBe("You've filled in what it's for. If you leave now, they're gone.");
  });
});
