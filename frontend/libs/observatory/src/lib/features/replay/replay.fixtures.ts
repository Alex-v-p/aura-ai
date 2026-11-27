import type {
  ConversationList, ConversationReplay, ConversationReplayGap, ConversationReplayRun, ConversationReplayStep,
  ConversationReplayStepCategory, ConversationSummary,
} from '@aura/observatory-api-client';

/**
 * Fictional replay fixtures shared by the replay specs (worker E owns this file; the page and
 * timeline specs import from here). Metadata only, like the real API: no message or tool text.
 *
 * - `normalReplay()`: 3 turns with model calls, tool calls and an approval.
 * - `errorReplay()`: turn 2 fails (the model took too long).
 * - `partialReplay()`: gaps and partial data (missing parent, truncated steps, a turn with no lifecycle).
 * - `emptyReplay()`: the chat is known but has no telemetry.
 * - `buildLongReplay({ turns: 120 })`: many turns served over several pages with cursors.
 */

type Totals = ConversationReplay['totals'];

export const CONVERSATION_ID = 'c0a1b2c3-d4e5-4f60-8a1b-2c3d4e5f6a70';
export const ERROR_CONVERSATION_ID = 'c1a1b2c3-d4e5-4f60-8a1b-2c3d4e5f6a71';
export const PARTIAL_CONVERSATION_ID = 'c2a1b2c3-d4e5-4f60-8a1b-2c3d4e5f6a72';
export const EMPTY_CONVERSATION_ID = 'c3a1b2c3-d4e5-4f60-8a1b-2c3d4e5f6a73';
export const LONG_CONVERSATION_ID = 'c4a1b2c3-d4e5-4f60-8a1b-2c3d4e5f6a74';

export const REPLAY_MODEL = 'llama3.1:8b';
const START_MS = Date.parse('2026-11-26T10:40:00.000Z');
const TURN_SPACING_MS = 60_000;

/** Deterministic UUID for fixtures: `<prefix8>-0000-4000-8000-<n as 12 hex>`. */
export function fixtureUuid(prefix: string, n: number): string {
  return `${prefix.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** Opaque cursor for page `n` (URL-safe, at least 16 characters). */
export function pageCursor(conversationId: string, n: number): string {
  return `cursor${conversationId.replace(/-/g, '').slice(0, 8)}page${String(n).padStart(4, '0')}`;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function spanId(n: number): string {
  return n.toString(16).padStart(16, '0');
}

const COMPONENTS: Record<ConversationReplayStepCategory, { componentId: string; operation: string }> = {
  message: { componentId: 'aura.interaction.conversation_persistence', operation: 'message.persist' },
  run: { componentId: 'aura.execution', operation: 'run.status' },
  model_call: { componentId: 'aura.runtime.model_inference', operation: 'model.generate' },
  tool_call: { componentId: 'aura.runtime.tool_execution', operation: 'tool.execute' },
  approval: { componentId: 'aura.governance.approval_workflow', operation: 'approval.decide' },
  policy: { componentId: 'aura.runtime.policy_evaluation', operation: 'policy.evaluate' },
  delivery: { componentId: 'aura.runtime.stream_delivery', operation: 'stream.deliver' },
  other: { componentId: 'aura.runtime.other', operation: 'other.step' },
};

export function replayStep(overrides: Partial<ConversationReplayStep> = {}): ConversationReplayStep {
  const category = overrides.category ?? 'model_call';
  return {
    stepId: fixtureUuid('5e000000', 1),
    at: iso(START_MS),
    offsetMs: 0,
    durationMs: 120,
    category,
    level: 'info',
    componentId: COMPONENTS[category].componentId,
    operation: COMPONENTS[category].operation,
    model: category === 'model_call' ? REPLAY_MODEL : null,
    inputTokens: null,
    outputTokens: null,
    outcome: 'succeeded',
    errorClass: null,
    errorSummary: null,
    spanId: null,
    parentSpanId: null,
    ...overrides,
  } as ConversationReplayStep;
}

export function replayGap(overrides: Partial<ConversationReplayGap> = {}): ConversationReplayGap {
  return { kind: 'missing_parent', runId: null, spanId: null, at: null, ...overrides } as ConversationReplayGap;
}

type StepPlan = {
  readonly category: ConversationReplayStepCategory;
  readonly durationMs?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly error?: { readonly errorClass: string; readonly errorSummary: string };
};

/** Builds a run whose steps follow `plan`, one after another from the run start. */
export function replayRun(options: {
  readonly runId: string;
  readonly turn: number;
  readonly plan: ReadonlyArray<StepPlan>;
  readonly stepPrefix?: string;
  readonly overrides?: Partial<ConversationReplayRun>;
}): ConversationReplayRun {
  const startMs = START_MS + (options.turn - 1) * TURN_SPACING_MS;
  const rootSpan = options.turn * 1000;
  let offset = 0;
  const steps = options.plan.map((plan, i): ConversationReplayStep => {
    const durationMs = plan.durationMs ?? 150;
    const step = replayStep({
      stepId: fixtureUuid(options.stepPrefix ?? `5e${options.turn.toString(16).padStart(6, '0')}`, i + 1),
      at: iso(startMs + offset),
      offsetMs: offset,
      durationMs,
      category: plan.category,
      level: plan.error ? 'error' : 'info',
      inputTokens: plan.inputTokens ?? null,
      outputTokens: plan.outputTokens ?? null,
      outcome: plan.error ? 'failed' : 'succeeded',
      errorClass: plan.error?.errorClass ?? null,
      errorSummary: plan.error?.errorSummary ?? null,
      spanId: spanId(rootSpan + i + 1),
      parentSpanId: i === 0 ? null : spanId(rootSpan + 1),
    });
    offset += durationMs;
    return step;
  });
  const error = options.plan.find((plan) => plan.error)?.error ?? null;
  const errorStep = steps.find((step) => step.level === 'error') ?? null;
  const inputTokens = sumOrNull(options.plan.map((plan) => plan.inputTokens));
  const outputTokens = sumOrNull(options.plan.map((plan) => plan.outputTokens));
  return {
    runId: options.runId,
    turn: options.turn,
    status: error ? 'failed' : 'succeeded',
    startedAt: iso(startMs),
    finishedAt: iso(startMs + offset),
    durationMs: offset,
    model: REPLAY_MODEL,
    traceId: `${options.turn.toString(16).padStart(8, '0')}${'a'.repeat(24)}`,
    inputTokens,
    outputTokens,
    cost: inputTokens === null && outputTokens === null ? null : ((inputTokens ?? 0) + (outputTokens ?? 0)) * 0.0000003,
    failure: error && errorStep
      ? { errorClass: error.errorClass, errorSummary: error.errorSummary, componentId: errorStep.componentId, operation: errorStep.operation, at: errorStep.at }
      : null,
    steps,
    stepCount: steps.length,
    partial: false,
    gaps: [],
    ...options.overrides,
  } as ConversationReplayRun;
}

function sumOrNull(values: ReadonlyArray<number | null | undefined>): number | null {
  const present = values.filter((value): value is number => typeof value === 'number');
  return present.length ? present.reduce((total, value) => total + value, 0) : null;
}

/** Totals over the given runs, as the API reports them for a fully read conversation. */
export function replayTotals(runs: ReadonlyArray<ConversationReplayRun>): Totals {
  const failed = runs.filter((run) => run.status === 'failed' || run.failure !== null);
  const costs = runs.map((run) => run.cost);
  return {
    durationMs: sumOrNull(runs.map((run) => run.durationMs)),
    inputTokens: sumOrNull(runs.map((run) => run.inputTokens)),
    outputTokens: sumOrNull(runs.map((run) => run.outputTokens)),
    cost: costs.length && costs.every((cost) => cost !== null) ? sumOrNull(costs) : null,
    currency: 'USD',
    errorCount: failed.length,
    firstErrorRunId: failed[0]?.runId ?? null,
  } as Totals;
}

export function conversationReplay(overrides: Partial<ConversationReplay> = {}): ConversationReplay {
  const runs = overrides.runs ?? [];
  return {
    conversationId: CONVERSATION_ID,
    firstAt: runs[0]?.startedAt ?? null,
    lastAt: runs[runs.length - 1]?.finishedAt ?? null,
    runCount: runs.length,
    totals: replayTotals(runs),
    runs,
    nextCursor: null,
    partial: false,
    gaps: [],
    capturePolicy: 'metadata_only',
    ...overrides,
  } as ConversationReplay;
}

/** Fixed-catalogue error summary used for the failing turn. */
export const DEADLINE_ERROR = { errorClass: 'deadline', errorSummary: 'The step took longer than its time limit.' } as const;

export const NORMAL_RUN_IDS = [fixtureUuid('a1000000', 1), fixtureUuid('a1000000', 2), fixtureUuid('a1000000', 3)] as const;

function normalRuns(runIds: ReadonlyArray<string>, failTurnTwo: boolean): ConversationReplayRun[] {
  return [
    replayRun({
      runId: runIds[0], turn: 1, stepPrefix: `${runIds[0].slice(0, 6)}01`,
      plan: [
        { category: 'message', durationMs: 20 },
        { category: 'model_call', durationMs: 2100, inputTokens: 840, outputTokens: 400 },
        { category: 'delivery', durationMs: 60 },
      ],
    }),
    replayRun({
      runId: runIds[1], turn: 2, stepPrefix: `${runIds[1].slice(0, 6)}02`,
      plan: [
        { category: 'message', durationMs: 25 },
        { category: 'policy', durationMs: 15 },
        { category: 'tool_call', durationMs: 640 },
        failTurnTwo
          ? { category: 'model_call', durationMs: 30_000, inputTokens: 1210, error: DEADLINE_ERROR }
          : { category: 'model_call', durationMs: 2600, inputTokens: 1210, outputTokens: 520 },
        ...(failTurnTwo ? [] : [{ category: 'delivery' as const, durationMs: 70 }]),
      ],
    }),
    replayRun({
      runId: runIds[2], turn: 3, stepPrefix: `${runIds[2].slice(0, 6)}03`,
      plan: [
        { category: 'message', durationMs: 22 },
        { category: 'approval', durationMs: 8_400 },
        { category: 'tool_call', durationMs: 910 },
        { category: 'model_call', durationMs: 1900, inputTokens: 1630, outputTokens: 610 },
        { category: 'delivery', durationMs: 55 },
      ],
    }),
  ];
}

/** A normal 3-turn chat: model calls, a tool call per later turn and an approval in turn 3. */
export function normalReplay(overrides: Partial<ConversationReplay> = {}): ConversationReplay {
  return conversationReplay({ conversationId: CONVERSATION_ID, runs: normalRuns(NORMAL_RUN_IDS, false), ...overrides });
}

export const ERROR_RUN_IDS = [fixtureUuid('b1000000', 1), fixtureUuid('b1000000', 2), fixtureUuid('b1000000', 3)] as const;

/** Same chat shape, but turn 2's model call timed out (the run failed). */
export function errorReplay(overrides: Partial<ConversationReplay> = {}): ConversationReplay {
  return conversationReplay({ conversationId: ERROR_CONVERSATION_ID, runs: normalRuns(ERROR_RUN_IDS, true), ...overrides });
}

export const PARTIAL_RUN_IDS = [fixtureUuid('d1000000', 1), fixtureUuid('d1000000', 2), fixtureUuid('d1000000', 3)] as const;

/**
 * Partial data: turn 1 has a step whose parent span wasn't recorded, turn 2 has lifecycle rows
 * but more steps than were returned (truncated), turn 3 has no lifecycle (status unknown) and
 * no steps, and some conversation rows had no run id.
 */
export function partialReplay(overrides: Partial<ConversationReplay> = {}): ConversationReplay {
  const first = replayRun({
    runId: PARTIAL_RUN_IDS[0], turn: 1, stepPrefix: 'd10001',
    plan: [{ category: 'message' }, { category: 'model_call', durationMs: 1800, inputTokens: 700, outputTokens: 300 }, { category: 'delivery' }],
  });
  const orphan = { ...first.steps[2], parentSpanId: 'ffffffffffffffff' };
  const second = replayRun({
    runId: PARTIAL_RUN_IDS[1], turn: 2, stepPrefix: 'd10002',
    plan: [{ category: 'message' }, { category: 'tool_call', durationMs: 500 }, { category: 'model_call', durationMs: 2000, inputTokens: 900 }],
  });
  const third = replayRun({ runId: PARTIAL_RUN_IDS[2], turn: 3, plan: [] });
  const runs: ConversationReplayRun[] = [
    {
      ...first,
      steps: [first.steps[0], first.steps[1], orphan],
      partial: true,
      gaps: [replayGap({ kind: 'missing_parent', runId: first.runId, spanId: orphan.spanId, at: orphan.at })],
    },
    {
      ...second,
      stepCount: 240,
      cost: null,
      partial: true,
      gaps: [replayGap({ kind: 'steps_truncated', runId: second.runId, at: second.startedAt })],
    },
    {
      ...third,
      status: 'unknown',
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      model: null,
      traceId: null,
      inputTokens: null,
      outputTokens: null,
      cost: null,
      stepCount: 0,
      partial: true,
      gaps: [replayGap({ kind: 'missing_lifecycle', runId: third.runId, at: null })],
    },
  ];
  return conversationReplay({
    conversationId: PARTIAL_CONVERSATION_ID,
    runs,
    totals: { ...replayTotals(runs), cost: null },
    partial: true,
    gaps: [
      replayGap({ kind: 'no_run_id', runId: null, at: iso(START_MS - 5_000) }),
      replayGap({ kind: 'storage_limit', runId: null, at: null }),
    ],
    ...overrides,
  });
}

/** The chat id is known but nothing was recorded for it. */
export function emptyReplay(overrides: Partial<ConversationReplay> = {}): ConversationReplay {
  return conversationReplay({ conversationId: EMPTY_CONVERSATION_ID, runs: [], ...overrides });
}

export type LongReplay = {
  readonly conversationId: string;
  readonly runIds: ReadonlyArray<string>;
  readonly pages: ReadonlyArray<ConversationReplay>;
  /** The page a request with this cursor returns (`null`/`undefined` = first page). Throws a 400 for an unknown cursor. */
  page(cursor: string | null | undefined): ConversationReplay;
};

/**
 * A long chat served in pages of `pageSize` turns, each turn a message, a model call and a
 * delivery. `errorTurn` (1-based) makes that turn's model call fail. Totals cover the whole chat.
 */
export function buildLongReplay(options: {
  readonly turns?: number;
  readonly pageSize?: number;
  readonly errorTurn?: number | null;
  readonly conversationId?: string;
} = {}): LongReplay {
  const turns = options.turns ?? 120;
  const pageSize = options.pageSize ?? 20;
  const conversationId = options.conversationId ?? LONG_CONVERSATION_ID;
  const runIds = Array.from({ length: turns }, (_, i) => fixtureUuid('e1000000', i + 1));
  const runs = runIds.map((runId, i) => replayRun({
    runId, turn: i + 1, stepPrefix: `e2${(i + 1).toString(16).padStart(6, '0')}`,
    plan: [
      { category: 'message', durationMs: 20 },
      i + 1 === options.errorTurn
        ? { category: 'model_call', durationMs: 30_000, inputTokens: 600, error: DEADLINE_ERROR }
        : { category: 'model_call', durationMs: 1500, inputTokens: 600, outputTokens: 250 },
      { category: 'delivery', durationMs: 40 },
    ],
  }));
  const totals = replayTotals(runs);
  const pageCount = Math.max(1, Math.ceil(turns / pageSize));
  const pages = Array.from({ length: pageCount }, (_, n) => conversationReplay({
    conversationId,
    firstAt: runs[0]?.startedAt ?? null,
    lastAt: runs[runs.length - 1]?.finishedAt ?? null,
    runCount: turns,
    totals,
    runs: runs.slice(n * pageSize, (n + 1) * pageSize),
    nextCursor: n + 1 < pageCount ? pageCursor(conversationId, n + 1) : null,
  }));
  return {
    conversationId,
    runIds,
    pages,
    page(cursor) {
      if (!cursor) return pages[0];
      const index = pages.findIndex((_, n) => n > 0 && pageCursor(conversationId, n) === cursor);
      if (index < 0) throw new Error('Observatory request failed (400)');
      return pages[index];
    },
  };
}

export function conversationSummary(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    conversationId: CONVERSATION_ID,
    firstAt: '2026-11-26T10:40:00.000Z',
    lastAt: '2026-11-26T10:42:20.000Z',
    runCount: 3,
    failedRunCount: 0,
    latestRunId: NORMAL_RUN_IDS[2],
    models: [REPLAY_MODEL],
    ...overrides,
  } as ConversationSummary;
}

/** Recent chats for the list page: newest first, one with a failed turn. */
export function conversationList(overrides: Partial<ConversationList> = {}): ConversationList {
  return {
    window: { from: '2026-11-19T11:00:00.000Z', to: '2026-11-26T11:00:00.000Z' },
    items: [
      conversationSummary({ conversationId: ERROR_CONVERSATION_ID, firstAt: '2026-11-26T10:50:00.000Z', lastAt: '2026-11-26T10:53:10.000Z', failedRunCount: 1, latestRunId: ERROR_RUN_IDS[2] }),
      conversationSummary(),
      conversationSummary({ conversationId: LONG_CONVERSATION_ID, firstAt: '2026-11-25T08:00:00.000Z', lastAt: '2026-11-25T10:00:00.000Z', runCount: 120, latestRunId: fixtureUuid('e1000000', 120), models: [REPLAY_MODEL, 'qwen3:8b'] }),
    ],
    partial: false,
    capturePolicy: 'metadata_only',
    ...overrides,
  } as ConversationList;
}
