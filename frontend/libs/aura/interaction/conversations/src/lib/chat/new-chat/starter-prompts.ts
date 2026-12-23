import type { AuraIconName } from '@aura/shared/ui';

/** A starter on the new chat page: a short title, a hint under it, and the text it puts in the message box. */
export interface StarterPrompt {
  readonly id: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: AuraIconName;
  readonly prompt: string;
}

/** Four plain, useful starters (CHAT-01). No real names, places or companies. */
export const STARTER_PROMPTS: ReadonlyArray<StarterPrompt> = [
  {
    id: 'compare-documents',
    title: 'Compare two documents',
    hint: '"What changed between these two contracts?"',
    icon: 'file-text',
    prompt: 'What changed between these two contracts? List the important differences in plain words.',
  },
  {
    id: 'plan-week',
    title: 'Plan my week',
    hint: 'Uses your calendar and reminders',
    icon: 'calendar',
    prompt: 'Help me plan my week. Look at my calendar and reminders and suggest what to do when.',
  },
  {
    id: 'research-question',
    title: 'Research a question',
    hint: '"Best heat pump for an old house"',
    icon: 'search',
    prompt: 'What is the best heat pump for an old house? Compare the main options and their costs.',
  },
  {
    id: 'write-something',
    title: 'Write something',
    hint: '"A friendly reply to the landlord"',
    icon: 'pencil',
    prompt: 'Write a friendly reply to my landlord about ',
  },
];
