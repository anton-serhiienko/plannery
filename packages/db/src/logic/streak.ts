import { addDays, type IsoDate } from './dates';
import { isScheduledOn } from './schedule';

export interface StreakInput {
  /** Local dates on which the task was marked done. */
  doneDates: Iterable<IsoDate>;
  /** Dates skipped on purpose: they neither extend nor break the streak. */
  skippedDates?: Iterable<IsoDate>;
  scheduleDays: readonly number[];
  today: IsoDate;
  /** Safety bound for the backwards walk. */
  maxLookbackDays?: number;
}

/**
 * Number of consecutive scheduled days ending today (or yesterday) that were done.
 * - Unscheduled and skipped days are ignored: they neither extend nor break the streak.
 * - Today not being done yet does not break the streak; the day is still in progress.
 */
export function computeStreak({
  doneDates,
  skippedDates = [],
  scheduleDays,
  today,
  maxLookbackDays = 1000,
}: StreakInput): number {
  const done = new Set(doneDates);
  const skipped = new Set(skippedDates);
  let streak = 0;
  let date = today;

  if (isScheduledOn(scheduleDays, today) && !done.has(today)) {
    date = addDays(today, -1);
  }

  for (let i = 0; i < maxLookbackDays; i += 1) {
    if (isScheduledOn(scheduleDays, date) && !skipped.has(date)) {
      if (!done.has(date)) break;
      streak += 1;
    }
    date = addDays(date, -1);
  }
  return streak;
}
