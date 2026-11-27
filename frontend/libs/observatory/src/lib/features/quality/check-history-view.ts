/** Check history (OBS-Q-04) view models: check runs grouped by day, setup changes rows. Pure. */
import type { EvaluationHistoryEntry, EvaluationResult, EvaluationSuite } from '@aura/observatory-api-client';
import { formatClockTime } from '../../ui/obs-format';
import {
  historyChangeLabel,
  resourceTypeLabel,
  resultStatusLabel,
  resultStatusTone,
  shortId,
  suiteLabel,
  type QualityTone,
} from './quality-wording';

export interface CheckRunRow {
  readonly resultId: string;
  readonly suiteId: string;
  readonly name: string;
  readonly time: string;
  readonly status: string;
  readonly statusTone: QualityTone;
  readonly scores: string;
  readonly partial: boolean;
}

export interface CheckRunGroup {
  readonly key: string;
  readonly label: string;
  readonly rows: ReadonlyArray<CheckRunRow>;
}

const at = (result: EvaluationResult): string => result.completedAt ?? result.createdAt;

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** "Today", "Yesterday", else "Tue 24 Nov" (local time). */
export function dayLabel(iso: string, now: number = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown day';
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (dayKey(date) === dayKey(today)) return 'Today';
  if (dayKey(date) === dayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Newest first, grouped by local day; optionally only one check set. */
export function checkRunGroups(
  results: ReadonlyArray<EvaluationResult>,
  suites: ReadonlyArray<EvaluationSuite> | null | undefined,
  suiteFilter: string | null,
  now: number = Date.now(),
): ReadonlyArray<CheckRunGroup> {
  const sorted = results
    .filter((result) => !suiteFilter || result.provenance.suite.resourceId === suiteFilter)
    .slice()
    .sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)));
  const groups: { key: string; label: string; rows: CheckRunRow[] }[] = [];
  for (const result of sorted) {
    const date = new Date(at(result));
    const key = Number.isNaN(date.getTime()) ? 'unknown' : dayKey(date);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: dayLabel(at(result), now), rows: [] };
      groups.push(group);
    }
    group.rows.push({
      resultId: result.resultId,
      suiteId: result.provenance.suite.resourceId,
      name: suiteLabel(result.provenance.suite.resourceId, suites),
      time: formatClockTime(at(result), now),
      status: resultStatusLabel(result.status),
      statusTone: resultStatusTone(result.status),
      scores: `${result.scoreCount.toLocaleString('en-GB')} ${result.scoreCount === 1 ? 'score' : 'scores'}`,
      partial: result.partialEvidence,
    });
  }
  return groups;
}

/** Distinct check sets among the loaded runs, for the filter select. */
export function checkSetOptions(
  results: ReadonlyArray<EvaluationResult>,
  suites: ReadonlyArray<EvaluationSuite> | null | undefined,
): ReadonlyArray<{ readonly value: string; readonly label: string }> {
  const seen = new Map<string, string>();
  for (const result of results) {
    const id = result.provenance.suite.resourceId;
    if (!seen.has(id)) seen.set(id, suiteLabel(id, suites));
  }
  return [...seen.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

export interface SetupChangeRow {
  readonly historyId: string;
  readonly title: string;
  readonly change: string;
  readonly changeTone: QualityTone;
  readonly when: string;
  readonly raw: string;
}

const CHANGE_TONES: Partial<Record<EvaluationHistoryEntry['change'], QualityTone>> = {
  created: 'success', qualified: 'success', promoted: 'success',
  revoked: 'warning', cancel_requested: 'warning', deletion_requested: 'warning',
  deleted: 'danger',
};

/** Setup changes chip (the old "Evaluation history" resource change log). */
export function setupChangeRows(
  entries: ReadonlyArray<EvaluationHistoryEntry>,
  suites: ReadonlyArray<EvaluationSuite> | null | undefined,
  now: number = Date.now(),
): ReadonlyArray<SetupChangeRow> {
  return entries
    .slice()
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .map((entry) => {
      const name = entry.resourceType === 'suite' ? suiteLabel(entry.resourceId, suites) : shortId(entry.resourceId);
      const version = entry.resourceVersion ? ` ${entry.resourceVersion}` : '';
      return {
        historyId: entry.historyId,
        title: `${resourceTypeLabel(entry.resourceType)}: ${name}${version}`,
        change: historyChangeLabel(entry.change),
        changeTone: CHANGE_TONES[entry.change] ?? 'neutral',
        when: formatClockTime(entry.occurredAt, now),
        raw: `${entry.resourceType} ${entry.resourceId}${version} · ${entry.change} · state ${entry.state}`,
      };
    });
}
