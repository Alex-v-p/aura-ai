import type { PersonaDraft } from './persona-models';

/** Plain copy shared by Try it (PERS-03, PERS-07). */
export const TRY_IT_COPY = {
  placeholder: 'Type a message to hear how it talks, e.g. "What should I pack first?"',
  writing: 'Writing a sample…',
  failed: "Couldn't write a sample right now. Try again in a moment.",
  signedOut: 'Your session ended. Sign in again to try it. Nothing was changed.',
  forbidden: "You can't try personalities with this account.",
  noModels: 'No models can be used for previews right now. You can still save this personality and try it in a chat.',
  modelsFailed: "Couldn't load the models for previews.",
  turnedOff: 'Turn it on to try it.',
  needsPrompt: 'Type a test message first.',
  needsInstructions: 'Say how it should talk first, then try it.',
  sampleNote: 'Sample only. Not saved and not added to your chats.',
  stale: 'You changed it since this sample. Try again to hear the new version.',
} as const;

/** Copy that differs on the personality page (PERS-07). */
export const TRY_IT_DETAIL_COPY = {
  noModels: 'No models can be used for previews right now. Your assistants are not affected.',
  modelsFailed: "Models couldn't load, so Try is paused.",
} as const;

export type TryItContext = 'create' | 'detail';

/**
 * The preview API needs a non-empty name and description (minLength 1). Only "How it talks"
 * shapes the sample, so blank name/description get neutral stand-ins for the preview only.
 */
export function previewDraftFor(draft: PersonaDraft): PersonaDraft {
  return {
    displayName: draft.displayName.trim() || 'New personality',
    description: draft.description.trim() || 'A personality being drafted.',
    behavioralInstructions: draft.behavioralInstructions.trim(),
  };
}

export function tryItInputError(prompt: string, draft: PersonaDraft): string | null {
  if (!draft.behavioralInstructions.trim()) return TRY_IT_COPY.needsInstructions;
  if (!prompt.trim()) return TRY_IT_COPY.needsPrompt;
  return null;
}
