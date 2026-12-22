import type { McpServer } from '@modelcontextprotocol/server';
import {
  createTask,
  durationSchema,
  listTasks,
  scheduleSchema,
  taskTitleSchema,
  timeOfDaySchema,
  timesPerWeekSchema,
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
    times_per_week: task.times_per_week,
    remind_at: task.remind_at,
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
        'the app and gets a "take a break" push when it is reached. For "3 times a week, any day" keep ' +
        'schedule daily and set times_per_week: 3; for fixed days ("Mon, Wed, Fri") use schedule instead.',
      inputSchema: z.object({
        title: taskTitleSchema.describe('Short task name in the user\'s language.'),
        duration_min: durationSchema.optional().describe('Planned minutes per day.'),
        limit_min: durationSchema.optional().describe('Daily time cap in minutes (optional).'),
        schedule: scheduleInput.default('daily'),
        times_per_week: timesPerWeekSchema
          .optional()
          .describe(
            'Weekly goal: the task is shown on the scheduled days until it is done this many times in the ' +
              'week (Mon–Sun). At most the number of scheduled days. Omit = every scheduled day.',
          ),
        remind_at: timeOfDaySchema
          .optional()
          .describe(
            'Local time "HH:MM" (24 h) of a push about this task on its days, while it is not done. ' +
              'Comes in addition to the general evening reminder.',
          ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ title, duration_min, limit_min, schedule, times_per_week, remind_at }) =>
      safely(async () => {
        const task = await createTask(deps.client, deps.userId, {
          title,
          duration_min: duration_min ?? null,
          limit_min: limit_min ?? null,
          schedule,
          times_per_week: times_per_week ?? null,
          remind_at: remind_at ?? null,
        });
        return jsonResult({ created: presentTask(task, false) });
      }),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update task',
      description:
        'Change a task\'s title, duration, daily time limit, schedule, weekly goal or reminder time, or deactivate it (is_active: false) to hide it from ' +
        'the daily list while keeping its plan and history. For a break from ALL tasks (vacation) use set_pause. Returns the values before and after.',
      inputSchema: z.object({
        task: taskRefSchema,
        title: taskTitleSchema.optional(),
        duration_min: durationSchema.nullable().optional().describe('Minutes per day; null clears it.'),
        limit_min: durationSchema.nullable().optional().describe('Daily time cap in minutes; null removes it.'),
        schedule: scheduleInput.optional(),
        times_per_week: timesPerWeekSchema
          .nullable()
          .optional()
          .describe('Weekly goal (see create_task); null = every scheduled day.'),
        remind_at: timeOfDaySchema
          .nullable()
          .optional()
          .describe('Local time "HH:MM" of the reminder (see create_task); null removes it.'),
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
        if (patch.times_per_week !== undefined) input.times_per_week = patch.times_per_week;
        if (patch.remind_at !== undefined) input.remind_at = patch.remind_at;
        if (patch.is_active !== undefined) input.is_active = patch.is_active;
        const { before, after } = await updateTask(deps.client, deps.userId, taskId, input);
        return jsonResult({ before: presentTask(before, false), after: presentTask(after, false) });
      }),
  );
}
