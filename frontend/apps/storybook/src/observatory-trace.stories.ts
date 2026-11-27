import { Component, inject, type Type } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { applicationConfig, componentWrapperDecorator, moduleMetadata } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import {
  OBSERVATORY_GATEWAY,
  ObsRefreshService,
  ObsRunDetailsTabComponent,
  ObsRunPageComponent,
  ObsRunStepsTabComponent,
  ObsRunSummaryTabComponent,
  type ObservatoryGatewayPort,
} from '@aura/observatory';
import type { RunDetail, RunEvidenceManifest, RunInspection, RunLog, TraceDetail } from '@aura/observatory-api-client';
import { ButtonComponent } from '@aura/shared/ui';

/**
 * Problems › one run (successor of the old Trace inspector). The run page provides its own
 * ObsRunContext and hosts the tabs (What happened · Steps · Details) in its router outlet, so each
 * story gives the router one catch-all route to the tab it shows. ObservatoryStore is the real
 * root store; only the Observatory gateway under it is faked.
 */

const RUN_ID = '0b4f6a52-6a1d-4c1e-9a7e-1f2d3c4b5a60';
const TRACE_ID = '7f3a9b2e4d1c8f60a5b3e9d27c41c21e';
const START = '2026-11-26T10:42:07.000Z';
const END = '2026-11-26T10:42:37.600Z';

const manifest = (overrides: Partial<RunEvidenceManifest> = {}): RunEvidenceManifest => ({
  evidenceId: 'e0000000-0000-4000-8000-000000000001',
  eventId: 'e1000000-0000-4000-8000-000000000001',
  sequence: 1,
  kind: 'compiled_prompt',
  captureState: 'captured',
  mediaClassification: 'text',
  mediaType: 'text/plain',
  digest: 'sha256:aaaa',
  byteCount: 1228,
  capturedAt: '2026-11-26T10:42:08.000Z',
  reason: null,
  ...overrides,
} as RunEvidenceManifest);

const runDetail = {
  runId: RUN_ID,
  status: 'failed',
  startedAt: START,
  finishedAt: END,
  durationMs: 30_600,
  model: 'qwen3:8b',
  deploymentId: 'home-2026-11-24',
  componentIds: ['aura.chat'],
  traceId: TRACE_ID,
  observations: [
    { observationId: 'o-1', observedAt: END, componentId: 'aura.execution', componentVersion: 'v1', operation: 'run.status', measurement: { name: 'run_status', value: 1, unit: null }, outcome: 'failed', deploymentId: 'home-2026-11-24', serviceRole: 'api', capturePolicy: 'metadata_only' },
    { observationId: 'o-2', observedAt: '2026-11-26T10:42:38.102Z', componentId: 'aura.memory', componentVersion: 'v1', operation: 'memory.extract', measurement: { name: 'memory_extract_ms', value: 1900, unit: 'milliseconds' }, outcome: 'succeeded', deploymentId: 'home-2026-11-24', serviceRole: 'worker', capturePolicy: 'metadata_only' },
  ],
  partial: false,
  nextCursor: null,
} as RunDetail;

const step = { parentSpanId: null, spanId: null, measurements: [], evidence: [], partial: false, partialReasons: [] };
const partialInspection = {
  schemaVersion: 1,
  runId: RUN_ID,
  traceId: TRACE_ID,
  status: 'failed',
  startedAt: START,
  finishedAt: END,
  durationMs: 30_600,
  steps: [
    { ...step, stepId: 's-1', parentStepId: null, sequence: 1, category: 'admission', label: 'Got the request', state: 'succeeded', startedAt: START, finishedAt: '2026-11-26T10:42:07.020Z', durationMs: 20, depth: 0 },
    {
      ...step, stepId: 's-2', parentStepId: null, sequence: 2, category: 'retrieval', label: 'Searched your files', state: 'succeeded',
      startedAt: '2026-11-26T10:42:07.350Z', finishedAt: '2026-11-26T10:42:07.950Z', durationMs: 600, depth: 0,
      measurements: [{ name: 'matches', value: 4, unit: 'count' }],
      evidence: [manifest({ evidenceId: 'e0000000-0000-4000-8000-000000000002', kind: 'document_chunk', byteCount: 3174 })],
    },
    { ...step, stepId: 's-3', parentStepId: null, sequence: 3, category: 'prompt', label: 'Built the prompt', state: 'succeeded', startedAt: '2026-11-26T10:42:07.950Z', finishedAt: '2026-11-26T10:42:08.050Z', durationMs: 100, depth: 0, evidence: [manifest()] },
    {
      ...step, stepId: 's-4', parentStepId: null, sequence: 4, category: 'generation', label: 'Writing the answer', state: 'failed',
      startedAt: '2026-11-26T10:42:08.060Z', finishedAt: '2026-11-26T10:42:37.560Z', durationMs: 29_500, depth: 0,
      evidence: [manifest({ evidenceId: 'e0000000-0000-4000-8000-000000000004', kind: 'generation_output', captureState: 'dropped', byteCount: 0, digest: null, reason: 'transport_failure' })],
    },
    { ...step, stepId: 's-5', parentStepId: null, sequence: 5, category: 'persistence', label: 'Saved the chat', state: 'succeeded', startedAt: '2026-11-26T10:42:37.570Z', finishedAt: END, durationMs: 30, depth: 0, partial: true, partialReasons: ['late_delivery'] },
  ],
  completeness: { state: 'partial', expectedEvidenceCount: 3, capturedEvidenceCount: 2, excludedEvidenceCount: 0, partialEvidenceCount: 0, droppedEvidenceCount: 1, deletedEvidenceCount: 0, reasons: ['transport_failure'] },
  snapshotAt: '2026-11-26T10:44:00.000Z',
  partial: true,
  partialReasons: ['late_delivery'],
  nextCursor: null,
} as RunInspection;

/** Captured content was deleted; steps and timings (metadata) remain. */
const deletedInspection = {
  ...partialInspection,
  steps: partialInspection.steps.map((item) => ({
    ...item,
    evidence: item.evidence.map((evidence) => ({ ...evidence, captureState: 'deleted', digest: null, byteCount: 0 })),
  })),
  completeness: { state: 'deleted', expectedEvidenceCount: 3, capturedEvidenceCount: 0, excludedEvidenceCount: 0, partialEvidenceCount: 0, droppedEvidenceCount: 0, deletedEvidenceCount: 3, reasons: [] },
  partial: false,
  partialReasons: [],
} as RunInspection;

/** 205 steps: the page must stay concise and reveal them in bounded batches. */
const largeInspection = {
  ...partialInspection,
  steps: Array.from({ length: 205 }, (_, index) => ({
    ...step,
    stepId: `s-${index}`,
    parentStepId: null,
    sequence: index,
    category: index % 3 === 0 ? 'retrieval' : 'generation',
    label: `Bounded step ${index + 1}`,
    state: 'succeeded',
    startedAt: START,
    finishedAt: END,
    durationMs: 10 + (index % 17),
    depth: 0,
  })),
  completeness: { ...partialInspection.completeness, state: 'partial', capturedEvidenceCount: 0, droppedEvidenceCount: 0, reasons: [] },
} as RunInspection;

const partialTrace = {
  traceId: TRACE_ID,
  runId: RUN_ID,
  partial: true,
  spans: [
    { spanId: 'sp-1', parentSpanId: null, componentId: 'aura.chat', operation: 'chat.run', startedAt: START, durationMs: 30_600, outcome: 'failed', depth: 0, partial: false },
    { spanId: 'sp-2', parentSpanId: 'sp-1', componentId: 'aura.model', operation: 'model.generate', startedAt: '2026-11-26T10:42:08.070Z', durationMs: 29_500, outcome: 'failed', depth: 1, partial: false },
    { spanId: 'sp-3', parentSpanId: 'sp-missing', componentId: 'aura.chat', operation: 'persist.message', startedAt: '2026-11-26T10:42:37.570Z', durationMs: 30, outcome: 'succeeded', depth: 1, partial: true },
  ],
  nextCursor: null,
} as TraceDetail;

/** 205 spans: the raw step tree shows the first batch and reveals the rest on request. */
const largeTrace = {
  ...partialTrace,
  spans: Array.from({ length: 205 }, (_, index) => ({
    spanId: `span-${index}`,
    parentSpanId: index % 4 === 0 ? null : `span-${index - 1}`,
    componentId: 'aura.chat',
    operation: index === 0 ? 'chat.run' : `stage-${index}`,
    startedAt: `2026-11-26T10:42:${String(7 + Math.floor(index / 10)).padStart(2, '0')}.${String((index % 10) * 100).padStart(3, '0')}Z`,
    durationMs: 10 + (index % 17),
    outcome: 'succeeded',
    depth: index % 4,
    partial: false,
  })),
} as TraceDetail;

const runLog = {
  runId: RUN_ID,
  status: 'failed',
  traceId: TRACE_ID,
  failure: { errorClass: 'model_timeout', errorSummary: 'The model took too long to reply.', componentId: 'aura.model', operation: 'model.generate', at: '2026-11-26T10:42:36.500Z' },
  events: [
    {
      observationId: 'o-9', at: '2026-11-26T10:42:36.500Z', level: 'error', kind: 'span', componentId: 'aura.model', operation: 'model.generate',
      measurement: { name: 'duration_ms', value: 29_500, unit: 'milliseconds' }, outcome: 'failed', errorClass: 'model_timeout',
      errorSummary: 'The model took too long to reply.', dependency: 'ollama', spanId: 'sp-2', parentSpanId: 'sp-1',
    },
  ],
  eventCount: 1,
  limit: 200,
  partial: false,
  capturePolicy: 'metadata_only',
} as RunLog;

type Handler = (signal?: AbortSignal) => unknown;
type Handlers = Partial<Record<string, Handler>>;

/** Never answers, even when the store gives up (keeps the page loading). */
const never: Handler = () => new Promise<never>(() => undefined);
/** Never answers, but honours the store's abort (its 10 second timeout). */
const hang: Handler = (signal) => new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
const notFound: Handler = () => { throw new Error('Observatory request failed (404)'); };
const noop = (): void => undefined;

const handlersFor = (inspection: RunInspection | null, trace: TraceDetail): Handlers => ({
  getRun: () => runDetail,
  getRunInspection: () => inspection,
  getTrace: () => trace,
  getRunLog: () => runLog,
});

function gateway(handlers: Handlers): ObservatoryGatewayPort {
  const execute = async (operation: string, _input: unknown, signal?: AbortSignal): Promise<unknown> => {
    const handler = handlers[operation];
    if (!handler) throw new Error(`Observatory request failed (501) ${operation}`);
    return handler(signal);
  };
  return {
    execute: execute as unknown as ObservatoryGatewayPort['execute'],
    ensureSession: async () => undefined,
    logout: async () => 'already_absent',
    connectLive: noop,
    reconnectLive: noop,
    disconnectLive: noop,
    connectEvaluationLive: noop,
    reconnectEvaluationLive: noop,
    disconnectEvaluationLive: noop,
    connectOperationsLive: noop,
    reconnectOperationsLive: noop,
    disconnectOperationsLive: noop,
  };
}

/** The tab the run page's outlet shows, plus a fresh gateway per story render. */
const runSetup = (tab: Type<unknown>, handlers: () => Handlers) =>
  applicationConfig({
    providers: [
      provideRouter([{ path: '**', component: tab }], withComponentInputBinding()),
      { provide: OBSERVATORY_GATEWAY, useFactory: () => gateway(handlers()) },
    ],
  });

/** Stands in for the app header's Refresh button, which the run page reacts to. */
@Component({
  selector: 'storybook-run-refresh-harness',
  standalone: true,
  imports: [ButtonComponent, ObsRunPageComponent],
  template: `
    <button auraButton type="button" icon="refresh" (click)="refresh.request()">Refresh</button>
    <obs-run-page [runId]="runId" />
  `,
})
class RunRefreshHarnessComponent {
  readonly refresh = inject(ObsRefreshService);
  readonly runId = RUN_ID;
}

const meta: Meta<ObsRunPageComponent> = {
  title: 'Observatory/Run page',
  component: ObsRunPageComponent,
  args: { runId: RUN_ID },
  parameters: { a11y: { test: 'error' }, layout: 'fullscreen' },
  decorators: [
    componentWrapperDecorator((story) => `<div style="display:block;padding:24px;background:var(--canvas);color:var(--text)">${story}</div>`),
  ],
};
export default meta;
type Story = StoryObj<ObsRunPageComponent>;

const waitFor = async (check: () => boolean, message: string): Promise<void> => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(message);
};
const hasText = (root: HTMLElement, text: string) => Boolean(root.textContent?.includes(text));
const openAdvanced = async ({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> => {
  await waitFor(() => Boolean(canvasElement.querySelector('details.advanced')), 'The Details tab must render its Advanced section.');
  canvasElement.querySelector<HTMLDetailsElement>('details.advanced')?.setAttribute('open', '');
  await waitFor(() => Boolean(canvasElement.querySelector('obs-run-span-tree details')), 'Advanced must show the raw step tree.');
  canvasElement.querySelector<HTMLDetailsElement>('obs-run-span-tree details')?.setAttribute('open', '');
};

export const PartialTrace: Story = {
  name: 'Details · partial step tree with a missing parent',
  decorators: [runSetup(ObsRunDetailsTabComponent, () => handlersFor(partialInspection, partialTrace))],
  play: async (context) => {
    await openAdvanced(context);
    await waitFor(() => hasText(context.canvasElement, 'partial / missing parent'), 'The partial span must be marked.');
  },
};

export const StepsPartlyRecorded: Story = {
  name: 'Steps · failing step open, partly recorded',
  decorators: [runSetup(ObsRunStepsTabComponent, () => handlersFor(partialInspection, partialTrace))],
  play: async ({ canvasElement }) => {
    await waitFor(() => hasText(canvasElement, 'Failed here'), 'The failing step must be open and marked.');
  },
};

export const RefreshFailed: Story = {
  name: 'Refresh failed · last version kept with Try again',
  decorators: [
    moduleMetadata({ imports: [RunRefreshHarnessComponent] }),
    runSetup(ObsRunStepsTabComponent, () => {
      let runCalls = 0;
      return {
        ...handlersFor(partialInspection, partialTrace),
        getRun: () => {
          runCalls += 1;
          if (runCalls > 1) throw new Error('Observatory request failed (503)');
          return runDetail;
        },
      };
    }),
  ],
  render: () => ({ template: '<storybook-run-refresh-harness />' }),
  play: async ({ canvasElement }) => {
    await waitFor(() => hasText(canvasElement, 'Run failed: the model took too long to reply'), 'The run must load first.');
    const refresh = Array.from(canvasElement.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Refresh');
    refresh?.click();
    await waitFor(() => hasText(canvasElement, "Couldn't refresh this run"), 'A failed refresh must keep the last version and offer Try again.');
  },
};

export const NotAnswering: Story = {
  name: "Run couldn't load · Observatory didn't answer (after 10 seconds)",
  decorators: [runSetup(ObsRunSummaryTabComponent, () => ({ getRun: hang, getRunInspection: hang, getRunLog: () => runLog }))],
};

export const NotFound: Story = {
  name: "We can't find this run",
  args: { runId: '00000000-0000-4000-8000-00000000dead' },
  decorators: [runSetup(ObsRunSummaryTabComponent, () => ({ getRun: notFound, getRunInspection: notFound, getRunLog: notFound }))],
};

export const Loading: Story = {
  name: 'Loading',
  decorators: [runSetup(ObsRunSummaryTabComponent, () => ({ getRun: never, getRunInspection: never, getRunLog: never }))],
};

export const DeletedEvidence: Story = {
  name: 'Steps · captured content deleted, metadata kept',
  decorators: [runSetup(ObsRunStepsTabComponent, () => handlersFor(deletedInspection, partialTrace))],
  play: async ({ canvasElement }) => {
    await waitFor(() => hasText(canvasElement, 'Captured content was deleted.'), 'Deleted evidence must be explained.');
  },
};

export const LargeInspection: Story = {
  name: 'Steps · 205 steps stay concise',
  decorators: [runSetup(ObsRunStepsTabComponent, () => handlersFor(largeInspection, partialTrace))],
};

export const LargeTraceAndInspection: Story = {
  name: 'Details · 205 spans revealed in bounded batches',
  decorators: [runSetup(ObsRunDetailsTabComponent, () => handlersFor(largeInspection, largeTrace))],
  play: async (context) => {
    await openAdvanced(context);
    await waitFor(() => Boolean(Array.from(context.canvasElement.querySelectorAll('button')).find((button) => button.textContent?.includes('Show next'))), 'Large traces must reveal spans in batches.');
  },
};

export const NarrowScreen: Story = {
  name: 'What happened · narrow screen',
  parameters: { viewport: { defaultViewport: 'mobile1' } },
  decorators: [runSetup(ObsRunSummaryTabComponent, () => handlersFor(partialInspection, partialTrace))],
};
