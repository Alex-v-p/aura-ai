import { describe, expect, it } from 'vitest';
import type { BriefingOccurrence, BriefingSchedule } from './briefing-models';
import { defaultBriefingDraft, firstRunLabel, friendlyFieldError, lastResultFact, scheduleSourcesFact, scheduleTimeFact, timeZoneCity, timeZoneOptions } from './briefing-format';

const schedule = { id: 's', status: 'active', cadence: { kind: 'daily', localTime: '07:30', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: ['a', 'b'], documentIds: ['d'] }, nextDueAt: '2026-11-27T06:30:00Z' } as unknown as BriefingSchedule;
const now = new Date('2026-11-26T12:00:00Z');
const occurrence = (status: string, finishedAt: string | null = '2026-11-26T06:31:00Z') => ({ id: 'o', status, dueAt: '2026-11-26T06:30:00Z', finishedAt, startedAt: null, timeZone: 'Europe/Berlin' }) as unknown as BriefingOccurrence;

describe('briefing format', () => {
  it('builds the design defaults', () => {
    expect(defaultBriefingDraft('Europe/Berlin')).toMatchObject({ displayName: 'Morning briefing', localTime: '07:30', timeZone: 'Europe/Berlin', calendarIds: [], documentIds: [] });
  });

  it('says when the first one runs', () => {
    expect(firstRunLabel('07:30', 'Europe/Berlin', now)).toBe('First one: tomorrow, Fri 27 Nov at 07:30.');
    expect(firstRunLabel('20:00', 'Europe/Berlin', now)).toBe('First one: today at 20:00.');
    expect(firstRunLabel('bad', 'Europe/Berlin', now)).toBe('');
  });

  it('describes time, sources and the last result in plain words', () => {
    expect(scheduleTimeFact(schedule, 'Europe/Berlin', now)).toBe('Every day at 07:30 · next tomorrow, 07:30');
    expect(scheduleTimeFact(schedule, 'Europe/London', now)).toBe('Every day at 07:30 (Berlin time) · next tomorrow, 07:30');
    expect(scheduleTimeFact({ ...schedule, status: 'paused' } as BriefingSchedule, 'Europe/Berlin', now)).toBe('Every day at 07:30');
    expect(scheduleTimeFact({ ...schedule, status: 'paused', cadence: { ...schedule.cadence, localTime: '07:30:00' } } as BriefingSchedule, 'Europe/Berlin', now)).toBe('Every day at 07:30');
    expect(scheduleSourcesFact(schedule, new Map([['a', 'Work'], ['b', 'Family']]))).toBe('Work and Family calendars · 1 file · your reminders');
    expect(scheduleSourcesFact(schedule, new Map())).toBe('2 calendars · 1 file · your reminders');
    expect(lastResultFact(schedule, occurrence('completed'), now)).toBe("Today's arrived at 07:31");
    expect(lastResultFact(schedule, occurrence('failed'), now)).toBe("Today's didn't arrive");
    expect(lastResultFact(schedule, occurrence('running', null), now)).toBe('Preparing your briefing…');
    expect(lastResultFact(schedule, null, now)).toBe('No briefings yet');
    expect(lastResultFact(schedule, undefined, now)).toBe('');
    expect(lastResultFact({ ...schedule, status: 'paused' } as BriefingSchedule, occurrence('completed'), now)).toBe('Paused · none until you resume');
    expect(lastResultFact({ ...schedule, status: 'paused', updatedAt: '2026-11-23T09:00:00Z' } as BriefingSchedule, null, now)).toBe('Paused · none until you resume');
  });

  it('lists timezones with the device zone and maps field errors to plain words', () => {
    expect(timeZoneOptions('Europe/Berlin', '')).toContain('Europe/Berlin');
    expect(timeZoneOptions('Europe/Berlin', '')).toContain('UTC');
    expect(timeZoneCity('America/New_York')).toBe('New York');
    expect(friendlyFieldError('localTime', 'Use a local time such as 08:00.')).toBe('Use a time like 07:30.');
    expect(friendlyFieldError('agentRevisionId', 'Choose an active revision with a valid pinned tool policy.')).toContain("can't write briefings");
    expect(friendlyFieldError('displayName', undefined)).toBeNull();
  });
});
