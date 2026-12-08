import type { PlanneryClient } from '../client';
import { unwrap } from '../errors';
import { DEFAULT_TIMEZONE, todayIn } from '../logic/dates';
import { computeStreak } from '../logic/streak';
import { getTask } from './tasks';
import type { DayHistoryEntry, TaskProgress } from './types';

export async function getUserTimezone(client: PlanneryClient, userId: string): Promise<string> {
  const row = unwrap(
    await client.from('profiles').select('timezone').eq('user_id', userId).maybeSingle(),
  );
  return row?.timezone ?? DEFAULT_TIMEZONE;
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

  const [doneRows, recentRows, doneCount] = await Promise.all([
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
      .select('date, description_snapshot, done, note, done_at')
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
  }));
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
    streak_days: computeStreak({ doneDates, scheduleDays: task.schedule_days, today }),
    done_days_total: doneCount.count ?? 0,
    recent,
  };
}
