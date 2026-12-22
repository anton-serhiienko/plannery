import { describe, expect, it } from 'vitest';
import { computeStreak } from '../../src/logic/streak';

const DAILY = [1, 2, 3, 4, 5, 6, 7];
const WEEKDAYS = [1, 2, 3, 4, 5];
// 2026-12-07 is a Monday.

describe('computeStreak', () => {
  it('counts consecutive done days ending today', () => {
    expect(
      computeStreak({
        doneDates: ['2026-12-07', '2026-12-06', '2026-12-05', '2026-12-03'],
        scheduleDays: DAILY,
        today: '2026-12-07',
      }),
    ).toBe(3);
  });

  it('does not break the streak because today is not done yet', () => {
    expect(
      computeStreak({
        doneDates: ['2026-12-06', '2026-12-05'],
        scheduleDays: DAILY,
        today: '2026-12-07',
      }),
    ).toBe(2);
  });

  it('a missed scheduled day breaks the streak', () => {
    expect(
      computeStreak({ doneDates: ['2026-12-05'], scheduleDays: DAILY, today: '2026-12-07' }),
    ).toBe(0);
  });

  it('skips unscheduled days (weekend for a weekdays task)', () => {
    // Fri 12-04 and Thu 12-03 done, weekend not scheduled, Mon 12-07 done.
    expect(
      computeStreak({
        doneDates: ['2026-12-07', '2026-12-04', '2026-12-03'],
        scheduleDays: WEEKDAYS,
        today: '2026-12-07',
      }),
    ).toBe(3);
  });

  it('a skipped day neither breaks nor extends the streak', () => {
    expect(
      computeStreak({
        doneDates: ['2026-12-06', '2026-12-04'],
        skippedDates: ['2026-12-07', '2026-12-05'],
        scheduleDays: DAILY,
        today: '2026-12-07',
      }),
    ).toBe(2);
  });

  it('paused days are neutral, but a day done during a pause counts', () => {
    expect(
      computeStreak({
        doneDates: ['2026-12-06', '2026-12-04', '2026-12-01'],
        pauses: [{ starts_on: '2026-12-02', ends_on: '2026-12-05' }],
        scheduleDays: DAILY,
        today: '2026-12-07',
      }),
    ).toBe(3);
    expect(
      computeStreak({
        doneDates: ['2026-12-04'],
        pauses: [{ starts_on: '2026-12-05', ends_on: null }],
        scheduleDays: DAILY,
        today: '2026-12-07',
      }),
    ).toBe(1);
  });

  it('is zero with no history', () => {
    expect(computeStreak({ doneDates: [], scheduleDays: DAILY, today: '2026-12-07' })).toBe(0);
  });
});
