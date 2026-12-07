import type { PlanneryClient } from '../client';
import { DbError, unwrap } from '../errors';
import type { IsoDate } from '../logic/dates';
import { getTask } from './tasks';
import type { StepOp } from '../schemas';
import type { ApplyStepOpsResult, Plan, SetPlanResult } from './types';

export interface SetPlanInput {
  taskId: string;
  goal?: string | null;
  steps: string[];
  /** First local date of the plan; omit/null to start immediately. */
  startsOn?: IsoDate | null;
}

/** Creates the plan or REPLACES the existing one; `replaced` holds the old plan. */
export async function setPlan(
  client: PlanneryClient,
  userId: string,
  input: SetPlanInput,
): Promise<SetPlanResult> {
  const args: {
    p_task_id: string;
    p_goal: string;
    p_steps: string[];
    p_user_id: string;
    p_starts_on?: string;
  } = { p_task_id: input.taskId, p_goal: input.goal ?? '', p_steps: input.steps, p_user_id: userId };
  if (input.startsOn) args.p_starts_on = input.startsOn;
  const data = unwrap(await client.rpc('set_plan', args));
  // Shape is produced by public.set_plan (see migration); jsonb is typed as Json.
  return data as unknown as SetPlanResult;
}

/** Applies insert/update/delete/move operations in order, atomically. */
export async function applyStepOps(
  client: PlanneryClient,
  userId: string,
  taskId: string,
  ops: StepOp[],
): Promise<ApplyStepOpsResult> {
  const data = unwrap(
    await client.rpc('apply_step_ops', {
      p_task_id: taskId,
      p_ops: ops,
      p_user_id: userId,
    }),
  );
  return data as unknown as ApplyStepOpsResult;
}

export interface UpdatePlanInput {
  goal?: string | null;
  /** null = start immediately. */
  startsOn?: IsoDate | null;
}

/** Changes the goal and/or start date of an existing plan without touching its steps. */
export async function updatePlan(
  client: PlanneryClient,
  userId: string,
  taskId: string,
  input: UpdatePlanInput,
): Promise<{ before: Plan; after: Plan }> {
  const task = await getTask(client, userId, taskId);
  if (!task.plan) {
    throw new DbError('not_found', `Task ${taskId} has no plan yet; create one with set_plan`, 'P0002');
  }
  const patch: { goal?: string | null; starts_on?: string | null } = {};
  if (input.goal !== undefined) patch.goal = input.goal?.trim() ? input.goal.trim() : null;
  if (input.startsOn !== undefined) patch.starts_on = input.startsOn;
  if (Object.keys(patch).length === 0) throw new DbError('invalid_input', 'Nothing to update');

  unwrap(
    await client
      .from('plans')
      .update(patch)
      .eq('user_id', userId)
      .eq('id', task.plan.id)
      .select('id')
      .single(),
  );
  const after = await getTask(client, userId, taskId);
  if (!after.plan) throw new DbError('unknown', 'Plan disappeared during update');
  return { before: task.plan, after: after.plan };
}
