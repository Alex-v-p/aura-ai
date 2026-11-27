import type { AuraPillTone } from '@aura/shared/ui';
import { isReminderCommandProposal, isWorkflowApproval, isWorkflowApprovalDetail, type ApprovalDetail, type ApprovalSummary, type ReminderCommandProposalDetail, type WorkflowApprovalProposal } from './approval-models';

/**
 * Plain-language wording for the Inbox › Needs you page (boards W2InboxNeedsYou, W2InboxDecided,
 * W2InboxWorkflowStep and their States boards). Pure functions: every time-dependent helper takes
 * `now` so the copy is testable. Protocol fields (tool ids, operations, raw kinds) never appear
 * here; they live under the Advanced disclosure.
 */

type AnyApproval = ApprovalSummary | ApprovalDetail;
export type DecisionAction = 'approve' | 'reject';

const DAY_MS = 86_400_000;
const locale = 'en-GB';
const timeFormat = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const shortDayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
const longDayFormat = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });
const fullFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function startOfDay(ms: number): number { const date = new Date(ms); date.setHours(0, 0, 0, 0); return date.getTime(); }
function daysBefore(ms: number, now: number): number { return Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS); }
function quoted(text: string): string { return `“${text.trim()}”`; }
function proposalOf(approval: AnyApproval): ApprovalDetail['proposal'] | null { return 'proposal' in approval ? approval.proposal : null; }
function workflowOf(approval: AnyApproval): WorkflowApprovalProposal | null { return isWorkflowApprovalDetail(approval) ? approval.proposal : null; }
function commandOf(approval: AnyApproval): ReminderCommandProposalDetail | null {
  const proposal = proposalOf(approval);
  return proposal && !isWorkflowApprovalDetail(approval) && isReminderCommandProposal(proposal) ? proposal : null;
}
function reminderContentOf(approval: AnyApproval): { readonly content: string; readonly dueAt: string } | null {
  const proposal = proposalOf(approval);
  return proposal && 'content' in proposal ? proposal : null;
}
export function isWorkflowRequest(approval: AnyApproval): boolean { return isWorkflowApproval(approval); }

/** "14:10" */
export function clockTime(value: string | null | undefined): string { const ms = time(value); return ms === null ? '' : timeFormat.format(ms); }
/** "Fri 27 Nov" */
export function shortDay(value: string | null | undefined): string { const ms = time(value); return ms === null ? '' : shortDayFormat.format(ms); }
/** "Saturday 28 November, 10:00" */
export function longDateTime(value: string | null | undefined): string { const ms = time(value); return ms === null ? 'No time given' : `${longDayFormat.format(ms)}, ${timeFormat.format(ms)}`; }
/** "26 Nov 2026, 14:10 CET" (Advanced only) */
export function fullDateTime(value: string | null | undefined): string { const ms = time(value); return ms === null ? 'Unknown' : fullFormat.format(ms); }

/** "Today, 11:02" · "Yesterday, 18:15" · "Mon 23 Nov, 17:00" */
export function dayAndTime(value: string | null | undefined, now: number): string {
  const ms = time(value);
  if (ms === null) return 'Unknown time';
  const days = daysBefore(ms, now);
  const day = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days === -1 ? 'Tomorrow' : shortDayFormat.format(ms);
  return `${day}, ${timeFormat.format(ms)}`;
}
/** "today at 11:02" · "yesterday at 18:15" · "on Mon 23 Nov at 17:00" */
function whenPhrase(value: string | null | undefined, now: number): string {
  const ms = time(value);
  if (ms === null) return '';
  const days = daysBefore(ms, now);
  const at = timeFormat.format(ms);
  return days === 0 ? `today at ${at}` : days === 1 ? `yesterday at ${at}` : `on ${shortDayFormat.format(ms)} at ${at}`;
}

/** Relative expiry: "in 40 min", "in 2 hours", "in 3 days", or "now" once passed. */
export function expiresIn(expiresAt: string, now: number): string {
  const ms = time(expiresAt);
  if (ms === null) return 'soon';
  const minutes = Math.round((ms - now) / 60_000);
  if (minutes <= 0) return 'now';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? 'in 1 hour' : `in ${hours} hours`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'in 1 day' : `in ${days} days`;
}
/** "In 23 hours (Fri 27 Nov, 14:10)" */
export function expiresDetail(expiresAt: string, now: number): string {
  const relative = expiresIn(expiresAt, now);
  const label = relative === 'now' ? 'Any moment now' : relative[0].toUpperCase() + relative.slice(1);
  return `${label} (${dayAndTime(expiresAt, now).replace(/^Today/, 'today').replace(/^Tomorrow/, 'tomorrow')})`;
}

/** The request's name, in the owner's words. Details add the reminder text or workflow name. */
export function requestTitle(approval: AnyApproval): string {
  const workflow = workflowOf(approval);
  if (workflow) return `Continue ${quoted(workflow.workflowDisplayName)}?`;
  if (isWorkflowApproval(approval)) return `Continue workflow step ${approval.workflowStepOrdinal}?`;
  const reminder = reminderContentOf(approval);
  if (reminder) return `Add a reminder: ${quoted(reminder.content)}`;
  const command = commandOf(approval);
  if (command) {
    switch (command.operation) {
      case 'series.create': return 'Add a repeating reminder';
      case 'reschedule': return command.targetType === 'occurrence' ? 'Move one time of a repeating reminder' : 'Move a reminder';
      case 'series.update': return 'Change a repeating reminder';
      case 'series.pause': return 'Pause a repeating reminder';
      case 'series.resume': return 'Resume a repeating reminder';
      case 'cancel': return command.targetType === 'occurrence' ? 'Skip one time of a repeating reminder' : command.targetType === 'series' ? 'Stop a repeating reminder' : 'Cancel a reminder';
    }
  }
  switch (approval.toolId) {
    case 'reminder.create': return 'Add a reminder';
    case 'reminder.series.create': return 'Add a repeating reminder';
    case 'reminder.reschedule': return 'Move a reminder';
    case 'reminder.series.update': return 'Change a repeating reminder';
    case 'reminder.series.pause': return 'Pause a repeating reminder';
    case 'reminder.series.resume': return 'Resume a repeating reminder';
    case 'reminder.cancel': return 'Cancel a reminder';
    default: return 'Review a request';
  }
}

/** Where the request came from, for list rows. */
export function requestSource(approval: AnyApproval): string {
  return isWorkflowApproval(approval) ? `Workflow step ${approval.workflowStepOrdinal}` : 'From a chat';
}

/** Second line of a row: "From a chat · expires in 23 hours" or "Workflow step 2 · decided 11:02". */
export function requestMeta(approval: ApprovalSummary, now: number): string {
  const source = requestSource(approval);
  if (approval.status === 'pending') return `${source} · expires ${expiresIn(approval.expiresAt, now)}`;
  const at = decidedAt(approval);
  const ms = time(at);
  if (ms === null) return source;
  // Boards: decided rows read "decided 11:02" (a date when older); expired and canceled rows show only the date.
  if (approval.status === 'expired' || approval.status === 'canceled') return `${source} · ${shortDay(at)}`;
  const recent = daysBefore(ms, now) <= 1 && daysBefore(ms, now) >= 0;
  return `${source} · decided ${recent ? clockTime(at) : shortDay(at)}`;
}

export function decidedAt(approval: AnyApproval): string { return approval.decidedAt ?? approval.updatedAt; }

export interface StatusPill { readonly label: string; readonly tone: AuraPillTone; }
export function statusPill(approval: AnyApproval): StatusPill {
  switch (approval.status) {
    case 'pending': return { label: 'Needs you', tone: 'warning' };
    case 'approved': return { label: 'Approved', tone: 'success' };
    case 'rejected': return { label: 'Declined', tone: 'neutral' };
    case 'expired': return { label: 'Expired', tone: 'warning' };
    default: return { label: 'Canceled', tone: 'neutral' };
  }
}

/** What happened after the decision. Only approved and expired requests have one. */
export function outcomeLabel(approval: AnyApproval): string | null {
  if (approval.status === 'expired') return "Didn't run";
  if (approval.status !== 'approved') return null;
  switch (approval.executionStatus) {
    case 'not_started': return 'Waiting to run';
    case 'queued': return 'Queued';
    case 'executing': return 'Running';
    case 'completed': return 'Done';
    case 'failed': return "Couldn't finish";
    default: return null;
  }
}

/** Waiting requests: one flat list, expiring soonest first. */
export function sortWaiting(items: ReadonlyArray<ApprovalSummary>): ApprovalSummary[] {
  return [...items].sort((a, b) => (time(a.expiresAt) ?? Infinity) - (time(b.expiresAt) ?? Infinity));
}

export interface DecidedGroup { readonly label: string; readonly items: ReadonlyArray<ApprovalSummary>; }
/** Decided requests, newest first, grouped by day (Today · Yesterday · Earlier this week · Older). */
export function groupDecided(items: ReadonlyArray<ApprovalSummary>, now: number): DecidedGroup[] {
  const sorted = [...items].sort((a, b) => (time(decidedAt(b)) ?? 0) - (time(decidedAt(a)) ?? 0));
  const labels = ['Today', 'Yesterday', 'Earlier this week', 'Older'] as const;
  const buckets = new Map<string, ApprovalSummary[]>();
  for (const item of sorted) {
    const ms = time(decidedAt(item));
    const days = ms === null ? Infinity : daysBefore(ms, now);
    const label = days <= 0 ? labels[0] : days === 1 ? labels[1] : days < 7 ? labels[2] : labels[3];
    buckets.set(label, [...(buckets.get(label) ?? []), item]);
  }
  return labels.filter((label) => buckets.has(label)).map((label) => ({ label, items: buckets.get(label) ?? [] }));
}

/** Label in the panel: REQUEST, WORKFLOW STEP, DECIDED or EXPIRED. */
export function panelLabel(approval: AnyApproval | null): string {
  if (!approval) return 'Request';
  if (approval.status === 'expired') return 'Expired';
  if (approval.status !== 'pending') return 'Decided';
  return isWorkflowApproval(approval) ? 'Workflow step' : 'Request';
}

/** One sentence under the title that says where the request stands. */
export function requestLead(approval: ApprovalDetail, now: number): string {
  const workflow = workflowOf(approval);
  const phrase = whenPhrase(decidedAt(approval), now);
  const when = phrase ? ` ${phrase}` : '';
  switch (approval.status) {
    case 'pending': return workflow ? `The workflow paused at step ${workflow.stepOrdinal} and is waiting for your OK.` : 'Aura is waiting for your OK before it does this.';
    case 'approved': {
      if (approval.executionStatus === 'failed') return workflow ? 'You approved this, but the workflow couldn’t finish the next step. Open the workflow run to see what happened.' : 'You approved this, but Aura couldn’t finish it. Ask again in the chat to retry.';
      const done = approval.executionStatus === 'completed';
      const result = workflow ? (done ? 'The workflow continued.' : 'The workflow is continuing.') : reminderContentOf(approval) ? (done ? 'Aura added the reminder.' : 'Aura is adding the reminder.') : (done ? 'Aura made the change.' : 'Aura is making the change.');
      return `You approved this${when}. ${result}`;
    }
    case 'rejected': return `You declined this${when}. ${workflow ? 'The workflow stopped.' : reminderContentOf(approval) ? 'Nothing was added.' : 'Nothing changed.'}`;
    case 'expired': return 'Nobody decided before the request expired.';
    default: return 'This request was canceled before anyone decided. Nothing changed.';
  }
}

/** The boxed final note on decided, expired and canceled requests. */
export function finalNote(approval: ApprovalDetail, now: number): string {
  if (approval.status === 'expired') {
    const phrase = whenPhrase(approval.expiresAt, now);
    return `This request expired${phrase ? ` ${phrase}` : ''}. The assistant didn't go ahead.`;
  }
  if (approval.status === 'canceled') return 'This request was canceled and can’t be decided any more.';
  return "This decision is final and can't be changed.";
}

/** Plain consequence of a reminder command, shown under its summary. */
export function commandConsequence(proposal: ReminderCommandProposalDetail): string {
  switch (proposal.operation) {
    case 'series.create': return 'This adds the repeating reminder described above.';
    case 'reschedule': return proposal.targetType === 'occurrence' ? 'Only this time moves. The rest of the repeating reminder stays on its usual schedule.' : 'This moves the reminder to the new time.';
    case 'series.update': return 'This changes future reminders only. Past ones stay as they were.';
    case 'series.pause': return 'No reminders go off until you resume it.';
    case 'series.resume': return 'Reminders start again on the usual schedule.';
    case 'cancel': return proposal.targetType === 'occurrence' ? 'Only this time is skipped. Later ones stay scheduled.' : proposal.targetType === 'series' ? 'This stops the repeating reminder. No more reminders go off.' : 'This cancels the reminder.';
  }
}

/** Small print under Approve / Decline. */
export function decisionNote(approval: ApprovalDetail): string {
  if (workflowOf(approval)) return 'Your decision is final. If you decline, the run stops here. What earlier steps already did is kept.';
  if (reminderContentOf(approval)) return 'Your decision is final. If you decline, nothing is added.';
  return 'Your decision is final. If you decline, nothing changes.';
}

/** Success toast after a decision (INBOX-08). Decisions are final, so there is no Undo. */
export function decisionToast(approval: AnyApproval, action: DecisionAction): string {
  const workflow = workflowOf(approval);
  const isWorkflow = isWorkflowApproval(approval);
  const adds = !isWorkflow && (reminderContentOf(approval) !== null || approval.toolId === 'reminder.create' || approval.toolId === 'reminder.series.create');
  if (action === 'approve') {
    if (workflow) return `Approved. ${quoted(workflow.workflowDisplayName)} will continue.`;
    if (isWorkflow) return 'Approved. The workflow will continue.';
    if (approval.toolId === 'reminder.series.create') return 'Approved. Aura is adding the repeating reminder.';
    return adds ? 'Approved. Aura is adding the reminder.' : 'Approved. Aura is making the change.';
  }
  if (isWorkflow) return 'Declined. The workflow stopped.';
  return adds ? 'Declined. Nothing was added.' : 'Declined. Nothing changed.';
}

export interface WorkflowStepLine { readonly label: string; readonly state: 'done' | 'now' | 'next'; readonly marker: string; }
const nextStepLabels: Record<WorkflowApprovalProposal['nextStepKind'], string | null> = {
  agent_run: 'An assistant does the next part',
  owner_approval: 'Another OK from you',
  owner_notification: 'Aura sends you an update in Updates',
  wait_until: 'The workflow waits until the set time',
  complete: null,
};
/** A short done / now / next list. Step names need the workflow revision, which this API doesn't return. */
export function workflowSteps(proposal: WorkflowApprovalProposal): WorkflowStepLine[] {
  const ordinal = Math.max(1, Math.floor(proposal.stepOrdinal));
  const lines: WorkflowStepLine[] = [];
  if (ordinal > 1) lines.push({ label: ordinal === 2 ? 'Step 1 · Done' : `Steps 1–${ordinal - 1} · Done`, state: 'done', marker: '' });
  lines.push({ label: `Step ${ordinal} · Your OK (now)`, state: 'now', marker: String(ordinal) });
  const next = nextStepLabels[proposal.nextStepKind];
  if (next) lines.push({ label: `Step ${ordinal + 1} · ${next}`, state: 'next', marker: String(ordinal + 1) });
  return lines;
}
/** What approving does next, in plain words. */
export function workflowNextSentence(proposal: WorkflowApprovalProposal): string {
  switch (proposal.nextStepKind) {
    case 'agent_run': return 'If you approve, an assistant runs the next step right away.';
    case 'owner_approval': return 'If you approve, the workflow moves on and asks for your OK again at the next step.';
    case 'owner_notification': return 'If you approve, Aura sends you an update in Updates.';
    case 'wait_until': return 'If you approve, the workflow waits until the time set for the next step.';
    case 'complete': return 'This is the last step. If you approve, the workflow finishes.';
  }
}
