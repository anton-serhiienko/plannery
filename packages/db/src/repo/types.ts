import type { IsoDate } from '../logic/dates';
import type { PlanProgress, StepStatus } from '../logic/plan';
import type { ScheduleInput } from '../logic/schedule';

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
  schedule_days: number[];
  schedule: ScheduleInput;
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
}

export interface TaskProgress {
  task: Pick<TaskWithPlan, 'id' | 'title' | 'duration_min' | 'schedule' | 'is_active'>;
  goal: string | null;
  starts_on: IsoDate | null;
  plan: PlanProgress;
  current_step: PlanStep | null;
  today: IsoDate;
  streak_days: number;
  done_days_total: number;
  recent: DayHistoryEntry[];
}
