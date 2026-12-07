export type StepStatus = 'pending' | 'done' | 'skipped';

export interface PlanStepLike {
  position: number;
  status: StepStatus;
}

/** The current step is the first `pending` step by position; `skipped` and `done` are passed over. */
export function currentStep<T extends PlanStepLike>(steps: readonly T[]): T | null {
  let best: T | null = null;
  for (const step of steps) {
    if (step.status === 'pending' && (best === null || step.position < best.position)) {
      best = step;
    }
  }
  return best;
}

export interface PlanProgress {
  total: number;
  done: number;
  skipped: number;
  pending: number;
  /** Share of non-skipped steps that are done, 0–100. */
  percent: number;
}

export function planProgress(steps: readonly PlanStepLike[]): PlanProgress {
  let done = 0;
  let skipped = 0;
  for (const s of steps) {
    if (s.status === 'done') done += 1;
    else if (s.status === 'skipped') skipped += 1;
  }
  const total = steps.length;
  const countable = total - skipped;
  return {
    total,
    done,
    skipped,
    pending: total - done - skipped,
    percent: countable === 0 ? 0 : Math.round((done / countable) * 100),
  };
}
