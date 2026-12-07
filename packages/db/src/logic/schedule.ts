import { isoWeekday, type IsoDate } from './dates';

export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const WEEKDAYS = [1, 2, 3, 4, 5] as const;

export type SchedulePreset = 'daily' | 'weekdays';
/** Either a preset or an explicit list of ISO weekdays (1 = Mon … 7 = Sun). */
export type ScheduleInput = SchedulePreset | readonly number[];

/** Converts a preset or day list into a sorted, de-duplicated list of ISO weekdays. */
export function normalizeSchedule(input: ScheduleInput): number[] {
  if (input === 'daily') return [...ALL_DAYS];
  if (input === 'weekdays') return [...WEEKDAYS];
  const days = [...new Set(input)].sort((a, b) => a - b);
  if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
    throw new RangeError('Schedule must contain ISO weekdays between 1 and 7');
  }
  return days;
}

/** Inverse of normalizeSchedule: returns a preset name when the days match one. */
export function describeSchedule(days: readonly number[]): ScheduleInput {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.join() === ALL_DAYS.join()) return 'daily';
  if (sorted.join() === WEEKDAYS.join()) return 'weekdays';
  return sorted;
}

export function isScheduledOn(days: readonly number[], date: IsoDate): boolean {
  return days.includes(isoWeekday(date));
}
