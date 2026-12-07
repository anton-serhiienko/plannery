import type { McpServer } from '@modelcontextprotocol/server';
import { applyStepOps, setPlan, stepDescriptionSchema, stepOpSchema, updatePlan } from '@plannery/db';
import { z } from 'zod';
import {
  futureOrAnyDateSchema,
  jsonResult,
  resolveTaskId,
  safely,
  taskRefSchema,
  type ToolDeps,
} from './shared';

export function registerPlanTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'set_plan',
    {
      title: 'Create or replace plan',
      description:
        'Create the plan of a task, or REPLACE its existing plan entirely: goal, optional start date and an ' +
        'ordered list of steps. Steps are SEQUENTIAL sessions, not calendar days: the next step is shown each ' +
        'scheduled day until the user marks it done, and a missed day does not skip a step. So one step = ' +
        'one session (e.g. 14 steps for two weeks of a daily task). Write each step as a concrete, ' +
        'self-contained description of that session in the user\'s language, and do NOT put dates or ' +
        'weekdays in the step text ("Week 1 Monday: ..."); week numbers like "Week 2:" are fine. To start ' +
        'later than today, pass starts_on instead: before that date the task is hidden from the day. ' +
        'Replacing discards the old steps and their done/skipped status (past days keep their history); the ' +
        'response lists what was replaced. If the task already has a plan, confirm with the user first, and ' +
        'prefer update_plan_steps / update_plan for small changes.',
      inputSchema: z.object({
        task: taskRefSchema,
        goal: z.string().trim().max(2000).optional().describe('What the plan should achieve.'),
        steps: z.array(stepDescriptionSchema).min(1).max(366).describe('Step descriptions in order.'),
        starts_on: futureOrAnyDateSchema
          .optional()
          .describe('First local date YYYY-MM-DD of the plan. Omit to start today.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ task, goal, steps, starts_on }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const result = await setPlan(deps.client, deps.userId, {
          taskId,
          goal: goal ?? null,
          steps,
          startsOn: starts_on ?? null,
        });
        return jsonResult({
          created: result.created,
          goal: result.goal,
          starts_on: result.starts_on,
          steps_count: result.steps.length,
          replaced: result.replaced
            ? {
                goal: result.replaced.goal,
                starts_on: result.replaced.starts_on,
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

  server.registerTool(
    'update_plan',
    {
      title: 'Update plan goal or start date',
      description:
        'Change the goal and/or the start date of an existing plan without touching its steps. ' +
        'Use starts_on to postpone a plan (the task is hidden from the day until then) or pass null to ' +
        'start it today. Returns the values before and after.',
      inputSchema: z.object({
        task: taskRefSchema,
        goal: z.string().trim().max(2000).nullable().optional().describe('New goal; null clears it.'),
        starts_on: futureOrAnyDateSchema
          .nullable()
          .optional()
          .describe('New first local date YYYY-MM-DD; null = start immediately.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ task, goal, starts_on }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const { before, after } = await updatePlan(deps.client, deps.userId, taskId, {
          ...(goal !== undefined ? { goal } : {}),
          ...(starts_on !== undefined ? { startsOn: starts_on } : {}),
        });
        return jsonResult({
          before: { goal: before.goal, starts_on: before.starts_on },
          after: { goal: after.goal, starts_on: after.starts_on },
        });
      }),
  );
}
