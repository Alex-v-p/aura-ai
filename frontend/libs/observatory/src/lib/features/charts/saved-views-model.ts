import type { AnalyticsSavedQuery, OperationalWindow, SavedQuery } from '@aura/observatory-api-client';
import { formatClockTime } from '../../ui/obs-format';
import { metricLabel } from './charts-labels';
import type { ConfirmConfig } from '../storage/storage-model';
import type { ChartPeriod } from './charts-query';

/** Saved views (saved queries, OBS-M-10). The backend stores a closed analytics shape only. */

export type SavedViewMetric = 'operation_duration_ms' | 'errors' | 'queue_wait_ms';
export type SavedViewWindow = 'fifteen_minutes' | 'one_hour' | 'twenty_four_hours' | 'seven_days';

export const SAVED_VIEW_METRICS: ReadonlyArray<{ readonly value: SavedViewMetric; readonly label: string }> = [
  { value: 'operation_duration_ms', label: 'How long each task took' },
  { value: 'errors', label: 'Errors' },
  { value: 'queue_wait_ms', label: 'Waiting in line' },
];

export const SAVED_VIEW_WINDOWS: ReadonlyArray<{ readonly value: SavedViewWindow; readonly label: string }> = [
  { value: 'fifteen_minutes', label: 'Last 15 minutes' },
  { value: 'one_hour', label: 'Last hour' },
  { value: 'twenty_four_hours', label: 'Last 24 hours' },
  { value: 'seven_days', label: 'Last 7 days' },
];

export const SAVED_VIEW_NAME_MAX = 120;

const WINDOW_LABELS: Record<OperationalWindow, string> = {
  fifteen_minutes: 'Last 15 minutes',
  one_hour: 'Last hour',
  six_hours: 'Last 6 hours',
  twenty_four_hours: 'Last 24 hours',
  seven_days: 'Last 7 days',
  thirty_one_days: 'Last 31 days',
};

const KIND_LABELS: Record<SavedQuery['definition']['kind'], string> = {
  analytics: 'Activity chart',
  run_search: 'Run search',
  trace_search: 'Step search',
  run_comparison: 'Two runs compared',
  regression_search: 'Quality changes',
  component_health: 'Health of a part',
};

export function windowLabel(window: OperationalWindow | undefined): string {
  return window ? WINDOW_LABELS[window] ?? window.replaceAll('_', ' ') : '—';
}

/** Pre-fill the Save view dialog from the chart on screen. */
export function saveDefaultsFor(metric: string, period: ChartPeriod): { readonly metric: SavedViewMetric; readonly window: SavedViewWindow } {
  const known = SAVED_VIEW_METRICS.find((option) => option.value === metric)?.value ?? 'operation_duration_ms';
  const window: SavedViewWindow = period === 'last_hour' ? 'one_hour' : period === 'last_24_hours' ? 'twenty_four_hours' : 'seven_days';
  return { metric: known, window };
}

/** A name suggestion: "How long each task took, last 7 days". */
export function suggestedName(metric: SavedViewMetric, window: SavedViewWindow): string {
  const metricText = SAVED_VIEW_METRICS.find((option) => option.value === metric)?.label ?? 'Chart';
  const windowText = SAVED_VIEW_WINDOWS.find((option) => option.value === window)?.label.toLowerCase() ?? '';
  return `${metricText}, ${windowText}`;
}

export function validateSavedViewName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Give the view a name.';
  if (trimmed.length > SAVED_VIEW_NAME_MAX) return `Use ${SAVED_VIEW_NAME_MAX} characters or fewer.`;
  return null;
}

/** The exact definition the old saved-query form stored (unit and value per point follow the measurement). */
export function savedViewDefinition(metric: SavedViewMetric, window: SavedViewWindow): AnalyticsSavedQuery {
  const errors = metric === 'errors';
  return {
    kind: 'analytics',
    metric,
    unit: errors ? 'count' : 'milliseconds',
    aggregation: errors ? 'sum' : 'p95',
    window,
    bucket: 'auto',
    groupBy: 'component',
    focus: 'all',
    facets: [],
    seriesLimit: 12,
    pointLimit: 200,
  };
}

export type SavedViewRow = {
  readonly key: string;
  readonly queryId: string;
  readonly queryVersion: string;
  readonly name: string;
  readonly measures: string;
  readonly period: string;
  readonly saved: string;
  readonly kind: string;
  readonly technical: string;
};

export function savedViewRow(query: SavedQuery, now: number = Date.now()): SavedViewRow {
  const definition = query.definition;
  const window = 'window' in definition ? definition.window : undefined;
  return {
    key: `${query.queryId}:${query.queryVersion}`,
    queryId: query.queryId,
    queryVersion: query.queryVersion,
    name: query.name,
    measures: definition.kind === 'analytics' ? metricLabel(definition.metric) : KIND_LABELS[definition.kind] ?? definition.kind,
    period: definition.kind === 'run_comparison' ? '—' : windowLabel(window),
    saved: formatClockTime(query.createdAt, now),
    kind: definition.kind,
    technical: `${query.name} · kind ${definition.kind} · version ${query.queryVersion} · id ${query.queryId}`,
  };
}

/** The delete confirm for one saved view (no typed word: one view, nothing else is removed). */
export function deleteViewConfirm(name: string): ConfirmConfig {
  return {
    title: `Delete "${name}"?`,
    lines: ["The saved view is deleted for good. Dashboard panels made from it can't show it any more."],
    kept: 'Kept: your charts and the records behind them.',
    confirmWord: null,
    confirmLabel: 'Delete permanently',
    busyLabel: 'Deleting…',
    cancelLabel: 'Cancel',
    errorTitle: "Couldn't delete the view",
  };
}

/** Newest first, so a fresh save is on top. */
export function savedViewRows(queries: ReadonlyArray<SavedQuery>, now: number = Date.now()): ReadonlyArray<SavedViewRow> {
  return [...queries].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map((query) => savedViewRow(query, now));
}
