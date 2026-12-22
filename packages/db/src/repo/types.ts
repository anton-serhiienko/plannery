import type { Database } from '../database.types';
import type { IsoDate } from '../logic/dates';
import type { Pause } from '../logic/pause';
import type { PlanProgress, StepStatus } from '../logic/plan';
import type { ScheduleInput } from '../logic/schedule';

export type SkipReason = Database['public']['Enums']['skip_reason'];
export type DayEffort = Database['public']['Enums']['day_effort'];

export interface PlanStep {
  id: string;
  position: number;
  description: string;
  status: StepStatus;
  done_at: string | null;
}

export interface Plan {
  id: string;
  goal: string | null;
  /** First local date the plan is active; null = immediately. */
  starts_on: IsoDate | null;
  updated_at: string;
  steps: PlanStep[];
}

export interface TaskWithPlan {
  id: string;
  title: string;
  duration_min: number | null;
  /** Daily time cap in minutes; null = no limit. */
  limit_min: number | null;
  schedule_days: number[];
  schedule: ScheduleInput;
  /** Weekly goal on any of the scheduled days; null = every scheduled day. */
  times_per_week: number | null;
  /** Local "HH:MM" of a reminder about this task; null = only the evening reminder. */
  remind_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  plan: Plan | null;
  current_step: PlanStep | null;
  progress: PlanProgress;
}

/** One task on one local date. `entry_id` is null for future dates (preview only). */
export interface DayItem {
  task_id: string;
  title: string;
  duration_min: number | null;
  schedule_days: number[];
  is_scheduled: boolean;
  date: IsoDate;
  entry_id: string | null;
  plan_step_id: string | null;
  step_position: number | null;
  description: string;
  steps_total: number;
  steps_done: number;
  done: boolean;
  note: string | null;
  done_at: string | null;
  plan_starts_on: IsoDate | null;
  limit_min: number | null;
  /** Set while the timer runs. */
  timer_started_at: string | null;
  /** Seconds accumulated before `timer_started_at` (earlier start/stop rounds). */
  timer_elapsed_sec: number;
  /** Set when the day was skipped on purpose; never set on a done day. */
  skip_reason: SkipReason | null;
  /** How hard the done day felt. */
  effort: DayEffort | null;
  times_per_week: number | null;
  /** Done days in the ISO week of `date`; null without a weekly goal. */
  week_done: number | null;
}

export interface SkipDayResult {
  entry_id: string;
  date: IsoDate;
  /** null = not skipped (the skip was taken back). */
  skip_reason: SkipReason | null;
  note: string | null;
  description: string;
  changed: boolean;
}

/** not_done: a weekly-goal task on a day without a mark; listed only when it has a note. */
export type ReviewDayStatus = 'done' | 'skipped' | 'missed' | 'open' | 'not_done';

/** exempt = the goal was not met, but a pause or the task's start took away some of the days. */
export interface ReviewWeek {
  week_start: IsoDate;
  done: number;
  status: 'met' | 'open' | 'exempt' | 'missed';
}

/** One day of a task in a review; absent fields are not set. */
export interface ReviewDay {
  date: IsoDate;
  /** open = today, not done yet. */
  status: ReviewDayStatus;
  /** Only for done days. */
  description?: string;
  skip_reason?: SkipReason;
  effort?: DayEffort;
  note?: string;
}

export interface ReviewTask {
  task_id: string;
  title: string;
  done: number;
  skipped: number;
  missed: number;
  open: number;
  effort: Record<DayEffort, number>;
  /** Minutes on the timer. */
  spent_min: number;
  days: ReviewDay[];
  /** Only for tasks with a weekly goal. */
  times_per_week?: number;
  weeks?: ReviewWeek[];
}

export interface Review {
  from: IsoDate;
  to: IsoDate;
  tasks: ReviewTask[];
  pauses: Pause[];
}

export interface MarkDoneResult {
  entry_id: string | null;
  date: IsoDate;
  done: boolean;
  note: string | null;
  description: string;
  /** False when the call was a no-op (e.g. already in the requested state). */
  changed: boolean;
  step_id: string | null;
  step_position: number | null;
  /** True when the plan advanced: the current step became `done`. */
  step_consumed: boolean;
  /** True when un-marking returned the step to `pending`. */
  step_reverted: boolean;
  next_step_position: number | null;
  next_step_description: string | null;
  effort: DayEffort | null;
}

export interface StepSnapshot {
  id: string;
  position: number;
  description: string;
  status: StepStatus;
}

export interface SetPlanResult {
  plan_id: string;
  goal: string | null;
  starts_on: IsoDate | null;
  created: boolean;
  /** The plan that was overwritten, or null if the task had no plan. */
  replaced: {
    plan_id: string;
    goal: string | null;
    starts_on: IsoDate | null;
    steps: StepSnapshot[];
  } | null;
  steps: StepSnapshot[];
}

export interface ApplyStepOpsResult {
  plan_id: string;
  applied: { op: string; step_id: string; position: number }[];
  deleted: StepSnapshot[];
  steps: StepSnapshot[];
}

export interface DayHistoryEntry {
  date: IsoDate;
  description: string;
  done: boolean;
  note: string | null;
  done_at: string | null;
  skip_reason: SkipReason | null;
  effort: DayEffort | null;
}

export interface TaskProgress {
  task: Pick<TaskWithPlan, 'id' | 'title' | 'duration_min' | 'limit_min' | 'schedule' | 'times_per_week' | 'is_active'>;
  goal: string | null;
  starts_on: IsoDate | null;
  plan: PlanProgress;
  current_step: PlanStep | null;
  today: IsoDate;
  /** Null for a task with a weekly goal: see streak_weeks. */
  streak_days: number | null;
  /** Consecutive weeks with the goal met; null without a weekly goal. */
  streak_weeks: number | null;
  done_days_total: number;
  recent: DayHistoryEntry[];
}

export interface TimerStarted {
  entry_id: string;
  timer_started_at: string;
  timer_elapsed_sec: number;
  limit_min: number | null;
}

export interface TimerStopped {
  entry_id: string | null;
  timer_elapsed_sec: number;
  /** False when no timer was running. */
  stopped: boolean;
}

export interface NotificationSettings {
  daily_enabled: boolean;
  /** Local time "HH:MM". */
  daily_time: string;
}

/** Browser PushSubscription.toJSON() fields the server needs. */
export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Same tag = the newer notification replaces the older one. */
  tag: string;
  url: string;
  /** How many tasks of the day are not done: the number on the app icon. */
  open?: number;
  /** Only when the message is about one task: what the "Done" button marks. */
  done?: { task_id: string; date: string };
}

/** One message for one device, as handed to the push sender. */
export interface DuePush extends PushSubscriptionInput {
  payload: PushPayload;
}
