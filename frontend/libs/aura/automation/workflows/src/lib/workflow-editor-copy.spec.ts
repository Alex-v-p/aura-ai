import { describe, expect, it } from 'vitest';
import type { WorkflowStep } from '@aura/aura-api-client';
import { validateWorkflowDraft, type WorkflowAuthoringDraft } from './workflow-models';
import {
  duplicateStepIn, editorIds, inputNameFromQuestion, inputQuestion, moveStepIn, removeStepConsequences, removeStepIn, renameInputIn,
  sameAuthoring, sourceOptions, stepSummary, workflowProblems,
} from './workflow-editor-copy';

const steps: ReadonlyArray<WorkflowStep> = [
  { kind: 'agent_run', agentRevisionId: 'rev-1', instructions: 'Write it', input: { source: 'instance_input', field: 'Notes_for_this_week' } },
  { kind: 'owner_approval' },
  { kind: 'wait_until', dueAt: { source: 'instance_input', field: 'Send_at' } },
  { kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'output' } },
];
const draft: WorkflowAuthoringDraft = { displayName: 'Friday wrap-up', inputFields: [{ name: 'Notes_for_this_week', valueType: 'bounded_text' }, { name: 'Send_at', valueType: 'instant' }], steps };

describe('workflow editor copy', () => {
  it('turns questions into input names and back', () => {
    expect(inputNameFromQuestion("Notes for this week's call")).toBe('Notes_for_this_weeks_call');
    expect(inputNameFromQuestion('  2 dates')).toBe('dates');
    expect(inputQuestion('notes_for_this_week')).toBe('Notes for this week');
  });

  it('offers run inputs of the right type and outputs of earlier steps only', () => {
    expect(sourceOptions(draft, 3, 'value').map((option) => option.label)).toEqual(['Your answer to "Notes for this week"', 'What step 1 made', 'Your answer in step 2', 'Whether step 2 finished']);
    expect(sourceOptions(draft, 2, 'wait').map((option) => option.value)).toEqual(['input:Send_at']);
    expect(sourceOptions(draft, 0, 'value').map((option) => option.value)).toEqual(['input:Notes_for_this_week']);
  });

  it('keeps step references on the same step when steps move, are removed or duplicated', () => {
    const moved = moveStepIn(steps, 0, 1);
    expect(moved[1].kind).toBe('agent_run');
    expect(moved[3]).toMatchObject({ content: { source: 'step_output', stepOrdinal: 2 } });
    const removed = removeStepIn(steps, 0);
    expect(removed).toHaveLength(3);
    expect(removed[2]).toMatchObject({ content: { source: 'instance_input', field: '' } });
    const withoutApproval = removeStepIn(steps, 1);
    expect(withoutApproval[2]).toMatchObject({ content: { source: 'step_output', stepOrdinal: 1 } });
    const duplicated = duplicateStepIn(steps, 1);
    expect(duplicated).toHaveLength(5);
    expect(duplicated[2].kind).toBe('owner_approval');
    expect(duplicated[4]).toMatchObject({ content: { stepOrdinal: 1 } });
  });

  it('follows a renamed run input into the steps that use it', () => {
    const renamed = renameInputIn(steps, 'Send_at', 'Post_at');
    expect(renamed[2]).toMatchObject({ dueAt: { field: 'Post_at' } });
  });

  it('names what changes when a step is removed', () => {
    expect(removeStepConsequences(steps, 1)).toEqual([{ title: 'Step 3 will no longer wait for you', detail: 'Without this step, step 3 runs without asking you first.' }]);
    expect(removeStepConsequences(steps, 0)[0].title).toBe('Step 4 loses what it works from');
  });

  it('turns validation errors into plain problems in page order, each pointing at its field', () => {
    const broken: WorkflowAuthoringDraft = {
      displayName: '',
      inputFields: [{ name: 'Send_at', valueType: 'instant' }, { name: 'Send_at', valueType: 'instant' }],
      steps: [{ kind: 'agent_run', agentRevisionId: '', instructions: '', input: { source: 'instance_input', field: 'Send_at' } }, { kind: 'owner_notification', content: { source: 'instance_input', field: '' } }],
    };
    const problems = workflowProblems(validateWorkflowDraft(broken), broken);
    expect(problems.map((problem) => problem.summary)).toEqual([
      'Name: give this workflow a name',
      'Step 1: choose an assistant',
      'Step 1: tell the assistant what to do',
      'Step 2: choose what the message says',
      'Run inputs, question 2: you already ask "Send at". Use different wording',
    ]);
    expect(problems[1].targetId).toBe(editorIds.assistant(0));
    expect(problems[3].message).toBe('Choose what the message says: a question from Run inputs or what an earlier step made.');
    const removedInput = workflowProblems({ 'steps.0.mapping': 'Choose an input field that exists.' }, { ...draft, inputFields: [] });
    expect(removedInput[0].message).toBe('Choose a question from Run inputs. The one it used was removed.');
  });

  it('maps server issue paths and codes', () => {
    const problems = workflowProblems({ 'steps[2].dueAt': 'type mismatch' }, draft);
    expect(problems[0]).toMatchObject({ summary: 'Step 3: choose when to wait until', message: 'This needs a different kind of answer.', targetId: editorIds.source(2), stepIndex: 2 });
  });

  it('summarizes steps in plain words and compares drafts without key order', () => {
    expect(stepSummary(steps[3], [])).toBe('Send me an update with what step 1 made.');
    expect(stepSummary(steps[1], [])).toContain("don't answer in 7 days");
    expect(sameAuthoring(draft, { steps: draft.steps, inputFields: draft.inputFields, displayName: draft.displayName })).toBe(true);
    expect(sameAuthoring(draft, { ...draft, displayName: 'Other' })).toBe(false);
  });
});
