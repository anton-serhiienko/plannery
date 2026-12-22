import type { PlanneryClient } from '../client';
import { DbError, unwrap } from '../errors';
import { toHhMm } from '../logic/dates';
import { currentStep, planProgress } from '../logic/plan';
import { describeSchedule, normalizeSchedule, type ScheduleInput } from '../logic/schedule';
import type { Plan, PlanStep, TaskWithPlan } from './types';

const TASK_SELECT =
  'id, title, duration_min, limit_min, schedule_days, times_per_week, remind_at, is_active, created_at, updated_at, ' +
  'plans(id, goal, starts_on, updated_at, plan_steps(id, position, description, status, done_at))';

interface RawPlan {
  id: string;
  goal: string | null;
  starts_on: string | null;
  updated_at: string;
  plan_steps: PlanStep[];
}

interface RawTask {
  id: string;
  title: string;
  duration_min: number | null;
  limit_min: number | null;
  schedule_days: number[];
  times_per_week: number | null;
  remind_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  plans: RawPlan | RawPlan[] | null;
}

function toTaskWithPlan(raw: RawTask): TaskWithPlan {
  const rawPlan = Array.isArray(raw.plans) ? (raw.plans[0] ?? null) : raw.plans;
  const plan: Plan | null = rawPlan
    ? {
        id: rawPlan.id,
        goal: rawPlan.goal,
        starts_on: rawPlan.starts_on,
        updated_at: rawPlan.updated_at,
        steps: [...rawPlan.plan_steps].sort((a, b) => a.position - b.position),
      }
    : null;
  const steps = plan?.steps ?? [];
  return {
    id: raw.id,
    title: raw.title,
    duration_min: raw.duration_min,
    limit_min: raw.limit_min,
    schedule_days: raw.schedule_days,
    schedule: describeSchedule(raw.schedule_days),
    times_per_week: raw.times_per_week,
    remind_at: raw.remind_at === null ? null : toHhMm(raw.remind_at),
    is_active: raw.is_active,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
    plan,
    current_step: currentStep(steps),
    progress: planProgress(steps),
  };
}

export async function listTasks(
  client: PlanneryClient,
  userId: string,
  options: { includeInactive?: boolean } = {},
): Promise<TaskWithPlan[]> {
  let query = client.from('tasks').select(TASK_SELECT).eq('user_id', userId);
  if (!options.includeInactive) query = query.eq('is_active', true);
  const rows = unwrap(await query.order('created_at').returns<RawTask[]>());
  return rows.map(toTaskWithPlan);
}

export async function getTask(
  client: PlanneryClient,
  userId: string,
  taskId: string,
): Promise<TaskWithPlan> {
  const result = await client
    .from('tasks')
    .select(TASK_SELECT)
    .eq('user_id', userId)
    .eq('id', taskId)
    .maybeSingle<RawTask>();
  if (result.error === null && result.data === null) {
    throw new DbError('not_found', `Task ${taskId} not found`, 'P0002');
  }
  return toTaskWithPlan(unwrap(result));
}

export interface CreateTaskInput {
  title: string;
  duration_min?: number | null;
  /** Daily time cap in minutes; null = no limit. */
  limit_min?: number | null;
  schedule?: ScheduleInput;
  /** Weekly goal on any of the scheduled days; null = every scheduled day. */
  times_per_week?: number | null;
  /** Local "HH:MM" of a reminder about this task; null = none. */
  remind_at?: string | null;
}

export async function createTask(
  client: PlanneryClient,
  userId: string,
  input: CreateTaskInput,
): Promise<TaskWithPlan> {
  const row = unwrap(
    await client
      .from('tasks')
      .insert({
        user_id: userId,
        title: input.title.trim(),
        duration_min: input.duration_min ?? null,
        limit_min: input.limit_min ?? null,
        schedule_days: normalizeSchedule(input.schedule ?? 'daily'),
        times_per_week: input.times_per_week ?? null,
        remind_at: input.remind_at ?? null,
      })
      .select('id')
      .single(),
  );
  return getTask(client, userId, row.id);
}

export interface UpdateTaskInput {
  title?: string;
  duration_min?: number | null;
  /** Daily time cap in minutes; null = no limit. */
  limit_min?: number | null;
  schedule?: ScheduleInput;
  /** Weekly goal on any of the scheduled days; null = every scheduled day. */
  times_per_week?: number | null;
  /** Local "HH:MM" of a reminder about this task; null = none. */
  remind_at?: string | null;
  is_active?: boolean;
}

export async function updateTask(
  client: PlanneryClient,
  userId: string,
  taskId: string,
  patch: UpdateTaskInput,
): Promise<{ before: TaskWithPlan; after: TaskWithPlan }> {
  const before = await getTask(client, userId, taskId);
  const update: {
    title?: string;
    duration_min?: number | null;
    limit_min?: number | null;
    schedule_days?: number[];
    times_per_week?: number | null;
    remind_at?: string | null;
    is_active?: boolean;
  } = {};
  if (patch.title !== undefined) update.title = patch.title.trim();
  if (patch.duration_min !== undefined) update.duration_min = patch.duration_min;
  if (patch.limit_min !== undefined) update.limit_min = patch.limit_min;
  if (patch.schedule !== undefined) update.schedule_days = normalizeSchedule(patch.schedule);
  if (patch.times_per_week !== undefined) update.times_per_week = patch.times_per_week;
  if (patch.remind_at !== undefined) update.remind_at = patch.remind_at;
  if (patch.is_active !== undefined) update.is_active = patch.is_active;
  if (Object.keys(update).length === 0) {
    throw new DbError('invalid_input', 'Nothing to update');
  }
  unwrap(
    await client
      .from('tasks')
      .update(update)
      .eq('user_id', userId)
      .eq('id', taskId)
      .select('id')
      .single(),
  );
  const after = await getTask(client, userId, taskId);
  return { before, after };
}

/** Permanently deletes a task with its plan and history. Returns what was deleted. */
export async function deleteTask(
  client: PlanneryClient,
  userId: string,
  taskId: string,
): Promise<TaskWithPlan> {
  const before = await getTask(client, userId, taskId);
  unwrap(
    await client.from('tasks').delete().eq('user_id', userId).eq('id', taskId).select('id').single(),
  );
  return before;
}
