import type { AuraIconName } from '@aura/shared/ui';
import type { AgentProfile, WorkflowInputFieldDefinition, WorkflowLimits, WorkflowSelector, WorkflowStep } from '@aura/aura-api-client';
import type { WorkflowAuthoringDraft, WorkflowStepKind } from './workflow-models';

/** Plain words for the editor (design-summary 6: no "agent run", "owner approval" or "mapping"). */
export const WORKFLOW_MAX_STEPS = 8;

export interface WorkflowStepKindCopy {
  readonly kind: WorkflowStepKind;
  readonly label: string;
  readonly description: string;
  readonly icon: AuraIconName;
}

export const WORKFLOW_STEP_KIND_COPY: ReadonlyArray<WorkflowStepKindCopy> = [
  { kind: 'agent_run', label: 'An assistant does a task', description: 'One of your assistants writes or looks something up. A workflow can have one.', icon: 'bot' },
  { kind: 'owner_approval', label: 'Ask me first', description: 'Pauses until you approve or decline in Inbox.', icon: 'shield-check' },
  { kind: 'wait_until', label: 'Wait until', description: 'Waits until a date and time you give it, up to 30 days.', icon: 'clock' },
  { kind: 'owner_notification', label: 'Send me an update', description: 'Posts a message to Inbox › Updates.', icon: 'bell' },
];

export function stepKindCopy(kind: WorkflowStepKind): WorkflowStepKindCopy {
  return WORKFLOW_STEP_KIND_COPY.find((item) => item.kind === kind) ?? WORKFLOW_STEP_KIND_COPY[0];
}

export const APPROVAL_HELP = "If you decline, or don't answer in 7 days, the run stops here and later steps don't run.";

/** Run inputs are stored as identifiers; the editor shows them as the question the owner asks. */
export function inputQuestion(name: string): string { const text = name.replaceAll('_', ' '); return text ? text[0].toUpperCase() + text.slice(1) : text; }

/** Turns a typed question into a valid input identifier (letters, digits, underscores, 32 max). */
export function inputNameFromQuestion(question: string): string {
  return question.replace(/[^A-Za-z0-9 _]/g, '').replace(/ /g, '_').replace(/^[^A-Za-z]+/, '').slice(0, 32);
}

export function answerTypeLabel(type: WorkflowInputFieldDefinition['valueType']): string { return type === 'instant' ? 'date and time' : 'short text'; }

export interface WorkflowAssistantOption {
  readonly revisionId: string;
  readonly name: string;
  readonly purpose: string;
  readonly disabled: boolean;
}

export function assistantOptions(agents: ReadonlyArray<AgentProfile>): ReadonlyArray<WorkflowAssistantOption> {
  return agents
    .filter((agent) => agent.currentRevision)
    .map((agent) => ({ revisionId: agent.currentRevision.id, name: agent.currentRevision.displayName, purpose: agent.currentRevision.purpose, disabled: agent.status !== 'active' }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.name.localeCompare(b.name));
}

export function assistantName(revisionId: string, agents: ReadonlyArray<AgentProfile>): string {
  if (!revisionId) return '';
  const agent = agents.find((item) => item.currentRevision?.id === revisionId);
  return agent ? agent.currentRevision.displayName : 'An earlier version of an assistant';
}

/** Value used by the "What it works from" select for a selector. */
export function selectorValue(selector: WorkflowSelector | undefined): string {
  if (!selector) return '';
  if (selector.source === 'instance_input') return selector.field ? `input:${selector.field}` : '';
  return `step:${selector.stepOrdinal}:${selector.field}`;
}

export function selectorFromValue(value: string): WorkflowSelector | null {
  if (value.startsWith('input:')) return { source: 'instance_input', field: value.slice('input:'.length) };
  const match = /^step:(\d+):(output|decision|decided_at|notification_id|status|resumed_at)$/.exec(value);
  return match ? { source: 'step_output', stepOrdinal: Number(match[1]), field: match[2] as 'output' } : null;
}

const STEP_OUTPUT_LABEL: Readonly<Record<string, string>> = {
  output: 'what step {n} made',
  decision: 'your answer in step {n}',
  decided_at: 'when you answered in step {n}',
  status: 'whether step {n} finished',
  notification_id: 'the update from step {n}',
  resumed_at: "when step {n}'s wait ended",
};

/** Lower-case phrase for summaries: `your answer to "Send at"`, `what step 1 made`. */
export function selectorPhrase(selector: WorkflowSelector | undefined): string {
  if (!selector) return 'nothing yet';
  if (selector.source === 'instance_input') return selector.field ? `your answer to "${inputQuestion(selector.field)}"` : 'nothing yet';
  return (STEP_OUTPUT_LABEL[selector.field] ?? 'what step {n} made').replace('{n}', String(selector.stepOrdinal));
}

export function capitalize(text: string): string { return text ? text[0].toUpperCase() + text.slice(1) : text; }

export interface WorkflowSourceOption { readonly value: string; readonly label: string; }

/**
 * Choices for "What it works from" (ported from the studio's mappingOptions): run inputs of
 * the right type first, then outputs of earlier steps that the backend accepts.
 */
export function sourceOptions(draft: WorkflowAuthoringDraft, index: number, target: 'wait' | 'value'): ReadonlyArray<WorkflowSourceOption> {
  const options: WorkflowSourceOption[] = draft.inputFields
    .filter((field) => target === 'wait' ? field.valueType === 'instant' : field.valueType === 'bounded_text')
    .map((field) => ({ value: `input:${field.name}`, label: `Your answer to "${inputQuestion(field.name)}"` }));
  for (let ordinal = 1; ordinal <= index; ordinal += 1) {
    const kind = draft.steps[ordinal - 1]?.kind;
    const fields: ReadonlyArray<string> = target === 'wait'
      ? (kind === 'wait_until' ? ['resumed_at'] : [])
      : kind === 'agent_run' ? ['output'] : kind === 'owner_approval' ? ['decision', 'status'] : kind === 'owner_notification' ? ['notification_id', 'status'] : [];
    for (const field of fields) options.push({ value: `step:${ordinal}:${field}`, label: capitalize(selectorPhrase({ source: 'step_output', stepOrdinal: ordinal, field: field as 'output' })) });
  }
  return options;
}

/** One-line summary of a step, used by the cards and the review dialog. */
export function stepSummary(step: WorkflowStep, agents: ReadonlyArray<AgentProfile>): string {
  if (step.kind === 'agent_run') { const name = assistantName(step.agentRevisionId, agents) || 'An assistant'; return `An assistant does a task. ${name} works from ${selectorPhrase(step.input)}.`; }
  if (step.kind === 'owner_approval') return "Ask me first. You approve or decline in Inbox. If you decline, or don't answer in 7 days, the run stops here.";
  if (step.kind === 'wait_until') return `Wait until ${selectorPhrase(step.dueAt)}.`;
  return `Send me an update with ${selectorPhrase(step.content)}.`;
}

export function limitLines(limits: WorkflowLimits | null | undefined): ReadonlyArray<string> {
  const minutes = Math.round((limits?.agentRunDeadlineSeconds ?? 300) / 60);
  const approvalDays = Math.round((limits?.approvalLifetimeSeconds ?? 604800) / 86400);
  const waitDays = Math.round((limits?.waitHorizonSeconds ?? 2592000) / 86400);
  return [
    `Up to ${limits?.maxSteps ?? WORKFLOW_MAX_STEPS} steps, one of them an assistant task`,
    `The assistant has up to ${minutes} minutes`,
    `Ask me first waits up to ${approvalDays} days for you`,
    `Wait until can wait up to ${waitDays} days`,
  ];
}

// ---- Problems (WF-11) ------------------------------------------------------------------------

export interface WorkflowProblem {
  readonly path: string;
  /** Text in the summary banner: "Step 1: choose an assistant". */
  readonly summary: string;
  /** Text under the field. */
  readonly message: string;
  /** Id of the control to focus. */
  readonly targetId: string;
  /** Step index the control lives in, if any (so the step can be opened first). */
  readonly stepIndex: number | null;
  /** Phone tab the control lives in. */
  readonly tab: 'steps' | 'inputs' | 'details';
}

export const editorIds = {
  name: 'wf-name',
  addStep: 'wf-add-step',
  stepHeading: (index: number) => `wf-step-${index}-heading`,
  assistant: (index: number) => `wf-step-${index}-assistant`,
  instructions: (index: number) => `wf-step-${index}-instructions`,
  source: (index: number) => `wf-step-${index}-source`,
  inputName: (index: number) => `wf-input-${index}-name`,
  inputType: (index: number) => `wf-input-${index}-type`,
};

const SERVER_CODES: Readonly<Record<string, string>> = {
  'invalid value': 'Check this value.',
  'invalid selector': 'Choose this again: what it pointed to has changed.',
  'forward reference': 'It can only use what an earlier step made.',
  'type mismatch': 'This needs a different kind of answer.',
  'resource limit': 'This is over the limit.',
  'agent run limit': 'A workflow can have one assistant task.',
};

function sourceMessage(step: WorkflowStep | undefined, raw: string): string {
  const kind = step?.kind;
  const selector = step?.kind === 'agent_run' ? step.input : step?.kind === 'owner_notification' ? step.content : step?.kind === 'wait_until' ? step.dueAt : undefined;
  const empty = selector?.source === 'instance_input' && !selector.field;
  if (!empty && raw === 'Choose an input field that exists.') return 'Choose a question from Run inputs. The one it used was removed.';
  if (raw.startsWith('Mappings may reference only an earlier step')) return 'It can only use what an earlier step made. Move this step down or pick something else.';
  if (SERVER_CODES[raw]) return SERVER_CODES[raw];
  if (kind === 'wait_until') return 'Choose a date-and-time question from Run inputs, or an earlier wait.';
  if (kind === 'owner_notification') return 'Choose what the message says: a question from Run inputs or what an earlier step made.';
  return 'Choose what it works from: a question from Run inputs or what an earlier step made.';
}

function sourceSummary(kind: WorkflowStepKind | undefined): string {
  return kind === 'wait_until' ? 'choose when to wait until' : kind === 'owner_notification' ? 'choose what the message says' : 'choose what it works from';
}

/**
 * Turns store field errors (local `validateWorkflowDraft` paths or server issue paths such as
 * `steps.0.input` / `steps[0].agentRevisionId`) into plain problems in page order.
 */
export function workflowProblems(errors: Readonly<Record<string, string>>, draft: WorkflowAuthoringDraft): ReadonlyArray<WorkflowProblem> {
  const problems: WorkflowProblem[] = [];
  for (const [path, raw] of Object.entries(errors)) {
    const normalized = path.replace(/\[(\d+)\]/g, '.$1').replace(/^\$\.?/, '');
    const step = /^steps\.(\d+)(?:\.(.+))?$/.exec(normalized);
    const input = /^inputFields\.(\d+)(?:\.(.+))?$/.exec(normalized);
    if (normalized === 'displayName' || normalized.startsWith('displayName')) {
      problems.push({ path, summary: `Name: ${lowerFirst(raw)}`, message: raw, targetId: editorIds.name, stepIndex: null, tab: 'details' });
    } else if (step) {
      const index = Number(step[1]); const field = step[2] ?? ''; const kind = draft.steps[index]?.kind; const n = index + 1;
      if (field.startsWith('agentRevisionId')) problems.push({ path, summary: `Step ${n}: choose an assistant`, message: SERVER_CODES[raw] ?? 'Choose an assistant.', targetId: editorIds.assistant(index), stepIndex: index, tab: 'steps' });
      else if (field.startsWith('instructions')) problems.push({ path, summary: `Step ${n}: tell the assistant what to do`, message: SERVER_CODES[raw] ?? 'Tell the assistant what to do.', targetId: editorIds.instructions(index), stepIndex: index, tab: 'steps' });
      else if (/^(mapping|input|content|dueAt)/.test(field)) problems.push({ path, summary: `Step ${n}: ${sourceSummary(kind)}`, message: sourceMessage(draft.steps[index], raw), targetId: editorIds.source(index), stepIndex: index, tab: 'steps' });
      else problems.push({ path, summary: `Step ${n}: ${lowerFirst(SERVER_CODES[raw] ?? 'choose one of the four kinds of step.')}`, message: SERVER_CODES[raw] ?? 'Choose one of the four kinds of step.', targetId: editorIds.stepHeading(index), stepIndex: index, tab: 'steps' });
    } else if (input) {
      const index = Number(input[1]); const name = draft.inputFields[index]?.name ?? '';
      const message = !name.trim() ? 'Write a question.' : raw === 'Input names must be unique.' ? `You already ask "${inputQuestion(name)}". Use different wording.` : SERVER_CODES[raw] ?? 'Start with a letter. Use letters, numbers and spaces only.';
      problems.push({ path, summary: `Run inputs, question ${index + 1}: ${lowerFirst(message)}`, message, targetId: (input[2] ?? '').startsWith('valueType') ? editorIds.inputType(index) : editorIds.inputName(index), stepIndex: null, tab: 'inputs' });
    } else if (normalized === 'steps') {
      const message = raw === 'Add at least one step.' ? 'Add at least one step.' : raw.includes('one agent run') ? 'A workflow can have one assistant task.' : raw.includes('eight') ? 'A workflow can have up to 8 steps.' : SERVER_CODES[raw] ?? raw;
      problems.push({ path, summary: `Steps: ${lowerFirst(message)}`, message, targetId: editorIds.addStep, stepIndex: null, tab: 'steps' });
    } else {
      problems.push({ path, summary: SERVER_CODES[raw] ?? 'Something in this workflow needs a change.', message: SERVER_CODES[raw] ?? raw, targetId: editorIds.name, stepIndex: null, tab: 'details' });
    }
  }
  const order = (problem: WorkflowProblem): number => problem.tab === 'details' ? 0 : problem.stepIndex !== null ? 10 + problem.stepIndex : problem.tab === 'steps' ? 30 : 40;
  return problems.sort((a, b) => order(a) - order(b));
}

function lowerFirst(text: string): string { return text ? text[0].toLowerCase() + text.slice(1).replace(/\.$/, '') : text; }

// ---- Remove step consequences (WF-08) --------------------------------------------------------

/** What changes when step `index` is removed, in plain words. */
export function removeStepConsequences(steps: ReadonlyArray<WorkflowStep>, index: number): ReadonlyArray<{ readonly title: string; readonly detail: string }> {
  const removed = steps[index];
  if (!removed) return [];
  const ordinal = index + 1;
  const result: Array<{ title: string; detail: string }> = [];
  steps.forEach((step, position) => {
    if (position <= index) return;
    const selector = step.kind === 'agent_run' ? step.input : step.kind === 'owner_notification' ? step.content : step.kind === 'wait_until' ? step.dueAt : null;
    if (selector?.source === 'step_output' && selector.stepOrdinal === ordinal) {
      result.push({ title: `Step ${position + 1} loses what it works from`, detail: `It uses ${selectorPhrase(selector)}. You'll need to pick something else for it.` });
    }
  });
  if (removed.kind === 'owner_approval') {
    const next = steps.slice(index + 1).find((step) => step.kind !== 'owner_approval');
    const nextIndex = next ? steps.indexOf(next) + 1 : 0;
    if (next) result.push({ title: `Step ${nextIndex} will no longer wait for you`, detail: `Without this step, step ${nextIndex} runs without asking you first.` });
  }
  return result;
}

/** "Steps 3 and 4 moved up." / "Step 3 moved up." / "" */
export function movedUpText(total: number, removedIndex: number): string {
  const first = removedIndex + 2; const last = total;
  if (first > last) return '';
  if (first === last) return ` Step ${first} moved up.`;
  if (last === first + 1) return ` Steps ${first} and ${last} moved up.`;
  return ` Steps ${first} to ${last} moved up.`;
}

// ---- Keeping "what step N made" pointing at the same step ------------------------------------

function mapSelector(selector: WorkflowSelector, map: (ordinal: number) => number | null): WorkflowSelector {
  if (selector.source !== 'step_output') return selector;
  const next = map(selector.stepOrdinal);
  return next === null ? { source: 'instance_input', field: '' } : { ...selector, stepOrdinal: next };
}

/** Rewrites step-output references with `map(oldOrdinal) → newOrdinal` (null: the step is gone). */
export function remapStepReferences(steps: ReadonlyArray<WorkflowStep>, map: (ordinal: number) => number | null): ReadonlyArray<WorkflowStep> {
  return steps.map((step) => {
    if (step.kind === 'agent_run') return { ...step, input: mapSelector(step.input, map) };
    if (step.kind === 'owner_notification') return { ...step, content: mapSelector(step.content, map) };
    if (step.kind === 'wait_until') return { ...step, dueAt: mapSelector(step.dueAt, map) };
    return step;
  });
}

export function moveStepIn(steps: ReadonlyArray<WorkflowStep>, index: number, direction: -1 | 1): ReadonlyArray<WorkflowStep> {
  const target = index + direction;
  if (index < 0 || target < 0 || index >= steps.length || target >= steps.length) return steps;
  const next = [...steps]; [next[index], next[target]] = [next[target], next[index]];
  const a = index + 1; const b = target + 1;
  return remapStepReferences(next, (ordinal) => ordinal === a ? b : ordinal === b ? a : ordinal);
}

export function removeStepIn(steps: ReadonlyArray<WorkflowStep>, index: number): ReadonlyArray<WorkflowStep> {
  const removed = index + 1;
  return remapStepReferences(steps.filter((_, position) => position !== index), (ordinal) => ordinal === removed ? null : ordinal > removed ? ordinal - 1 : ordinal);
}

/**
 * Undo of a removal: put `step` back at `index`, shift later references up again, and give back
 * what later steps worked from when it pointed at the removed step (`before` = steps before removal).
 */
export function insertStepIn(steps: ReadonlyArray<WorkflowStep>, index: number, step: WorkflowStep, before: ReadonlyArray<WorkflowStep>): ReadonlyArray<WorkflowStep> {
  if (steps.length >= WORKFLOW_MAX_STEPS) return steps;
  const at = Math.max(0, Math.min(index, steps.length));
  const shifted = remapStepReferences(steps, (ordinal) => ordinal >= at + 1 ? ordinal + 1 : ordinal);
  const next = [...shifted]; next.splice(at, 0, step);
  return next.map((current, position) => {
    const original = before[position];
    if (position <= at || !original || original.kind !== current.kind) return current;
    const selectorOf = (item: WorkflowStep): WorkflowSelector | null => item.kind === 'agent_run' ? item.input : item.kind === 'owner_notification' ? item.content : item.kind === 'wait_until' ? item.dueAt : null;
    const was = selectorOf(original); const now = selectorOf(current);
    const cleared = now?.source === 'instance_input' && !now.field;
    if (!cleared || was?.source !== 'step_output' || was.stepOrdinal !== at + 1) return current;
    return current.kind === 'agent_run' ? { ...current, input: was } : current.kind === 'owner_notification' ? { ...current, content: was } : current.kind === 'wait_until' ? { ...current, dueAt: was } : current;
  });
}

/** "<name> (copy)", kept within the 80-character name limit. */
export function copyName(name: string): string {
  const base = name.trim() || 'Workflow';
  return `${base.length > 73 ? base.slice(0, 72).trimEnd() + '…' : base} (copy)`;
}

/** Where a /workflows/new draft came from: a template, a copy of a stopped workflow, or a restart of a draft Aura can't reopen. */
export type WorkflowStartKind = 'template' | 'copy' | 'restart';

export function startedFromText(kind: WorkflowStartKind, name: string): { readonly title: string; readonly body: string } {
  if (kind === 'template') return { title: `Started from the "${name}" template`, body: 'Change anything you like, then save. Nothing runs until you do.' };
  if (kind === 'restart') return { title: `Starting again from "${name}"`, body: 'This is a new workflow with the same name. Add its steps again, then save. The earlier draft stays in your list until you stop it for good.' };
  return { title: `Copied from "${name}"`, body: 'This is a new workflow. The stopped one stays as it is. Nothing runs until you press Save and use.' };
}

/** Reads the copy that "Edit as new draft" / "Start editing" hands to /workflows/new through router state. */
export function readWorkflowCopy(state: unknown): { readonly draft: WorkflowAuthoringDraft; readonly from: string; readonly kind: 'copy' | 'restart' } | null {
  const record = state && typeof state === 'object' ? state as Record<string, unknown> : null;
  const draft = record?.['workflowCopy']; const from = record?.['workflowCopyFrom'];
  if (!isAuthoringCopy(draft)) return null;
  return { draft: authoringOf(draft), from: typeof from === 'string' ? from.slice(0, 80) : 'a stopped workflow', kind: record?.['workflowCopyKind'] === 'restart' ? 'restart' : 'copy' };
}

/** A copied workflow handed to /workflows/new through router state (Edit as new draft). */
export function isAuthoringCopy(value: unknown): value is WorkflowAuthoringDraft {
  const item = value as Partial<WorkflowAuthoringDraft> | null;
  return !!item && typeof item === 'object' && typeof item.displayName === 'string' && Array.isArray(item.inputFields) && Array.isArray(item.steps) && item.steps.length <= WORKFLOW_MAX_STEPS;
}

export function duplicateStepIn(steps: ReadonlyArray<WorkflowStep>, index: number): ReadonlyArray<WorkflowStep> {
  const step = steps[index];
  if (!step || steps.length >= WORKFLOW_MAX_STEPS) return steps;
  const copy = JSON.parse(JSON.stringify(step)) as WorkflowStep;
  const shifted = remapStepReferences(steps, (ordinal) => ordinal > index + 1 ? ordinal + 1 : ordinal);
  const next = [...shifted]; next.splice(index + 1, 0, copy);
  return next;
}

/** Follows a renamed run input into the steps that use it. */
export function renameInputIn(steps: ReadonlyArray<WorkflowStep>, from: string, to: string): ReadonlyArray<WorkflowStep> {
  const rename = (selector: WorkflowSelector): WorkflowSelector => selector.source === 'instance_input' && selector.field === from ? { source: 'instance_input', field: to } : selector;
  return steps.map((step) => step.kind === 'agent_run' ? { ...step, input: rename(step.input) } : step.kind === 'owner_notification' ? { ...step, content: rename(step.content) } : step.kind === 'wait_until' ? { ...step, dueAt: rename(step.dueAt) } : step);
}

export function stepUsesInput(step: WorkflowStep, name: string): boolean {
  const selector = step.kind === 'agent_run' ? step.input : step.kind === 'owner_notification' ? step.content : step.kind === 'wait_until' ? step.dueAt : null;
  return selector?.source === 'instance_input' && selector.field === name;
}

/** Same content, ignoring object key order (draft vs revision payloads). */
export function sameAuthoring(a: WorkflowAuthoringDraft, b: WorkflowAuthoringDraft): boolean {
  return stableJson(a) === stableJson(b);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function authoringOf(value: { readonly displayName: string; readonly inputFields: WorkflowAuthoringDraft['inputFields']; readonly steps: WorkflowAuthoringDraft['steps'] }): WorkflowAuthoringDraft {
  return { displayName: value.displayName, inputFields: value.inputFields, steps: value.steps };
}
