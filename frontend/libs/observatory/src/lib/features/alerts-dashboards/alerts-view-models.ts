import type {
  AlertInstance,
  AlertRule,
  AlertSuppression,
  Annotation,
  AnnotationTargetType,
  Dashboard,
  DashboardPreset,
  DashboardPresetKind,
  OperationalSeverity,
  OperationalWindow,
  RunStatus,
  RunSummary,
  Deployment,
  Incident,
} from '@aura/observatory-api-client';
import type { AuraPillTone, AuraTab } from '@aura/shared/ui';
import { formatClockTime, plural } from '../../ui/obs-format';
import type { OperationsWorkspaceData, OperationsWorkspaceState } from '../operations/operations-workspace.store';

/** Plain wording and view models for More › Alerts and dashboards (OBS-M-11 to OBS-M-18). */

export const ALERTS_HUB_ROUTE = '/more/alerts';
export const DASHBOARDS_ROUTE = '/more/alerts/dashboards';
export const QUIET_ROUTE = '/more/alerts/quiet';
export const NOTES_ROUTE = '/more/alerts/notes';
export const PROBLEMS_ALERTS_ROUTE = '/problems/alerts';
export const PROBLEMS_INCIDENTS_ROUTE = '/problems/incidents';
export const ACTIVITY_CHARTS_ROUTE = '/more/charts';
export const SAVED_VIEWS_ROUTE = '/more/charts/saved';

export type AlertsHubSection = 'dashboards' | 'quiet' | 'notes';

export interface AlertsHubCounts {
  readonly dashboards: number | null;
  readonly quiet: number | null;
  readonly notes: number | null;
}

/** Counts for the hub tabs: own dashboards, quiet periods in effect now, notes. Null until loaded. */
export function alertsHubCounts(data: OperationsWorkspaceData): AlertsHubCounts {
  return {
    dashboards: data.dashboards ? data.dashboards.items.length : null,
    quiet: data.suppressions ? data.suppressions.items.filter(isQuietPeriodInEffect).length : null,
    notes: data.annotations ? data.annotations.items.length : null,
  };
}

/**
 * Route tabs for the hub. On the hub itself (`/more/alerts`) the page opens on Dashboards, so the
 * Dashboards tab points at the hub with an exact match; elsewhere it points at the dashboards list.
 */
export function alertsHubTabs(counts: AlertsHubCounts, onHub: boolean): ReadonlyArray<AuraTab> {
  const count = (value: number | null) => (value === null ? undefined : value);
  return [
    { id: 'dashboards', label: 'Dashboards', route: onHub ? ALERTS_HUB_ROUTE : DASHBOARDS_ROUTE, exact: onHub, count: count(counts.dashboards) },
    { id: 'quiet', label: 'Quiet periods', route: QUIET_ROUTE, count: count(counts.quiet) },
    { id: 'notes', label: 'Notes', route: NOTES_ROUTE, count: count(counts.notes) },
  ];
}

export function hubSectionRoute(section: AlertsHubSection): string {
  return section === 'dashboards' ? DASHBOARDS_ROUTE : section === 'quiet' ? QUIET_ROUTE : NOTES_ROUTE;
}

/* ------------------------------------------------------------------ page-level state */

export type AlertsPageState = 'loading' | 'ready' | 'error' | 'stale' | 'signed-out';

/** Collapses the store state into what a page draws. Data that is already on screen stays. */
export function alertsPageState(state: OperationsWorkspaceState, hasData: boolean): AlertsPageState {
  if (state === 'unauthorized') return 'signed-out';
  if (state === 'loading') return hasData ? 'ready' : 'loading';
  if (state === 'disconnected' || state === 'stale') return hasData ? 'stale' : 'error';
  if (state === 'error' || state === 'unavailable') return hasData ? 'stale' : 'error';
  return 'ready';
}

/** "Showing what we had at 10:31 (12 min ago)." */
export function staleMessage(lastFetchedAt: string | null, now: number = Date.now()): string {
  if (!lastFetchedAt) return 'Showing what we had before updates stopped.';
  const minutes = Math.max(0, Math.floor((now - Date.parse(lastFetchedAt)) / 60_000));
  const age = minutes < 1 ? 'just now' : minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  return `Showing what we had at ${formatClockTime(lastFetchedAt, now)} (${age}).`;
}

/** True when one list the page needs could not be loaded while others could. */
export function sectionFailed(data: OperationsWorkspaceData, key: keyof OperationsWorkspaceData, state: OperationsWorkspaceState): boolean {
  return data[key] === null && state !== 'loading' && state !== 'unauthorized';
}

/* ------------------------------------------------------------------ wording helpers */

/** "today 08:20", "20 Nov, 09:00". */
export function dayTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'an unknown time';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'an unknown time';
  const today = new Date(now);
  const sameDay = at.toDateString() === today.toDateString();
  return sameDay ? `today ${formatClockTime(iso, now)}` : formatClockTime(iso, now);
}

/** "12 Nov" (or "today"). */
export function shortDate(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'an unknown day';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'an unknown day';
  if (at.toDateString() === new Date(now).toDateString()) return 'today';
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function severityLabel(severity: OperationalSeverity): string {
  return severity === 'info' ? 'Info' : severity === 'warning' ? 'Warning' : severity === 'error' ? 'Error' : 'Critical';
}

export function severityTone(severity: OperationalSeverity): AuraPillTone {
  return severity === 'info' ? 'info' : severity === 'warning' ? 'warning' : 'danger';
}

export function windowLabel(window: OperationalWindow | undefined): string {
  switch (window) {
    case 'fifteen_minutes': return 'last 15 minutes';
    case 'one_hour': return 'last hour';
    case 'six_hours': return 'last 6 hours';
    case 'twenty_four_hours': return 'last 24 hours';
    case 'seven_days': return 'last 7 days';
    case 'thirty_one_days': return 'last 31 days';
    default: return 'recent';
  }
}

/** "aura.research.web_page_reader" -> "Web page reader". The raw id stays available as a tooltip. */
export function partName(componentId: string | null | undefined): string {
  if (!componentId) return 'Unknown part';
  const last = componentId.split(/[./:]/).filter(Boolean).at(-1) ?? componentId;
  const words = last.replace(/[_-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : componentId;
}

export function runStatusLabel(status: RunStatus): string {
  switch (status) {
    case 'succeeded': return 'Succeeded';
    case 'failed': return 'Failed';
    case 'running': return 'Running';
    case 'queued': return 'Waiting';
    case 'cancelled': return 'Stopped';
    default: return 'Unknown';
  }
}

export function runStatusTone(status: RunStatus): AuraPillTone {
  return status === 'succeeded' ? 'success' : status === 'failed' ? 'danger' : status === 'running' || status === 'queued' ? 'info' : 'neutral';
}

/** Plain rule name for an alert rule id, falling back to a neutral phrase (ids stay under Advanced). */
export function ruleName(ruleId: string, rules: ReadonlyArray<AlertRule>): string {
  return rules.find((rule) => rule.ruleId === ruleId)?.name ?? 'An alert rule';
}

/* ------------------------------------------------------------------ alert rules (hub card) */

export interface AlertRuleRow {
  readonly id: string;
  readonly name: string;
  readonly severity: string;
  readonly severityTone: AuraPillTone;
  readonly on: boolean;
  readonly stateLabel: string;
  readonly version: string;
}

export function alertRuleRows(rules: ReadonlyArray<AlertRule>): ReadonlyArray<AlertRuleRow> {
  return [...rules]
    .sort((a, b) => Number(b.state === 'enabled') - Number(a.state === 'enabled') || a.name.localeCompare(b.name))
    .map((rule) => ({
      id: rule.ruleId,
      name: rule.name,
      severity: severityLabel(rule.severity),
      severityTone: severityTone(rule.severity),
      on: rule.state === 'enabled',
      stateLabel: rule.state === 'enabled' ? 'On' : 'Off',
      version: rule.ruleVersion,
    }));
}

/** Live alerts and incidents card on the hub. */
export function liveAlertsSummary(firing: number | null, openIncidents: number | null): string {
  if (firing === null && openIncidents === null) return 'See firing alerts and incidents in Problems.';
  const alerts = firing === null ? null : firing === 0 ? 'No alerts are firing' : `${plural(firing, 'alert is', 'alerts are')} firing`;
  const incidents = openIncidents === null || openIncidents === 0 ? null : `${plural(openIncidents, 'incident is', 'incidents are')} open`;
  const lead = [alerts, incidents].filter(Boolean).join(' and ');
  const tail = firing ? 'Acknowledge or pause them in Problems.' : 'Alerts show up in Problems when something needs a look.';
  return `${lead ? `${lead}. ` : ''}${tail}`;
}

/* ------------------------------------------------------------------ quiet periods (OBS-M-15) */

export function isQuietPeriodInEffect(suppression: AlertSuppression): boolean {
  return suppression.state === 'active' || suppression.state === 'scheduled';
}

export function quietCoversLabel(scope: AlertSuppression['scope']): string {
  return scope === 'group' ? 'This group of alerts' : scope === 'rule' ? 'This alert rule' : 'Just this alert';
}

export function quietReasonLabel(reason: AlertSuppression['reason']): string {
  switch (reason) {
    case 'maintenance': return 'Planned maintenance';
    case 'known_issue': return 'Known issue';
    case 'testing': return 'Testing a change';
    case 'noise_reduction': return 'Too many warnings';
  }
}

export interface QuietPeriodRow {
  readonly id: string;
  readonly what: string;
  readonly when: string;
  readonly covers: string;
  readonly why: string;
  readonly statusLabel: string;
  readonly statusTone: AuraPillTone;
  readonly canClear: boolean;
  readonly rawScope: string;
  readonly rawTarget: string;
  readonly suppression: AlertSuppression;
}

/** Name of what a quiet period pauses: the rule behind the rule, group or single alert. */
export function quietPeriodSubject(suppression: AlertSuppression, rules: ReadonlyArray<AlertRule>, instances: ReadonlyArray<AlertInstance>): string {
  const target = suppression.target;
  if (target.resourceType === 'alert_rule') return ruleName(target.resourceId, rules);
  const instance = target.resourceType === 'alert_instance'
    ? instances.find((item) => item.instanceId === target.resourceId)
    : instances.find((item) => item.groupingId === target.resourceId);
  if (instance) {
    const name = rules.find((rule) => rule.ruleId === instance.rule.resourceId)?.name;
    if (name) return name;
  }
  return target.resourceType === 'alert_group' ? 'A group of alerts' : 'One alert';
}

export function quietPeriodWhen(suppression: AlertSuppression, now: number = Date.now()): string {
  const start = dayTime(suppression.startsAt, now);
  const end = suppression.endsAt ? dayTime(suppression.endsAt, now) : null;
  switch (suppression.state) {
    case 'scheduled': return `Starts ${start} · ${end ? `until ${end}` : 'until you clear it'}`;
    case 'active': return `Paused ${start} · ${end ? `until ${end}` : 'until you clear it'}`;
    case 'expired': return `Paused ${start} · ${end ? `ended ${end}` : 'ended'}`;
    case 'cleared': return `Paused ${start} · cleared ${dayTime(suppression.clearedAt, now)}`;
  }
}

export function quietPeriodRows(
  suppressions: ReadonlyArray<AlertSuppression>,
  rules: ReadonlyArray<AlertRule>,
  instances: ReadonlyArray<AlertInstance>,
  now: number = Date.now(),
): ReadonlyArray<QuietPeriodRow> {
  const order = (item: AlertSuppression) => (item.state === 'active' ? 0 : item.state === 'scheduled' ? 1 : 2);
  return [...suppressions]
    .sort((a, b) => order(a) - order(b) || Date.parse(b.startsAt) - Date.parse(a.startsAt))
    .map((suppression) => {
      const status = suppression.state === 'active'
        ? { label: 'Paused', tone: 'warning' as const }
        : suppression.state === 'scheduled'
          ? { label: 'Starts later', tone: 'info' as const }
          : suppression.state === 'expired'
            ? { label: 'Ended', tone: 'neutral' as const }
            : { label: 'Cleared', tone: 'neutral' as const };
      return {
        id: suppression.suppressionId,
        what: quietPeriodSubject(suppression, rules, instances),
        when: quietPeriodWhen(suppression, now),
        covers: quietCoversLabel(suppression.scope),
        why: quietReasonLabel(suppression.reason),
        statusLabel: status.label,
        statusTone: status.tone,
        canClear: isQuietPeriodInEffect(suppression),
        rawScope: suppression.scope,
        rawTarget: suppression.target.resourceId,
        suppression,
      };
    });
}

/** "1 paused now · 2 earlier". */
export function quietPeriodsSummary(rows: ReadonlyArray<QuietPeriodRow>): string {
  const now = rows.filter((row) => row.canClear).length;
  const earlier = rows.length - now;
  return `${formatPlain(now)} paused now · ${formatPlain(earlier)} earlier`;
}

const formatPlain = (value: number): string => value.toLocaleString('en-GB');

/* ------------------------------------------------------------------ notes (OBS-M-18) */

export const NOTE_MAX_LENGTH = 2000;

export interface NoteTargetOption {
  readonly type: AnnotationTargetType;
  /** "A run": the picker choice. */
  readonly choice: string;
  /** "Run": the label in front of a note's subject. */
  readonly noun: string;
  /** "Which run?". */
  readonly question: string;
}

export const NOTE_TARGETS: ReadonlyArray<NoteTargetOption> = [
  { type: 'run', choice: 'A run', noun: 'Run', question: 'Which run?' },
  { type: 'deployment', choice: 'A release', noun: 'Release', question: 'Which release?' },
  { type: 'experiment', choice: 'An experiment', noun: 'Experiment', question: 'Which experiment?' },
  { type: 'regression', choice: 'A quality drop', noun: 'Quality drop', question: 'Which quality drop?' },
  { type: 'incident', choice: 'An incident', noun: 'Incident', question: 'Which incident?' },
];

export function noteTarget(type: AnnotationTargetType): NoteTargetOption {
  return NOTE_TARGETS.find((item) => item.type === type) ?? NOTE_TARGETS[0];
}

/** One pickable thing a note can be about. `version` is null when the list doesn't know it. */
export interface NoteSubjectOption {
  readonly id: string;
  readonly version: string | null;
  readonly label: string;
}

/** Readable labels for note subjects, keyed by `${type}:${id}`. */
export type NoteSubjectLabels = ReadonlyMap<string, string>;

export function noteSubjectKey(type: AnnotationTargetType, id: string): string {
  return `${type}:${id}`;
}

/** Things a note can be about, per type, from the lists the Observatory already has loaded. */
export function noteSubjectOptions(
  runs: ReadonlyArray<RunSummary>,
  deployments: ReadonlyArray<Deployment>,
  incidents: ReadonlyArray<Incident>,
  now: number = Date.now(),
): Readonly<Record<AnnotationTargetType, ReadonlyArray<NoteSubjectOption>>> {
  return {
    run: [...runs]
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .map((run) => ({
        id: run.runId,
        version: null,
        label: `${capitalize(dayTime(run.startedAt, now))} · ${partName(run.componentIds[0])} · ${runStatusLabel(run.status).toLowerCase()}`,
      })),
    deployment: [...deployments]
      .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
      .map((deployment) => ({ id: deployment.deploymentId, version: null, label: `${deployment.deploymentId} · ${deployment.environment}` })),
    experiment: [],
    regression: [],
    incident: [...incidents]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((incident) => ({ id: incident.incidentId, version: incident.incidentVersion, label: incident.title })),
  };
}

/** Readable labels for every option, for the note list. */
export function noteSubjectLabels(options: Readonly<Record<AnnotationTargetType, ReadonlyArray<NoteSubjectOption>>>): NoteSubjectLabels {
  const labels = new Map<string, string>();
  for (const type of Object.keys(options) as AnnotationTargetType[]) {
    for (const option of options[type]) labels.set(noteSubjectKey(type, option.id), option.label);
  }
  return labels;
}

/** Only incident notes can be checked and saved by the Observatory today (backend gap). */
export function noteTypeSupported(type: AnnotationTargetType): boolean {
  return type === 'incident';
}

const capitalize = (value: string): string => (value ? value[0].toUpperCase() + value.slice(1) : value);

export interface NoteRow {
  readonly id: string;
  readonly text: string;
  readonly long: boolean;
  readonly meta: string;
  readonly rawTarget: string;
  readonly annotation: Annotation;
}

export function noteRows(annotations: ReadonlyArray<Annotation>, labels: NoteSubjectLabels, now: number = Date.now()): ReadonlyArray<NoteRow> {
  return [...annotations]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((annotation) => {
      const target = annotation.target;
      const subject = labels.get(noteSubjectKey(target.targetType, target.targetId)) ?? `${noteTarget(target.targetType).noun.toLowerCase()} you picked`;
      return {
        id: annotation.annotationId,
        text: annotation.text,
        long: annotation.text.length > 240 || annotation.text.split('\n').length > 3,
        meta: `${noteTarget(target.targetType).noun} · ${subject} · ${dayTime(annotation.createdAt, now)}`,
        rawTarget: `${target.targetType} ${target.targetId} version ${target.targetVersion}`,
        annotation,
      };
    });
}

/** First line of a note for the delete dialog, cut at ~80 characters. */
export function noteExcerpt(text: string, max = 80): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export interface NoteDraftErrors {
  readonly subject: string | null;
  readonly version: string | null;
  readonly text: string | null;
}

export function validateNoteDraft(targetId: string, targetVersion: string, text: string): NoteDraftErrors {
  const trimmed = text.trim();
  return {
    subject: targetId.trim() ? null : 'Choose what the note is about.',
    version: targetVersion.trim() ? null : 'Fill in the version under Advanced.',
    text: !trimmed ? 'Write the note first.' : trimmed.length > NOTE_MAX_LENGTH ? `Keep the note under ${NOTE_MAX_LENGTH.toLocaleString('en-GB')} characters.` : null,
  };
}

export function hasNoteErrors(errors: NoteDraftErrors): boolean {
  return !!(errors.subject || errors.version || errors.text);
}

/* ------------------------------------------------------------------ dashboards (OBS-M-12) */

export const DASHBOARDS_PAGE_SIZE = 20;

export interface DashboardRow {
  readonly id: string;
  readonly name: string;
  readonly meta: string;
  readonly firstPanel: string | null;
  readonly route: string;
  readonly version: string;
}

/** Own dashboards, newest first; one row per dashboard (the newest version wins). */
export function dashboardRows(dashboards: ReadonlyArray<Dashboard>, now: number = Date.now()): ReadonlyArray<DashboardRow> {
  return latestDashboards(dashboards)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((dashboard) => ({
      id: dashboard.dashboardId,
      name: dashboard.name,
      meta: `${plural(dashboard.panels.length, 'panel')} · Made ${shortDate(dashboard.createdAt, now)}`,
      firstPanel: [...dashboard.panels].sort((a, b) => a.position - b.position)[0]?.title ?? null,
      route: `${DASHBOARDS_ROUTE}/${encodeURIComponent(dashboard.dashboardId)}`,
      version: dashboard.dashboardVersion,
    }));
}

export function latestDashboards(dashboards: ReadonlyArray<Dashboard>): Dashboard[] {
  const byId = new Map<string, Dashboard>();
  for (const dashboard of dashboards) {
    const current = byId.get(dashboard.dashboardId);
    if (!current || Date.parse(dashboard.createdAt) >= Date.parse(current.createdAt)) byId.set(dashboard.dashboardId, dashboard);
  }
  return [...byId.values()];
}

export function presetDescription(kind: DashboardPresetKind): string {
  switch (kind) {
    case 'system': return 'How each part of Aura is doing, hour by hour.';
    case 'agent': return 'How Aura\'s assistants are answering.';
    case 'module': return 'How one part of Aura is doing.';
    case 'model': return 'How the AI models are doing: speed and failures.';
    case 'regression': return 'Checks that got worse and what was decided about them.';
  }
}

export interface PresetCard {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly panels: string;
  readonly route: string;
  readonly kind: string;
  readonly version: string;
}

export function presetCards(presets: ReadonlyArray<DashboardPreset>): ReadonlyArray<PresetCard> {
  return presets.map((preset) => ({
    id: preset.presetId,
    name: preset.name,
    description: presetDescription(preset.kind),
    panels: plural(preset.panels.length, 'panel'),
    route: `${DASHBOARDS_ROUTE}/${encodeURIComponent(preset.presetId)}`,
    kind: preset.kind,
    version: preset.presetVersion,
  }));
}

export interface NewDashboardErrors {
  readonly name: string | null;
  readonly query: string | null;
}

export function validateNewDashboard(name: string, queryKey: string): NewDashboardErrors {
  return {
    name: name.trim() ? (name.trim().length > 120 ? 'Keep the name under 120 characters.' : null) : 'Give the dashboard a name.',
    query: queryKey ? null : 'Choose a saved view for the first panel.',
  };
}

export function savedQueryKey(queryId: string, queryVersion: string): string {
  return `${queryId}|${queryVersion}`;
}

export function parseSavedQueryKey(key: string): { readonly queryId: string; readonly queryVersion: string } | null {
  const [queryId, queryVersion] = key.split('|');
  return queryId && queryVersion ? { queryId, queryVersion } : null;
}
