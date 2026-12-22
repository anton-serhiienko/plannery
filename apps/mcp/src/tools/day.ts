import type { McpServer } from '@modelcontextprotocol/server';
import {
  effortSchema,
  endPause,
  getDay,
  getProgress,
  getReview,
  getUserTimezone,
  isPausedOn,
  listPauses,
  listTasks,
  markDone,
  noteSchema,
  setPause,
  skipDay,
  skipReasonSchema,
  todayIn,
} from '@plannery/db';
import { z } from 'zod';
import {
  jsonResult,
  optionalDateSchema,
  resolveTaskId,
  safely,
  taskRefSchema,
  type ToolDeps,
} from './shared';

export function registerDayTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'get_today',
    {
      title: 'Get the day',
      description:
        'Tasks scheduled for today (or for the given date) with the description of the day and whether ' +
        'each is done. The description is the current plan step; a missed day does not advance the plan. ' +
        'Future dates are a preview of the current step. Tasks whose plan starts after the date are ' +
        'listed separately under "upcoming". A task with a weekly goal shows "week" (done of goal) and ' +
        'disappears until Monday once the goal is met. "paused" means all tasks are on a break that day.',
      inputSchema: z.object({ date: optionalDateSchema }),
      // Lazily creates day records, but has no visible side effects for the user.
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ date }) =>
      safely(async () => {
        const [items, tasks, timezone, pauses] = await Promise.all([
          getDay(deps.client, deps.userId, date),
          listTasks(deps.client, deps.userId),
          getUserTimezone(deps.client, deps.userId),
          listPauses(deps.client, deps.userId),
        ]);
        const day = items[0]?.date ?? date ?? todayIn(timezone);
        const pause = pauses.find((p) => isPausedOn([p], day));
        const upcoming = tasks
          .filter((t) => t.plan?.starts_on && t.plan.starts_on > day)
          .map((t) => ({ task_id: t.id, title: t.title, plan_starts_on: t.plan?.starts_on }));
        return jsonResult({
          date: day,
          tasks: items.map((i) => ({
            task_id: i.task_id,
            title: i.title,
            duration_min: i.duration_min,
            ...(i.limit_min !== null
              ? {
                  limit_min: i.limit_min,
                  spent_min: Math.floor(
                    (i.timer_elapsed_sec +
                      (i.timer_started_at ? Math.max(0, Date.now() - Date.parse(i.timer_started_at)) / 1000 : 0)) /
                      60,
                  ),
                  timer_running: i.timer_started_at !== null,
                }
              : {}),
            description: i.description,
            step: i.step_position === null ? null : `${i.step_position} of ${i.steps_total}`,
            ...(i.times_per_week !== null ? { week: `${i.week_done ?? 0} of ${i.times_per_week}` } : {}),
            done: i.done,
            ...(i.skip_reason ? { skip_reason: i.skip_reason } : {}),
            ...(i.effort ? { effort: i.effort } : {}),
            note: i.note,
          })),
          ...(pause ? { paused: pause } : {}),
          ...(upcoming.length > 0 ? { upcoming } : {}),
        });
      }),
  );

  server.registerTool(
    'mark_done',
    {
      title: 'Mark task done',
      description:
        'Mark a task as done for today (or a past date), optionally with a note. This completes the ' +
        'current plan step, so the next step becomes the description of the next day. Calling it again ' +
        'for the same day only updates the note and the effort. Back-filling a past day does not use up a step if a later ' +
        'day is already done. Pass done: false to undo (the step returns to pending). Future dates are rejected.',
      inputSchema: z.object({
        task: taskRefSchema,
        date: optionalDateSchema,
        done: z.boolean().default(true).describe('false = undo a previous mark.'),
        note: noteSchema.optional().describe('Short note about how it went; omit to keep the existing note.'),
        effort: effortSchema
          .optional()
          .describe('How hard it felt, only if the user said so; omit to keep the existing value.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ task, date, done, note, effort }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const result = await markDone(deps.client, deps.userId, {
          taskId,
          done,
          ...(date !== undefined ? { date } : {}),
          ...(note !== undefined ? { note } : {}),
          ...(effort !== undefined ? { effort } : {}),
        });
        return jsonResult({
          date: result.date,
          done: result.done,
          changed: result.changed,
          description: result.description,
          note: result.note,
          effort: result.effort,
          completed_step: result.step_consumed ? result.step_position : null,
          reopened_step: result.step_reverted ? result.step_position : null,
          next_step: result.next_step_position
            ? { position: result.next_step_position, description: result.next_step_description }
            : null,
        });
      }),
  );

  server.registerTool(
    'skip_day',
    {
      title: 'Skip a day',
      description:
        'Skip a task for today (or a past date) on purpose: the user is sick, resting, or busy. The plan ' +
        'does not move, the streak is kept (the day neither breaks nor extends it) and reminders ignore the ' +
        'task that day. Skipping a past missed day repairs the streak, so do it only when the user asks. ' +
        'Pass skip: false to take a skip back. This skips a DAY; to pass over a plan step use ' +
        'update_plan_steps with status "skipped". A day that is already done cannot be skipped, and marking ' +
        'a skipped day done removes the skip. Future dates are rejected.',
      inputSchema: z.object({
        task: taskRefSchema,
        date: optionalDateSchema,
        skip: z.boolean().default(true).describe('false = take the skip back.'),
        reason: skipReasonSchema.default('other'),
        note: noteSchema.optional().describe('Details in the user\'s words; omit to keep the existing note.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ task, date, skip, reason, note }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const result = await skipDay(deps.client, deps.userId, {
          taskId,
          reason: skip ? reason : null,
          ...(date !== undefined ? { date } : {}),
          ...(note !== undefined ? { note } : {}),
        });
        return jsonResult({
          date: result.date,
          skipped: result.skip_reason !== null,
          skip_reason: result.skip_reason,
          changed: result.changed,
          note: result.note,
        });
      }),
  );

  server.registerTool(
    'set_pause',
    {
      title: 'Pause or resume all tasks',
      description:
        'Pause ALL tasks for a break such as a vacation: on paused days there are no tasks and no reminders, ' +
        'plans stay where they are and streaks are kept. There is one current or upcoming pause: calling ' +
        'this again replaces it (the response shows the old one under "replaced"); without "from" a running ' +
        'pause keeps its start, so "extend it until Sunday" needs only "until". Dates fully in the past ' +
        'record a break that already happened. Pass paused: false to resume today or cancel an upcoming ' +
        'pause. For one task on one day use skip_day; to stop one task use update_task(is_active: false).',
      inputSchema: z.object({
        paused: z.boolean().default(true).describe('false = resume (from/until are ignored).'),
        from: optionalDateSchema.describe('First paused local date YYYY-MM-DD. Omit for today.'),
        until: optionalDateSchema.describe('Last paused local date YYYY-MM-DD, inclusive. Omit = until resumed.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ paused, from, until }) =>
      safely(async () =>
        jsonResult(
          paused
            ? await setPause(deps.client, deps.userId, {
                ...(from !== undefined ? { from } : {}),
                ...(until !== undefined ? { until } : {}),
              })
            : await endPause(deps.client, deps.userId),
        ),
      ),
  );

  server.registerTool(
    'get_review',
    {
      title: 'Review a period',
      description:
        'What happened between two dates (default: the last 7 days, today included; at most 92 days) for ALL ' +
        'tasks at once: per task the number of done, skipped and missed days, effort counts, minutes on the ' +
        'timer, and every day with its status, step description, effort and note. "open" = today, not done ' +
        'yet. Use it for "review my week" and before suggesting plan changes: many hard or missed days ' +
        'suggest smaller steps, many easy ones a faster pace. Tasks with a weekly goal have no missed days: ' +
        'look at "weeks" (met, missed, open = current week, exempt = not met, but a pause or the start of ' +
        'the task took away some days). "pauses" lists breaks from all tasks. The current schedule is applied to past days, ' +
        'so after a recent schedule change "missed" may be inaccurate for earlier days.',
      inputSchema: z.object({
        from: optionalDateSchema.describe('First local date YYYY-MM-DD. Omit for 6 days before "to".'),
        to: optionalDateSchema.describe('Last local date YYYY-MM-DD. Omit for today; later dates count as today.'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ from, to }) =>
      safely(async () =>
        jsonResult(
          await getReview(deps.client, deps.userId, {
            ...(from !== undefined ? { from } : {}),
            ...(to !== undefined ? { to } : {}),
          }),
        ),
      ),
  );

  server.registerTool(
    'get_progress',
    {
      title: 'Get progress',
      description:
        'Progress of one task: steps done out of total, the current step, the streak of consecutive ' +
        'scheduled days done (streak_weeks instead for a task with a weekly goal), the plan start date, and the most recent days with their notes. Use it ' +
        'before adjusting a plan.',
      inputSchema: z.object({
        task: taskRefSchema,
        recent_limit: z.number().int().min(1).max(60).default(10).describe('How many recent days to return.'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ task, recent_limit }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const p = await getProgress(deps.client, deps.userId, taskId, { recentLimit: recent_limit });
        return jsonResult({
          ...p,
          current_step: p.current_step
            ? { position: p.current_step.position, description: p.current_step.description }
            : null,
        });
      }),
  );
}
