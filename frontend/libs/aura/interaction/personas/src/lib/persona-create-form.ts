import type { PersonaDraft } from './persona-models';

export type PersonaCreateField = keyof PersonaDraft;
export type PersonaCreateErrors = Partial<Record<PersonaCreateField, string>>;

/** Same limits as the API (CreatePersonaRequest). */
export const PERSONA_CREATE_LIMITS: Readonly<Record<PersonaCreateField, number>> = {
  displayName: 255,
  description: 2000,
  behavioralInstructions: 32768,
};

export const PERSONA_CREATE_COPY = {
  order: ['displayName', 'description', 'behavioralInstructions'] as ReadonlyArray<PersonaCreateField>,
  messages: {
    displayName: 'Add a name.',
    description: 'Add a short description.',
    behavioralInstructions: 'Say how it should talk.',
  } as Readonly<Record<PersonaCreateField, string>>,
} as const;

export function personaCreateErrors(draft: PersonaDraft): PersonaCreateErrors {
  const errors: PersonaCreateErrors = {};
  for (const field of PERSONA_CREATE_COPY.order) {
    if (!draft[field].trim()) errors[field] = PERSONA_CREATE_COPY.messages[field];
  }
  return errors;
}

/** Body of "Discard this new personality?" (W2AsstDialogs B). */
export function personaDiscardCopy(draft: PersonaDraft): string {
  const name = draft.displayName.trim();
  const hasHow = !!draft.behavioralInstructions.trim();
  if (name && hasHow) return `"${name}" and what you wrote about how it talks will be lost. Nothing was saved yet.`;
  if (name) return `"${name}" and what you typed will be lost. Nothing was saved yet.`;
  return 'What you typed will be lost. Nothing was saved yet.';
}
