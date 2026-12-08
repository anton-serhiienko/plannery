import type { McpServer } from '@modelcontextprotocol/server';
import { getDay, getProgress, getUserTimezone, listTasks, markDone, noteSchema, todayIn } from '@plannery/db';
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
        'listed separately under "upcoming".',
      inputSchema: z.object({ date: optionalDateSchema }),
      // Lazily creates day records, but has no visible side effects for the user.
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ date }) =>
      safely(async () => {
        const [items, tasks, timezone] = await Promise.all([
          getDay(deps.client, deps.userId, date),
          listTasks(deps.client, deps.userId),
          getUserTimezone(deps.client, deps.userId),
        ]);
        const day = items[0]?.date ?? date ?? todayIn(timezone);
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
            done: i.done,
            note: i.note,
          })),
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
        'for the same day only updates the note. Back-filling a past day does not use up a step if a later ' +
        'day is already done. Pass done: false to undo (the step returns to pending). Future dates are rejected.',
      inputSchema: z.object({
        task: taskRefSchema,
        date: optionalDateSchema,
        done: z.boolean().default(true).describe('false = undo a previous mark.'),
        note: noteSchema.optional().describe('Short note about how it went; omit to keep the existing note.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ task, date, done, note }) =>
      safely(async () => {
        const taskId = await resolveTaskId(deps, task);
        const result = await markDone(deps.client, deps.userId, {
          taskId,
          done,
          ...(date !== undefined ? { date } : {}),
          ...(note !== undefined ? { note } : {}),
        });
        return jsonResult({
          date: result.date,
          done: result.done,
          changed: result.changed,
          description: result.description,
          note: result.note,
          completed_step: result.step_consumed ? result.step_position : null,
          reopened_step: result.step_reverted ? result.step_position : null,
          next_step: result.next_step_position
            ? { position: result.next_step_position, description: result.next_step_description }
            : null,
        });
      }),
  );

  server.registerTool(
    'get_progress',
    {
      title: 'Get progress',
      description:
        'Progress of one task: steps done out of total, the current step, the streak of consecutive ' +
        'scheduled days done, the plan start date, and the most recent days with their notes. Use it ' +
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
