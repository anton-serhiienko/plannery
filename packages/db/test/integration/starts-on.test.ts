import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { addDays } from '../../src/logic/dates';
import { getDay, markDone } from '../../src/repo/day';
import { setPlan, updatePlan } from '../../src/repo/plans';
import { getProgress } from '../../src/repo/progress';
import { getTask } from '../../src/repo/tasks';
import {
  createBackdatedTask,
  createUser,
  daysAgo,
  deleteUser,
  serviceClient,
  today,
  type TestUser,
} from './helpers';

const STEPS = ['Шаг 1', 'Шаг 2'];

let admin: PlanneryClient;
let user: TestUser;
let taskId: string;

beforeEach(async () => {
  admin = serviceClient();
  user = await createUser(admin);
  taskId = await createBackdatedTask(admin, user.id);
});

afterEach(async () => {
  await deleteUser(admin, user.id);
});

const ids = async (date?: string) => (await getDay(admin, user.id, date)).map((i) => i.task_id);

describe('plan start date (starts_on)', () => {
  it('hides the task until the plan starts, then shows step 1', async () => {
    const start = addDays(today(), 7);
    const r = await setPlan(admin, user.id, { taskId, steps: STEPS, startsOn: start });
    expect(r.starts_on).toBe(start);

    expect(await ids()).toEqual([]);
    expect(await ids(addDays(start, -1))).toEqual([]);
    const first = (await getDay(admin, user.id, start))[0];
    expect(first).toMatchObject({ task_id: taskId, description: 'Шаг 1', plan_starts_on: start });

    // No day entry was written for today while the plan had not started.
    const { count } = await admin
      .from('day_entries')
      .select('id', { count: 'exact', head: true })
      .eq('task_id', taskId);
    expect(count).toBe(0);
  });

  it('rejects mark_done before the start date without consuming a step', async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS, startsOn: addDays(today(), 1) });
    await expect(markDone(admin, user.id, { taskId })).rejects.toMatchObject({
      kind: 'invalid_input',
      message: expect.stringMatching(/plan starts on/),
    });
    expect((await getTask(admin, user.id, taskId)).current_step?.position).toBe(1);
  });

  it('a start date today or in the past behaves like no start date', async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS, startsOn: daysAgo(2) });
    expect(await ids()).toEqual([taskId]);
    const r = await markDone(admin, user.id, { taskId, date: daysAgo(2) });
    expect(r.step_consumed).toBe(true);
    await expect(markDone(admin, user.id, { taskId, date: daysAgo(3) })).rejects.toMatchObject({
      kind: 'invalid_input',
    });
  });

  it('updatePlan moves the start date and goal without touching steps', async () => {
    await setPlan(admin, user.id, { taskId, goal: 'old', steps: STEPS, startsOn: addDays(today(), 7) });
    const { before, after } = await updatePlan(admin, user.id, taskId, {
      startsOn: null,
      goal: 'new',
    });
    expect(before).toMatchObject({ goal: 'old', starts_on: addDays(today(), 7) });
    expect(after).toMatchObject({ goal: 'new', starts_on: null });
    expect(after.steps.map((s) => s.description)).toEqual(STEPS);
    expect(await ids()).toEqual([taskId]);
  });

  it('set_plan reports the replaced start date; progress exposes it', async () => {
    const start = addDays(today(), 3);
    await setPlan(admin, user.id, { taskId, steps: STEPS, startsOn: start });
    expect((await getProgress(admin, user.id, taskId)).starts_on).toBe(start);
    const r = await setPlan(admin, user.id, { taskId, steps: ['x'] });
    expect(r.replaced?.starts_on).toBe(start);
    expect(r.starts_on).toBeNull();
  });

  it('updatePlan requires an existing plan', async () => {
    await expect(updatePlan(admin, user.id, taskId, { goal: 'x' })).rejects.toMatchObject({
      kind: 'not_found',
    });
  });
});
