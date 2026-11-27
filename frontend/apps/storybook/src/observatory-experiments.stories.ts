import { signal } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { applicationConfig, componentWrapperDecorator, moduleMetadata } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import {
  OBSERVATORY_GATEWAY,
  ObsBaselinesPageComponent,
  ObsExperimentsHubPageComponent,
  ObsRegressionDetailPageComponent,
  ObsRegressionsPageComponent,
  ObservatorySessionRequiredError,
  ObservatoryStore,
  type ObservatoryGatewayPort,
} from '@aura/observatory';
import type {
  EvaluationAttribution,
  EvaluationBaseline,
  EvaluationEvaluator,
  EvaluationExperiment,
  EvaluationExperimentVariant,
  EvaluationHistoryEntry,
  EvaluationRegression,
  EvaluationResult,
  EvaluationSuite,
} from '@aura/observatory-api-client';

/**
 * More › Experiments and baselines (was: one Experiment workspace). Each page provides its own
 * ExperimentWorkspaceStore, so these stories fake the Observatory gateway the store reads from:
 * one answer per operation, a never-settling promise for "loading", a rejection for failures.
 * Fictional fixtures only.
 */

const SUITE_ID = '5a1e0000-0000-4000-8000-00000000a001';
const DATASET_ID = '5a1e0000-0000-4000-8000-00000000d001';
const EVALUATOR_ID = '5a1e0000-0000-4000-8000-00000000e001';
const EXPERIMENT_ID = '2c7e0000-0000-4000-8000-000000006b88';
const CANDIDATE_ID = 'b77d0000-0000-4000-8000-0000000014ce';
const PROMOTED_ID = 'b77d0000-0000-4000-8000-0000000014cf';
const REGRESSION_ID = '5e210000-0000-4000-8000-00000000a9c0';
const RESULT_A = '6c110000-0000-4000-8000-00000000d0a2';
const RESULT_B = '0f3b0000-0000-4000-8000-00000000a771';
const RESULT_C = '8a120000-0000-4000-8000-00000000c001';
const snapshotAt = '2026-11-26T10:00:00Z';

const provenance = { createdByComponent: 'aura-observatory', createdByVersion: '1.0.0', sourceDigest: 'sha256:abc' };
const reproducibility = { seed: 4127, clockMode: 'fixed', timeZone: 'UTC', locale: 'en', fixtureRevision: 'fx-8', promptRevision: 'p-17', policyRevision: 'pol-9' } as const;
const component = { componentId: 'aura-tools', componentVersion: '3.2.0', codeRevision: 'c-1', imageDigest: 'sha256:img', configurationRevision: 'cfg-12' };
const model = (modelId: string) => ({ modelId, modelVersion: '2025-08', modelDigest: `sha256:${modelId}` });
const evaluatorRef = { evaluatorId: EVALUATOR_ID, evaluatorVersion: '1.2.0', kind: 'rule_based' } as const;

const variant = (variantId: string, modelId: string, deploymentRevision: string): EvaluationExperimentVariant => ({
  variantId, components: [component], model: model(modelId), configurationRevision: 'cfg-12', promptRevision: 'p-17', policyRevision: 'pol-9', deploymentRevision,
});

const suite = {
  schemaVersion: 1, resourceType: 'suite', suiteId: SUITE_ID, suiteVersion: '1.4.0', dataset: { resourceId: DATASET_ID, resourceVersion: '1.3.0' },
  evaluators: [evaluatorRef], componentIds: ['aura-tools'], caseBudget: 100, timeoutMs: 60000, limits: { maxCases: 100, maxAttempts: 1, timeoutMs: 60000 },
  retentionMode: 'manual_only', provenance, state: 'active', createdAt: '2026-11-20T08:00:00Z',
} as unknown as EvaluationSuite;

const evaluator = {
  schemaVersion: 1, resourceType: 'evaluator', evaluatorId: EVALUATOR_ID, evaluatorVersion: '1.2.0', kind: 'rule_based', metric: 'tool_call_match',
  componentIds: ['aura-tools'], retentionMode: 'manual_only', provenance, createdAt: '2026-11-20T08:00:00Z',
} as unknown as EvaluationEvaluator;

const result = (resultId: string, modelId: string, deploymentRevision: string, createdAt = '2026-11-26T06:00:00Z'): EvaluationResult => ({
  schemaVersion: 1, resourceType: 'result', resultId, jobId: '10b00000-0000-4000-8000-000000000001', attemptId: '10a00000-0000-4000-8000-000000000001',
  status: 'completed', captureClassification: 'metadata_only', scoreCount: 100, artifactCount: 0, partialEvidence: false, reproducible: true,
  provenance: { suite: { resourceId: SUITE_ID, resourceVersion: '1.4.0' }, components: [component], model: model(modelId), deploymentRevision, reproducibility },
  createdAt, completedAt: createdAt,
} as unknown as EvaluationResult);

const experiment = {
  schemaVersion: 1, resourceType: 'experiment', experimentId: EXPERIMENT_ID, experimentVersion: '1.0.0', state: 'active',
  suite: { resourceId: SUITE_ID, resourceVersion: '1.4.0' },
  variants: [variant('current-gpt5', 'gpt-5', '41'), variant('try-qwen3', 'qwen3:8b', '42')],
  cohorts: [{ cohortId: 'tools-core', caseIds: ['c1', 'c2'] }, { cohortId: 'tools-calendar', caseIds: ['c3'] }],
  captureAuthorization: { captureClassification: 'metadata_only', authorizationPurpose: 'synthetic_benchmark', authorizationContext: 'controlled_evaluation', retentionMode: 'manual_only' },
  limits: { maxCases: 100, maxAttempts: 1, timeoutMs: 60000 }, captureClassification: 'metadata_only', retentionMode: 'manual_only', provenance,
  createdAt: '2026-11-26T09:31:00Z',
} as unknown as EvaluationExperiment;

const baseline = (state: 'candidate' | 'promoted'): EvaluationBaseline => ({
  schemaVersion: 1, resourceType: 'baseline', baselineId: state === 'candidate' ? CANDIDATE_ID : PROMOTED_ID,
  baselineVersion: state === 'candidate' ? '1.1.0' : '1.0.0', state,
  experiment: { resourceId: EXPERIMENT_ID, resourceVersion: '1.0.0' }, suite: { resourceId: SUITE_ID, resourceVersion: '1.4.0' },
  variantId: 'current-gpt5', cohortIds: ['tools-core', 'tools-calendar'], sourceResultIds: [RESULT_C],
  sourceResultFrom: '2026-11-26T06:00:00Z', sourceResultTo: '2026-11-26T08:15:00Z',
  thresholds: [{
    metric: 'tool_call_match', metricClass: 'quality', evaluator: evaluatorRef, unit: 'score', aggregation: 'mean', direction: 'higher_is_better',
    comparisonMode: 'relative', thresholdValue: 0.85, minimumSampleSize: 1, missingEvidencePolicy: 'inconclusive',
  }],
  captureClassification: 'metadata_only', reproducibility, immutable: true, promotionMode: 'manual_owner_action',
  manualPromotionRecordId: state === 'promoted' ? '9a000000-0000-4000-8000-000000000001' : null,
  promotedAt: state === 'promoted' ? '2026-11-25T18:02:00Z' : null,
  retentionMode: 'manual_only', provenance, createdAt: '2026-11-25T17:00:00Z',
} as unknown as EvaluationBaseline);

const comparison = (metric: string, baselineValue: number, candidateValue: number, outcome: 'regressed' | 'unchanged') => ({
  metric, metricClass: 'quality', evaluator: evaluatorRef, unit: 'score', aggregation: 'mean', direction: 'higher_is_better', comparisonMode: 'relative',
  baselineValue, candidateValue, difference: candidateValue - baselineValue, relativeChange: null, thresholdValue: 0.85, minimumSampleSize: 1,
  baselineSampleSize: 100, candidateSampleSize: 100, missingEvidencePolicy: 'inconclusive', outcome,
});

const attribution = (availability: string, withCandidates = true) => ({
  attributionId: 'a7000000-0000-4000-8000-000000000001', attributionVersion: '1.0.0',
  regression: { resourceId: REGRESSION_ID, resourceVersion: '1.0.0' }, availability,
  candidates: withCandidates
    ? [{
      rank: 1, bindingKind: 'model', componentId: null, beforeRevision: 'gpt-5', afterRevision: 'qwen3:8b',
      affectedCohortIds: ['tools-core'], unaffectedCohortIds: ['tools-calendar'], evidence: [{ kind: 'result', id: RESULT_A, version: '1.0.0' }],
    }]
    : [],
  capturePolicy: 'metadata_only', createdAt: '2026-11-26T09:40:00Z',
}) as unknown as EvaluationAttribution;

const regression = (overrides: Record<string, unknown> = {}): EvaluationRegression => ({
  schemaVersion: 1, resourceType: 'regression_decision', regressionId: REGRESSION_ID, regressionVersion: '1.0.0',
  experiment: { resourceId: EXPERIMENT_ID, resourceVersion: '1.0.0' }, baseline: { resourceId: PROMOTED_ID, resourceVersion: '1.0.0' },
  variant: variant('try-qwen3', 'qwen3:8b', '42'), cohortIds: ['tools-core', 'tools-calendar'],
  baselineResultIds: [RESULT_C], candidateResultIds: [RESULT_A, RESULT_B],
  comparisons: [comparison('tool_call_match', 0.88, 0.81, 'regressed'), comparison('answer_latency_ok', 0.97, 0.98, 'unchanged')],
  decision: 'regressed', evidenceState: 'complete', evidence: [], attribution: attribution('available'),
  capturePolicy: 'metadata_only', createdAt: '2026-11-26T09:40:00Z',
  ...overrides,
} as unknown as EvaluationRegression);

const historyEntry: EvaluationHistoryEntry = {
  historyId: 'f1000000-0000-4000-8000-000000000001', resourceType: 'regression', resourceId: REGRESSION_ID, resourceVersion: '1.0.0',
  change: 'comparison_completed', state: 'regressed', occurredAt: '2026-11-26T09:40:00Z',
} as EvaluationHistoryEntry;

const page = <T,>(items: ReadonlyArray<T>, partial = false) => ({ items, nextCursor: null, snapshotAt, partial });

type Answer = () => unknown;
type Answers = Record<string, Answer>;

/** The list answers the store and the hub read, filled (or empty with `empty`). */
function listAnswers(options: { readonly empty?: boolean; readonly regressions?: ReadonlyArray<EvaluationRegression> } = {}): Answers {
  const rows = <T,>(items: ReadonlyArray<T>) => (options.empty ? page<T>([]) : page(items));
  const regressions = options.regressions ?? [regression()];
  return {
    listExperiments: () => rows([experiment]),
    listBaselines: () => rows([baseline('candidate'), baseline('promoted')]),
    listRegressions: () => rows(regressions),
    listEvaluationHistory: () => rows([historyEntry]),
    listEvaluationSuites: () => rows([suite]),
    listEvaluationEvaluators: () => rows([evaluator]),
    listEvaluationResults: () => rows([
      result(RESULT_A, 'qwen3:8b', '42'),
      result(RESULT_B, 'qwen3:8b', '42', '2026-11-26T08:15:00Z'),
      result(RESULT_C, 'gpt-5', '41', '2026-11-25T06:00:00Z'),
    ]),
    listEvaluationCases: () => rows([{ caseId: 'c1', caseVersion: '1.0.0' }, { caseId: 'c2', caseVersion: '1.0.0' }]),
    listDeployments: () => ({ items: [] }),
    listEvaluationDatasets: () => page([]),
    listEvaluationJobs: () => page([]),
    listEvaluationReviews: () => page([]),
    listEvaluationQualifications: () => page([]),
    getRegressionAttribution: () => regressions[0]?.attribution ?? attribution('insufficient_evidence', false),
  };
}

const down = (): never => { throw new Error('Experiment source unavailable.'); };

/**
 * A gateway with fixed answers. `session` decides the session check: 'ok', 'loading' (never
 * settles, so the page stays on its first-load skeleton) or an error to reject with.
 */
function experimentGateway(answers: Answers = listAnswers(), session: 'ok' | 'loading' | Error = 'ok'): ObservatoryGatewayPort {
  const never = new Promise<never>(() => undefined);
  const noop = (): void => undefined;
  return {
    ensureSession: async () => {
      if (session === 'loading') return never;
      if (session instanceof Error) throw session;
      return undefined;
    },
    execute: async (operation: string) => {
      if (session === 'loading') return never;
      const answer = answers[operation];
      if (!answer) throw new Error(`Storybook has no answer for ${operation}.`);
      return answer();
    },
    logout: async () => 'confirmed',
    connectLive: noop, reconnectLive: noop, disconnectLive: noop,
    connectEvaluationLive: noop, reconnectEvaluationLive: noop, disconnectEvaluationLive: noop,
    connectOperationsLive: noop, reconnectOperationsLive: noop, disconnectOperationsLive: noop,
  } as unknown as ObservatoryGatewayPort;
}

/** The app-wide session signals the Experiments pages follow (live revision, stream state, sign-in boundary). */
function session(liveDisconnected = false): ObservatoryStore {
  return {
    evaluationRevision: signal(0),
    evaluationLiveDisconnected: signal(liveDisconnected),
    sessionRequired: signal(false),
    authGenerationRevision: signal(0),
    requireSession: () => undefined,
  } as unknown as ObservatoryStore;
}

const withGateway = (gateway: ObservatoryGatewayPort, owner: ObservatoryStore = session()) =>
  applicationConfig({ providers: [{ provide: OBSERVATORY_GATEWAY, useValue: gateway }, { provide: ObservatoryStore, useValue: owner }] });

const hubPage = () => ({ template: '<obs-experiments-hub-page />' });
const baselinesPage = () => ({ template: '<obs-baselines-page />' });
const regressionsPage = () => ({ template: '<obs-regressions-page />' });
const regressionPage = () => ({ template: `<obs-regression-detail-page regressionId="${REGRESSION_ID}" />` });

const darkTokens = [
  'color-scheme:dark', '--canvas:#121012', '--surface:#191619', '--surface-subtle:#211d20', '--surface-raised:#292428', '--surface-sunken:#0e0c0e',
  '--text:#f7f0f3', '--text-muted:#b9abb1', '--border:#3a3237', '--control-border:#7b6f76',
  '--accent:#e4a3b9', '--accent-hover:#f0b6c8', '--accent-subtle:#432735', '--accent-soft:#432735', '--accent-text:#f0b6c8', '--on-accent:#2a111b',
  '--focus:#8fc4f2', '--disabled:#4d4148', '--success:#78d6a2', '--success-surface:#1d3428', '--success-text:#b6ebc9',
  '--warning:#e4be68', '--warning-surface:#3c301c', '--warning-text:#f3d58f',
  '--danger:#f29aa5', '--danger-surface:#3d2026', '--danger-text:#ffc4ca', '--on-danger:#2a111b',
  '--info:#8fc4f2', '--info-surface:#1e3041', '--info-text:#b7ddfb',
].join(';');

const textOf = (root: Element | null): string => (root?.textContent ?? '').replace(/\s+/g, ' ');
const settle = async (times = 3): Promise<void> => {
  for (let index = 0; index < times; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const findButton = (root: Element, label: string): HTMLButtonElement => {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((item) => textOf(item).trim().startsWith(label));
  if (!found) throw new Error(`Expected a "${label}" button.`);
  return found;
};
const expectText = (root: Element | null, expected: string): void => {
  if (!textOf(root).includes(expected)) throw new Error(`Expected "${expected}".`);
};

/** Opens Make baseline… on the candidate row, and optionally types the confirmation and submits it. */
const openPromotion = async (canvasElement: HTMLElement, submit: boolean): Promise<HTMLDialogElement> => {
  await settle();
  findButton(canvasElement, 'Make baseline…').click();
  await settle(1);
  const dialog = canvasElement.querySelector<HTMLDialogElement>('dialog');
  if (!dialog) throw new Error('Expected the Make baseline dialog.');
  if (submit) {
    const input = dialog.querySelector<HTMLInputElement>('#promote-confirm');
    if (!input) throw new Error('Expected the "make baseline" confirmation field.');
    input.value = 'make baseline';
    input.dispatchEvent(new Event('input'));
    await settle(1);
    findButton(dialog, 'Make baseline').click();
    await settle();
  }
  return dialog;
};

const meta: Meta = {
  title: 'Observatory/Experiments and baselines',
  parameters: { a11y: { test: 'error' } },
  decorators: [
    moduleMetadata({ imports: [ObsExperimentsHubPageComponent, ObsBaselinesPageComponent, ObsRegressionsPageComponent, ObsRegressionDetailPageComponent] }),
    applicationConfig({ providers: [provideRouter([], withDisabledInitialNavigation())] }),
    componentWrapperDecorator((story) => `<div style="display:block;max-width:1280px;padding:24px;background:var(--canvas)">${story}</div>`),
  ],
};
export default meta;
type Story = StoryObj;

export const Ready: Story = {
  name: 'Overview · ready',
  render: hubPage,
  decorators: [withGateway(experimentGateway())],
};

export const Dark: Story = {
  name: 'Overview · ready (dark)',
  render: hubPage,
  decorators: [
    withGateway(experimentGateway()),
    componentWrapperDecorator((story) => `<div data-theme="dark" style="display:block;padding:24px;${darkTokens};background:var(--canvas);color:var(--text)">${story}</div>`),
  ],
};

export const Loading: Story = {
  name: 'Overview · first load',
  render: hubPage,
  decorators: [withGateway(experimentGateway(listAnswers(), 'loading'))],
};

export const Empty: Story = {
  name: 'Overview · nothing set up yet',
  render: hubPage,
  decorators: [withGateway(experimentGateway(listAnswers({ empty: true })))],
};

export const Partial: Story = {
  name: 'Overview · some sources unavailable',
  render: hubPage,
  decorators: [withGateway(experimentGateway({ ...listAnswers(), listRegressions: down, listEvaluationHistory: down }))],
  play: async ({ canvasElement }) => {
    await settle();
    expectText(canvasElement, 'Some sources are unavailable');
  },
};

export const Disconnected: Story = {
  name: 'Overview · live updates paused',
  render: hubPage,
  decorators: [withGateway(experimentGateway(), session(true))],
  play: async ({ canvasElement }) => {
    await settle();
    expectText(canvasElement, 'Live updates paused');
  },
};

export const Unavailable: Story = {
  name: 'Overview · Observatory unavailable, with Try again',
  render: hubPage,
  decorators: [withGateway(experimentGateway(listAnswers(), new Error('The Observatory service is unavailable.')))],
  play: async ({ canvasElement }) => {
    await settle();
    expectText(canvasElement, "Couldn't load experiments and baselines");
  },
};

/** The session ended: the page shows its load error and hands sign-in to the app shell. */
export const Unauthorized: Story = {
  name: 'Overview · owner session ended',
  render: hubPage,
  decorators: [withGateway(experimentGateway(listAnswers(), new ObservatorySessionRequiredError()))],
};

export const Baselines: Story = {
  name: 'Baselines · candidates and baselines in use',
  render: baselinesPage,
  decorators: [withGateway(experimentGateway())],
};

export const PromotionConfirmation: Story = {
  name: 'Baselines · Make baseline confirmation open',
  render: baselinesPage,
  decorators: [withGateway(experimentGateway())],
  play: async ({ canvasElement }) => {
    const dialog = await openPromotion(canvasElement, false);
    expectText(dialog, 'the baseline?');
  },
};

/** Was "Rejected request recovery": a failed action now stays in its dialog with a safe retry. */
export const PromotionOutcomeUnknown: Story = {
  name: 'Baselines · promotion outcome unknown, Retry safely',
  render: baselinesPage,
  decorators: [withGateway(experimentGateway({ ...listAnswers(), promoteBaseline: () => { throw new Error('connection dropped'); } }))],
  play: async ({ canvasElement }) => {
    const dialog = await openPromotion(canvasElement, true);
    expectText(dialog, 'Retry safely');
  },
};

export const Regressions: Story = {
  name: 'Regressions · list with the newest open',
  render: regressionsPage,
  decorators: [withGateway(experimentGateway())],
};

export const LateEvidence: Story = {
  name: 'Regressions · late results stay explicit',
  render: regressionsPage,
  decorators: [withGateway(experimentGateway(listAnswers({
    regressions: [regression({ evidenceState: 'late', decision: 'inconclusive', comparisons: [] })],
  })))],
};

export const RegressionDetail: Story = {
  name: 'Regression · measures and likely cause',
  render: regressionPage,
  decorators: [withGateway(experimentGateway())],
};

export const InsufficientEvidence: Story = {
  name: 'Regression · not enough evidence to name a cause',
  render: regressionPage,
  decorators: [withGateway(experimentGateway(listAnswers({
    regressions: [regression({
      decision: 'inconclusive', evidenceState: 'insufficient', comparisons: [], attribution: attribution('insufficient_evidence', false),
    })],
  })))],
  play: async ({ canvasElement }) => {
    await settle(5);
    expectText(canvasElement, 'Not enough evidence to name a cause');
  },
};

export const Incompatible: Story = {
  name: "Regression · results can't be compared",
  render: regressionPage,
  decorators: [withGateway(experimentGateway(listAnswers({
    regressions: [regression({
      decision: 'incompatible', evidenceState: 'incompatible', comparisons: [], attribution: attribution('incompatible', false),
    })],
  })))],
};
