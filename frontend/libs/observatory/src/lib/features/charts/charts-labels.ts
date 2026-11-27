import type {
  AnalyticsAggregation,
  AnalyticsAvailability,
  AnalyticsBucket,
  AnalyticsFocus,
  AnalyticsGroupBy,
  AnalyticsMetricName,
  AnalyticsPartialReason,
  AnalyticsUnavailableSignal,
  AnalyticsUnit,
} from '@aura/observatory-api-client';
import { formatCount } from '../../ui/obs-format';

/** Plain wording for the activity charts (OBS-M-08/09/10). Raw names stay under technical details. */

export type FocusOption = { readonly value: AnalyticsFocus; readonly label: string; readonly description: string };

export const FOCUS_OPTIONS: ReadonlyArray<FocusOption> = [
  { value: 'all', label: 'Everything', description: 'Everything: timings and results from every part of Aura.' },
  { value: 'model', label: 'Models', description: 'Models: how long the model services took and how they answered. Model names may not be reported.' },
  { value: 'queue', label: 'Waiting in line', description: 'Waiting in line: how long work waited before it started, and how much work was waiting.' },
  { value: 'retrieval', label: 'Finding documents', description: 'Finding documents: how long searches in documents and memories took, and what they found.' },
  { value: 'tool', label: 'Tools', description: 'Tools: choosing a tool, checking it is allowed, and running it.' },
  { value: 'memory', label: 'Memory', description: 'Memory: picking out, saving and finding memories.' },
  { value: 'automation', label: 'Automations', description: 'Automations: reminders, notifications and workflows.' },
];

/** The measurement each area opens with (kept from the old metric explorer). */
export const FOCUS_DEFAULT_METRIC: Readonly<Record<AnalyticsFocus, AnalyticsMetricName>> = {
  all: 'operation_duration_ms',
  model: 'inference_duration_ms',
  queue: 'queue_wait_ms',
  retrieval: 'document_retrieval_duration_ms',
  tool: 'tool_execution_duration_ms',
  memory: 'memory_operation_duration_ms',
  automation: 'reminder_scheduler_scan_duration_ms',
};

const METRIC_LABELS: Partial<Record<AnalyticsMetricName, string>> = {
  operation_duration_ms: 'How long each task took',
  run_duration_ms: 'How long whole answers took',
  queue_wait_ms: 'Waiting in line',
  errors: 'Errors',
  retries: 'Retries',
  backlog: 'Work waiting',
  backlog_depth: 'Work waiting in the queue',
  inference_duration_ms: 'How long the model took',
  time_to_first_token_ms: 'Time to first word',
  output_tokens: 'Words written',
  provider_errors: 'Model service errors',
  model_routing_duration_ms: 'Choosing a model',
  structured_inference_duration_ms: 'Structured model answers',
  tool_selection_duration_ms: 'Choosing a tool',
  tool_selection_outcome: 'Tool choices',
  tool_policy_evaluation_duration_ms: 'Checking a tool is allowed',
  tool_policy_decision: 'Tool permission decisions',
  tool_argument_validation_outcome: 'Tool input checks',
  tool_execution_duration_ms: 'How long tools took',
  tool_execution_outcome: 'Tool results',
  tool_timeout_count: 'Tools that took too long',
  memory_extraction_duration_ms: 'Picking out memories',
  memory_candidate_decision: 'Memory decisions',
  memory_reviewable_candidate_count: 'Memories to review',
  memory_operation_duration_ms: 'How long memory work took',
  memory_operation_outcome: 'Memory work results',
  memory_retrieval_duration_ms: 'Finding memories',
  memory_lexical_search_duration_ms: 'Memory search by words',
  memory_vector_search_duration_ms: 'Memory search by meaning',
  memory_rerank_duration_ms: 'Ranking memories',
  memory_processing_errors: 'Memory errors',
  memory_retry_count: 'Memory retries',
  memory_reindex_backlog: 'Memories waiting to be re-indexed',
  document_retrieval_duration_ms: 'Finding documents',
  document_retrieval_outcome: 'Document search results',
  document_retrieval_candidate_count: 'Documents found',
  reminder_scheduler_scan_duration_ms: 'Checking for due reminders',
  reminder_due_lag_ms: 'How late reminders were',
  reminder_series_due_lag_ms: 'How late repeating reminders were',
  reminder_fired_count: 'Reminders sent',
  reminder_failure_count: 'Reminders that failed',
  notification_failure_count: 'Notifications that failed',
  notification_acknowledgement_outcome: 'Notification responses',
  evaluation_runner_nats_recovery_count: 'Quality check recoveries',
};

function humanize(value: string): string {
  const text = value.replaceAll('_', ' ').trim();
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : value;
}

/** "How long each task took"; unknown names fall back to readable words ("Workflow wait lag"). */
export function metricLabel(metric: AnalyticsMetricName | string): string {
  const known = METRIC_LABELS[metric as AnalyticsMetricName];
  if (known) return known;
  return humanize(metric.replace(/_ms$/, '').replace(/_count$/, ''));
}

export function unitNote(unit: AnalyticsUnit): string {
  switch (unit) {
    case 'milliseconds': return 'Shown in seconds, or milliseconds when short.';
    case 'count': return 'Shown as a count.';
    case 'bytes': return 'Shown in bytes.';
    case 'ratio': return 'Shown as a percentage.';
    case 'score': return 'Shown as a score.';
  }
}

const AGGREGATION_LABELS: Record<AnalyticsAggregation, string> = {
  average: 'Average',
  p50: 'Typical (median, P50)',
  p90: 'Slow end (P90)',
  p95: 'Slow end (P95)',
  p99: 'Slowest 1 in 100 (P99)',
  minimum: 'Lowest',
  maximum: 'Highest',
  sum: 'Total',
  count: 'Count',
  rate: 'Rate',
};

const AGGREGATION_SHORT: Partial<Record<AnalyticsAggregation, string>> = {
  p50: 'Typical (median)',
  p90: 'Slow end (P90)',
  p95: 'Slow end (P95)',
  p99: 'Slowest 1 in 100',
};

export function aggregationLabel(aggregation: AnalyticsAggregation): string { return AGGREGATION_LABELS[aggregation] ?? humanize(aggregation); }
export function aggregationShortLabel(aggregation: AnalyticsAggregation): string { return AGGREGATION_SHORT[aggregation] ?? aggregationLabel(aggregation); }

const GROUP_LABELS: Record<AnalyticsGroupBy, string> = {
  none: 'Nothing (one line)',
  provider: 'Model service',
  component: 'Part of Aura',
  component_version: 'Version of the part',
  operation: 'Kind of task',
  deployment: 'Release',
  environment: 'Environment',
  host: 'Computer',
  service_role: 'Kind of service',
  outcome: 'Result',
  error_class: 'Kind of error',
  status: 'Status',
  retrieval_stage: 'Search step',
};

export function groupLabel(group: AnalyticsGroupBy): string { return GROUP_LABELS[group] ?? humanize(group); }

/** Summary-bar wording: "One line per model service" / "One line". */
export function groupSummary(group: AnalyticsGroupBy): string {
  return group === 'none' ? 'One line' : `One line per ${groupLabel(group).toLowerCase()}`;
}

const BUCKET_LABELS: Record<AnalyticsBucket, string> = {
  auto: 'Automatic (up to 200 points)',
  one_minute: '1 minute',
  five_minutes: '5 minutes',
  fifteen_minutes: '15 minutes',
  one_hour: '1 hour',
  six_hours: '6 hours',
  one_day: '1 day',
};

export const BUCKET_OPTIONS: ReadonlyArray<AnalyticsBucket> = ['auto', 'one_minute', 'five_minutes', 'fifteen_minutes', 'one_hour', 'six_hours', 'one_day'];
export function bucketLabel(bucket: AnalyticsBucket): string { return BUCKET_LABELS[bucket] ?? humanize(bucket); }

/** "A point every 6 hours", from the bucket the service actually used. */
export function bucketSummary(bucketSeconds: number | null | undefined): string {
  if (!bucketSeconds || !Number.isFinite(bucketSeconds) || bucketSeconds <= 0) return 'Automatic point size';
  if (bucketSeconds % 86_400 === 0) { const days = bucketSeconds / 86_400; return days === 1 ? 'A point every day' : `A point every ${days} days`; }
  if (bucketSeconds % 3_600 === 0) { const hours = bucketSeconds / 3_600; return hours === 1 ? 'A point every hour' : `A point every ${hours} hours`; }
  if (bucketSeconds % 60 === 0) { const minutes = bucketSeconds / 60; return minutes === 1 ? 'A point every minute' : `A point every ${minutes} minutes`; }
  return `A point every ${bucketSeconds} seconds`;
}

/** One measured value in its unit. Missing values read "No data", never zero. */
export function formatMeasure(value: number | null | undefined, unit: AnalyticsUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'No data';
  switch (unit) {
    case 'milliseconds': {
      if (Math.abs(value) < 1_000) return `${Math.round(value)} ms`;
      const seconds = value / 1_000;
      if (Math.abs(seconds) < 60) return `${seconds.toFixed(1)} s`;
      return `${(seconds / 60).toFixed(1)} min`;
    }
    case 'bytes': {
      if (value < 1024) return `${Math.round(value)} B`;
      if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
      if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
      return `${(value / 1024 ** 3).toFixed(1)} GB`;
    }
    case 'ratio': return `${(value * 100).toFixed(1)}%`;
    case 'score': return value.toLocaleString('en-GB', { maximumFractionDigits: 2 });
    case 'count': return Number.isInteger(value) ? formatCount(value) : value.toLocaleString('en-GB', { maximumFractionDigits: 2 });
  }
}

export function availabilityLabel(value: AnalyticsAvailability, partial = false): string {
  if (partial) return 'Partial';
  return value === 'no_data' ? 'No uses' : value === 'unavailable' ? 'Not reported' : 'Complete';
}

const PARTIAL_REASONS: Record<AnalyticsPartialReason, string> = {
  scan_limit: 'there were too many records to read them all',
  execution_limit: 'the request ran out of time',
  series_limit: 'there were more lines than can be shown (up to 12)',
  point_limit: 'there were more points than can be shown (up to 200 per line)',
  late_data: 'recent records are still arriving',
  retention_boundary: 'older records were deleted in a cleanup',
};

const UNAVAILABLE_SIGNALS: Record<AnalyticsUnavailableSignal, string> = {
  model_identity: 'model names',
  retryability: 'whether a failure can be retried',
  input_cohort: 'kind of input',
  gpu: 'graphics card use',
  selected_evidence: 'chosen evidence',
  side_effect_detail: 'details of side effects',
  quality: 'answer quality',
  saturation: 'how busy the computer was',
  measurement: 'the measurement itself',
  unit: 'the unit',
  dimension: 'the split you chose',
};

export function partialReasonLabel(reason: AnalyticsPartialReason): string { return PARTIAL_REASONS[reason] ?? humanize(reason).toLowerCase(); }
export function unavailableSignalLabel(signal: AnalyticsUnavailableSignal): string { return UNAVAILABLE_SIGNALS[signal] ?? humanize(signal).toLowerCase(); }

/** Readable breakdown value ("succeeded" -> "Succeeded", "model_timeout" -> "Model timeout"). */
export function breakdownValueLabel(value: string): string { return humanize(value); }

/** Short human lag ("about 2 minutes"). */
export function lagLabel(milliseconds: number | null | undefined): string | null {
  if (milliseconds === null || milliseconds === undefined || !Number.isFinite(milliseconds)) return null;
  if (milliseconds < 60_000) return 'less than a minute';
  const minutes = Math.round(milliseconds / 60_000);
  if (minutes < 60) return minutes === 1 ? 'about 1 minute' : `about ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'about 1 hour' : `about ${hours} hours`;
}
