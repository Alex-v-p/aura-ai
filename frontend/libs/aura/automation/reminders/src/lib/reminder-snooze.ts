import { shortWhen } from './reminder-format';

export type SnoozeOptionId = 'hour' | 'tonight' | 'tomorrow' | 'custom';

export interface SnoozeOption {
  readonly id: SnoozeOptionId;
  readonly label: string;
  /** Time shown at the end of the menu row ("17:00", "Fri 09:00"); empty for the custom picker. */
  readonly hint: string;
  /** When the reminder moves to; null for "Pick a date and time…". */
  readonly at: Date | null;
}

export const TONIGHT_HOUR = 20;
export const TOMORROW_MORNING_HOUR = 9;

/**
 * Snooze choices at `now`: In 1 hour, Tonight 20:00 (hidden once 20:00 has passed),
 * Tomorrow morning 09:00, and Pick a date and time….
 */
export function snoozeOptions(now: Date): ReadonlyArray<SnoozeOption> {
  const inHour = new Date(now.getTime() + 60 * 60 * 1000);
  inHour.setSeconds(0, 0);
  const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), TONIGHT_HOUR, 0, 0, 0);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, TOMORROW_MORNING_HOUR, 0, 0, 0);
  const options: SnoozeOption[] = [{ id: 'hour', label: 'In 1 hour', hint: shortWhen(inHour, now), at: inHour }];
  // Tonight is hidden once 20:00 has passed.
  if (tonight.getTime() > now.getTime()) options.push({ id: 'tonight', label: 'Tonight', hint: shortWhen(tonight, now), at: tonight });
  options.push({ id: 'tomorrow', label: 'Tomorrow morning', hint: shortWhen(tomorrow, now), at: tomorrow });
  options.push({ id: 'custom', label: 'Pick a date and time…', hint: '', at: null });
  return options;
}
