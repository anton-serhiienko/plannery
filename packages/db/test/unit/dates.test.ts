import { describe, expect, it } from 'vitest';
import { addDays, isIsoDate, isoWeekday, todayIn } from '../../src/logic/dates';

describe('todayIn', () => {
  it('uses the local calendar date of the timezone, not UTC', () => {
    // 2026-12-07 22:30 UTC is already 2026-12-08 00:30 in Kyiv (UTC+2 in winter).
    const now = new Date('2026-12-07T22:30:00Z');
    expect(todayIn('Europe/Kyiv', now)).toBe('2026-12-08');
    expect(todayIn('UTC', now)).toBe('2026-12-07');
  });

  it('accepts the legacy Europe/Kiev alias', () => {
    const now = new Date('2026-07-01T21:30:00Z'); // UTC+3 in summer
    expect(todayIn('Europe/Kiev', now)).toBe('2026-07-02');
  });
});

describe('addDays / isoWeekday / isIsoDate', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('is not affected by DST changes', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
  });

  it('returns ISO weekdays (Mon=1 … Sun=7)', () => {
    expect(isoWeekday('2026-12-07')).toBe(1); // Monday
    expect(isoWeekday('2026-12-13')).toBe(7); // Sunday
  });

  it('validates real calendar dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('07.12.2026')).toBe(false);
  });
});
