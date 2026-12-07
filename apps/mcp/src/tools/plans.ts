import type { McpServer } from '@modelcontextprotocol/server';
import { applyStepOps, setPlan, stepDescriptionSchema, stepOpSchema } from '@plannery/db';
import { z } from 'zod';
import { jsonResult, resolveTaskId, safely, taskRefSchema, type ToolDeps } from './shared';

export function registerPlanTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'set_plan',
    {
      title: 'Create or replace plan',
      description:
        'Create the plan of a task, or REPLACE its existing plan entirely: goal plus an ordered list of ' +
        'steps, one step per day the task is done (e.g. 14 steps for a two-week plan of a daily task). ' +
        'Write each step as a concrete, self-contained description of that day\'s session, in the user\'s ' +
        'language. Replacing discards the old steps and their done/skipped status (past days keep their ' +
        'history); the response lists what was replaced. If the task already has a plan, confirm with the ' +
        'user first, and prefer update_plan_steps for small changes.',
      inputSchema: z.object({
        task: taskRefSchema,
        goal: z.string().trim().max(2000).optional().describe('What the plan should achieve.'),
        steps: z.array(stepDescriptionSchema).min(1).max(366).describe('Step descriptions in order.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ task, goal, steps }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const result = await setPlan(deps.client, deps.userId, { taskId, goal: goal ?? null, steps });
        return jsonResult({
          created: result.created,
          goal: result.goal,
          steps_count: result.steps.length,
          replaced: result.replaced
            ? {
                goal: result.replaced.goal,
                steps: result.replaced.steps.map((s) => ({
                  position: s.position,
                  status: s.status,
                  description: s.description,
                })),
              }
            : null,
        });
      }),
  );

  server.registerTool(
    'update_plan_steps',
    {
      title: 'Edit plan steps',
      description:
        'Edit individual steps of an existing plan without recreating it. Operations run in order, all or ' +
        'nothing: insert (at a position, default: append), update (description and/or status: ' +
        'pending | done | skipped), delete, move (to a new position). Target a step by step_id or by its ' +
        'position; positions always refer to the plan as it is after the previous operations. Mark a step ' +
        '"skipped" to pass over it without deleting it. Call list_tasks with include_steps first. ' +
        'The response lists deleted steps and the resulting plan.',
      inputSchema: z.object({
        task: taskRefSchema,
        ops: z.array(stepOpSchema).min(1).max(100),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ task, ops }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const result = await applyStepOps(deps.client, deps.userId, taskId, ops);
        return jsonResult({
          applied: result.applied.length,
          deleted: result.deleted.map((s) => ({ position: s.position, description: s.description })),
          steps: result.steps,
        });
      }),
  );
}

