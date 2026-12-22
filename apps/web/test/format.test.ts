import { describe, expect, it } from 'vitest';
import {
  formatDayLong,
  formatDayShort,
  formatMinutes,
  parseScheduleDays,
  parseStepLines,
  pluralRu,
  relativeDayLabel,
  scheduleLabel,
} from '../lib/format';

describe('date formatting', () => {
  it('formats long Russian dates independent of the machine timezone', () => {
    expect(formatDayLong('2026-12-07')).toBe('понедельник, 7 декабря');
    expect(formatDayShort('2026-12-14', '2026-12-07')).toBe('14 дек.');
    expect(formatDayShort('2027-01-02', '2026-12-07')).toBe('2 янв. 2027 г.');
  });

  it('labels nearby days', () => {
    expect(relativeDayLabel('2026-12-07', '2026-12-07')).toBe('Сегодня');
    expect(relativeDayLabel('2026-12-06', '2026-12-07')).toBe('Вчера');
    expect(relativeDayLabel('2026-12-08', '2026-12-07')).toBe('Завтра');
    expect(relativeDayLabel('2026-12-01', '2026-12-07')).toBeNull();
  });
});

describe('schedule', () => {
  it('describes presets and explicit days', () => {
    expect(scheduleLabel([1, 2, 3, 4, 5, 6, 7])).toBe('Каждый день');
    expect(scheduleLabel([1, 2, 3, 4, 5])).toBe('По будням');
    expect(scheduleLabel([5, 1, 3])).toBe('Пн, Ср, Пт');
    expect(scheduleLabel([1, 2, 3, 4, 5, 6, 7], 3)).toBe('3 раза в неделю');
    expect(scheduleLabel([1, 2, 3, 4, 5, 6, 7], 1)).toBe('1 раз в неделю');
    expect(scheduleLabel([1, 2, 3, 4, 5], 2)).toBe('2 раза в неделю (по будням)');
    expect(scheduleLabel([5, 1, 3], 2)).toBe('2 раза в неделю (Пн, Ср, Пт)');
  });

  it('parses weekday checkboxes', () => {
    const fd = new FormData();
    for (const v of ['5', '1', '1', '9', 'x']) fd.append('days', v);
    expect(parseScheduleDays(fd)).toEqual([1, 5]);
  });
});

describe('parseStepLines', () => {
  it('splits lines, drops blanks and list markers', () => {
    expect(parseStepLines('1. Артикли\n\n- ser/estar\r\n• Числа\n  2) Глаголы  \n')).toEqual([
      'Артикли',
      'ser/estar',
      'Числа',
      'Глаголы',
    ]);
  });

  it('keeps numbers that are part of the text', () => {
    expect(parseStepLines('20 новых слов')).toEqual(['20 новых слов']);
  });
});

describe('pluralRu', () => {
  it.each([
    [1, 'день'],
    [2, 'дня'],
    [5, 'дней'],
    [11, 'дней'],
    [21, 'день'],
    [112, 'дней'],
  ])('%i → %s', (n, expected) => {
    expect(pluralRu(n, 'день', 'дня', 'дней')).toBe(expected);
  });
});

describe('formatMinutes', () => {
  it('reads like the push messages', () => {
    expect(formatMinutes(0)).toBe('0 мин');
    expect(formatMinutes(45)).toBe('45 мин');
    expect(formatMinutes(60)).toBe('1 ч');
    expect(formatMinutes(90)).toBe('1 ч 30 мин');
    expect(formatMinutes(89.9)).toBe('1 ч 29 мин');
  });
});
