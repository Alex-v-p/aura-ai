import type { AuraTab } from '@aura/shared/ui';
import {
  briefingDayLabel,
  briefingLocalDate,
  briefingTimeLabel,
  emptyBriefingDraft,
  isIanaTimeZone,
  type BriefingDraft,
  type BriefingOccurrence,
  type BriefingSchedule,
} from './briefing-models';

/** Automations hub tab strip (labels exact, route tabs match by prefix). */
export const AUTOMATIONS_HUB_TABS: ReadonlyArray<AuraTab> = [
  { id: 'reminders', label: 'Reminders', route: '/reminders' },
  { id: 'briefings', label: 'Briefings', route: '/briefings' },
  { id: 'workflows', label: 'Workflows', route: '/workflows' },
];
export const AUTOMATIONS_HUB_TITLE = 'Automations';
export const AUTOMATIONS_HUB_DESCRIPTION = 'Things Aura does for you on its own.';

export const DEFAULT_BRIEFING_NAME = 'Morning briefing';
export const DEFAULT_BRIEFING_TIME = '07:30';

const FALLBACK_TIME_ZONES = ['UTC', 'Europe/London', 'Europe/Dublin', 'Europe/Lisbon', 'Europe/Paris', 'Europe/Brussels', 'Europe/Amsterdam', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Athens', 'Europe/Helsinki', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Toronto', 'America/Sao_Paulo', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];

/** The device's IANA timezone (UTC when it is not an IANA zone), or '' when the browser cannot tell. */
export function deviceTimeZone(): string {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && isIanaTimeZone(zone) ? zone : 'UTC';
  } catch { return ''; }
}

/** Design defaults for a new briefing: "Morning briefing", 07:30, this device's timezone. The assistant is picked by the form once assistants load. */
export function defaultBriefingDraft(timeZone = deviceTimeZone()): BriefingDraft {
  return { ...emptyBriefingDraft(), displayName: DEFAULT_BRIEFING_NAME, localTime: DEFAULT_BRIEFING_TIME, timeZone };
}

/** Sorted timezone choices with the device zone (and the current value) always present. */
export function timeZoneOptions(device: string, current: string): ReadonlyArray<string> {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? FALLBACK_TIME_ZONES;
  const zones = new Set(supported.filter((zone) => isIanaTimeZone(zone)));
  zones.add('UTC');
  if (device) zones.add(device);
  if (current && isIanaTimeZone(current)) zones.add(current);
  return [...zones].sort((a, b) => a.localeCompare(b));
}

/** "Europe/Berlin" → "Berlin"; "UTC" stays. */
export function timeZoneCity(zone: string): string {
  if (!zone) return '';
  const last = zone.split('/').pop() ?? zone;
  return last.replaceAll('_', ' ');
}

function plusDays(now: Date, days: number): Date { return new Date(now.getTime() + days * 86_400_000); }

/** "today", "tomorrow" or "Fri 27 Nov" for an instant, relative to now, in the timezone. */
export function relativeDay(iso: string, timeZone: string | undefined, now = new Date()): string {
  const day = briefingLocalDate(iso, timeZone);
  if (day === briefingLocalDate(now.toISOString(), timeZone)) return 'today';
  if (day === briefingLocalDate(plusDays(now, 1).toISOString(), timeZone)) return 'tomorrow';
  return briefingDayLabel(iso, timeZone);
}

/** Footer line on the new-briefing form: "First one: tomorrow, Fri 27 Nov at 07:30." */
export function firstRunLabel(localTime: string, timeZone: string, now = new Date()): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime)) return '';
  const zone = timeZone && isIanaTimeZone(timeZone) ? timeZone : undefined;
  const nowTime = briefingTimeLabel(now.toISOString(), zone);
  if (localTime > nowTime) return `First one: today at ${localTime}.`;
  return `First one: tomorrow, ${briefingDayLabel(plusDays(now, 1).toISOString(), zone)} at ${localTime}.`;
}

/** Card line: "Every day at 07:30 · next tomorrow, 07:30", with "(London time)" when the zone is not this device's. */
export function scheduleTimeFact(schedule: BriefingSchedule, device = deviceTimeZone(), now = new Date()): string {
  const zone = schedule.cadence.timeZone;
  const suffix = zone && zone !== device ? ` (${timeZoneCity(zone)} time)` : '';
  const base = `Every day at ${schedule.cadence.localTime}${suffix}`;
  if (schedule.status !== 'active' || !schedule.nextDueAt) return base;
  return `${base} · next ${relativeDay(schedule.nextDueAt, zone, now)}, ${briefingTimeLabel(schedule.nextDueAt, zone)}`;
}

function plural(count: number, one: string, many: string): string { return `${count} ${count === 1 ? one : many}`; }

/** Card line: "Work and Family calendars · 2 files · your reminders" (counts when names are unknown). */
export function scheduleSourcesFact(schedule: BriefingSchedule, calendarNames: ReadonlyMap<string, string>): string {
  const ids = schedule.sources.calendarIds;
  const names = ids.map((id) => calendarNames.get(id)).filter((name): name is string => Boolean(name));
  const named = (label: string, noun: string): string => /\bcalendars?$/i.test(label) ? label : `${label} ${noun}`;
  let calendars: string;
  if (names.length === ids.length && ids.length === 1) calendars = named(names[0], 'calendar');
  else if (names.length === ids.length && ids.length === 2) calendars = named(`${names[0]} and ${names[1]}`, 'calendars');
  else calendars = plural(ids.length, 'calendar', 'calendars');
  return [calendars, plural(schedule.sources.documentIds.length, 'file', 'files'), 'your reminders'].join(' · ');
}

/**
 * Card line about the newest occurrence. `undefined` = not loaded (show nothing), `null` = none yet.
 * Only states the API reports; no per-source reasons are invented.
 */
export function lastResultFact(schedule: BriefingSchedule, occurrence: BriefingOccurrence | null | undefined, now = new Date()): string {
  if (schedule.status === 'paused') return schedule.updatedAt ? `Paused since ${briefingDayLabel(schedule.updatedAt, schedule.cadence.timeZone || undefined)} · none until you resume` : 'Paused · none until you resume';
  if (occurrence === undefined) return '';
  if (occurrence === null) return 'No briefings yet';
  const zone = occurrence.timeZone || schedule.cadence.timeZone;
  const at = occurrence.finishedAt ?? occurrence.startedAt ?? occurrence.dueAt;
  const day = relativeDay(at, zone, now);
  const when = day === 'today' ? `at ${briefingTimeLabel(at, zone)}` : `${day === 'tomorrow' ? briefingDayLabel(at, zone) : day}, ${briefingTimeLabel(at, zone)}`;
  const subject = day === 'today' ? "Today's" : 'The last one';
  switch (occurrence.status) {
    case 'completed': return day === 'today' ? `Today's arrived ${when}` : `The last one arrived ${when}`;
    case 'partial': return `${subject} arrived partly: some sources couldn't be read`;
    case 'failed': return `${subject} didn't arrive`;
    case 'canceled': return `${subject} was stopped before it finished`;
    case 'skipped': return `${subject} was skipped`;
    case 'unknown': return `We're not sure ${day === 'today' ? "today's" : 'the last one'} arrived`;
    case 'admitted': case 'running': return 'Preparing your briefing…';
    default: return 'The first one is coming up';
  }
}

/** Plain per-field messages for the form (store keys → design wording). */
export function friendlyFieldError(key: string, message: string | undefined): string | null {
  if (!message) return null;
  switch (key) {
    case 'displayName': return message.startsWith('Use 80') ? 'Use 80 characters or fewer.' : 'Give this briefing a name.';
    case 'localTime': return 'Use a time like 07:30.';
    case 'timeZone': return 'Pick a timezone from the list.';
    case 'agentRevisionId': return message.includes('pinned tool policy') ? "That assistant changed and can't write briefings any more. Pick another one." : 'Pick an assistant.';
    case 'calendarIds': return 'Pick at least one calendar.';
    case 'documentIds': return 'Pick at least one ready file.';
    default: return message;
  }
}
