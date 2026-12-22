import type { PlanneryClient } from '../client';
import { unwrap } from '../errors';
import { DEFAULT_TIMEZONE, todayIn, type IsoDate } from '../logic/dates';
import { computeStreak } from '../logic/streak';
import { getTask } from './tasks';
import type { DayHistoryEntry, Review, TaskProgress } from './types';

export async function getUserTimezone(client: PlanneryClient, userId: string): Promise<string> {
  const row = unwrap(
    await client.from('profiles').select('timezone').eq('user_id', userId).maybeSingle(),
  );
  return row?.timezone ?? DEFAULT_TIMEZONE;
}

/** Every task between two local dates (inclusive). Default: the last 7 days; at most 92 days. */
export async function getReview(
  client: PlanneryClient,
  userId: string,
  period: { from?: IsoDate; to?: IsoDate } = {},
): Promise<Review> {
  const args: { p_user_id: string; p_from?: string; p_to?: string } = { p_user_id: userId };
  if (period.from !== undefined) args.p_from = period.from;
  if (period.to !== undefined) args.p_to = period.to;
  return unwrap(await client.rpc('get_review', args)) as unknown as Review;
}

export async function getProgress(
  client: PlanneryClient,
  userId: string,
  taskId: string,
  options: { recentLimit?: number; now?: Date } = {},
): Promise<TaskProgress> {
  const recentLimit = options.recentLimit ?? 10;
  const [task, timezone] = await Promise.all([
    getTask(client, userId, taskId),
    getUserTimezone(client, userId),
  ]);
  const today = todayIn(timezone, options.now);

  const [skippedRows, doneRows, recentRows, doneCount] = await Promise.all([
    client
      .from('day_entries')
      .select('date')
      .eq('user_id', userId)
      .eq('task_id', taskId)
      .not('skip_reason', 'is', null)
      .lte('date', today)
      .order('date', { ascending: false })
      .limit(1000),
    client
      .from('day_entries')
      .select('date')
      .eq('user_id', userId)
      .eq('task_id', taskId)
      .eq('done', true)
      .lte('date', today)
      .order('date', { ascending: false })
      .limit(1000),
    client
      .from('day_entries')
      .select('date, description_snapshot, done, note, done_at, skip_reason, effort')
      .eq('user_id', userId)
      .eq('task_id', taskId)
      .lte('date', today)
      .order('date', { ascending: false })
      .limit(recentLimit),
    client
      .from('day_entries')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('task_id', taskId)
      .eq('done', true),
  ]);

  const doneDates = unwrap(doneRows).map((r) => r.date);
  const recent: DayHistoryEntry[] = unwrap(recentRows).map((r) => ({
    date: r.date,
    description: r.description_snapshot,
    done: r.done,
    note: r.note,
    done_at: r.done_at,
    skip_reason: r.skip_reason,
    effort: r.effort,
  }));
  const skippedDates = unwrap(skippedRows).map((r) => r.date);
  if (doneCount.error) unwrap(doneCount);

  return {
    task: {
      id: task.id,
      title: task.title,
      duration_min: task.duration_min,
      limit_min: task.limit_min,
      schedule: task.schedule,
      is_active: task.is_active,
    },
    goal: task.plan?.goal ?? null,
    starts_on: task.plan?.starts_on ?? null,
    plan: task.progress,
    current_step: task.current_step,
    today,
    streak_days: computeStreak({ doneDates, skippedDates, scheduleDays: task.schedule_days, today }),
    done_days_total: doneCount.count ?? 0,
    recent,
  };
}
