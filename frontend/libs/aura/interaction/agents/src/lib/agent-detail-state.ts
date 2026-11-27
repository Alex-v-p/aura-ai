import type { AgentDraft, AgentProfile, AgentRevision } from './agent-models';

/** What the assistant page shows instead of (or with) the assistant. */
export type AgentDetailView = 'ready' | 'loading' | 'not-found' | 'unavailable' | 'signed-out' | 'forbidden';

export interface AgentDetailViewInput {
  readonly hasAgent: boolean;
  readonly listLoading: boolean;
  readonly listFailed: boolean;
  readonly detailLoading: boolean;
  /** 401/403 from any AgentStore status signal (errorStatus, detailErrorStatus, lastFailureStatus). */
  readonly authStatus: number | null;
  /** `AgentStore.detailErrorStatus()` (404 = gone). */
  readonly detailStatus: number | null;
  /** Whether `AgentStore.detailError()` is set. */
  readonly detailFailed: boolean;
}

export function agentDetailView(input: AgentDetailViewInput): AgentDetailView {
  if (input.authStatus === 401) return 'signed-out';
  if (input.authStatus === 403) return 'forbidden';
  if (input.hasAgent) return 'ready';
  if (input.listLoading || input.detailLoading) return 'loading';
  if (input.detailStatus === 404) return 'not-found';
  if (input.listFailed || input.detailFailed) return 'unavailable';
  // The list loaded and this id isn't in it: the assistant is gone or the link is wrong.
  return 'not-found';
}

/** The first 401/403 among the store's status signals, else null. */
export function authStatusOf(...statuses: ReadonlyArray<number | null>): 401 | 403 | null {
  for (const status of statuses) if (status === 401 || status === 403) return status;
  return null;
}

export type AgentSection = 'basics' | 'history';

/** `#versions` is the History section (kept from the old page); anything else is Basics. */
export function sectionFromFragment(fragment: string | null | undefined): AgentSection {
  return fragment === 'versions' ? 'history' : 'basics';
}

export function currentRevision(agent: AgentProfile): AgentRevision | undefined {
  return agent.revisions.find((revision) => revision.revisionId === agent.currentRevisionId) ?? agent.revisions.at(-1);
}

export type BasicsDraft = Pick<AgentDraft, 'displayName' | 'purpose' | 'behavioralInstructions' | 'personaRevisionId'>;

export function draftFromAgent(agent: AgentProfile): BasicsDraft {
  const revision = currentRevision(agent);
  return {
    displayName: revision?.displayName ?? agent.displayName,
    purpose: revision?.purpose ?? '',
    behavioralInstructions: revision?.behavioralInstructions ?? '',
    personaRevisionId: revision?.personaRevisionId ?? '',
  };
}

export function sameDraft(a: BasicsDraft, b: BasicsDraft): boolean {
  return a.displayName === b.displayName && a.purpose === b.purpose
    && a.behavioralInstructions === b.behavioralInstructions && a.personaRevisionId === b.personaRevisionId;
}

export type BasicsErrors = Partial<Record<keyof BasicsDraft, string>>;

export function validateDraft(draft: BasicsDraft): BasicsErrors {
  const errors: BasicsErrors = {};
  if (!draft.displayName.trim()) errors.displayName = 'Give it a name.';
  if (!draft.purpose.trim()) errors.purpose = "Say in one sentence what it's for.";
  if (!draft.personaRevisionId) errors.personaRevisionId = 'Pick a personality.';
  if (!draft.behavioralInstructions.trim()) errors.behavioralInstructions = 'Tell it how to do its job.';
  return errors;
}

/**
 * New personality round trip: the picker sends `returnTo=/agents/:id`; after Save the personality
 * page comes back with `?personality=<revision id>` (same name as `PICKED_PERSONALITY_PARAM` in the
 * personas library and `AGENT_CREATE_PICKED_PERSONALITY_PARAM` on New assistant).
 */
export const AGENT_DETAIL_PICKED_PERSONALITY_PARAM = 'personality';

const draftKey = (agentId: string): string => `aura-agent-basics-draft:${agentId}`;

/** Keeps unsaved Basics edits for this tab (survives the round trip), or clears them with `null`. */
export function storeDraft(agentId: string, revisionId: string, draft: BasicsDraft | null): void {
  try {
    if (draft) sessionStorage.setItem(draftKey(agentId), JSON.stringify({ revisionId, draft }));
    else sessionStorage.removeItem(draftKey(agentId));
  } catch { /* storage unavailable: edits only live on the page */ }
}

/** Unsaved edits made on top of `revisionId`, removed once read. Null when none or stale. */
export function takeStoredDraft(agentId: string, revisionId: string): BasicsDraft | null {
  try {
    const raw = sessionStorage.getItem(draftKey(agentId));
    sessionStorage.removeItem(draftKey(agentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { revisionId?: unknown; draft?: Partial<Record<keyof BasicsDraft, unknown>> };
    const draft = parsed.draft;
    if (parsed.revisionId !== revisionId || !draft) return null;
    const text = (value: unknown): string => (typeof value === 'string' ? value : '');
    return { displayName: text(draft.displayName), purpose: text(draft.purpose), behavioralInstructions: text(draft.behavioralInstructions), personaRevisionId: text(draft.personaRevisionId) };
  } catch {
    return null;
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "20 Nov", or "20 Nov 2025" outside the current year. Empty for a missing/invalid date. */
export function shortDate(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? base : `${base} ${date.getFullYear()}`;
}
