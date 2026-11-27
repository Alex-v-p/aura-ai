import type { EvaluationDeletionAction, RetentionAction } from '@aura/observatory-api-client';
import type { RetentionRequest, RetentionState } from '../../observatory-models';
import { formatCount, plural } from '../../ui/obs-format';

/** Wording and rules for Storage and cleanup (OBS-M-19/20, OBS-Q-16). Was: Retention. */

export type RetentionFailureCode = 'storage_failure' | 'conflict' | 'cancelled' | 'other';

/** Store errors are a failure code from the action, or a request error message. */
export function retentionFailureCode(error: string | null | undefined): RetentionFailureCode {
  const text = (error ?? '').toLowerCase();
  if (!text) return 'other';
  if (text === 'conflict' || text.includes('(409)') || text.includes('already in progress') || text.includes('conflict')) return 'conflict';
  if (text === 'cancelled' || text.includes('cancel')) return 'cancelled';
  if (text === 'storage_failure' || text.includes('storage') || text.includes('(503)')) return 'storage_failure';
  return 'other';
}

export type FailureCopy = { readonly title: string; readonly message: string; readonly reference: string };

/** Checking on a running cleanup failed: it may still be running on the server. */
export const TRACKING_LOST_COPY: FailureCopy = {
  title: 'We lost track of the cleanup',
  message: 'It may still be running. Wait a few minutes, then refresh to see how many records are left.',
  reference: 'Reference code: status_unavailable',
};

/** A cutoff in the future would delete everything behind a weaker confirm, so it is blocked. */
export function cutoffProblem(cutoffUtc: string | null, now: number = Date.now()): string | null {
  if (!cutoffUtc) return null;
  return Date.parse(cutoffUtc) > now ? 'Pick a date and time in the past. To remove everything, use Delete everything.' : null;
}

export function retentionFailureCopy(error: string | null | undefined): FailureCopy {
  const code = retentionFailureCode(error);
  const reference = `Reference code: ${code === 'other' ? (error ?? 'unknown') : code}`;
  switch (code) {
    case 'storage_failure': return { title: 'Nothing was deleted', message: "Storage isn't available right now. Try again when the Observatory has recovered.", reference };
    case 'conflict': return { title: 'Another cleanup is already running', message: 'Wait for it to finish, then try again. This page shows its result when it is done.', reference };
    case 'cancelled': return { title: 'The cleanup stopped before it finished', message: 'Some records may already be gone. Nothing more will be deleted. Start it again to finish.', reference };
    default: return { title: "The cleanup couldn't be done", message: 'Nothing more will be deleted. Try again in a moment.', reference };
  }
}

/** Short reason shown inside the confirm dialog when a cleanup can't start. */
export function retentionStartFailure(error: string | null | undefined): string {
  const code = retentionFailureCode(error);
  if (code === 'conflict') return 'Another cleanup is already running. Nothing was deleted.';
  if (code === 'storage_failure') return "Storage isn't available right now. Nothing was deleted.";
  return 'The Observatory didn\'t answer. Nothing was deleted.';
}

/** "1 Oct 2026, 00:00" in your time. */
export function localDateLabel(iso: string, withTime = true): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
}

/** "30 Sep 2026, 22:00 UTC". */
export function utcDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
}

export type ConfirmConfig = {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  readonly kept: string;
  readonly confirmWord: string | null;
  readonly confirmLabel: string;
  readonly busyLabel: string;
  readonly cancelLabel: string;
  /** Heading of the in-dialog failure; defaults to "Couldn't start the cleanup". */
  readonly errorTitle?: string;
};

/** The typed-confirm dialog for records (OBS-M-20). */
export function retentionConfirm(request: RetentionRequest, storedCount: number | null): ConfirmConfig {
  const count = storedCount === null ? null : formatCount(storedCount);
  if (request.action === 'delete_before') {
    return {
      title: `Delete records from before ${localDateLabel(request.cutoff, false)}?`,
      lines: [
        `Everything recorded before ${localDateLabel(request.cutoff)} your time (${utcDateLabel(request.cutoff)}) is deleted for good.`,
        count === null ? 'How many records that removes is shown when it is done.' : `Up to ${count} stored records can be affected.`,
      ],
      kept: 'Kept: the list of parts and releases, settings, sign-ins and the cleanup log.',
      confirmWord: 'DELETE',
      confirmLabel: 'Delete records',
      busyLabel: 'Starting…',
      cancelLabel: 'Cancel',
    };
  }
  return {
    title: count === null ? 'Delete all records?' : `Delete all ${count} records?`,
    lines: ['Every run, step, measurement and alert is deleted for good. Health, Problems and Activity charts start empty again.'],
    kept: 'Kept: the list of parts and releases, settings, sign-ins, the cleanup log and quality check data.',
    confirmWord: 'DELETE EVERYTHING',
    confirmLabel: 'Delete everything',
    busyLabel: 'Starting…',
    cancelLabel: 'Cancel',
  };
}

export function deleteBeforeRequest(cutoffUtc: string): RetentionRequest {
  return { action: 'delete_before', cutoff: cutoffUtc, confirmation: 'delete-before' };
}

export const PURGE_ALL_REQUEST: RetentionRequest = { action: 'purge_all', confirmation: 'purge-all' };

/** The typed word must match exactly (spaces around it are ignored). */
export function confirmMatches(typed: string, word: string | null): boolean {
  return word === null || typed.trim() === word;
}

export type RetentionView =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly title: string }
  | { readonly kind: 'done'; readonly title: string; readonly message: string; readonly technical: string }
  | { readonly kind: 'failed'; readonly copy: FailureCopy };

function runningTitle(action: RetentionAction | null, pending: RetentionRequest | null): string {
  const cutoff = action?.cutoff ?? (pending?.action === 'delete_before' ? pending.cutoff : null);
  const purge = action ? action.action === 'purge_all' : pending?.action === 'purge_all';
  if (purge) return 'Deleting all records…';
  return cutoff ? `Deleting records from before ${localDateLabel(cutoff, false)}…` : 'Deleting records…';
}

/** What the page shows for the current (in-memory) cleanup. Results are not kept after a reload. */
export function retentionView(state: RetentionState, pending: RetentionRequest | null = null, trackingLost = false): RetentionView {
  if (state.running) return { kind: 'running', title: runningTitle(state.action, pending) };
  const action = state.action;
  if (trackingLost && state.error && !action) return { kind: 'failed', copy: TRACKING_LOST_COPY };
  if (state.error && (!action || action.status === 'failed')) return { kind: 'failed', copy: retentionFailureCopy(action?.failureCode ?? state.error) };
  if (action && action.status === 'failed') return { kind: 'failed', copy: retentionFailureCopy(action.failureCode) };
  if (action && action.status === 'succeeded') {
    const deleted = plural(action.deletedObservationCount, 'record');
    const message = action.action === 'purge_all'
      ? `Deleted all ${deleted}. Health and Problems are empty until Aura records new activity.`
      : `Deleted ${deleted} from before ${localDateLabel(action.cutoff ?? '', false)}.`;
    return {
      kind: 'done',
      title: 'Cleanup finished',
      message,
      technical: `Action ${action.action} · status ${action.status} · deleted observations ${action.deletedObservationCount} · receipts ${action.deletedReceiptCount} · runs ${action.deletedRunCount} · id ${action.actionId}`,
    };
  }
  return { kind: 'idle' };
}

/** Quality check data cleanup (OBS-Q-16). */
export const QUALITY_PURGE_WORD = 'delete all check data';

export function qualityConfirm(scope: 'cutoff' | 'purge_all', cutoffUtc: string | null): ConfirmConfig {
  if (scope === 'cutoff' && cutoffUtc) {
    return {
      title: `Delete check data from before ${localDateLabel(cutoffUtc, false)}?`,
      lines: [`Results, scores and files from before ${localDateLabel(cutoffUtc)} (your time) are deleted. This can't be undone.`],
      kept: 'Kept: suites, judges, baselines and the audit history.',
      confirmWord: null,
      confirmLabel: 'Delete',
      busyLabel: 'Deleting…',
      cancelLabel: 'Keep it',
    };
  }
  return {
    title: 'Delete all check data?',
    lines: ['Every result, score and check file is deleted for good. Quality will show "No check runs yet" until checks run again.'],
    kept: 'Kept: suites, judges, baselines and the audit history.',
    confirmWord: QUALITY_PURGE_WORD,
    confirmLabel: 'Delete all',
    busyLabel: 'Deleting all…',
    cancelLabel: 'Keep it',
  };
}

export type QualityDeletionView =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly title: string }
  | { readonly kind: 'done'; readonly message: string; readonly technical: string }
  | { readonly kind: 'failed'; readonly message: string; readonly technical: string };

export function qualityDeletionView(deletion: EvaluationDeletionAction | null): QualityDeletionView {
  if (!deletion) return { kind: 'idle' };
  const technical = `Deletion ${deletion.actionId} · scope ${deletion.scope} · status ${deletion.status}${deletion.failureCode ? ` · code ${deletion.failureCode}` : ''}`;
  if (deletion.status === 'queued' || deletion.status === 'running') {
    return { kind: 'running', title: deletion.scope === 'purge_all' ? 'Deleting all check data…' : 'Deleting older check data…' };
  }
  if (deletion.status === 'failed') {
    return { kind: 'failed', message: 'The check data cleanup stopped. Some data may already be gone; nothing more will be deleted. Try again.', technical };
  }
  const what = `${plural(deletion.deletedMetadataCount, 'record')} and ${plural(deletion.deletedArtifactCount, 'file')}`;
  const message = deletion.scope === 'purge_all'
    ? `Deleted all check data: ${what}.`
    : `Deleted ${what}${deletion.cutoff ? ` from before ${localDateLabel(deletion.cutoff, false)}` : ''}.`;
  return { kind: 'done', message, technical };
}
