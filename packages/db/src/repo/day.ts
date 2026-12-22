import type { PlanneryClient } from '../client';
import { DbError, unwrap } from '../errors';
import type { IsoDate } from '../logic/dates';
import type { DayEffort, DayItem, MarkDoneResult, SkipDayResult, SkipReason } from './types';

/**
 * Tasks for a local date (default: today in the user's timezone).
 * For dates up to today this lazily creates/refreshes day entries.
 */
export async function getDay(
  client: PlanneryClient,
  userId: string,
  date?: IsoDate,
): Promise<DayItem[]> {
  const args: { p_user_id: string; p_date?: string } = { p_user_id: userId };
  if (date !== undefined) args.p_date = date;
  const rows: DayItem[] = unwrap(await client.rpc('get_day', args));
  return rows;
}

export interface MarkDoneInput {
  taskId: string;
  date?: IsoDate;
  /** false = un-mark. Default true. */
  done?: boolean;
  /** Omit to keep the existing note. */
  note?: string;
  /** Omit to keep the existing value. Ignored when un-marking. */
  effort?: DayEffort;
}

export interface SkipDayInput {
  taskId: string;
  date?: IsoDate;
  /** null = take the skip back. */
  reason: SkipReason | null;
  /** Omit to keep the existing note. */
  note?: string;
}

/** Skips a day on purpose: the plan does not move and the streak is kept. */
export async function skipDay(
  client: PlanneryClient,
  userId: string,
  input: SkipDayInput,
): Promise<SkipDayResult> {
  const args: {
    p_task_id: string;
    p_user_id: string;
    p_skip: boolean;
    p_reason?: SkipReason;
    p_date?: string;
    p_note?: string;
  } = { p_task_id: input.taskId, p_user_id: userId, p_skip: input.reason !== null };
  if (input.reason !== null) args.p_reason = input.reason;
  if (input.date !== undefined) args.p_date = input.date;
  if (input.note !== undefined) args.p_note = input.note;

  const rows: SkipDayResult[] = unwrap(await client.rpc('skip_day', args));
  const row = rows[0];
  if (!row) throw new DbError('unknown', 'skip_day returned no row');
  return row;
}

export async function markDone(
  client: PlanneryClient,
  userId: string,
  input: MarkDoneInput,
): Promise<MarkDoneResult> {
  const args: {
    p_task_id: string;
    p_user_id: string;
    p_date?: string;
    p_done?: boolean;
    p_note?: string;
    p_effort?: DayEffort;
  } = { p_task_id: input.taskId, p_user_id: userId };
  if (input.date !== undefined) args.p_date = input.date;
  if (input.done !== undefined) args.p_done = input.done;
  if (input.note !== undefined) args.p_note = input.note;
  if (input.effort !== undefined) args.p_effort = input.effort;

  const rows: MarkDoneResult[] = unwrap(await client.rpc('mark_done', args));
  const row = rows[0];
  if (!row) throw new DbError('unknown', 'mark_done returned no row');
  return row;
}

/** Tasks of the day still to do: neither done nor skipped. The number on the app icon. */
export function openCount(items: readonly Pick<DayItem, 'done' | 'skip_reason'>[]): number {
  return items.filter((i) => !i.done && i.skip_reason === null).length;
}
