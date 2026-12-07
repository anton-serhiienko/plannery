import type { PlanneryClient } from '../client';
import { DbError, unwrap } from '../errors';
import type { IsoDate } from '../logic/dates';
import type { DayItem, MarkDoneResult } from './types';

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
  } = { p_task_id: input.taskId, p_user_id: userId };
  if (input.date !== undefined) args.p_date = input.date;
  if (input.done !== undefined) args.p_done = input.done;
  if (input.note !== undefined) args.p_note = input.note;

  const rows: MarkDoneResult[] = unwrap(await client.rpc('mark_done', args));
  const row = rows[0];
  if (!row) throw new DbError('unknown', 'mark_done returned no row');
  return row;
}
