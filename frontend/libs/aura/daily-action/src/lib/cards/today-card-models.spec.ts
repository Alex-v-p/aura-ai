import { describe, expect, it } from 'vitest';
import { TODAY_TOAST, todaySnoozeChoices } from './today-card-models';

describe('todaySnoozeChoices', () => {
  it('offers In 1 hour, Tonight and Tomorrow morning in the afternoon', () => {
    const now = new Date(2026, 10, 26, 14, 20);
    const choices = todaySnoozeChoices(now);
    expect(choices.map((c) => c.label)).toEqual(['In 1 hour', 'Tonight', 'Tomorrow morning']);
    expect(choices.map((c) => c.timeLabel)).toEqual(['15:20', '20:00', 'Fri 09:00']);
    expect(new Date(choices[2].until).getDate()).toBe(27);
  });

  it('drops Tonight once it is 19:00 or later', () => {
    expect(todaySnoozeChoices(new Date(2026, 10, 26, 19, 5)).map((c) => c.option)).toEqual(['in-1-hour', 'tomorrow-morning']);
  });
});

describe('TODAY_TOAST', () => {
  it('words the snooze toast by option', () => {
    expect(TODAY_TOAST.snoozed('tonight', new Date(2026, 10, 26, 20, 0))).toBe('Snoozed until 20:00 tonight.');
    expect(TODAY_TOAST.snoozed('tomorrow-morning', new Date(2026, 10, 27, 9, 0))).toBe('Snoozed until tomorrow, 09:00.');
    expect(TODAY_TOAST.approved('Friday wrap-up')).toBe('Approved. "Friday wrap-up" will continue.');
  });
});
