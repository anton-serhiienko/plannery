import type { McpServer } from '@modelcontextprotocol/server';
import {
  createTask,
  durationSchema,
  listTasks,
  scheduleSchema,
  taskTitleSchema,
  updateTask,
  type TaskWithPlan,
} from '@plannery/db';
import { z } from 'zod';
import { jsonResult, resolveTaskId, safely, taskRefSchema, type ToolDeps } from './shared';

const scheduleInput = scheduleSchema.describe(
  '"daily", "weekdays" (Mon–Fri), or ISO weekday numbers where 1 = Monday … 7 = Sunday, e.g. [1, 3, 5].',
);

/** Compact view for the model: drops timestamps it does not need. */
export function presentTask(task: TaskWithPlan, includeSteps: boolean) {
  return {
    id: task.id,
    title: task.title,
    duration_min: task.duration_min,
    limit_min: task.limit_min,
    schedule: task.schedule,
    is_active: task.is_active,
    goal: task.plan?.goal ?? null,
    plan_starts_on: task.plan?.starts_on ?? null,
    has_plan: task.plan !== null,
    progress: task.progress,
    current_step: task.current_step
      ? { position: task.current_step.position, description: task.current_step.description }
      : null,
    ...(includeSteps && task.plan
      ? {
          steps: task.plan.steps.map((s) => ({
            id: s.id,
            position: s.position,
            status: s.status,
            description: s.description,
          })),
        }
      : {}),
  };
}

export function registerTaskTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description:
        'List the recurring tasks with their plan: goal, progress and the current step (the description ' +
        'shown for the next day the task is done). Set include_steps to see every step with its id, ' +
        'position and status — needed before editing a plan with update_plan_steps.',
      inputSchema: z.object({
        include_inactive: z.boolean().default(false).describe('Also return deactivated tasks.'),
        include_steps: z.boolean().default(false).describe('Return the full list of plan steps.'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ include_inactive, include_steps }) =>
      safely(async () => {
        const tasks = await listTasks(deps.client, deps.userId, {
          includeInactive: include_inactive,
        });
        return jsonResult({ tasks: tasks.map((t) => presentTask(t, include_steps)) });
      }),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Create task',
      description:
        'Create a new recurring task (e.g. "Испанский", 20 min, daily). It starts without a plan; ' +
        'add one with set_plan. Check list_tasks first so you do not create a duplicate. ' +
        'limit_min is an optional daily cap ("no more than 1.5 h a day" = 90): the user runs a timer in ' +
        'the app and gets a "take a break" push when it is reached.',
      inputSchema: z.object({
        title: taskTitleSchema.describe('Short task name in the user\'s language.'),
        duration_min: durationSchema.optional().describe('Planned minutes per day.'),
        limit_min: durationSchema.optional().describe('Daily time cap in minutes (optional).'),
        schedule: scheduleInput.default('daily'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ title, duration_min, limit_min, schedule }) =>
      safely(async () => {
        const task = await createTask(deps.client, deps.userId, {
          title,
          duration_min: duration_min ?? null,
          limit_min: limit_min ?? null,
          schedule,
        });
        return jsonResult({ created: presentTask(task, false) });
      }),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update task',
      description:
        'Change a task\'s title, duration, daily time limit or schedule, or deactivate it (is_active: false) to hide it from ' +
        'the daily list while keeping its plan and history. Returns the values before and after.',
      inputSchema: z.object({
        task: taskRefSchema,
        title: taskTitleSchema.optional(),
        duration_min: durationSchema.nullable().optional().describe('Minutes per day; null clears it.'),
        limit_min: durationSchema.nullable().optional().describe('Daily time cap in minutes; null removes it.'),
        schedule: scheduleInput.optional(),
        is_active: z.boolean().optional().describe('false = deactivate, true = reactivate.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ task, ...patch }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const input: Parameters<typeof updateTask>[3] = {};
        if (patch.title !== undefined) input.title = patch.title;
        if (patch.duration_min !== undefined) input.duration_min = patch.duration_min;
        if (patch.limit_min !== undefined) input.limit_min = patch.limit_min;
        if (patch.schedule !== undefined) input.schedule = patch.schedule;
        if (patch.is_active !== undefined) input.is_active = patch.is_active;
        const { before, after } = await updateTask(deps.client, deps.userId, taskId, input);
        return jsonResult({ before: presentTask(before, false), after: presentTask(after, false) });
      }),
  );
}
