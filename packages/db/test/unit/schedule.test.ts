import { describe, expect, it } from 'vitest';
import { describeSchedule, isScheduledOn, normalizeSchedule } from '../../src/logic/schedule';

describe('schedule', () => {
  it('expands presets', () => {
    expect(normalizeSchedule('daily')).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(normalizeSchedule('weekdays')).toEqual([1, 2, 3, 4, 5]);
  });

  it('sorts and de-duplicates explicit days', () => {
    expect(normalizeSchedule([5, 1, 3, 1])).toEqual([1, 3, 5]);
  });

  it('rejects invalid days', () => {
    expect(() => normalizeSchedule([])).toThrow(RangeError);
    expect(() => normalizeSchedule([0])).toThrow(RangeError);
    expect(() => normalizeSchedule([8])).toThrow(RangeError);
  });

  it('describes day lists back as presets when possible', () => {
    expect(describeSchedule([7, 6, 5, 4, 3, 2, 1])).toBe('daily');
    expect(describeSchedule([1, 2, 3, 4, 5])).toBe('weekdays');
    expect(describeSchedule([1, 3, 5])).toEqual([1, 3, 5]);
  });

  it('checks a date against the schedule', () => {
    expect(isScheduledOn([1, 2, 3, 4, 5], '2026-12-07')).toBe(true); // Mon
    expect(isScheduledOn([1, 2, 3, 4, 5], '2026-12-12')).toBe(false); // Sat
  });
});
