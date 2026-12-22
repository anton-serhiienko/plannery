import type { IsoDate } from './dates';

/** A break from all tasks, both dates inclusive; `ends_on: null` = until further notice. */
export interface Pause {
  starts_on: IsoDate;
  ends_on: IsoDate | null;
}

export function isPausedOn(pauses: readonly Pause[], date: IsoDate): boolean {
  return pauses.some((p) => p.starts_on <= date && (p.ends_on === null || date <= p.ends_on));
}
