import type { Reminder } from '@aura/aura-api-client';
import type { ReminderSeries } from './reminder-models';
import { daysFrom, longDayLabel } from './reminder-format';

export type AgendaItem =
  | { readonly kind: 'reminder'; readonly reminder: Reminder }
  | { readonly kind: 'series'; readonly series: ReminderSeries };

export type AgendaGroupKey = 'today' | 'tomorrow' | 'week' | 'later' | 'paused';

export interface AgendaGroup {
  readonly key: AgendaGroupKey;
  readonly label: string;
  readonly items: ReadonlyArray<AgendaItem>;
}

export function agendaDate(item: AgendaItem): string {
  return item.kind === 'series' ? (item.series.nextOccurrence ?? '') : item.reminder.dueAt;
}

export function agendaItemId(item: AgendaItem): string {
  return item.kind === 'series' ? `series-${item.series.id}` : `reminder-${item.reminder.id}`;
}

function groupFor(dueAt: string, now: Date): AgendaGroupKey {
  const days = daysFrom(new Date(dueAt), now);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : days <= 7 ? 'week' : 'later';
}

/**
 * Upcoming agenda: Today / Tomorrow / Next week / Later / Paused, mixing one-off and repeating
 * rows. A one-off reminder that is a series' next occurrence (nextReminderId) is shown once,
 * as the repeating row. Past-due reminders fall under Today. Empty groups are dropped.
 */
export function buildAgenda(upcoming: ReadonlyArray<Reminder>, series: ReadonlyArray<ReminderSeries>, now: Date = new Date()): ReadonlyArray<AgendaGroup> {
  const groups: Record<AgendaGroupKey, AgendaItem[]> = { today: [], tomorrow: [], week: [], later: [], paused: [] };
  const seriesReminderIds = new Set(series.map((item) => item.nextReminderId).filter((id): id is string => Boolean(id)));
  for (const reminder of upcoming) {
    if (seriesReminderIds.has(reminder.id)) continue;
    groups[groupFor(reminder.dueAt, now)].push({ kind: 'reminder', reminder });
  }
  for (const item of series) {
    if (item.status === 'paused') { groups.paused.push({ kind: 'series', series: item }); continue; }
    if (item.status !== 'active' || !item.nextOccurrence) continue;
    groups[groupFor(item.nextOccurrence, now)].push({ kind: 'series', series: item });
  }
  const byDate = (a: AgendaItem, b: AgendaItem): number => agendaDate(a).localeCompare(agendaDate(b));
  (['today', 'tomorrow', 'week', 'later'] as const).forEach((key) => groups[key].sort(byDate));
  groups.paused.sort((a, b) => (a.kind === 'series' && b.kind === 'series' ? a.series.content.localeCompare(b.series.content) : 0));
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const labels: Record<AgendaGroupKey, string> = {
    today: `Today · ${longDayLabel(now)}`,
    tomorrow: `Tomorrow · ${longDayLabel(tomorrow)}`,
    week: 'Next week',
    later: 'Later',
    paused: 'Paused',
  };
  return (Object.keys(groups) as AgendaGroupKey[])
    .filter((key) => groups[key].length > 0)
    .map((key) => ({ key, label: labels[key], items: groups[key] }));
}

export function agendaCount(groups: ReadonlyArray<AgendaGroup>): number {
  return groups.reduce((total, group) => total + group.items.length, 0);
}

/** "Showing reminders up to Tue 15 Dec" needs the last dated row. */
export function lastAgendaDate(groups: ReadonlyArray<AgendaGroup>): string | null {
  const dated = groups.filter((group) => group.key !== 'paused').flatMap((group) => group.items.map(agendaDate)).filter(Boolean).sort();
  return dated.length ? dated[dated.length - 1] : null;
}
