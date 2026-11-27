import type { AgentDraft, InitialAgentMemoryPolicy } from './agent-models';

/** Field limits from the CreateAgentRequest contract. */
export const AGENT_NAME_MAX = 255;
export const AGENT_PURPOSE_MAX = 2000;
export const AGENT_INSTRUCTIONS_MAX = 32768;

export type AgentCreateField = 'displayName' | 'purpose' | 'behavioralInstructions' | 'personaRevisionId';
export type AgentCreateErrors = Partial<Record<AgentCreateField, string>>;

/** Order in which focus moves to the first field with a problem. */
export const AGENT_CREATE_FIELD_ORDER: ReadonlyArray<AgentCreateField> = ['displayName', 'purpose', 'personaRevisionId', 'behavioralInstructions'];

export const AGENT_CREATE_MESSAGES: Readonly<Record<AgentCreateField, string>> = {
  displayName: 'Give your assistant a name.',
  purpose: "Say in one sentence what it's for.",
  personaRevisionId: 'Pick a personality for how it talks.',
  behavioralInstructions: 'Tell it how to do its job.',
};

/** Starting values when someone picks Off or Automatic (the create form's earlier defaults). */
export function defaultAgentMemoryPolicy(): InitialAgentMemoryPolicy {
  return { recallMode: 'automatic', automaticRecallThreshold: 0.7, sharedUserRead: true, currentAgentRead: true, sharedUserPromotion: false, fallbackRelevanceThreshold: 0.7, maxMemories: 8, contextBudgetFraction: 0.15, fallbackAgentProfileIds: [] };
}

export function validateAgentDraft(draft: AgentDraft): AgentCreateErrors {
  const errors: AgentCreateErrors = {};
  if (!draft.displayName.trim()) errors.displayName = AGENT_CREATE_MESSAGES.displayName;
  else if (draft.displayName.length > AGENT_NAME_MAX) errors.displayName = `Keep the name under ${AGENT_NAME_MAX} characters.`;
  if (!draft.purpose.trim()) errors.purpose = AGENT_CREATE_MESSAGES.purpose;
  else if (draft.purpose.length > AGENT_PURPOSE_MAX) errors.purpose = `Keep this under ${AGENT_PURPOSE_MAX.toLocaleString('en')} characters.`;
  if (!draft.personaRevisionId) errors.personaRevisionId = AGENT_CREATE_MESSAGES.personaRevisionId;
  if (!draft.behavioralInstructions.trim()) errors.behavioralInstructions = AGENT_CREATE_MESSAGES.behavioralInstructions;
  else if (draft.behavioralInstructions.length > AGENT_INSTRUCTIONS_MAX) errors.behavioralInstructions = `Keep the instructions under ${AGENT_INSTRUCTIONS_MAX.toLocaleString('en')} characters.`;
  return errors;
}

export function firstInvalidField(errors: AgentCreateErrors): AgentCreateField | null {
  return AGENT_CREATE_FIELD_ORDER.find((field) => !!errors[field]) ?? null;
}

/** True when the draft holds anything the person would lose by leaving. */
export function isAgentDraftDirty(draft: AgentDraft): boolean {
  return Boolean(draft.displayName.trim() || draft.purpose.trim() || draft.behavioralInstructions.trim() || draft.personaRevisionId || draft.initialToolGrants?.length || draft.initialMemoryPolicy);
}

/** "a name, what it's for and instructions" for the discard dialog. */
export function filledPartsSummary(draft: AgentDraft): string {
  const parts: string[] = [];
  if (draft.displayName.trim()) parts.push('a name');
  if (draft.purpose.trim()) parts.push("what it's for");
  if (draft.behavioralInstructions.trim()) parts.push('instructions');
  if (draft.personaRevisionId) parts.push('a personality');
  if (draft.initialToolGrants?.length || draft.initialMemoryPolicy) parts.push('advanced settings');
  if (parts.length <= 1) return parts[0] ?? 'some details';
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

export function discardMessage(draft: AgentDraft): string {
  const name = draft.displayName.trim();
  return `You've filled in ${filledPartsSummary(draft)}${name ? ` for "${name}"` : ''}. If you leave now, they're gone.`;
}
