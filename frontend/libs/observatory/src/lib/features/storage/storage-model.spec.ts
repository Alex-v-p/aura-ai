import type { EvaluationDeletionAction, RetentionAction } from '@aura/observatory-api-client';
import { describe, expect, it } from 'vitest';
import {
  PURGE_ALL_REQUEST,
  QUALITY_PURGE_WORD,
  confirmMatches,
  cutoffProblem,
  deleteBeforeRequest,
  qualityConfirm,
  qualityDeletionView,
  retentionConfirm,
  retentionFailureCode,
  retentionFailureCopy,
  retentionStartFailure,
  retentionView,
} from './storage-model';

const action = (overrides: Partial<RetentionAction> = {}): RetentionAction => ({
  actionId: 'action-1', action: 'delete_before', cutoff: '2026-09-30T22:00:00Z', status: 'succeeded', createdAt: '2026-11-26T10:00:00Z',
  startedAt: null, finishedAt: null, deletedObservationCount: 12480, deletedReceiptCount: 3, deletedRunCount: 40, failureCode: null, ...overrides,
});

describe('storage cleanup failures', () => {
  it('maps every failure code the old retention page knew to plain copy', () => {
    expect(retentionFailureCode('storage_failure')).toBe('storage_failure');
    expect(retentionFailureCode('conflict')).toBe('conflict');
    expect(retentionFailureCode('Request failed (409)')).toBe('conflict');
    expect(retentionFailureCode('cancelled')).toBe('cancelled');
    expect(retentionFailureCode('boom')).toBe('other');
    expect(retentionFailureCopy('storage_failure')).toEqual({ title: 'Nothing was deleted', message: "Storage isn't available right now. Try again when the Observatory has recovered.", reference: 'Reference code: storage_failure' });
    expect(retentionFailureCopy('conflict').title).toBe('Another cleanup is already running');
    expect(retentionFailureCopy('cancelled').title).toBe('The cleanup stopped before it finished');
    expect(retentionStartFailure('conflict')).toBe('Another cleanup is already running. Nothing was deleted.');
  });
});

describe('storage cleanup confirm', () => {
  it('needs DELETE for older records and DELETE EVERYTHING for everything', () => {
    const before = retentionConfirm(deleteBeforeRequest('2026-09-30T22:00:00.000Z'), 48210);
    expect(before.confirmWord).toBe('DELETE');
    expect(before.lines[0]).toMatch(/\(30 Sept? 2026, 22:00 UTC\)/);
    expect(before.lines[1]).toBe('Up to 48,210 stored records can be affected.');
    const all = retentionConfirm(PURGE_ALL_REQUEST, 48210);
    expect(all).toMatchObject({ title: 'Delete all 48,210 records?', confirmWord: 'DELETE EVERYTHING', confirmLabel: 'Delete everything' });
    expect(all.kept).toContain('quality check data');
    expect(retentionConfirm(PURGE_ALL_REQUEST, null).title).toBe('Delete all records?');
  });

  it('keeps the old confirmation headers', () => {
    expect(deleteBeforeRequest('2026-10-01T00:00:00Z')).toEqual({ action: 'delete_before', cutoff: '2026-10-01T00:00:00Z', confirmation: 'delete-before' });
    expect(PURGE_ALL_REQUEST).toEqual({ action: 'purge_all', confirmation: 'purge-all' });
  });

  it('blocks future cutoffs', () => {
    const now = Date.parse('2026-11-26T10:00:00Z');
    expect(cutoffProblem('2026-11-27T00:00:00Z', now)).toContain('in the past');
    expect(cutoffProblem('2026-10-01T00:00:00Z', now)).toBeNull();
    expect(cutoffProblem(null, now)).toBeNull();
  });

  it('matches the typed word exactly', () => {
    expect(confirmMatches(' DELETE ', 'DELETE')).toBe(true);
    expect(confirmMatches('delete', 'DELETE')).toBe(false);
    expect(confirmMatches('', null)).toBe(true);
  });
});

describe('storage cleanup result', () => {
  it('shows running, finished and failed in words, raw values under Advanced', () => {
    expect(retentionView({ action: null, running: true, error: null }, deleteBeforeRequest('2026-09-30T22:00:00Z')).kind).toBe('running');
    expect(retentionView({ action: null, running: true, error: null }, PURGE_ALL_REQUEST)).toEqual({ kind: 'running', title: 'Deleting all records…' });
    const done = retentionView({ action: action(), running: false, error: null });
    expect(done).toMatchObject({ kind: 'done', title: 'Cleanup finished' });
    expect(done.kind === 'done' && done.message).toMatch(/^Deleted 12,480 records from before /);
    expect(done.kind === 'done' && done.technical).toContain('Action delete_before · status succeeded · deleted observations 12480');
    expect(retentionView({ action: action({ action: 'purge_all', cutoff: null, deletedObservationCount: 48210 }), running: false, error: null })).toMatchObject({ message: 'Deleted all 48,210 records. Health and Problems are empty until Aura records new activity.' });
    expect(retentionView({ action: action({ status: 'failed', failureCode: 'cancelled' }), running: false, error: 'cancelled' })).toMatchObject({ kind: 'failed', copy: { title: 'The cleanup stopped before it finished' } });
    expect(retentionView({ action: null, running: false, error: 'Request failed (409)' })).toMatchObject({ kind: 'failed', copy: { title: 'Another cleanup is already running' } });
    expect(retentionView({ action: null, running: false, error: null }).kind).toBe('idle');
    expect(retentionView({ action: null, running: false, error: 'Request failed (503)' }, null, true)).toMatchObject({ kind: 'failed', copy: { title: 'We lost track of the cleanup' } });
  });
});

describe('quality check data cleanup', () => {
  const deletion = (overrides: Partial<EvaluationDeletionAction> = {}): EvaluationDeletionAction => ({
    actionId: 'del-1', scope: 'purge_all', resourceId: null, resourceVersion: null, cutoff: null, status: 'succeeded', deletedArtifactCount: 312,
    deletedMetadataCount: 1240, failureCode: null, createdAt: '2026-11-26T10:00:00Z', startedAt: null, finishedAt: null, ...overrides,
  });

  it('uses a plain confirm before a date and a typed confirm for everything', () => {
    expect(qualityConfirm('cutoff', '2026-09-30T22:00:00Z')).toMatchObject({ confirmWord: null, confirmLabel: 'Delete', cancelLabel: 'Keep it' });
    expect(qualityConfirm('purge_all', null)).toMatchObject({ title: 'Delete all check data?', confirmWord: QUALITY_PURGE_WORD, busyLabel: 'Deleting all…' });
    expect(QUALITY_PURGE_WORD).toBe('delete all check data');
  });

  it('summarises the deletion result', () => {
    expect(qualityDeletionView(null).kind).toBe('idle');
    expect(qualityDeletionView(deletion({ status: 'running' }))).toEqual({ kind: 'running', title: 'Deleting all check data…' });
    expect(qualityDeletionView(deletion())).toMatchObject({ kind: 'done', message: 'Deleted all check data: 1,240 records and 312 files.' });
    expect(qualityDeletionView(deletion({ status: 'failed', failureCode: 'storage' }))).toMatchObject({ kind: 'failed' });
  });
});
