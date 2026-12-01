import { describe, expect, it } from 'vitest';
import type { ApprovalDetail, ApprovalSummary } from './approval-models';
import { commandConsequence, decisionNote, decisionToast, expiresIn, finalNote, groupDecided, outcomeLabel, panelLabel, requestLead, requestMeta, requestTitle, sortWaiting, statusPill, workflowNextSentence, workflowSteps } from './approval-presentation';

const now = new Date(2026, 10, 26, 15, 0).getTime();
const at = (hoursFromNow: number): string => new Date(now + hoursFromNow * 3_600_000).toISOString();
const base: ApprovalSummary = { id: 'a1', proposalId: 'p1', runId: 'r1', conversationId: 'c1', toolCallId: 't1', toolId: 'reminder.create', toolVersion: 1, status: 'pending', executionStatus: 'not_started', version: 1, createdAt: at(-1), updatedAt: at(-1), expiresAt: at(23), decidedAt: null };
const workflow: ApprovalSummary = { id: 'w1', proposalId: 'wp1', origin: 'manual_workflow_instance', runId: null, conversationId: null, toolCallId: null, toolId: 'workflow.owner_approval', toolVersion: 1, workflowId: 'wf', workflowRevisionId: 'rev', workflowInstanceId: 'inst', workflowStepOrdinal: 2, workflowStepExecutionId: 'exec', status: 'pending', executionStatus: 'not_started', version: 1, createdAt: at(-1), updatedAt: at(-1), expiresAt: at(2), decidedAt: null };
const workflowDetail = { ...workflow, proposal: { workflowId: 'wf', workflowRevisionId: 'rev', workflowInstanceId: 'inst', workflowDisplayName: 'Friday wrap-up', stepOrdinal: 2, stepExecutionId: 'exec', nextStepKind: 'agent_run' as const, consequence: 'continue_to_agent_run' as const, consequenceCopy: 'Approve this step to continue to the agent run.' as const, ownerScopeId: 'o', workspaceScopeId: 'w', origin: 'manual_workflow_instance' as const, expiresAt: at(2) } } as ApprovalDetail;
const reminderDetail = { ...base, proposal: { id: 'p1', content: 'Order timber for the shed', dueAt: at(43) } } as ApprovalDetail;

describe('Needs you wording', () => {
  it('names requests in plain words, with the reminder text or workflow name once the detail loads', () => {
    expect(requestTitle(base)).toBe('Add a reminder');
    expect(requestTitle(reminderDetail)).toBe('Add a reminder: “Order timber for the shed”');
    expect(requestTitle(workflow)).toBe('Continue workflow step 2?');
    expect(requestTitle(workflowDetail)).toBe('Continue “Friday wrap-up”?');
    const occurrence = { ...base, toolId: 'reminder.reschedule' as const, proposal: { id: 'p1', operation: 'reschedule' as const, summary: 'Move Thursday’s reminder from 19:00 to 21:00.', targetType: 'occurrence' as const, targetId: 'occ', expectedVersion: 2 } } as ApprovalDetail;
    expect(requestTitle(occurrence)).toBe('Move one time of a repeating reminder');
    expect(commandConsequence(occurrence.proposal as never)).toBe('Only this time moves. The rest of the repeating reminder stays on its usual schedule.');
    for (const text of [requestTitle(base), requestTitle(occurrence), requestMeta(base, now)]) expect(text).not.toMatch(/reminder\.|series\.|toolId|_/);
  });

  it('shows where a waiting request came from and when it expires', () => {
    expect(requestMeta(base, now)).toBe('From a chat · expires in 23 hours');
    expect(requestMeta(workflow, now)).toBe('Workflow step 2 · expires in 2 hours');
    expect(expiresIn(at(0.66), now)).toBe('in 40 min');
    expect(expiresIn(at(-1), now)).toBe('now');
  });

  it('sorts Waiting by expiry, soonest first, without day groups', () => {
    const later = { ...base, id: 'later', expiresAt: at(5) };
    const soon = { ...base, id: 'soon', expiresAt: at(0.5) };
    expect(sortWaiting([later, workflow, soon]).map((item) => item.id)).toEqual(['soon', 'w1', 'later']);
  });

  it('groups Decided by day, newest first, and uses the run outcome words', () => {
    const today = { ...base, id: 'today', status: 'approved' as const, executionStatus: 'completed' as const, decidedAt: at(-4) };
    const todayLater = { ...today, id: 'today-later', decidedAt: at(-1) };
    const yesterday = { ...base, id: 'yesterday', status: 'rejected' as const, executionStatus: 'denied' as const, decidedAt: at(-24) };
    const older = { ...base, id: 'older', status: 'expired' as const, decidedAt: null, updatedAt: at(-24 * 10) };
    const groups = groupDecided([yesterday, older, today, todayLater], now);
    expect(groups.map((group) => group.label)).toEqual(['Today', 'Yesterday', 'Older']);
    expect(groups[0].items.map((item) => item.id)).toEqual(['today-later', 'today']);
    expect(outcomeLabel(today)).toBe('Done');
    expect(outcomeLabel({ ...today, executionStatus: 'failed' })).toBe("Couldn't finish");
    expect(outcomeLabel({ ...today, executionStatus: 'executing' })).toBe('Running');
    expect(outcomeLabel(yesterday)).toBeNull();
    expect(outcomeLabel(older)).toBe("Didn't run");
    expect(statusPill(yesterday)).toEqual({ label: 'Declined', tone: 'neutral' });
    expect(statusPill(base)).toEqual({ label: 'Needs you', tone: 'warning' });
    expect(requestMeta(today, now)).toMatch(/^From a chat · decided \d{2}:\d{2}$/);
  });

  it('explains decided, expired and canceled requests as final', () => {
    const approved = { ...reminderDetail, status: 'approved' as const, executionStatus: 'completed' as const, decidedAt: at(-4) };
    expect(requestLead(approved, now)).toMatch(/^You approved this today at \d{2}:\d{2}\. Aura added the reminder\.$/);
    expect(requestLead({ ...approved, status: 'rejected', executionStatus: 'denied' }, now)).toMatch(/Nothing was added\.$/);
    expect(requestLead({ ...approved, executionStatus: 'failed' }, now)).toContain('couldn’t finish');
    expect(finalNote(approved, now)).toBe("This decision is final and can't be changed.");
    expect(finalNote({ ...approved, status: 'expired', expiresAt: at(-24 * 3) }, now)).toMatch(/^This request expired on \w{3} \d+ \w{3} at \d{2}:\d{2}\. The assistant didn't go ahead\.$/);
    expect(panelLabel(approved)).toBe('Decided');
    expect(panelLabel(workflowDetail)).toBe('Workflow step');
  });

  it('words the workflow step, decision note and toasts from the boards', () => {
    expect(requestLead(workflowDetail, now)).toBe('The workflow paused at step 2 and is waiting for your OK.');
    expect(workflowSteps((workflowDetail as unknown as { proposal: never }).proposal).map((step) => step.state)).toEqual(['done', 'now', 'next']);
    expect(workflowNextSentence((workflowDetail as unknown as { proposal: never }).proposal)).toBe('If you approve, an assistant runs the next step right away.');
    expect(decisionNote(reminderDetail)).toBe('Your decision is final. If you decline, nothing is added.');
    expect(decisionToast(reminderDetail, 'approve')).toBe('Approved. Aura is adding the reminder.');
    expect(decisionToast(reminderDetail, 'reject')).toBe('Declined. Nothing was added.');
    expect(decisionToast(workflowDetail, 'approve')).toBe('Approved. “Friday wrap-up” will continue.');
    expect(decisionToast(workflowDetail, 'reject')).toBe('Declined. The workflow stopped.');
  });
});
