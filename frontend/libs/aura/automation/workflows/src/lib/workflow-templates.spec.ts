import { describe, expect, it } from 'vitest';
import { validateWorkflowDraft, WORKFLOW_STEP_KINDS } from './workflow-models';
import { findWorkflowTemplate, WORKFLOW_TEMPLATES } from './workflow-templates';

const assistantId = 'agent-revision-fixture';

describe('workflow templates', () => {
  it('offers the four designed templates with unique ids', () => {
    expect(WORKFLOW_TEMPLATES.map((template) => template.name)).toEqual(['Weekly summary', 'Bill check before payday', 'Ask me before sending a note', 'Follow up later']);
    expect(new Set(WORKFLOW_TEMPLATES.map((template) => template.id)).size).toBe(WORKFLOW_TEMPLATES.length);
  });

  it.each(WORKFLOW_TEMPLATES.map((template) => [template.id, template] as const))('%s builds a draft that passes client-side validation once an assistant is chosen', (_id, template) => {
    const draft = template.build({ agentRevisionId: assistantId });
    expect(validateWorkflowDraft(draft)).toEqual({});
    expect(draft.steps.every((step) => (WORKFLOW_STEP_KINDS as ReadonlyArray<string>).includes(step.kind))).toBe(true);
    expect(draft.steps.filter((step) => step.kind === 'agent_run').length).toBeLessThanOrEqual(1);
    expect(draft.steps).toHaveLength(template.steps.length);
  });

  it.each(WORKFLOW_TEMPLATES.map((template) => [template.id, template] as const))('%s leaves the assistant unchosen without a context', (_id, template) => {
    const draft = template.build();
    const errors = validateWorkflowDraft(draft);
    const agentIndex = draft.steps.findIndex((step) => step.kind === 'agent_run');
    if (agentIndex < 0) expect(errors).toEqual({});
    else {
      expect(draft.steps[agentIndex]).toMatchObject({ agentRevisionId: '' });
      expect(Object.keys(errors)).toEqual([`steps.${agentIndex}.agentRevisionId`]);
    }
  });

  it('returns a fresh draft on every build', () => {
    const template = WORKFLOW_TEMPLATES[0];
    const first = template.build();
    const second = template.build();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.steps).not.toBe(second.steps);
  });

  it('uses plain words without email, download or news wording', () => {
    for (const template of WORKFLOW_TEMPLATES) expect(`${template.name} ${template.description} ${template.steps.join(' ')}`).not.toMatch(/e-?mail|download|news/i);
  });

  it('finds templates by id and ignores unknown ids', () => {
    expect(findWorkflowTemplate('follow-up-later')?.name).toBe('Follow up later');
    expect(findWorkflowTemplate('missing')).toBeUndefined();
    expect(findWorkflowTemplate(null)).toBeUndefined();
  });
});
