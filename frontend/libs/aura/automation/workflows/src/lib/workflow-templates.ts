import type { AuraIconName } from '@aura/shared/ui';
import type { WorkflowAuthoringDraft } from './workflow-models';

/**
 * Optional values a caller can pass when it turns a template into a draft.
 * Templates never pick an assistant on their own: without `agentRevisionId`
 * the assistant task keeps an empty id, so the editor shows "no assistant
 * chosen" and the existing validation asks the person to choose one.
 */
export interface WorkflowTemplateContext {
  readonly agentRevisionId?: string;
}

export interface WorkflowTemplate {
  readonly id: string;
  readonly name: string;
  /** One plain sentence for the gallery card. */
  readonly description: string;
  /** Step names in order, in the same words the editor uses. */
  readonly steps: ReadonlyArray<string>;
  readonly icon: AuraIconName;
  /** A fresh, unsaved authoring draft (the payload `createDraft` sends). */
  build(context?: WorkflowTemplateContext): WorkflowAuthoringDraft;
}

const assistant = (context: WorkflowTemplateContext | undefined): string => context?.agentRevisionId?.trim() ?? '';

export const WORKFLOW_TEMPLATES: ReadonlyArray<WorkflowTemplate> = [
  {
    id: 'weekly-summary',
    name: 'Weekly summary',
    description: 'Writes a summary from the notes you give it, asks you, then posts it to Updates.',
    steps: ['Assistant task', 'Ask me first', 'Send me an update'],
    icon: 'file-text',
    build: (context) => ({
      displayName: 'Weekly summary',
      inputFields: [{ name: 'notes_for_this_week', valueType: 'bounded_text' }],
      steps: [
        { kind: 'agent_run', agentRevisionId: assistant(context), instructions: 'Write a short, friendly summary of my week from these notes.', input: { source: 'instance_input', field: 'notes_for_this_week' } },
        { kind: 'owner_approval' },
        { kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'output' } },
      ],
    }),
  },
  {
    id: 'bill-check-before-payday',
    name: 'Bill check before payday',
    description: 'Sorts the bills you list, asks you, waits until payday, then reminds you in Updates.',
    steps: ['Assistant task', 'Ask me first', 'Wait until', 'Send me an update'],
    icon: 'calendar',
    build: (context) => ({
      displayName: 'Bill check before payday',
      inputFields: [
        { name: 'bills_to_check', valueType: 'bounded_text' },
        { name: 'payday', valueType: 'instant' },
      ],
      steps: [
        { kind: 'agent_run', agentRevisionId: assistant(context), instructions: 'Sort these bills by due date and add up what I need to pay.', input: { source: 'instance_input', field: 'bills_to_check' } },
        { kind: 'owner_approval' },
        { kind: 'wait_until', dueAt: { source: 'instance_input', field: 'payday' } },
        { kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'output' } },
      ],
    }),
  },
  {
    id: 'ask-before-sending-a-note',
    name: 'Ask me before sending a note',
    description: 'Asks you about the note you write, then posts it to Updates.',
    steps: ['Ask me first', 'Send me an update'],
    icon: 'message-circle',
    build: () => ({
      displayName: 'Ask me before sending a note',
      inputFields: [{ name: 'note', valueType: 'bounded_text' }],
      steps: [
        { kind: 'owner_approval' },
        { kind: 'owner_notification', content: { source: 'instance_input', field: 'note' } },
      ],
    }),
  },
  {
    id: 'follow-up-later',
    name: 'Follow up later',
    description: 'Waits until a date you choose, then nudges you.',
    steps: ['Wait until', 'Send me an update'],
    icon: 'clock',
    build: () => ({
      displayName: 'Follow up later',
      inputFields: [
        { name: 'follow_up_date', valueType: 'instant' },
        { name: 'what_to_follow_up_on', valueType: 'bounded_text' },
      ],
      steps: [
        { kind: 'wait_until', dueAt: { source: 'instance_input', field: 'follow_up_date' } },
        { kind: 'owner_notification', content: { source: 'instance_input', field: 'what_to_follow_up_on' } },
      ],
    }),
  },
];

export function findWorkflowTemplate(id: string | null | undefined): WorkflowTemplate | undefined {
  return id ? WORKFLOW_TEMPLATES.find((template) => template.id === id) : undefined;
}
