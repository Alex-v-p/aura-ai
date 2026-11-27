import type {
  AlertAcknowledgementReason,
  AlertInstance,
  AlertRule,
  AnalyticsUnit,
  Incident,
  IncidentImpact,
  IncidentState,
  OperationalSeverity,
} from '@aura/observatory-api-client';
import type { AuraPillTone } from '@aura/shared/ui';
import { formatClockTime, formatCount, formatPercent, plural } from '../../ui/obs-format';
import { formatDurationMs } from '../../observatory-models';
import type { OperationsWorkspaceState } from '../operations/operations-workspace.store';

/**
 * Pure view-model logic for Problems › Alerts and Problems › Incidents (OBS-P-05..09, OBS-M-14/16/17).
 * Everything the templates show in words comes from here, so it can be tested without rendering.
 */

/** A time window; the Problems "When" filter (ObsPeriod) satisfies this shape. */
export interface LiveAlertsWindow {
  readonly from: string;
  readonly to: string;
}

// ---------------------------------------------------------------------------------------------
// Shared words

export const SEVERITY_OPTIONS: ReadonlyArray<OperationalSeverity> = ['info', 'warning', 'error', 'critical'];

const SEVERITY_LABELS: Record<OperationalSeverity, string> = { info: 'Info', warning: 'Warning', error: 'Error', critical: 'Critical' };
const SEVERITY_TONES: Record<OperationalSeverity, AuraPillTone> = { info: 'info', warning: 'warning', error: 'danger', critical: 'danger' };

export const severityLabel = (severity: OperationalSeverity): string => SEVERITY_LABELS[severity] ?? 'Unknown';
export const severityTone = (severity: OperationalSeverity): AuraPillTone => SEVERITY_TONES[severity] ?? 'neutral';

export interface AckReasonOption {
  readonly value: AlertAcknowledgementReason;
  readonly label: string;
  readonly hint: string;
}

/** Reason picker in plain words (coverage OBS-P-06), same order as the API enum. */
export const ACK_REASONS: ReadonlyArray<AckReasonOption> = [
  { value: 'investigating', label: "I'm looking into it", hint: "You're working on it now" },
  { value: 'known_issue', label: 'Known issue', hint: 'You know why and it will be fixed' },
  { value: 'accepted_risk', label: 'Fine for now', hint: 'You accept it as it is' },
  { value: 'false_positive', label: 'False alarm', hint: 'Nothing was actually wrong' },
];

export const ackReasonLabel = (reason: AlertAcknowledgementReason): string =>
  ACK_REASONS.find((option) => option.value === reason)?.label ?? 'Acknowledged';

export const isAckReason = (value: unknown): value is AlertAcknowledgementReason =>
  ACK_REASONS.some((option) => option.value === value);

/** Does [start, end] overlap the window? Invalid timestamps never hide a row. */
export function overlapsWindow(start: string, end: string, window: LiveAlertsWindow): boolean {
  const s = Date.parse(start);
  const e = Date.parse(end);
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if ([s, e, from, to].some(Number.isNaN)) return true;
  return e >= from && s <= to;
}

// ---------------------------------------------------------------------------------------------
// Alerts

export interface AlertRow {
  readonly instance: AlertInstance;
  readonly id: string;
  /** Readable rule name, or a plain fallback when the rule isn't loaded. */
  readonly name: string;
  readonly ruleId: string;
  readonly groupShort: string;
  readonly groupFull: string;
  readonly severity: string;
  readonly severityTone: AuraPillTone;
  readonly state: string;
  readonly stateTone: AuraPillTone;
  /** "Acknowledged" / "Acknowledged: Known issue" (the reason only when this session knows it). */
  readonly ackNote: string | null;
  readonly seen: string;
  readonly howOften: string;
  readonly firing: boolean;
  readonly paused: boolean;
  readonly acknowledged: boolean;
}

const STATE_WORDS: Record<AlertInstance['state'], { readonly label: string; readonly tone: AuraPillTone }> = {
  firing: { label: 'Firing', tone: 'danger' },
  recovered: { label: 'Recovered', tone: 'success' },
  stale: { label: 'Out of date', tone: 'warning' },
  partial: { label: 'Partly measured', tone: 'warning' },
  no_data: { label: 'No data', tone: 'neutral' },
  inconclusive: { label: 'Not sure yet', tone: 'neutral' },
};

/** Observed value with its unit in plain words ("4.8 s", "9%", "12"). */
export function formatObservedValue(value: number | null, unit: AnalyticsUnit): string {
  if (value === null || !Number.isFinite(value)) return 'No value measured';
  switch (unit) {
    case 'milliseconds': return formatDurationMs(value);
    case 'ratio': return formatPercent(value);
    case 'bytes': return value >= 1_048_576 ? `${(value / 1_048_576).toFixed(1)} MB` : value >= 1024 ? `${(value / 1024).toFixed(1)} KB` : `${formatCount(value)} bytes`;
    case 'score': return value.toFixed(2);
    default: return formatCount(value);
  }
}

const EVIDENCE_NOTES: Partial<Record<AlertInstance['evidenceState'], string>> = {
  partial: 'partly measured',
  missing: 'no measurements',
  stale: 'measurements out of date',
  incompatible: "measurements don't match the rule",
  unavailable: "measurements couldn't be read",
};

export function alertSeen(instance: AlertInstance): string {
  const value = formatObservedValue(instance.observedValue, instance.unit);
  const note = EVIDENCE_NOTES[instance.evidenceState];
  return note ? `${value} (${note})` : value;
}

export function alertHowOften(instance: AlertInstance, now: number = Date.now()): string {
  const times = plural(instance.occurrenceCount, 'time');
  if (instance.state === 'firing') return `${times} since ${formatClockTime(instance.firstObservedAt, now)}`;
  if (instance.state === 'recovered') return `${times}, last ${formatClockTime(instance.lastObservedAt, now)}`;
  return `${times}, last ${formatClockTime(instance.lastObservedAt, now)}`;
}

export function alertName(ruleId: string, rules: ReadonlyArray<AlertRule>): string {
  const rule = rules.find((item) => item.ruleId === ruleId);
  return rule?.name?.trim() || `Alert rule ${ruleId.slice(0, 8)}`;
}

/**
 * Rows for the alerts table: firing first, then the most recently seen. Firing alerts always show
 * (they are happening now); others show when they were seen in the selected period.
 */
export function alertRows(
  instances: ReadonlyArray<AlertInstance>,
  rules: ReadonlyArray<AlertRule>,
  window: LiveAlertsWindow | null,
  knownReasons: ReadonlyMap<string, AlertAcknowledgementReason> = new Map(),
  now: number = Date.now(),
): AlertRow[] {
  return instances
    .filter((instance) => instance.state === 'firing' || !window || overlapsWindow(instance.firstObservedAt, instance.lastObservedAt, window))
    .slice()
    .sort((a, b) => Number(b.state === 'firing') - Number(a.state === 'firing') || Date.parse(b.lastObservedAt) - Date.parse(a.lastObservedAt))
    .map((instance) => {
      const words = STATE_WORDS[instance.state] ?? { label: 'Unknown', tone: 'neutral' as const };
      const reason = knownReasons.get(instance.instanceId);
      return {
        instance,
        id: instance.instanceId,
        name: alertName(instance.rule.resourceId, rules),
        ruleId: instance.rule.resourceId,
        groupShort: `${instance.groupingId.slice(0, 8)}…`,
        groupFull: instance.groupingId,
        severity: severityLabel(instance.severity),
        severityTone: severityTone(instance.severity),
        state: instance.suppressed && instance.state === 'firing' ? 'Firing · paused' : instance.suppressed ? `${words.label} · paused` : words.label,
        stateTone: instance.suppressed ? 'neutral' : words.tone,
        ackNote: instance.acknowledged ? (reason ? `Acknowledged: ${ackReasonLabel(reason)}` : 'Acknowledged') : null,
        seen: alertSeen(instance),
        howOften: alertHowOften(instance, now),
        firing: instance.state === 'firing',
        paused: instance.suppressed,
        acknowledged: instance.acknowledged,
      };
    });
}

/** "2 firing · 1 of them paused" summary above the table. */
export function alertSummary(rows: ReadonlyArray<AlertRow>): string {
  const firing = rows.filter((row) => row.firing);
  if (!firing.length) return rows.length ? 'Nothing is firing right now.' : '';
  const paused = firing.filter((row) => row.paused).length;
  return `${formatCount(firing.length)} firing${paused ? ` · ${formatCount(paused)} of them paused` : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Incidents

/** The lifecycle in order, for the progress line. */
export const INCIDENT_STEPS: ReadonlyArray<IncidentState> = ['open', 'investigating', 'mitigated', 'resolved', 'closed'];

const INCIDENT_STATE_LABELS: Record<IncidentState, string> = {
  open: 'Open',
  investigating: 'Looking into it',
  mitigated: 'Worked around',
  resolved: 'Fixed',
  closed: 'Closed',
};
const INCIDENT_STATE_TONES: Record<IncidentState, AuraPillTone> = {
  open: 'danger',
  investigating: 'warning',
  mitigated: 'info',
  resolved: 'success',
  closed: 'neutral',
};

export const incidentStateLabel = (state: IncidentState): string => INCIDENT_STATE_LABELS[state] ?? 'Unknown';
export const incidentStateTone = (state: IncidentState): AuraPillTone => INCIDENT_STATE_TONES[state] ?? 'neutral';

export interface ImpactOption {
  readonly value: IncidentImpact;
  readonly label: string;
}

export const IMPACT_OPTIONS: ReadonlyArray<ImpactOption> = [
  { value: 'none', label: 'None' },
  { value: 'limited', label: 'Limited: some things are slower' },
  { value: 'degraded', label: 'Degraded: some things fail' },
  { value: 'major', label: 'Major: a main feature is down' },
  { value: 'critical', label: 'Critical: Aura is unusable' },
];

export const impactLabel = (impact: IncidentImpact): string => IMPACT_OPTIONS.find((option) => option.value === impact)?.label ?? 'Unknown';

/** Allowed moves, exactly as the old workspace's nextStates(). Closed is final. */
export function nextIncidentStates(state: IncidentState): ReadonlyArray<IncidentState> {
  switch (state) {
    case 'open': return ['investigating', 'mitigated', 'resolved'];
    case 'investigating': return ['mitigated', 'resolved', 'open'];
    case 'mitigated': return ['investigating', 'resolved', 'open'];
    case 'resolved': return ['closed', 'investigating'];
    default: return [];
  }
}

export interface IncidentMove {
  readonly state: IncidentState;
  readonly label: string;
  /** A move back along the lifecycle (Back to Open, Reopen). */
  readonly back: boolean;
}

export function incidentMoves(state: IncidentState): IncidentMove[] {
  const from = INCIDENT_STEPS.indexOf(state);
  return nextIncidentStates(state).map((target) => {
    const back = INCIDENT_STEPS.indexOf(target) < from;
    const label = target === 'open'
      ? 'Back to Open'
      : state === 'resolved' && target === 'investigating'
        ? 'Reopen (Looking into it)'
        : incidentStateLabel(target);
    return { state: target, label, back };
  });
}

/** Toast after a move: "Status changed to Worked around" / "Moved back to Open". */
export function moveToast(target: IncidentState, back: boolean): string {
  return back ? `Moved back to ${incidentStateLabel(target)}` : `Status changed to ${incidentStateLabel(target)}`;
}

export interface LinkedAlert {
  readonly id: string;
  readonly name: string;
}

export interface IncidentCard {
  readonly incident: Incident;
  readonly id: string;
  readonly title: string;
  readonly severity: string;
  readonly severityTone: AuraPillTone;
  readonly state: string;
  readonly stateTone: AuraPillTone;
  readonly stepIndex: number;
  readonly impact: string;
  readonly opened: string;
  readonly linkedAlerts: ReadonlyArray<LinkedAlert>;
  readonly moves: ReadonlyArray<IncidentMove>;
  readonly terminal: boolean;
}

function openedLine(incident: Incident, linkedCount: number, now: number): string {
  const parts = [`Opened ${formatClockTime(incident.createdAt, now)}`];
  if (incident.state === 'closed') parts.push(`closed ${formatClockTime(incident.updatedAt, now)}`);
  else if (incident.updatedAt !== incident.createdAt) parts.push(`changed ${formatClockTime(incident.updatedAt, now)}`);
  if (linkedCount) parts.push(`${plural(linkedCount, 'alert')} linked`);
  return parts.join(' · ');
}

/**
 * Incident cards, newest first. Incidents that aren't closed always show; closed ones show when
 * they were active in the selected period.
 */
export function incidentCards(
  incidents: ReadonlyArray<Incident>,
  instances: ReadonlyArray<AlertInstance>,
  rules: ReadonlyArray<AlertRule>,
  window: LiveAlertsWindow | null,
  now: number = Date.now(),
): IncidentCard[] {
  return incidents
    .filter((incident) => incident.state !== 'closed' || !window || overlapsWindow(incident.createdAt, incident.updatedAt, window))
    .slice()
    .sort((a, b) => Number(a.state === 'closed') - Number(b.state === 'closed') || Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((incident) => {
      const linkedAlerts = incident.relatedAlerts.map((ref) => {
        const instance = instances.find((item) => item.instanceId === ref.resourceId);
        return { id: ref.resourceId, name: instance ? alertName(instance.rule.resourceId, rules) : 'An earlier alert' };
      });
      return {
        incident,
        id: incident.incidentId,
        title: incident.title,
        severity: severityLabel(incident.severity),
        severityTone: severityTone(incident.severity),
        state: incidentStateLabel(incident.state),
        stateTone: incidentStateTone(incident.state),
        stepIndex: INCIDENT_STEPS.indexOf(incident.state),
        impact: impactLabel(incident.impact),
        opened: openedLine(incident, linkedAlerts.length, now),
        linkedAlerts,
        moves: incidentMoves(incident.state),
        terminal: incident.state === 'closed',
      };
    });
}

export function incidentSummary(cards: ReadonlyArray<IncidentCard>): string {
  const open = cards.filter((card) => !card.terminal && card.incident.state !== 'resolved').length;
  const closed = cards.filter((card) => card.terminal).length;
  const fixed = cards.length - open - closed;
  const parts = [`${formatCount(open)} open`];
  if (fixed) parts.push(`${formatCount(fixed)} fixed`);
  if (closed) parts.push(`${formatCount(closed)} closed`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------------------------
// New incident form

export interface NewIncidentDraft {
  readonly title: string;
  readonly severity: OperationalSeverity;
  readonly impact: IncidentImpact;
  readonly alertIds: ReadonlySet<string>;
}

export interface FiringAlertOption {
  readonly id: string;
  readonly name: string;
  readonly severity: string;
}

export function firingAlertOptions(instances: ReadonlyArray<AlertInstance>, rules: ReadonlyArray<AlertRule>): FiringAlertOption[] {
  return instances
    .filter((instance) => instance.state === 'firing')
    .map((instance) => ({ id: instance.instanceId, name: alertName(instance.rule.resourceId, rules), severity: severityLabel(instance.severity) }));
}

export interface NewIncidentErrors {
  readonly title: string | null;
  readonly alerts: string | null;
}

/** Same rules as the store: a title and at least one firing alert that is still firing. */
export function validateNewIncident(draft: NewIncidentDraft, firing: ReadonlyArray<FiringAlertOption>): NewIncidentErrors {
  const title = draft.title.trim();
  const picked = firing.filter((option) => draft.alertIds.has(option.id)).length;
  return {
    title: !title ? 'Give the incident a short title.' : title.length > 160 ? 'Keep the title under 160 characters.' : null,
    alerts: !firing.length ? null : picked ? null : 'Pick at least one.',
  };
}

// ---------------------------------------------------------------------------------------------
// Loading and live updates

export type LiveAlertsView = 'loading' | 'error' | 'unauthorized' | 'ready';

/** What the panel shows overall: skeleton, full error, or the data (possibly with a banner). */
export function liveAlertsView(state: OperationsWorkspaceState, hasData: boolean): LiveAlertsView {
  if (state === 'unauthorized') return 'unauthorized';
  if (hasData) return 'ready';
  // Without this list, any settled state means its request failed (the store keeps it null).
  return state === 'loading' ? 'loading' : 'error';
}

export interface LiveBanner {
  readonly tone: 'warning' | 'danger' | 'info';
  readonly title: string;
  readonly message: string;
  readonly action: string | null;
}

/** Banner above the last good data when it may be out of date (design-summary section 4). */
export function liveBanner(state: OperationsWorkspaceState, hasData: boolean, scopeLoaded: boolean, lastUpdated: string | null, now: number = Date.now()): LiveBanner | null {
  if (!hasData) return null;
  const since = lastUpdated ? ` The list is from ${formatClockTime(lastUpdated, now)}.` : '';
  if (state === 'disconnected') return { tone: 'warning', title: 'Live updates are off', message: `New alerts won't appear by themselves.${since}`, action: 'Retry live updates' };
  if (state === 'stale' || state === 'error' || state === 'unavailable') return { tone: 'warning', title: "Couldn't refresh", message: `Showing the last version we loaded.${since}`, action: 'Try again' };
  if (!scopeLoaded) return { tone: 'danger', title: "Couldn't load this list", message: 'The rest of the Observatory loaded. Nothing was changed.', action: 'Try again' };
  if (state === 'partial' || state === 'rejected') return { tone: 'info', title: 'Some details are missing', message: 'Part of this list could not be loaded, so it may be incomplete.', action: 'Try again' };
  return null;
}
