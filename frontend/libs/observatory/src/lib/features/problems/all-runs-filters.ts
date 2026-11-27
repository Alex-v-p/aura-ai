import type { Deployment, RunStatus } from '@aura/observatory-api-client';
import type { RunFilters } from '../../observatory-models';
import { AURA_PARTS, RUN_STATUS_LABELS, componentPlainName, localDateTimeInputToUtc, partOfComponent, shortDate, utcToLocalInput } from './problems-view';

/** Pure logic for the All runs filter panel (OBS-P-11). */

export const RUN_STATUSES: ReadonlyArray<RunStatus> = ['failed', 'succeeded', 'running', 'queued', 'cancelled', 'unknown'];

export function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === 'string' && (RUN_STATUSES as ReadonlyArray<string>).includes(value);
}

/** What the panel edits. From / To are local "datetime-local" values. */
export interface RunFilterDraft {
  readonly status: RunStatus | null;
  readonly component: string;
  readonly model: string;
  readonly deployment: string;
  readonly from: string;
  readonly to: string;
}

export const EMPTY_DRAFT: RunFilterDraft = { status: null, component: '', model: '', deployment: '', from: '', to: '' };

export function draftFromFilters(filters: RunFilters): RunFilterDraft {
  return {
    status: filters.status ?? null,
    component: filters.component ?? '',
    model: filters.model ?? '',
    deployment: filters.deployment ?? '',
    from: utcToLocalInput(filters.from),
    to: utcToLocalInput(filters.to),
  };
}

export type DraftResult =
  | { readonly ok: true; readonly filters: RunFilters }
  | { readonly ok: false; readonly field: 'from' | 'to'; readonly message: string };

/** Checks the draft and turns it into store filters (UTC). Nothing reloads until it is valid. */
export function filtersFromDraft(draft: RunFilterDraft): DraftResult {
  const from = draft.from ? localDateTimeInputToUtc(draft.from) : null;
  if (draft.from && !from) return { ok: false, field: 'from', message: 'Enter a full date and time.' };
  const to = draft.to ? localDateTimeInputToUtc(draft.to) : null;
  if (draft.to && !to) return { ok: false, field: 'to', message: 'Enter a full date and time.' };
  if (from && to && Date.parse(to) <= Date.parse(from)) return { ok: false, field: 'to', message: '"To" must be after "From".' };
  const filters: RunFilters = {
    ...(draft.status ? { status: draft.status } : {}),
    ...(draft.component.trim() ? { component: draft.component.trim() } : {}),
    ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
    ...(draft.deployment.trim() ? { deployment: draft.deployment.trim() } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
  return { ok: true, filters };
}

export interface RunFilterQuery {
  readonly status?: string | null;
  readonly component?: string | null;
  readonly model?: string | null;
  readonly deployment?: string | null;
  readonly from?: string | null;
  readonly to?: string | null;
}

/** The All runs filters as they sit in the URL, so Back and reload keep them (Failed also links here). */
export function filtersFromQuery(query: RunFilterQuery): RunFilters {
  const status = isRunStatus(query.status) ? query.status : undefined;
  const text = (value: string | null | undefined) => (value && value.trim() ? value.trim() : undefined);
  const instant = (value: string | null | undefined) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : undefined);
  const entries = { status, component: text(query.component), model: text(query.model), deployment: text(query.deployment), from: instant(query.from), to: instant(query.to) };
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined)) as RunFilters;
}

/** Query params for the filters; empty ones are removed from the URL. */
export function filtersToQuery(filters: RunFilters): Record<string, string | null> {
  return {
    status: filters.status ?? null,
    component: filters.component ?? null,
    model: filters.model ?? null,
    deployment: filters.deployment ?? null,
    from: filters.from ?? null,
    to: filters.to ?? null,
  };
}

export function activeFilterCount(filters: RunFilters): number {
  return [filters.status, filters.component, filters.model, filters.deployment, filters.from, filters.to].filter(Boolean).length;
}

/** "24 Nov update" for a deployment, from when it was first seen. */
export function deploymentLabel(deployment: Pick<Deployment, 'firstSeenAt'>): string {
  return `${shortDate(deployment.firstSeenAt)} update`;
}

/** "Home server, 24 Nov update" in the picker. */
export function deploymentOptionLabel(deployment: Pick<Deployment, 'hostId' | 'firstSeenAt'>): string {
  return `${deployment.hostId}, ${deploymentLabel(deployment)}`;
}

export function deploymentCellLabel(deploymentId: string, deployments: ReadonlyArray<Deployment>): string {
  const match = deployments.find((item) => item.deploymentId === deploymentId);
  return match ? deploymentLabel(match) : deploymentId;
}

/** "Research · Static fetch" for a component in the summary and the picker. */
export function componentLabel(componentId: string): string {
  return `${AURA_PARTS[partOfComponent(componentId)].label} · ${componentPlainName(componentId)}`;
}

function dateTimeLabel(iso: string): string {
  const at = new Date(iso);
  return `${shortDate(iso)} ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** "No filters on" or "2 filters on: Failed · Chat answers". */
export function filterSummary(filters: RunFilters, deployments: ReadonlyArray<Deployment> = []): string {
  const parts = [
    filters.status ? RUN_STATUS_LABELS[filters.status] : null,
    filters.component ? componentLabel(filters.component) : null,
    filters.model ?? null,
    filters.deployment ? deploymentCellLabel(filters.deployment, deployments) : null,
    filters.from ? `from ${dateTimeLabel(filters.from)}` : null,
    filters.to ? `until ${dateTimeLabel(filters.to)}` : null,
  ].filter((part): part is string => Boolean(part));
  if (!parts.length) return 'No filters on';
  return `${parts.length} ${parts.length === 1 ? 'filter' : 'filters'} on: ${parts.join(' · ')}`;
}

export interface ComponentOptionGroup {
  readonly label: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
}

/** Known components grouped by part of Aura, filtered by a search text. */
export function componentOptionGroups(componentIds: ReadonlyArray<string>, search = '', technical = false): ReadonlyArray<ComponentOptionGroup> {
  const needle = search.trim().toLowerCase();
  const groups = new Map<string, { id: string; label: string }[]>();
  for (const id of [...new Set(componentIds)].sort()) {
    const part = AURA_PARTS[partOfComponent(id)].label;
    const label = technical ? `${componentPlainName(id)} (${id})` : componentPlainName(id);
    if (needle && !`${part} ${label} ${id}`.toLowerCase().includes(needle)) continue;
    const bucket = groups.get(part);
    if (bucket) bucket.push({ id, label });
    else groups.set(part, [{ id, label }]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, options]) => ({ label, options }));
}
