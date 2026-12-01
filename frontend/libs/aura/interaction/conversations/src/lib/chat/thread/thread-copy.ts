import type { DurableTaskDetail, MemoryActivity, ToolStatusData } from '@aura/aura-api-client';
import type { ConversationWebCitation, DocumentCitation } from '../../conversation-store';

/** Plain-English copy for the chat thread. Pure functions so they are easy to test. */

export interface StepView {
  readonly key: string;
  readonly label: string;
  readonly detail: string | null;
  readonly tone: 'done' | 'working' | 'failed' | 'waiting';
}

export function toolLabel(toolId: string, status: ToolStatusData['status']): string {
  const id = toolId.toLowerCase();
  const waiting = status === 'awaiting_confirmation';
  if (id.startsWith('reminder')) return waiting ? 'Wants to set up a reminder' : 'Set up a reminder';
  if (id.includes('calendar')) return waiting ? 'Wants to read your calendar' : 'Checked your calendar';
  if (id.includes('memory')) return 'Checked what Aura remembers';
  if (id.includes('research')) return 'Started a research';
  if (id.includes('web') || id.includes('search_web')) return 'Searched the web';
  if (id.includes('document') || id.includes('knowledge') || id.includes('file')) return 'Searched your files';
  return waiting ? 'Wants to use a tool' : 'Used a tool';
}

export function stepDetail(activity: ToolStatusData): string | null {
  switch (activity.status) {
    case 'pending': return 'waiting to start';
    case 'executing': return 'working…';
    case 'awaiting_confirmation': return 'needs your OK';
    case 'denied': return 'not allowed · skipped';
    case 'failed': return "couldn't finish · skipped";
    case 'completed':
      return activity.resultCount === undefined ? null : `${activity.resultCount} ${activity.resultCount === 1 ? 'result' : 'results'}`;
  }
}

export function stepViews(activities: ReadonlyArray<ToolStatusData>): ReadonlyArray<StepView> {
  // Tool status records append in event order; keep only the latest record per call.
  const latest = new Map<string, ToolStatusData>();
  for (const activity of activities) latest.set(activity.callId, activity);
  return [...latest.values()].map((activity) => ({
    key: activity.callId,
    label: toolLabel(activity.toolId, activity.status),
    detail: stepDetail(activity),
    tone: activity.status === 'completed' ? 'done'
      : activity.status === 'failed' || activity.status === 'denied' ? 'failed'
        : activity.status === 'awaiting_confirmation' ? 'waiting' : 'working',
  }));
}

export function stepsSummary(steps: ReadonlyArray<StepView>, working: boolean): string {
  if (steps.some((step) => step.tone === 'waiting')) return 'Waiting for you';
  const count = steps.length;
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (working) return `Working on it · ${plural(count, 'step')} so far`;
  const failed = steps.filter((step) => step.tone === 'failed').length;
  const base = `Took ${plural(count, 'step')}`;
  return failed ? `${base} · ${failed} couldn't finish` : base;
}

export interface MemoryLineView { readonly used: number; readonly saved: number; readonly toReview: number; }

export function memoryLine(activities: ReadonlyArray<MemoryActivity>): MemoryLineView {
  return {
    used: activities.filter((item) => item.action === 'recalled').length,
    toReview: activities.filter((item) => item.action === 'queued_for_review').length,
    saved: activities.filter((item) => item.action === 'created' || item.action === 'reinforced').length,
  };
}

export function memoryLineText(view: MemoryLineView): string {
  const parts: string[] = [];
  if (view.used) parts.push(`Used ${view.used} ${view.used === 1 ? 'memory' : 'memories'}`);
  if (view.saved) parts.push(`saved ${view.saved} new`);
  if (view.toReview) parts.push(`${view.toReview} to review`);
  const text = parts.join(' · ');
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

export function memoryActionLabel(activity: MemoryActivity): string {
  if (activity.reconciliationStatus === 'pending') return 'Still saving';
  switch (activity.action) {
    case 'recalled': return 'Used';
    case 'queued_for_review': return 'To review';
    case 'created': return 'Saved';
    case 'reinforced': return 'Saved';
    case 'disputed': return 'Questioned';
  }
}

export function memoryScopeText(activity: MemoryActivity): string {
  return activity.scope?.type === 'agent' ? 'Only this assistant' : activity.scope?.type === 'user' ? 'Only you' : '';
}

export function versionLabel(index: number, total: number): string {
  return `Version ${index + 1} of ${total}`;
}

export function citationLocator(citation: DocumentCitation): string {
  const [kind, ordinal] = citation.locator.split(':', 2);
  return `${kind === 'page' ? 'page' : 'section'} ${ordinal}`;
}

export function webHost(citation: ConversationWebCitation): string {
  if (citation.kind !== 'web') return '';
  try { return new URL(citation.url).hostname.replace(/^www\./u, ''); } catch { return ''; }
}

export type ResearchCardState = 'loading' | 'waiting' | 'running' | 'background' | 'finished' | 'failed' | 'stopped' | 'cant-start' | 'unavailable';

export function researchCardState(task: DurableTaskDetail | null, admissionRejected: boolean, unavailable: boolean): ResearchCardState {
  if (admissionRejected) return 'cant-start';
  if (unavailable && !task) return 'unavailable';
  if (!task) return 'loading';
  if (task.status === 'completed') return 'finished';
  if (task.status === 'failed') return 'failed';
  if (task.status === 'canceled') return 'stopped';
  if (task.sourceStatus === 'detached' || task.stage === 'draining') return 'background';
  if (task.status === 'queued') return 'waiting';
  return 'running';
}

export const RESEARCH_STATE_LABEL: Readonly<Record<ResearchCardState, string>> = {
  loading: 'Checking…',
  waiting: 'Waiting to start',
  running: 'Running',
  background: 'Running',
  finished: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
  'cant-start': "Can't start",
  unavailable: 'Status unavailable',
};

export function researchCardMessage(state: ResearchCardState, task: DurableTaskDetail | null): string {
  switch (state) {
    case 'loading': return 'Getting the latest status.';
    case 'waiting': return 'Starts when the current research finishes.';
    case 'running': {
      const stage = task?.stage ? `${task.stage.replaceAll('_', ' ')}` : 'Working';
      const progress = typeof task?.progress === 'number' ? ` · ${Math.round(task.progress * (task.progress <= 1 ? 100 : 1))}% done` : '';
      return `${stage[0].toUpperCase()}${stage.slice(1)}${progress}`;
    }
    case 'background': return "Continuing in the background. We'll show it in Updates when it's done.";
    case 'finished': return task?.artifactRefs.length ? 'Saved to Made by Aura.' : 'The research is done.';
    case 'failed': return "The research couldn't finish. What it found so far is kept.";
    case 'stopped': return 'This research was stopped. What was found so far is saved.';
    case 'cant-start': return "This research couldn't start. The assistant may not be allowed to search the web.";
    case 'unavailable': return "We couldn't get the latest status. Open the research to check.";
  }
}
