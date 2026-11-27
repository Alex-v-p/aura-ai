import { describe, expect, it } from 'vitest';
import { aJob, aJudge, aSuite, LIMITS, QIDS } from './quality-fixtures';
import { EMPTY_RUNNER, judgeLabel, newestJobForSuite, orderJudges, runnerBindings, runnerErrors, runnerFromJob, runnerValid } from './run-checks-form';

describe('Run checks now: runner details (OBS-Q-06)', () => {
  const filled = runnerFromJob(aJob());

  it('prefills the 8 fields from the last job of the suite', () => {
    expect(filled).toEqual({
      modelId: 'qwen3:8b', modelVersion: '1.0.0', modelDigest: 'c'.repeat(64), deploymentRevision: 'deploy-42',
      seed: '4127', fixtureRevision: 'fx-8', promptRevision: 'p-17', policyRevision: 'pol-9',
    });
    expect(runnerValid(filled)).toBe(true);
  });

  it('validates like the old form: required, semver, 64-hex digest, whole seed', () => {
    expect(Object.keys(runnerErrors(EMPTY_RUNNER))).toHaveLength(7);
    const errors = runnerErrors({ ...filled, modelVersion: '1.0', modelDigest: 'xyz', seed: '1.5' });
    expect(errors).toEqual({
      modelVersion: 'Use three numbers, like 1.4.0.',
      modelDigest: 'Use the 64-character fingerprint (0–9 and a–f).',
      seed: 'Use a whole number.',
    });
  });

  it('binds only valid details with the suite limits', () => {
    expect(runnerBindings(filled, undefined)).toBeNull();
    expect(runnerBindings({ ...filled, seed: 'x' }, LIMITS)).toBeNull();
    expect(runnerBindings(filled, LIMITS)).toMatchObject({
      model: { modelId: 'qwen3:8b' }, deploymentRevision: 'deploy-42',
      reproducibility: { seed: 4127, clockMode: 'fixed', timeZone: 'UTC', locale: 'en-US', fixtureRevision: 'fx-8' }, limits: LIMITS,
    });
  });

  it('finds the newest job of a suite and orders the suite judges first', () => {
    const newer = aJob({ jobId: '5c2a8f13-5555-4555-8555-000000000002', updatedAt: '2026-11-27T06:00:00.000Z' });
    const other = aJob({ jobId: '5c2a8f13-5555-4555-8555-000000000003', suite: { resourceId: 'f0000000-0000-4000-8000-000000000000', resourceVersion: '1.0.0' }, updatedAt: '2026-11-28T06:00:00.000Z' });
    expect(newestJobForSuite(QIDS.suite, [aJob(), newer, other])?.jobId).toBe(newer.jobId);
    expect(newestJobForSuite(QIDS.suite, [])).toBeNull();
    const outsider = aJudge({ evaluatorId: QIDS.otherJudge, kind: 'local_judge', metric: 'answer_quality' });
    expect(orderJudges(aSuite(), [outsider, aJudge()]).map((judge) => judge.evaluatorId)).toEqual([QIDS.judge, QIDS.otherJudge]);
    expect(judgeLabel(outsider)).toBe('AI judge · Answer quality · 1.2.0');
  });
});
