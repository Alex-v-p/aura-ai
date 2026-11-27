import { signal } from '@angular/core';
import type {
  CreateEvaluationSuiteRequest,
  EvaluationDataset,
  EvaluationEvaluator,
  EvaluationEvaluatorReference,
  EvaluationSuite,
} from '@aura/observatory-api-client';
import { datasetLabel, judgeKindLabel, judgeLabel, limitsSummary, passMarkLabel, shortDigest, shortId } from './eval-setup-wording';

export const SUITES_ROUTE = '/more/experiments/suites';
export const NEW_SUITE_ROUTE = '/more/experiments/suites/new';
/** Quality's Run checks dialog (A7) opens from this query and reads the store selections. */
export const RUN_CHECKS_LINK = { path: '/quality', query: { runChecks: 1 } } as const;

/**
 * The last suite request this session created. The list item the API returns has no pass mark,
 * so the "Suite created" card reads it from here (memory only, like the store).
 */
export const lastCreatedSuite = signal<CreateEvaluationSuiteRequest | null>(null);

export function judgeNameFor(ref: EvaluationEvaluatorReference, evaluators: ReadonlyArray<EvaluationEvaluator>): string {
  const evaluator = evaluators.find((item) => item.evaluatorId === ref.evaluatorId && item.evaluatorVersion === ref.evaluatorVersion)
    ?? evaluators.find((item) => item.evaluatorId === ref.evaluatorId);
  return evaluator ? judgeLabel(evaluator) : judgeKindLabel(ref.kind);
}

/** "Tool questions 1.3.0 · marked by Right tool used judge · up to 100 questions". */
export function suiteMetaLine(suite: EvaluationSuite, datasets: ReadonlyArray<EvaluationDataset>, evaluators: ReadonlyArray<EvaluationEvaluator>): string {
  const dataset = datasets.find((item) => item.datasetId === suite.dataset.resourceId && item.datasetVersion === suite.dataset.resourceVersion);
  const set = `${dataset ? datasetLabel(dataset) : 'Question set'} ${suite.dataset.resourceVersion}`;
  const judges = [...new Set(suite.evaluators.map((ref) => judgeNameFor(ref, evaluators)))].join(', ') || 'no judge';
  return `${set} · marked by ${judges} · up to ${suite.caseBudget} ${suite.caseBudget === 1 ? 'question' : 'questions'}`;
}

export interface CreatedSuiteFact { readonly label: string; readonly value: string }

/** Facts for the "Suite created" card (W2ObsQExpSuites). */
export function createdSuiteFacts(
  suite: EvaluationSuite,
  request: CreateEvaluationSuiteRequest | null,
  datasets: ReadonlyArray<EvaluationDataset>,
  evaluators: ReadonlyArray<EvaluationEvaluator>,
): { readonly facts: ReadonlyArray<CreatedSuiteFact>; readonly exact: string } {
  const dataset = datasets.find((item) => item.datasetId === suite.dataset.resourceId && item.datasetVersion === suite.dataset.resourceVersion);
  const judges = suite.evaluators.map((ref) => `${judgeNameFor(ref, evaluators)} ${ref.evaluatorVersion}`).join(', ');
  const matches = request && request.suiteId === suite.suiteId && request.suiteVersion === suite.suiteVersion ? request : null;
  const thresholds = matches?.manualThresholds ? Object.values(matches.manualThresholds) : [];
  const facts: CreatedSuiteFact[] = [
    { label: 'Questions', value: `${dataset ? datasetLabel(dataset) : 'Question set'} ${suite.dataset.resourceVersion} · up to ${suite.caseBudget}` },
    { label: 'Marked by', value: judges || 'No judge' },
  ];
  if (thresholds.length) facts.push({ label: 'Pass mark', value: `${passMarkLabel(thresholds[0])} or more of answers pass (averaged)` });
  facts.push({ label: 'Limits', value: suite.limits ? limitsSummary(suite.limits) : 'No limits recorded' });
  const component = suite.components?.[0];
  const exact = [
    `suite ${shortDigest(suite.suiteId.replace(/-/g, ''))}`,
    component ? `component ${component.componentId} ${component.componentVersion}` : '',
    component ? `code ${component.codeRevision}` : '',
    component ? `image ${shortDigest(component.imageDigest)}` : '',
    component ? `config ${component.configurationRevision}` : '',
    `created by ${suite.provenance.createdByComponent} ${suite.provenance.createdByVersion}`,
    `source ${shortDigest(suite.provenance.sourceDigest)}`,
  ].filter(Boolean).join(' · ');
  return { facts, exact };
}

export function suiteTechnicalLine(suite: EvaluationSuite): string {
  return `${suite.suiteId} ${suite.suiteVersion} · state ${suite.state} · dataset ${shortId(suite.dataset.resourceId)} ${suite.dataset.resourceVersion}`;
}
