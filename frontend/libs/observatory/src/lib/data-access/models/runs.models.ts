/** Runs and the selected run: filters, evidence checks, load errors, reconciliation and durations. */
import type { Overview, RunDetail, RunEvidenceManifest, RunInspection, RunPage, TraceDetail } from '@aura/observatory-api-client';

/**
 * Clearing disclosed bytes must not erase an accepted deletion lifecycle.
 * The idempotency key is the in-memory authority needed to resume polling on
 * Trace re-entry; without it, a deleting state cannot safely be continued.
 */
export function shouldPreserveRunEvidenceDeletionState(state: string, hasDeletionKey: boolean): boolean {
  return state === 'deleting' && hasDeletionKey;
}

export const SELECTED_RUN_LOAD_TIMEOUT_MS = 10_000;
export function selectedRunLoadError(timedOut: boolean): string { return timedOut ? 'The selected run inspector did not respond within 10 seconds. Retry when the service is available.' : 'Run detail is unavailable.'; }

/**
 * A disclosed blob remains valid only while its authoritative manifest is the
 * same captured object. Capture-state transitions and any immutable metadata
 * change must revoke the previously disclosed bytes.
 */
export function isCurrentCapturedRunEvidenceManifest(current: RunEvidenceManifest | null | undefined, disclosed: RunEvidenceManifest): boolean {
  return Boolean(current && current.captureState === 'captured' && disclosed.captureState === 'captured'
    && current.evidenceId === disclosed.evidenceId
    && current.mediaClassification === disclosed.mediaClassification
    && current.mediaType === disclosed.mediaType
    && current.digest === disclosed.digest
    && current.byteCount === disclosed.byteCount);
}

/** Reconcile a disclosed item against the latest authoritative inspection. */
export function inspectionEvidenceIsCurrent(inspection: RunInspection | null | undefined, disclosed: RunEvidenceManifest): boolean {
  const current = inspection?.steps.flatMap((step) => step.evidence).find((manifest) => manifest.evidenceId === disclosed.evidenceId);
  return isCurrentCapturedRunEvidenceManifest(current, disclosed);
}

export type RunFilters = { status?: RunPage['items'][number]['status']; component?: string; model?: string; deployment?: string; from?: string; to?: string };
export type SelectedRun = { detail: RunDetail | null; trace: TraceDetail | null; inspection: RunInspection | null };

export const MAX_RUN_EVIDENCE_BYTES = 1_048_576;
const APPROVED_RUN_EVIDENCE_MEDIA: Readonly<Record<RunEvidenceManifest['mediaClassification'], ReadonlyArray<RunEvidenceManifest['mediaType']>>> = {
  text: ['text/plain', 'text/markdown'],
  structured: ['application/json'],
  image: ['image/png', 'image/jpeg', 'image/webp'],
  document: ['application/pdf'],
};
export function isApprovedRunEvidenceMedia(manifest: RunEvidenceManifest, byteCount: number, mediaType: string): boolean {
  return byteCount >= 0 && byteCount <= MAX_RUN_EVIDENCE_BYTES && byteCount === manifest.byteCount && mediaType === manifest.mediaType && APPROVED_RUN_EVIDENCE_MEDIA[manifest.mediaClassification].includes(manifest.mediaType);
}

/** Format a stable snapshot duration for people while keeping exact timing in the accessible label. */
export function formatDurationMs(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return 'Unavailable';
  const milliseconds = Math.round(durationMs);
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  if (milliseconds < 60_000) {
    const seconds = milliseconds / 1_000;
    return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
  }
  if (milliseconds < 3_600_000) {
    const minutes = Math.floor(milliseconds / 60_000);
    const seconds = Math.floor((milliseconds % 60_000) / 1_000);
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function durationAriaLabel(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return 'Duration unavailable';
  return `${durationMs} milliseconds`;
}

/** Convert the value from a datetime-local control as UTC, never browser-local time. */
export function datetimeLocalToUtc(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? '00'}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
export function normalizeRunFilters(filters: RunFilters): RunFilters {
  const from = filters.from ? datetimeLocalToUtc(filters.from) : undefined;
  const to = filters.to ? datetimeLocalToUtc(filters.to) : undefined;
  return { status: filters.status, component: filters.component, model: filters.model, deployment: filters.deployment, ...(from ? { from } : {}), ...(to ? { to } : {}) };
}
/** The overview and run catalogue are separate bounded projections. */
export function needsRunReconciliation(overview: Overview | null, runs: RunPage | null): boolean {
  // A non-null cursor means this page is only a prefix of the ordered run
  // projection. Its item count cannot be compared with the overview total.
  return Boolean(overview && runs && runs.nextCursor === null && overview.runCount > runs.items.length);
}
/** A successful run detail can predate trace materialization. */
export function needsSelectedRunReconciliation(detail: RunDetail | null, trace: TraceDetail | null): boolean {
  return Boolean(detail && (!detail.traceId || !trace));
}
