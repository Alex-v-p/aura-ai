import { signal } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { applicationConfig, componentWrapperDecorator, moduleMetadata } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import {
  EvaluationWorkspaceStore,
  ObsDatasetsPageComponent,
  ObsJobsPageComponent,
  ObsJudgesPageComponent,
  ObservatoryStore,
  type EvaluationWorkspaceData,
  type EvaluationWorkspaceState,
} from '@aura/observatory';
import type { EvaluationDataset, EvaluationEvaluator, EvaluationJob, EvaluationJobStatus, EvaluationSuite } from '@aura/observatory-api-client';

/**
 * Quality check setup (was: Evaluation workspace). The old one-page workspace is now split into
 * More › Experiments and baselines › Test question sets, Judges and Check jobs. These pages read
 * the app-wide EvaluationWorkspaceStore, so a stand-in store with real signals drives each state.
 * Fictional fixtures only.
 */

const now = '2026-11-26T06:00:00.000Z';
const provenance = { createdByComponent: 'observatory-ui', createdByVersion: '0.9.0', sourceDigest: 'a'.repeat(64) } as const;
const component = { componentId: 'aura-tools', componentVersion: '3.2.0', codeRevision: '9f2e1c4', imageDigest: 'b'.repeat(64), configurationRevision: 'cfg-12' } as const;
const limits = { timeoutMs: 600_000, maxConcurrency: 4, maxAttempts: 2, maxCases: 100, maxInputBytes: 65_536, maxOutputBytes: 65_536, maxTokens: 4096 } as const;
const model = { modelId: 'qwen3:8b', modelVersion: '1.0.0', modelDigest: 'c'.repeat(64) } as const;
const reproducibility = { seed: 7, clockMode: 'fixed', timeZone: 'UTC', locale: 'en-US', fixtureRevision: 'fx-1', promptRevision: 'pr-1', policyRevision: 'po-1' } as const;
const ids = {
  dataset: '3f9a12c4-1111-4111-8111-111111111111',
  sampleDataset: '3f9a12c4-1111-4111-8111-111111111112',
  suite: '6a0c3e1d-92b4-4f77-8a10-5cde0b2fe91f',
  evaluator: '0e6f3a7c-3333-4333-8333-333333333333',
  judge: '91b4d0e2-4444-4444-8444-444444444444',
} as const;

const dataset = (overrides: Partial<EvaluationDataset> = {}): EvaluationDataset => ({
  schemaVersion: 1, resourceType: 'dataset', datasetId: ids.dataset, datasetVersion: '1.3.0', sourceKind: 'owner_supplied',
  scopeIds: ['environment'], captureClassification: 'metadata_only', caseCount: 100, retentionMode: 'manual_only',
  provenance, state: 'active', createdAt: now, ...overrides,
} as EvaluationDataset);

const suite: EvaluationSuite = {
  schemaVersion: 1, resourceType: 'suite', suiteId: ids.suite, suiteVersion: '1.4.0', dataset: { resourceId: ids.dataset, resourceVersion: '1.3.0' },
  evaluators: [{ evaluatorId: ids.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }], componentIds: ['aura-tools'],
  components: [component], caseBudget: 100, timeoutMs: 600_000, limits, retentionMode: 'manual_only', provenance, state: 'active',
  createdAt: now,
} as EvaluationSuite;

const evaluator = (overrides: Partial<EvaluationEvaluator> = {}): EvaluationEvaluator => ({
  schemaVersion: 1, resourceType: 'evaluator', evaluatorId: ids.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic',
  metric: 'tool_call_match', componentIds: ['aura-tools'], retentionMode: 'manual_only', provenance, createdAt: now, ...overrides,
} as EvaluationEvaluator);

const job = (jobId: string, status: EvaluationJobStatus, failureCode: string | null = null, resultCount = 46): EvaluationJob => ({
  schemaVersion: 1, resourceType: 'job', jobId, suite: { resourceId: ids.suite, resourceVersion: '1.4.0' }, status,
  captureClassification: 'metadata_only', attemptCount: 1, resultCount, artifactCount: 0, deadlineAt: now, failureCode,
  provenance: {
    dataset: { id: ids.dataset, version: '1.3.0' }, suite: { id: ids.suite, version: '1.4.0' },
    evaluators: [{ evaluatorId: ids.evaluator, evaluatorVersion: '1.2.0', kind: 'deterministic' }], components: [component], model,
    deploymentRevision: 'deploy-42', reproducibility,
  },
  createdAt: now, updatedAt: now,
} as EvaluationJob);

const page = <T,>(items: ReadonlyArray<T>, partial = false) => ({ items, nextCursor: null, snapshotAt: now, partial });

const readyData = (overrides: Partial<EvaluationWorkspaceData> = {}): EvaluationWorkspaceData => ({
  datasets: page([dataset(), dataset({ datasetId: ids.sampleDataset, datasetVersion: '1.0.0', sourceKind: 'synthetic', caseCount: 1 })]),
  cases: null,
  suites: page([suite]),
  evaluators: page([
    evaluator(),
    evaluator({ evaluatorId: ids.judge, evaluatorVersion: '1.0.0', kind: 'local_judge', metric: 'answer_quality' }),
  ]),
  jobs: page([
    job('5c2a8f13-5555-4555-8555-555555555551', 'running'),
    job('5c2a8f13-5555-4555-8555-555555555552', 'succeeded', null, 100),
  ]),
  results: page([]),
  scores: null,
  artifacts: page([]),
  reviews: page([]),
  calibrations: page([]),
  qualifications: page([]),
  history: page([]),
  deletion: null,
  ...overrides,
});

const nothingLoaded: Partial<EvaluationWorkspaceData> = {
  datasets: null, suites: null, evaluators: null, jobs: null, results: null, artifacts: null, reviews: null, calibrations: null, qualifications: null, history: null,
};

/** A stand-in EvaluationWorkspaceStore with real signals; actions resolve without doing anything. */
function workspaceStore(state: EvaluationWorkspaceState, data: EvaluationWorkspaceData = readyData()): EvaluationWorkspaceStore {
  const idle = async (): Promise<undefined> => undefined;
  const done = async (): Promise<boolean> => true;
  return {
    state: signal(state),
    data: signal(data),
    error: signal<string | null>(null),
    unavailableScopes: signal<ReadonlyArray<string>>([]),
    rejectedScopes: signal<ReadonlyArray<string>>([]),
    notice: signal<string | null>(null),
    activeJobId: signal<string | null>(null),
    busyAction: signal<string | null>(null),
    lastUpdatedAt: signal<string | null>(now),
    selectedDataset: signal(null),
    selectedSuite: signal(null),
    selectedEvaluator: signal(null),
    selectedResult: signal(null),
    jobBindings: signal(null),
    jobAdmissionReason: signal<string | null>(null),
    hasData: signal(true),
    load: idle, loadCases: done, inspectDataset: done, inspectSuite: idle, inspectResult: idle,
    createDataset: done, createSuite: done, submitReview: done, submitJob: done,
    qualifyJudge: idle, revokeQualification: idle, refreshResource: idle, retryScope: idle, loadScores: idle, loadMore: idle,
    prepareRerun: async () => null, cancelJob: idle, delete: idle,
    selectSuite: () => undefined, selectEvaluator: () => undefined, setJobAdmissionBindings: () => undefined,
    setEvaluationLiveDisconnected: () => undefined, clear: () => undefined,
  } as unknown as EvaluationWorkspaceStore;
}

/** The signed-in session the evaluation pages follow (revision and live-stream signals only). */
function signedInSession(liveDisconnected = false): ObservatoryStore {
  return {
    authState: signal('authenticated'),
    evaluationRevision: signal(0),
    evaluationChange: signal(null),
    evaluationLiveDisconnected: signal(liveDisconnected),
  } as unknown as ObservatoryStore;
}

const withStore = (store: EvaluationWorkspaceStore, session: ObservatoryStore = signedInSession()) =>
  applicationConfig({ providers: [{ provide: EvaluationWorkspaceStore, useValue: store }, { provide: ObservatoryStore, useValue: session }] });

const datasetsPage = () => ({ template: '<obs-datasets-page />' });
const jobsPage = () => ({ template: '<obs-jobs-page />' });
const judgesPage = () => ({ template: '<obs-judges-page />' });

const darkTokens = [
  'color-scheme:dark', '--canvas:#121012', '--surface:#191619', '--surface-subtle:#211d20', '--surface-raised:#292428', '--surface-sunken:#0e0c0e',
  '--text:#f7f0f3', '--text-muted:#b9abb1', '--border:#3a3237', '--control-border:#7b6f76',
  '--accent:#e4a3b9', '--accent-hover:#f0b6c8', '--accent-subtle:#432735', '--accent-soft:#432735', '--accent-text:#f0b6c8', '--on-accent:#2a111b',
  '--focus:#8fc4f2', '--disabled:#4d4148', '--success:#78d6a2', '--success-surface:#1d3428', '--success-text:#b6ebc9',
  '--warning:#e4be68', '--warning-surface:#3c301c', '--warning-text:#f3d58f',
  '--danger:#f29aa5', '--danger-surface:#3d2026', '--danger-text:#ffc4ca', '--on-danger:#2a111b',
  '--info:#8fc4f2', '--info-surface:#1e3041', '--info-text:#b7ddfb',
].join(';');

const textOf = (root: HTMLElement): string => (root.textContent ?? '').replace(/\s+/g, ' ');
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const findButton = (root: HTMLElement, label: string): HTMLButtonElement => {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === label);
  if (!found) throw new Error(`Expected a "${label}" button.`);
  return found;
};

/** Opens "What happened" on the first job that finished badly and checks the recovery wording. */
const assertJobRecovery = async (canvasElement: HTMLElement, expectedCause: string): Promise<void> => {
  await settle();
  findButton(canvasElement, 'What happened').click();
  await settle();
  const text = textOf(canvasElement);
  if (!text.includes(expectedCause)) throw new Error(`Expected the cause "${expectedCause}".`);
  findButton(canvasElement, 'Run again');
};

const meta: Meta = {
  title: 'Observatory/Quality check setup states',
  parameters: { a11y: { test: 'error' } },
  decorators: [
    moduleMetadata({ imports: [ObsDatasetsPageComponent, ObsJobsPageComponent, ObsJudgesPageComponent] }),
    applicationConfig({ providers: [provideRouter([], withDisabledInitialNavigation())] }),
    componentWrapperDecorator((story) => `<div style="display:block;max-width:1200px;padding:24px;background:var(--canvas)">${story}</div>`),
  ],
};
export default meta;
type Story = StoryObj;

export const Ready: Story = {
  name: 'Test question sets · ready',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('ready'))],
};

export const DarkReady: Story = {
  name: 'Test question sets · ready (dark)',
  render: datasetsPage,
  decorators: [
    withStore(workspaceStore('ready')),
    componentWrapperDecorator((story) => `<div data-theme="dark" style="display:block;padding:24px;${darkTokens};background:var(--canvas);color:var(--text)">${story}</div>`),
  ],
};

export const Loading: Story = {
  name: 'Test question sets · loading',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('loading', readyData(nothingLoaded)))],
};

export const Empty: Story = {
  name: 'Test question sets · empty, with Create sample set',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('empty', readyData({ datasets: page([]), suites: page([]), evaluators: page([]), jobs: page([]) })))],
};

export const Partial: Story = {
  name: 'Test question sets · part of the list missing',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('partial', readyData({ datasets: page([dataset()], true) })))],
};

export const Stale: Story = {
  name: 'Test question sets · may be out of date',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('stale'))],
};

export const ServiceUnavailable: Story = {
  name: 'Test question sets · check service unavailable',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('error', readyData(nothingLoaded)))],
};

/** Deleting now lives on each row (W2ObsQConfirmSet): What / Affects / What happens, then Keep it or Delete set. */
export const DestructiveConfirmation: Story = {
  name: 'Test question sets · delete confirmation open',
  render: datasetsPage,
  decorators: [withStore(workspaceStore('ready'))],
  play: async ({ canvasElement }) => {
    await settle();
    const remove = canvasElement.querySelector<HTMLButtonElement>('button[aria-label^="Delete "]');
    if (!remove) throw new Error('Expected a Delete button on a test question set.');
    remove.click();
    await settle();
    const text = textOf(canvasElement);
    if (!text.includes('Keep it') || !text.includes('Delete set')) throw new Error('Expected the Keep it / Delete set confirmation.');
  },
};

export const Disconnected: Story = {
  name: 'Check jobs · live updates paused',
  render: jobsPage,
  decorators: [withStore(workspaceStore('disconnected'), signedInSession(true))],
  play: async ({ canvasElement }) => {
    await settle();
    if (!textOf(canvasElement).includes('Live updates are paused')) throw new Error('Expected the paused live updates wording.');
  },
};

export const FailedJob: Story = {
  name: 'Check jobs · failed job recovery',
  render: jobsPage,
  decorators: [withStore(workspaceStore('ready', readyData({ jobs: page([job('44444444-4444-4444-8444-444444444444', 'failed', 'runner_failed')]) })))],
  play: async ({ canvasElement }) => assertJobRecovery(canvasElement, 'The check runner stopped with an error.'),
};

export const CancelledJob: Story = {
  name: 'Check jobs · cancelled job recovery',
  render: jobsPage,
  decorators: [withStore(workspaceStore('ready', readyData({ jobs: page([job('55555555-5555-4555-8555-555555555555', 'cancelled')]) })))],
  play: async ({ canvasElement }) => assertJobRecovery(canvasElement, 'Stopped by the owner.'),
};

/** The old "local judge provider unavailable" banner: the job's cause says so, lists warn they may be out of date. */
export const ProviderUnavailable: Story = {
  name: 'Check jobs · AI judge on this computer unavailable',
  render: jobsPage,
  decorators: [withStore(workspaceStore('provider-unavailable', readyData({
    jobs: page([job('66666666-6666-4666-8666-666666666666', 'failed', 'local_judge_unavailable')]),
  })))],
  play: async ({ canvasElement }) => assertJobRecovery(canvasElement, "The AI judge on this computer wasn't available."),
};

export const JudgesReady: Story = {
  name: 'Judges · ready',
  render: judgesPage,
  decorators: [withStore(workspaceStore('ready'))],
};
