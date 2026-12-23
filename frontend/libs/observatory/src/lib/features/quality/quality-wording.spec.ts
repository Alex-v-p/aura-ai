import { describe, expect, it } from 'vitest';
import {
  admissionReasonPlain,
  admissionSummary,
  causeSentence,
  changeWords,
  formatMetricValue,
  formatScoreValue,
  historyChangeLabel,
  humanizeKey,
  metricLabel,
  pointsChange,
  resourceTypeLabel,
  scopeList,
  scoreDispositionLabel,
  scoreOutcomeLabel,
  suiteLabel,
  trendLabel,
} from './quality-wording';
import { aSuite, QIDS } from './quality-fixtures';

/** The exact strings EvaluationWorkspaceStore.jobAdmissionReason returns, in its order. */
const STORE_REASONS = [
  'Select and inspect an authoritative dataset version first.',
  'Select an authoritative suite version first.',
  'Select an authoritative evaluator version first.',
  'The selected suite is bound to a different dataset version.',
  'The selected evaluator is not an immutable member of the selected suite.',
  'The selected dataset has no loaded case membership.',
  'The selected suite has no authoritative component binding.',
  'The selected suite has no authoritative execution limits.',
  'Authoritative model, deployment, and reproducibility metadata is unavailable.',
];

describe('admission reasons in plain words (OBS-Q-06)', () => {
  it('maps all 9 store reasons to plain, jargon-free messages tied to a field', () => {
    const mapped = STORE_REASONS.map((reason) => admissionReasonPlain(reason, 'Using tools'));
    expect(mapped.map((item) => item?.field)).toEqual(['questions', 'suite', 'judge', 'suite', 'judge', 'questions', 'suite', 'suite', 'runner']);
    for (const item of mapped) {
      expect(item?.message).toBeTruthy();
      expect(item?.message).not.toMatch(/authoritative|immutable|evaluator|dataset|metadata|binding/i);
    }
    expect(mapped[4]?.message).toBe('This judge isn\'t part of “Using tools”. Pick one of its judges.');
    expect(mapped[5]?.message).toBe('The test question set has no questions loaded. Open it in More to check.');
  });

  it('keeps an unknown reason as is and summarises for the Start button', () => {
    expect(admissionReasonPlain(null)).toBeNull();
    expect(admissionReasonPlain('Something new')).toEqual({ field: 'form', message: 'Something new' });
    expect(admissionSummary(admissionReasonPlain(STORE_REASONS[1]))).toBe("Can't start yet: pick a check suite first.");
    expect(admissionSummary(null)).toBeNull();
  });
});

describe('quality wording', () => {
  it('names measures plainly and humanizes unknown keys', () => {
    expect(metricLabel('tool_call_match')).toBe('Right tool used');
    expect(metricLabel('human_label')).toBe('Your review');
    expect(metricLabel('reply_latency_p95')).toBe('Reply latency p95');
    expect(metricLabel(null)).toBe('A measure');
    expect(humanizeKey('toolCall.match')).toBe('Tool call match');
  });

  it('formats changes, values and outcomes', () => {
    expect(pointsChange(0.81, 0.88)).toBe('−7 pts');
    expect(pointsChange(0.92, 0.9)).toBe('+2 pts');
    expect(pointsChange(0.9, 0.9)).toBe('no change');
    expect(pointsChange(null, 0.9)).toBe('—');
    expect(changeWords(0.92, 0.94)).toBe('Slightly worse');
    expect(changeWords(0.99, 0.9)).toBe('Much better');
    expect(changeWords(0.9, 0.9)).toBe('About the same');
    expect(formatMetricValue(0.81)).toBe('81%');
    expect(formatMetricValue(1240, 'milliseconds')).toBe('1,240 ms');
    expect(formatMetricValue(3.5)).toBe('3.50');
    expect(formatMetricValue(null)).toBe('No result');
    expect(formatScoreValue(0.72)).toBe('0.72');
    expect(scoreOutcomeLabel('inconclusive')).toBe('Not sure');
    expect(scoreOutcomeLabel(null)).toBe('Not sure');
    expect(scoreDispositionLabel('advisory_only')).toBe('Advice only');
    expect(trendLabel('unknown')).toBe('Not enough runs yet');
  });

  it('names check sets from their parts, with a short-id fallback', () => {
    expect(suiteLabel(QIDS.suite, [aSuite()])).toBe('Using tools');
    expect(suiteLabel(QIDS.suite, [aSuite({ componentIds: ['a', 'b', 'c'] })])).toBe('A and 2 more');
    expect(suiteLabel(QIDS.suite, [])).toBe('Check set 6a0c3e1d');
  });

  it('lists scope parts in plain words', () => {
    expect(scopeList(['history'])).toBe('history');
    expect(scopeList(['results', 'history'])).toBe('check results and history');
    expect(scopeList(['results', 'scores', 'history', 'reviews', 'calibrations'])).toBe('check results, scores, history and 2 more');
  });

  it('explains causes and setup changes', () => {
    expect(causeSentence('model')).toBe('The AI model used for these questions changed.');
    expect(causeSentence('component', 'aura.tools')).toBe('A part of Aura changed (Aura tools).');
    expect(resourceTypeLabel('dataset')).toBe('Test question set');
    expect(historyChangeLabel('revoked')).toBe('Revoked');
  });
});
