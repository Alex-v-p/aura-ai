import type { WorkflowInstance, WorkflowInstanceSummary, WorkflowRevision, WorkflowStepState } from '@aura/aura-api-client';
import type { AuraIconName, AuraPillTone } from '@aura/shared/ui';
import type { WorkflowRunClearScope } from './workflow-store';

/**
 * Plain words for workflow runs (run view, Run history, run dialogs). Raw statuses, ids and
 * versions stay under Advanced; everything here is what a non-technical owner reads.
 */
export interface WorkflowRunWord { readonly label: string; readonly tone: AuraPillTone }
type RunLike = Pick<WorkflowInstanceSummary, 'status' | 'terminalOutcome'>;
type StepKind = WorkflowStepState['kind'];

export const DEFAULT_APPROVAL_LIFETIME_SECONDS = 604800;
export const DEFAULT_WAIT_HORIZON_SECONDS = 2592000;
export const RUN_HISTORY_FIRST_PAGE = 5;
export const RUN_HISTORY_PAGE = 10;

export function runStepKindLabel(kind: StepKind): string {
  return kind === 'agent_run' ? 'An assistant does a task' : kind === 'owner_approval' ? 'Ask me first' : kind === 'owner_notification' ? 'Send me an update' : 'Wait until';
}
export function runStepKindIcon(kind: StepKind): AuraIconName {
  return kind === 'agent_run' ? 'bot' : kind === 'owner_approval' ? 'shield-check' : kind === 'owner_notification' ? 'bell' : 'clock';
}

/** The run's status word. Pass the steps when known: they tell Expired and Declined apart from Failed. */
export function runStatusWord(run: RunLike, steps?: ReadonlyArray<WorkflowStepState> | null): WorkflowRunWord {
  switch (run.status) {
    case 'queued': return { label: 'Starting', tone: 'info' };
    case 'running': return { label: 'Working', tone: 'info' };
    case 'waiting_for_time': return { label: 'Waiting', tone: 'info' };
    case 'waiting_for_approval': return { label: 'Needs you', tone: 'warning' };
    case 'cancel_requested': return { label: 'Cancelling…', tone: 'neutral' };
    case 'waiting_for_resolution':
    case 'resolution_required':
      if (steps?.some((step) => step.status === 'failed_replayable')) return { label: 'Failed', tone: 'danger' };
      if (steps?.some((step) => step.status === 'resolution_required')) return { label: 'Not sure it finished', tone: 'warning' };
      return { label: 'Needs you', tone: 'warning' };
    default:
      if (run.terminalOutcome === 'completed') return { label: 'Done', tone: 'success' };
      if (run.terminalOutcome === 'canceled') return { label: 'Cancelled', tone: 'neutral' };
      if (steps?.some((step) => step.status === 'expired')) return { label: 'Expired', tone: 'neutral' };
      if (steps?.some((step) => step.status === 'rejected')) return { label: 'Declined', tone: 'neutral' };
      return { label: 'Failed', tone: 'danger' };
  }
}

export function stepStatusWord(step: WorkflowStepState, run: RunLike): WorkflowRunWord {
  const stopped = run.status === 'terminal'; const cancelling = run.status === 'cancel_requested';
  switch (step.status) {
    case 'pending': return { label: stopped ? "Didn't run" : cancelling ? "Won't run" : 'Not started', tone: 'neutral' };
    case 'running': return cancelling ? { label: 'Stopping…', tone: 'neutral' } : { label: 'Working', tone: 'info' };
    case 'waiting_for_time': return cancelling ? { label: 'Stopping…', tone: 'neutral' } : { label: 'Waiting', tone: 'info' };
    case 'waiting_for_approval': return cancelling ? { label: 'Stopping…', tone: 'neutral' } : { label: 'Needs you', tone: 'warning' };
    case 'failed_replayable': case 'failed': return { label: 'Failed', tone: 'danger' };
    case 'resolution_required': return { label: 'Not sure it finished', tone: 'warning' };
    case 'completed': return { label: 'Done', tone: 'success' };
    case 'rejected': return { label: 'Declined', tone: 'neutral' };
    case 'expired': return { label: 'Expired', tone: 'neutral' };
    default: return { label: 'Cancelled', tone: 'neutral' };
  }
}

/** Icon in the step's timeline circle (null = show the step number). */
export function stepMarkIcon(step: WorkflowStepState): AuraIconName | null {
  if (step.status === 'completed') return 'check';
  if (step.status === 'failed' || step.status === 'failed_replayable') return 'circle-x';
  if (step.status === 'resolution_required') return 'circle-help';
  if (step.status === 'waiting_for_approval') return 'circle-alert';
  return null;
}

export interface StepLineContext {
  readonly agentDeadlineSeconds: number | null;
  readonly approvalLifetimeSeconds: number;
  readonly waitUntil: string | null;
  readonly now?: Date;
}

/** One muted line under the step title: times and what is happening, in plain words. */
export function stepDetailLine(step: WorkflowStepState, run: Pick<WorkflowInstance, 'status' | 'terminalOutcome' | 'currentStepOrdinal'>, context: StepLineContext): string {
  const started = step.startedAt ? formatClock(step.startedAt) : null;
  switch (step.status) {
    case 'running': {
      if (run.status === 'cancel_requested') return started ? `Stopping · started ${started}` : 'Stopping';
      const lead = step.replayUsed ? 'Trying again' : 'Working';
      const limit = step.kind === 'agent_run' && context.agentDeadlineSeconds ? ` · up to ${Math.round(context.agentDeadlineSeconds / 60)} minutes` : '';
      return `${lead}${started ? ` · started ${started}` : ''}${limit}`;
    }
    case 'waiting_for_approval': {
      if (!step.startedAt) return "Waiting for your OK. If you don't answer in time, the run stops.";
      return `Waiting for you since ${started} · stops on ${formatDayAt(addSeconds(step.startedAt, context.approvalLifetimeSeconds))} if you don't answer`;
    }
    case 'waiting_for_time': return context.waitUntil ? `Picks up again on ${formatDayAt(context.waitUntil)}` : 'Waiting until the time this step was given';
    case 'completed':
      if (step.startedAt && step.settledAt) return `${formatClock(step.startedAt)} to ${formatClock(step.settledAt)}`;
      return step.settledAt ? `Finished ${formatClock(step.settledAt)}` : 'Finished';
    case 'expired': return `You didn't answer in ${Math.round(context.approvalLifetimeSeconds / 86400)} days, so the run stopped. Later steps didn't run.`;
    case 'rejected': return 'You declined, so the run stopped here. Later steps didn\'t run.';
    case 'failed_replayable': case 'failed': return failedStepMessage(step);
    case 'resolution_required': return "Aura lost contact during this step, so it can't tell if it finished.";
    case 'canceled': return 'Stopped when the run was cancelled.';
    default:
      if (run.status === 'terminal') return 'Skipped because the run stopped';
      if (run.status === 'cancel_requested') return 'Cancelled before it started';
      if (run.status === 'queued' && step.ordinal === 1) return 'First';
      if (run.currentStepOrdinal !== null && step.ordinal === run.currentStepOrdinal + 1) return 'Next';
      return '';
  }
}

export function failedStepMessage(step: Pick<WorkflowStepState, 'effectOutcome'>): string {
  return step.effectOutcome === 'not_attempted' || step.effectOutcome === 'definitively_failed' ? "This step didn't finish. Nothing was changed." : "This step didn't finish.";
}

/** Body of the "Try step N again?" confirm. */
export function replayStepCopy(step: Pick<WorkflowStepState, 'kind' | 'effectOutcome'>): string {
  const again = step.kind === 'agent_run' ? 'The assistant does this step again using your same answers.' : 'Aura does this step again using your same answers.';
  return step.effectOutcome === 'completed' ? again : `${again} Nothing was changed last time, so nothing happens twice.`;
}

/** What a step made, in words. Null when it made nothing to show. */
export function stepResultText(step: WorkflowStepState): string | null {
  const result = step.result as Record<string, unknown> | null;
  if (!result) return null;
  if (typeof result['output'] === 'string') return result['output'];
  if (typeof result['decision'] === 'string') {
    const at = typeof result['decidedAt'] === 'string' ? ` at ${formatClock(result['decidedAt'])}` : '';
    return result['decision'] === 'approved' ? `You approved it${at}.` : result['decision'] === 'rejected' ? `You declined it${at}.` : 'No answer came in time.';
  }
  if ('notificationId' in result) return 'Posted to your Updates.';
  if (typeof result['resumedAt'] === 'string') return `Picked up again on ${formatDayAt(result['resumedAt'])}.`;
  return null;
}

/** When the wait step resumes, if its time came from one of the run's answers. */
export function stepWaitUntil(step: WorkflowStepState, revision: WorkflowRevision | null, input: WorkflowInstance['input']): string | null {
  const definition = revision?.steps[step.ordinal - 1];
  if (!definition || definition.kind !== 'wait_until' || definition.dueAt.source !== 'instance_input') return null;
  const value = input[definition.dueAt.field];
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
}

export const RUN_CLEAR_PARTS: ReadonlyArray<{ readonly scope: WorkflowRunClearScope; readonly label: string; readonly help: string }> = [
  { scope: 'terminal_instance_result', label: 'Results', help: 'What the steps made, like the summary.' },
  { scope: 'terminal_instance_history', label: 'Step details', help: 'Times and messages for each step.' },
  { scope: 'terminal_instance_checkpoints', label: 'Saved progress points', help: 'Technical. What Aura kept to pick up where it stopped.' },
  { scope: 'terminal_instance_state', label: 'The run itself', help: 'Its status and your answers. Cleared last. Only a short note that a run happened on this date stays.' },
];
export function runPartLabel(scope: WorkflowRunClearScope): string { return RUN_CLEAR_PARTS.find((part) => part.scope === scope)?.label ?? 'Part'; }
/** "results, step details, saved progress points" */
export function runPartsSentence(scopes: ReadonlyArray<WorkflowRunClearScope>): string { return scopes.map((scope) => runPartLabel(scope).toLowerCase()).join(', '); }

/** "Notes_for_week" → "Notes for week". The backend only stores identifier names for run inputs. */
export function humanizeInputName(name: string): string { const words = name.replaceAll('_', ' ').trim(); return words ? words.charAt(0).toUpperCase() + words.slice(1) : name; }

export function localTimeZoneLabel(): string {
  try { const zone = Intl.DateTimeFormat().resolvedOptions().timeZone; const city = zone?.split('/').pop()?.replaceAll('_', ' '); return city || 'local'; } catch { return 'local'; }
}

export function addSeconds(iso: string, seconds: number): string { return new Date(Date.parse(iso) + seconds * 1000).toISOString(); }

const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export function formatClock(iso: string): string { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)); }
function formatDay(date: Date, now: Date): string {
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
  if (date.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  return new Intl.DateTimeFormat('en-GB', options).format(date).replace(',', '');
}
/** "Today, 16:02" / "Fri 20 Nov, 16:00" (year added when it isn't this year). */
export function formatRunWhen(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return `${sameDay(date, now) ? 'Today' : formatDay(date, now)}, ${formatClock(iso)}`;
}
/** "Thu 3 Dec at 16:03" */
export function formatDayAt(iso: string, now = new Date()): string { const date = new Date(iso); return `${sameDay(date, now) ? 'today' : formatDay(date, now)} at ${formatClock(iso)}`; }
/** "Fri 27 Nov 2026, 17:00" for answers the owner gave. */
export function formatFullDateTime(iso: string): string { const date = new Date(iso); return `${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(date).replace(',', '')}, ${formatClock(iso)}`; }
