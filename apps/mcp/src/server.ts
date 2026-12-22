import { McpServer } from '@modelcontextprotocol/server';
import { registerDayTools } from './tools/day';
import { registerPlanTools } from './tools/plans';
import type { ToolDeps } from './tools/shared';
import { registerTaskTools } from './tools/tasks';

export const SERVER_INSTRUCTIONS = `Plannery is the user's personal list of recurring daily tasks (e.g. "Испанский, 20 min").
Each task can have a plan: an ordered list of steps. The description of a day is the first pending step.
A step is completed only when the user marks the task done for a day (mark_done); a missed day does not
advance the plan, so steps are sequential sessions, not calendar days. A plan may have a start date
(starts_on); before it the task is hidden from the day. Dates are local dates (YYYY-MM-DD) in the
user's timezone.

Typical flows:
- "What do I have today?" -> get_today.
- "Make a 2-week plan for Spanish and save it" -> list_tasks (find or create the task) -> draft the steps
  with the user -> set_plan (with starts_on if the user wants to begin later). One step per session.
- "Start the plan next Monday" / "postpone" -> update_plan(starts_on).
- "Adjust the plan" -> get_progress and list_tasks(include_steps) -> update_plan_steps.
- "Review my week" -> get_review -> suggest changes from missed days, effort and notes -> update_plan_steps.
- "I'm sick today" / "skip Spanish today" -> skip_day. The plan stays put and the streak is kept.
- "No more than 1.5 h of Spanish a day" -> update_task(limit_min: 90). The user starts a timer in the app
  and gets a push when the limit is reached; get_today shows spent_min.
- "I'm on vacation until January 5" -> set_pause(until). "I'm back" -> set_pause(paused: false).
- "Gym 3 times a week, any day" -> create_task or update_task with times_per_week: 3. The streak is then
  counted in weeks.
- "Remind me about Spanish at 9" -> update_task(remind_at: "09:00"). Pushes reach only devices where the
  user turned notifications on in the app settings.
Steps may contain http(s) links (a video, an article): the app makes them tappable. Use only links you
know are real.
Tasks can be referenced by id or exact title. set_plan over an existing plan and step deletions are
destructive: confirm with the user first and report what was replaced.`;

export function createPlanneryServer(deps: ToolDeps): McpServer {
  const server = new McpServer(
    { name: 'plannery', version: '0.1.0' },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerTaskTools(server, deps);
  registerDayTools(server, deps);
  registerPlanTools(server, deps);
  return server;
}
