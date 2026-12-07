import type { PlanneryClient } from '../client';
import { unwrap } from '../errors';
import type { StepOp } from '../schemas';
import type { ApplyStepOpsResult, SetPlanResult } from './types';

export interface SetPlanInput {
  taskId: string;
  goal?: string | null;
  steps: string[];
}

/** Creates the plan or REPLACES the existing one; `replaced` holds the old plan. */
export async function setPlan(
  client: PlanneryClient,
  userId: string,
  input: SetPlanInput,
): Promise<SetPlanResult> {
  const data = unwrap(
    await client.rpc('set_plan', {
      p_task_id: input.taskId,
      p_goal: input.goal ?? '',
      p_steps: input.steps,
      p_user_id: userId,
    }),
  );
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
