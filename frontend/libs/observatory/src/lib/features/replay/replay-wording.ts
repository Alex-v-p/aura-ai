import type {
  ConversationReplayGap, ConversationReplayRun, ConversationReplayStep, ConversationReplayStepCategory, ConversationSummary,
} from '@aura/observatory-api-client';
import {
  CircleDashed, CirclePlay, Ellipsis, MessageSquare, Scale, Send, Sparkles, UserCheck, Wrench, type IconNode,
} from 'lucide';
import { formatDurationMs } from '../../observatory-models';
import { formatClockTime, formatCost, formatCount, plural } from '../../ui/obs-format';
import { runStatusTone, runStatusWord, type RunTone } from '../run/run-wording';

/**
 * Plain wording for the chat replay (OBS-M replay boards). Metadata only: labels describe what
 * kind of step ran, never what was said. Error text comes only from the API's fixed catalogue.
 */

export type ReplayGapKind = ConversationReplayGap['kind'];

export interface ReplayCategoryWording {
  /** What the step did, in past tense ("Asked the model"). */
  readonly label: string;
  readonly icon: IconNode;
}

export const REPLAY_CATEGORY_WORDING: Readonly<Record<ConversationReplayStepCategory, ReplayCategoryWording>> = {
  message: { label: 'Saved the message', icon: MessageSquare },
  run: { label: 'Started the answer', icon: CirclePlay },
  model_call: { label: 'Model call', icon: Sparkles },
  tool_call: { label: 'Used a tool', icon: Wrench },
  approval: { label: 'Asked for approval', icon: UserCheck },
  policy: { label: 'Checked the rules', icon: Scale },
  delivery: { label: 'Sent the answer', icon: Send },
  other: { label: 'Other work', icon: Ellipsis },
};

/** Shown under a saved message: the Observatory keeps its size, never its words. */
export const REPLAY_MESSAGE_NOTE = 'Size only, no text';

export const REPLAY_GAP_ICON: IconNode = CircleDashed;
export const REPLAY_GAP_TITLE = "Some steps weren't recorded";
export const REPLAY_PARTIAL_TITLE = "Part of this chat wasn't recorded";

/** Gap rows on the timeline (W2ObsMReplay, W2ObsMStatesReplay). */
const GAP_SENTENCES: Readonly<Record<ReplayGapKind, string>> = {
  missing_parent: "One step points to an earlier step we don't have, so its place in the list is a best guess.",
  missing_lifecycle: "We don't know how this turn ended.",
  missing_steps: 'Only the start of this turn was recorded; no steps came in.',
  steps_truncated: 'This turn has more than 200 steps; the first 200 are shown.',
  no_run_id: "Some records from this chat weren't linked to any turn.",
  storage_limit: 'We stopped reading early to stay fast, so some turns may be missing.',
};

/** The same gaps in the page notice, after "Turn 5: ". */
const GAP_NOTICE_PHRASES: Readonly<Record<ReplayGapKind, string>> = {
  missing_parent: "one step points to an earlier step we don't have, so its place in the list is a best guess.",
  missing_lifecycle: "we don't know how it ended, so its result shows as Not known.",
  missing_steps: 'only the start was recorded; no steps came in.',
  steps_truncated: 'it has more than 200 steps; the first 200 are shown.',
  no_run_id: "some records weren't linked to this turn.",
  storage_limit: 'we stopped reading early to stay fast, so some steps may be missing.',
};

const GAP_ORDER = Object.keys(GAP_SENTENCES) as ReplayGapKind[];

/**
 * Lines for the "Part of this chat wasn't recorded" notice: one per turn and kind ("Turn 5: …"),
 * then the chat-level gaps. Each line once.
 */
export function replayGapNoticeLines(
  chatGaps: ReadonlyArray<ConversationReplayGap>,
  runs: ReadonlyArray<Pick<ConversationReplayRun, 'turn' | 'gaps'>>,
): string[] {
  const lines: string[] = [];
  for (const run of runs) {
    const kinds = new Set(run.gaps.map((gap) => gap.kind));
    for (const kind of GAP_ORDER) if (kinds.has(kind)) lines.push(`Turn ${formatCount(run.turn)}: ${GAP_NOTICE_PHRASES[kind]}`);
  }
  const chatKinds = new Set(chatGaps.map((gap) => gap.kind));
  for (const kind of GAP_ORDER) if (chatKinds.has(kind)) lines.push(GAP_SENTENCES[kind]);
  return [...new Set(lines)];
}

/** Message text is never stored; the page says so instead of showing an empty bubble. */
export const REPLAY_PRIVACY_NOTE = "Message text isn't kept by the Observatory; only timing and sizes.";

export function replayCategoryLabel(category: ConversationReplayStepCategory | string): string {
  return REPLAY_CATEGORY_WORDING[category as ConversationReplayStepCategory]?.label ?? REPLAY_CATEGORY_WORDING.other.label;
}

export function replayCategoryIcon(category: ConversationReplayStepCategory | string): IconNode {
  return REPLAY_CATEGORY_WORDING[category as ConversationReplayStepCategory]?.icon ?? REPLAY_CATEGORY_WORDING.other.icon;
}

export function replayGapSentence(kind: ReplayGapKind | string): string {
  return GAP_SENTENCES[kind as ReplayGapKind] ?? 'Part of this chat was not recorded.';
}

/** The distinct gap sentences for a notice, in a stable order, each once. */
export function replayGapSentences(gaps: ReadonlyArray<ConversationReplayGap>): string[] {
  const kinds = new Set(gaps.map((gap) => gap.kind));
  return GAP_ORDER.filter((kind) => kinds.has(kind)).map((kind) => GAP_SENTENCES[kind]);
}

/** "Succeeded", "Failed", …; a turn whose end wasn't recorded reads "Not known". */
export function replayStatusWord(status: ConversationReplayRun['status'] | string): string {
  return status === 'unknown' ? 'Not known' : runStatusWord(status);
}

export function replayStatusTone(status: ConversationReplayRun['status'] | string): RunTone {
  return runStatusTone(status);
}

/** Sum of input and output tokens; null when neither is known (never invented). */
export function totalTokens(input: number | null | undefined, output: number | null | undefined): number | null {
  if ((input === null || input === undefined) && (output === null || output === undefined)) return null;
  return (input ?? 0) + (output ?? 0);
}

/** "1,240 tokens"; null when unknown. */
export function tokensLabel(input: number | null | undefined, output: number | null | undefined): string | null {
  const total = totalTokens(input, output);
  return total === null ? null : plural(total, 'token');
}

/** "+1.20 s" from the start of the turn; null when unknown. */
export function offsetText(offsetMs: number | null | undefined): string | null {
  if (offsetMs === null || offsetMs === undefined || !Number.isFinite(offsetMs) || offsetMs < 0) return null;
  return `+${formatDurationMs(offsetMs)}`;
}

/** "Turn 3". */
export function turnTitle(run: Pick<ConversationReplayRun, 'turn'>): string {
  return `Turn ${formatCount(run.turn)}`;
}

/**
 * Facts after the turn title: "10:42 · 4.20 s · llama3.1:8b · 1,240 tokens · £0.04". Unknown
 * values are left out rather than guessed; cost is left out when it isn't priced.
 */
export function turnFacts(run: ConversationReplayRun, currency: string, now: number = Date.now()): string[] {
  const facts: string[] = [];
  const at = run.startedAt ?? run.steps[0]?.at ?? null;
  if (at) facts.push(formatClockTime(at, now));
  if (run.durationMs !== null) facts.push(formatDurationMs(run.durationMs));
  if (run.model) facts.push(run.model);
  const tokens = tokensLabel(run.inputTokens, run.outputTokens);
  if (tokens) facts.push(tokens);
  if (run.cost !== null) facts.push(formatCost(run.cost, currency));
  return facts;
}

/** ["820 in", "190 out"]: only the sides that were measured; empty when neither was. */
export function tokenParts(input: number | null | undefined, output: number | null | undefined): string[] {
  const parts: string[] = [];
  if (input !== null && input !== undefined) parts.push(`${formatCount(input)} in`);
  if (output !== null && output !== undefined) parts.push(`${formatCount(output)} out`);
  return parts;
}

/** "820 in · 190 out"; null when no tokens were measured. */
export function tokensSplitLabel(input: number | null | undefined, output: number | null | undefined): string | null {
  const parts = tokenParts(input, output);
  return parts.length ? parts.join(' · ') : null;
}

/** "+1.20 s · took 340 ms · llama3.1:8b · 820 in · 190 out". */
export function stepFacts(step: ConversationReplayStep): string[] {
  const facts: string[] = [];
  const offset = offsetText(step.offsetMs);
  if (offset) facts.push(offset);
  if (step.durationMs !== null && step.durationMs >= 0) facts.push(`took ${formatDurationMs(step.durationMs)}`);
  if (step.model) facts.push(step.model);
  facts.push(...tokenParts(step.inputTokens, step.outputTokens));
  return facts;
}

type StepDetailRule = {
  /** Operations (metric or span names) this rule covers; omitted = any operation of the component. */
  readonly operations?: ReadonlyArray<string>;
  readonly label: string | ((step: Pick<ConversationReplayStep, 'outcome'>) => string);
};

const passed = (step: Pick<ConversationReplayStep, 'outcome'>) => (step.outcome === 'failed' ? "Didn't pass" : 'Passed');

/**
 * Second line of a step row ("Picked a model", "Ran the tool"): a closed table of the Core
 * components and operations that report into a chat (read from services/aura-core), first
 * matching rule wins. Anything not listed falls back to a line per category.
 */
const STEP_DETAILS: Readonly<Record<string, ReadonlyArray<StepDetailRule>>> = {
  'aura.interaction.conversation_persistence': [
    { operations: ['checkpoint_persisted'], label: 'Saved a checkpoint' },
    { operations: ['model_selection_persisted'], label: 'Saved the model choice' },
    { operations: ['title_persistence_duration_ms'], label: 'Saved the chat title' },
    { operations: ['attached_document_grounding_and_citation'], label: 'Used an attached file' },
  ],
  'aura.runtime.model_routing': [{ label: 'Picked a model' }],
  'aura.runtime.prompt_compilation': [{ label: 'Built the prompt' }],
  'aura.runtime.model_inference': [
    { operations: ['title_generation_outcome', 'title_inference_duration_ms', 'title_input_size', 'title_output_size'], label: 'Wrote the chat title' },
    { operations: ['provider_errors'], label: 'The model service reported a problem' },
    { label: 'Wrote the answer' },
  ],
  'aura.runtime.structured_inference': [
    { operations: ['model.inventory', 'model_inventory_outcome', 'model_inventory_cache_outcome'], label: 'Checked which models are available' },
    { operations: ['model.capability.verify', 'model_capability_verification_outcome', 'model_capability_verification_cache_outcome'], label: 'Checked what the model can do' },
    { operations: ['provider_errors'], label: 'The model service reported a problem' },
    { label: 'Decided what to do' },
  ],
  'aura.runtime.embedding_gateway': [{ label: 'Searched your notes' }],
  'aura.runtime.tool_selection': [{ label: 'Picked a tool' }],
  'aura.runtime.tool_execution': [
    { operations: ['tool.status'], label: 'Checked on the tool' },
    { label: 'Ran the tool' },
  ],
  'aura.runtime.policy_evaluation': [{ label: passed }],
  'aura.governance.approval_workflow': [
    { operations: ['approval.create'], label: 'Asked you to approve' },
    { operations: ['approval.expire', 'approval_expiry_outcome'], label: 'The request ran out of time' },
    { operations: ['approval.decide'], label: 'You decided' },
    { operations: ['approval.sse', 'approval.sse.connect', 'approval.sse.replay'], label: 'Kept the approval up to date' },
    { operations: ['outbox.persist', 'outbox.dispatch'], label: 'Queued what happens next' },
    { operations: ['approval.resume', 'approval_resume_outcome'], label: 'Waited for you, then went ahead' },
  ],
  'aura.runtime.stream_delivery': [
    { operations: ['thinking.publish', 'thinking_stream_outcome'], label: 'Showed its thinking' },
    { operations: ['memory.activity.publish', 'memory_activity_publication_outcome', 'memory_activity_publication_duration_ms'], label: 'Showed what it remembered' },
    { label: 'Streamed to the chat' },
  ],
};

const CATEGORY_DETAILS: Readonly<Record<ConversationReplayStepCategory, string | null>> = {
  message: REPLAY_MESSAGE_NOTE,
  run: 'Run started',
  model_call: null,
  tool_call: null,
  approval: 'Waited for approval',
  policy: null,
  delivery: 'Streamed to the chat',
  other: null,
};

/** The step's second line, or null when there is nothing more specific than its category. */
export function stepDetailLabel(step: Pick<ConversationReplayStep, 'category' | 'componentId' | 'operation' | 'outcome'>): string | null {
  const component = step.componentId.split('@')[0];
  const rule = STEP_DETAILS[component]?.find((item) => !item.operations || item.operations.includes(step.operation));
  if (rule) return typeof rule.label === 'function' ? rule.label(step) : rule.label;
  if (step.category === 'policy') return passed(step);
  return CATEGORY_DETAILS[step.category] ?? null;
}

/** The header's When tile: "10:38 – 10:51" over "Thu 26 Nov". */
export function chatWhenTile(firstAt: string | null, lastAt: string | null): { readonly time: string; readonly date: string } | null {
  const first = firstAt ?? lastAt;
  if (!first || Number.isNaN(Date.parse(first))) return null;
  const last = lastAt && !Number.isNaN(Date.parse(lastAt)) ? lastAt : first;
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  const from = clockOnly(first);
  const to = clockOnly(last);
  const sameDay = new Date(first).toDateString() === new Date(last).toDateString();
  return {
    time: from === to ? from : `${from} – ${to}`,
    date: sameDay ? day(first) : `${day(first)} to ${day(last)}`,
  };
}

/** What went wrong in a failed step, from the fixed catalogue; a plain fallback otherwise. */
export function stepErrorText(step: ConversationReplayStep): string {
  return step.errorSummary?.trim() || 'This step failed. The Observatory has no more detail about it.';
}

/** "Show 12 more steps". */
export function showMoreStepsLabel(hidden: number): string {
  return `Show ${plural(hidden, 'more step')}`;
}

/** List page: "3 turns", "1 failed" etc. */
export function conversationTurnsLabel(summary: Pick<ConversationSummary, 'runCount'>): string {
  return plural(summary.runCount, 'turn');
}

export function conversationFailuresLabel(summary: Pick<ConversationSummary, 'failedRunCount'>): string {
  return summary.failedRunCount === 0 ? 'All answered' : `${formatCount(summary.failedRunCount)} failed`;
}

/** Every model, comma separated (long lists wrap; nothing is cut). */
export function conversationModelsLabel(summary: Pick<ConversationSummary, 'models'>): string {
  return summary.models.length ? summary.models.join(', ') : 'Model not recorded';
}

function clockOnly(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** "26 Nov, 10:38 to 10:51" (or "10:38 to 10:51" today); one time when both are the same minute. */
export function chatTimeRange(firstAt: string | null, lastAt: string | null, now: number = Date.now()): string {
  if (!firstAt) return lastAt ? formatClockTime(lastAt, now) : 'Unknown time';
  const from = formatClockTime(firstAt, now);
  if (!lastAt || Number.isNaN(Date.parse(lastAt))) return from;
  const sameDay = new Date(firstAt).toDateString() === new Date(lastAt).toDateString();
  const to = sameDay ? clockOnly(lastAt) : formatClockTime(lastAt, now);
  return from.endsWith(to) ? from : `${from} to ${to}`;
}

/** Accessible name for a list row's Replay link: "Replay the chat from 26 Nov, 10:38 to 10:51". */
export function replayLinkLabel(summary: Pick<ConversationSummary, 'firstAt' | 'lastAt'>, now: number = Date.now()): string {
  return `Replay the chat from ${chatTimeRange(summary.firstAt, summary.lastAt, now)}`;
}
