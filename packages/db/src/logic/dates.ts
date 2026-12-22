/** A calendar date in `YYYY-MM-DD` form, interpreted in the user's timezone. */
export type IsoDate = string;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_TIMEZONE = 'Europe/Kyiv';

export function isIsoDate(value: string): value is IsoDate {
  if (!ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

/** Local calendar date of `now` in the given IANA timezone. */
export function todayIn(timeZone: string, now: Date = new Date()): IsoDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function toUtcDate(date: IsoDate): Date {
  if (!isIsoDate(date)) throw new RangeError(`Invalid ISO date: ${date}`);
  return new Date(`${date}T00:00:00Z`);
}

/** Postgres time to a time input value: "17:00:00" -> "17:00". */
export function toHhMm(time: string): string {
  return time.slice(0, 5);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtcDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: IsoDate): number {
  const day = toUtcDate(date).getUTCDay(); // 0 = Sunday
  return day === 0 ? 7 : day;
}
