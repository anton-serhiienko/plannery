import type { DayEffort, SkipReason } from '@plannery/db';
import { addDays, describeSchedule, type IsoDate, type Pause } from '@plannery/db/logic';

const WEEKDAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

function utc(date: IsoDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** "понедельник, 7 декабря" */
export function formatDayLong(date: IsoDate): string {
  return new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(utc(date));
}

/** "14 дек." (adds the year when it differs from `today`'s year) */
export function formatDayShort(date: IsoDate, today?: IsoDate): string {
  const sameYear = today === undefined || today.slice(0, 4) === date.slice(0, 4);
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(utc(date));
}

/** "Сегодня" / "Вчера" / "Завтра" or null. */
export function relativeDayLabel(date: IsoDate, today: IsoDate): string | null {
  if (date === today) return 'Сегодня';
  if (date === addDays(today, -1)) return 'Вчера';
  if (date === addDays(today, 1)) return 'Завтра';
  return null;
}

/** "Каждый день", "Пн, Ср", or with a weekly goal "3 раза в неделю (по будням)". */
export function scheduleLabel(days: readonly number[], timesPerWeek: number | null = null): string {
  if (timesPerWeek !== null) {
    const goal = `${timesPerWeek} ${pluralRu(timesPerWeek, 'раз', 'раза', 'раз')} в неделю`;
    const preset = describeSchedule(days);
    if (preset === 'daily') return goal;
    return `${goal} (${preset === 'weekdays' ? 'по будням' : scheduleLabel(days)})`;
  }
  const schedule = describeSchedule(days);
  if (schedule === 'daily') return 'Каждый день';
  if (schedule === 'weekdays') return 'По будням';
  return schedule.map((d) => WEEKDAY_SHORT[d - 1] ?? '?').join(', ');
}

export const WEEKDAYS = WEEKDAY_SHORT.map((label, i) => ({ value: i + 1, label }));

/** Reads the `days` checkboxes of a task form into ISO weekdays. */
export function parseScheduleDays(formData: FormData): number[] {
  return [...new Set(formData.getAll('days').map((v) => Number(v)))]
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
    .sort((a, b) => a - b);
}

/** One step per non-empty line; strips list markers like "1.", "-", "•". */
export function parseStepLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '').trim())
    .filter((line) => line.length > 0);
}

/** "23 дек. – 5 янв." or "с 23 дек., без даты окончания" */
export function pauseLabel(pause: Pause, today: IsoDate): string {
  const from = formatDayShort(pause.starts_on, today);
  return pause.ends_on === null
    ? `с ${from}, без даты окончания`
    : `${from} – ${formatDayShort(pause.ends_on, today)}`;
}

export const SKIP_LABELS: Record<SkipReason, string> = { sick: 'Болею', rest: 'Выходной', other: 'Другое' };
export const EFFORT_LABELS: Record<DayEffort, string> = { easy: 'Легко', normal: 'Нормально', hard: 'Тяжело' };

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** 90 -> "1 ч 30 мин", 60 -> "1 ч", 45 -> "45 мин" (same wording as the push messages). */
export function formatMinutes(min: number): string {
  const total = Math.max(0, Math.floor(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} мин`;
  return m === 0 ? `${h} ч` : `${h} ч ${m} мин`;
}
