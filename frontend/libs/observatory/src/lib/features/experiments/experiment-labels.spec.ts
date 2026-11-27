import { describe, expect, it } from 'vitest';
import type { EvaluationExperimentVariant } from '@aura/observatory-api-client';
import {
  attributionLabel,
  baselineStateLabel,
  cohortImpactLabel,
  decisionLabel,
  evidenceLabel,
  experimentTitle,
  failedSourcesLabel,
  formatChange,
  formatMeasure,
  historyChangeLabel,
  historyStateLabel,
  measureOutcomeLabel,
  metricLabel,
  shortId,
} from './experiment-labels';
import { PROMOTION_CONFIRMATION, PROMOTION_TYPED_PHRASE, promotionPhraseMatches } from './experiment-contract-guards';

const variant = (variantId: string, modelId: string): EvaluationExperimentVariant => ({
  variantId,
  components: [],
  model: { modelId, modelVersion: '1', modelDigest: 'sha256:0' },
  configurationRevision: 'cfg-1',
  promptRevision: 'p-1',
  policyRevision: 'pol-1',
  deploymentRevision: 'd-1',
});

describe('experiment labels', () => {
  it('shortens long ids and keeps short ones', () => {
    expect(shortId('2c7e0000-0000-4000-8000-000000006b88')).toBe('2c7e…6b88');
    expect(shortId('r-12')).toBe('r-12');
    expect(shortId(null)).toBe('—');
  });

  it('uses plain measure names and words for unknown keys', () => {
    expect(metricLabel('tool_call_match')).toBe('Right tool used');
    expect(metricLabel('answer_latency_ok')).toBe('Answered fast enough');
    expect(metricLabel('recall_at_5')).toBe('Recall at 5');
  });

  it('words decisions, outcomes, evidence and baseline states', () => {
    expect(decisionLabel('regressed')).toBe('Got worse');
    expect(decisionLabel('unchanged')).toBe('No change');
    expect(decisionLabel('inconclusive')).toBe('Not sure');
    expect(measureOutcomeLabel('regressed')).toBe('Worse');
    expect(measureOutcomeLabel('unchanged')).toBe('Same');
    expect(evidenceLabel('complete')).toBe('All results present');
    expect(evidenceLabel('late')).toBe('Late results (closed)');
    expect(baselineStateLabel('promoted')).toBe('In use');
    expect(baselineStateLabel('candidate')).toBe('Candidate');
  });

  it('builds experiment titles from models, or version names when models repeat', () => {
    expect(experimentTitle({ variants: [variant('try-qwen3', 'qwen3:8b'), variant('current', 'gpt-5')] })).toBe('qwen3:8b vs gpt-5');
    expect(experimentTitle({ variants: [variant('prompt-v5', 'gpt-5'), variant('prompt-v4', 'gpt-5')] })).toBe('prompt-v5 vs prompt-v4');
    expect(experimentTitle({ variants: ['a', 'b', 'c', 'd', 'e'].map((id) => variant(id, id)) })).toBe('a vs b and 3 more');
  });

  it('words likely causes and their reach', () => {
    expect(attributionLabel({ bindingKind: 'model', componentId: null, beforeRevision: 'gpt-5', afterRevision: 'qwen3:8b' })).toBe('The model changed: gpt-5 → qwen3:8b');
    expect(cohortImpactLabel(['tools-core'], ['tools-calendar'])).toBe('Affects tools-core · not tools-calendar');
    expect(cohortImpactLabel(['tools-core', 'tools-calendar'], [])).toBe('Affects tools-core and tools-calendar');
  });

  it('words history rows', () => {
    expect(historyChangeLabel({ resourceType: 'baseline', resourceVersion: '1.0.0', change: 'promoted' })).toBe('Baseline 1.0.0 made the baseline');
    expect(historyChangeLabel({ resourceType: 'regression', resourceVersion: null, change: 'comparison_completed' })).toBe('Comparison recorded');
    expect(historyStateLabel('promoted')).toBe('In use');
    expect(historyStateLabel('some_state')).toBe('Some state');
  });

  it('formats measures and signed changes with a real minus', () => {
    expect(formatMeasure(0.881)).toBe('0.88');
    expect(formatMeasure(12)).toBe('12');
    expect(formatChange(-0.07)).toBe('−0.07');
    expect(formatChange(0.01)).toBe('+0.01');
    expect(formatChange(null)).toBe('Not available');
  });

  it('names failed sources for the single partial banner', () => {
    expect(failedSourcesLabel(['history', 'regressions'])).toBe('history, regressions');
  });

  it('accepts the plain typed phrase and keeps the exact API confirmation', () => {
    expect(PROMOTION_TYPED_PHRASE).toBe('make baseline');
    expect(promotionPhraseMatches(' Make Baseline ')).toBe(true);
    expect(promotionPhraseMatches('make')).toBe(false);
    expect(promotionPhraseMatches(PROMOTION_CONFIRMATION)).toBe(false);
  });
});
