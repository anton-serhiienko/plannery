import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { DbError } from '../../src/errors';
import { addDays, isoWeekday } from '../../src/logic/dates';
import { getDay, markDone } from '../../src/repo/day';
import { applyStepOps, setPlan } from '../../src/repo/plans';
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

const STEPS = ['Шаг 1: артикли', 'Шаг 2: ser/estar', 'Шаг 3: числа'];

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

const dayItem = async (date?: string) => {
  const items = await getDay(admin, user.id, date);
  const item = items.find((i) => i.task_id === taskId);
  if (!item) throw new Error(`task not in get_day(${date ?? 'today'})`);
  return item;
};

describe('description of the day', () => {
  it('falls back to the task title when there is no plan', async () => {
    const item = await dayItem();
    expect(item.description).toBe('Испанский');
    expect(item.plan_step_id).toBeNull();
    expect(item.entry_id).not.toBeNull(); // created lazily
  });

  it('is the first pending step of the plan', async () => {
    await setPlan(admin, user.id, { taskId, goal: 'A1', steps: STEPS });
    const item = await dayItem();
    expect(item.description).toBe(STEPS[0]);
    expect(item.step_position).toBe(1);
    expect(item).toMatchObject({ steps_total: 3, steps_done: 0, done: false });
  });

  it('a missed day does not advance the plan', async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS });
    expect((await dayItem(daysAgo(3))).description).toBe(STEPS[0]);
    expect((await dayItem(daysAgo(2))).description).toBe(STEPS[0]);
    expect((await dayItem()).description).toBe(STEPS[0]);
  });

  it('skipped steps are passed over', async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS });
    await applyStepOps(admin, user.id, taskId, [{ op: 'update', position: 1, status: 'skipped' }]);
    expect((await dayItem()).description).toBe(STEPS[1]);
  });

  it('a not-done day picks up plan edits; a done day keeps its snapshot', async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS });
    await dayItem(daysAgo(1));
    await markDone(admin, user.id, { taskId, date: daysAgo(1) });
    expect((await dayItem()).description).toBe(STEPS[1]); // today's entry created

    const replaced = await setPlan(admin, user.id, { taskId, steps: ['Новый план, шаг 1'] });
    expect(replaced.created).toBe(false);
    expect(replaced.replaced?.steps.map((s) => s.status)).toEqual(['done', 'pending', 'pending']);

    expect((await dayItem()).description).toBe('Новый план, шаг 1'); // refreshed
    const yesterday = await dayItem(daysAgo(1));
    expect(yesterday.description).toBe(STEPS[0]); // frozen history
    expect(yesterday.plan_step_id).toBeNull(); // old step deleted, link cleared
  });

  it('future dates are a preview and write nothing', async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS });
    const tomorrow = await dayItem(addDays(today(), 1));
    expect(tomorrow.entry_id).toBeNull();
    expect(tomorrow.description).toBe(STEPS[0]);
  });

  it('respects the schedule and the task creation date', async () => {
    let saturday = daysAgo(1);
    while (isoWeekday(saturday) !== 6) saturday = addDays(saturday, -1);
    const weekdaysTask = await createBackdatedTask(admin, user.id, {
      title: 'Будни',
      scheduleDays: [1, 2, 3, 4, 5],
    });

    const onSaturday = await getDay(admin, user.id, saturday);
    expect(onSaturday.map((i) => i.task_id)).not.toContain(weekdaysTask);
    const onFriday = await getDay(admin, user.id, addDays(saturday, -1));
    expect(onFriday.map((i) => i.task_id)).toContain(weekdaysTask);

    const beforeCreation = await getDay(admin, user.id, daysAgo(60));
    expect(beforeCreation).toEqual([]);
  });

  it('hides inactive tasks', async () => {
    await admin.from('tasks').update({ is_active: false }).eq('id', taskId);
    expect(await getDay(admin, user.id)).toEqual([]);
  });
});

describe('mark_done', () => {
  beforeEach(async () => {
    await setPlan(admin, user.id, { taskId, steps: STEPS });
  });

  it('completes the current step and advances the plan', async () => {
    const result = await markDone(admin, user.id, { taskId, note: '  отлично  ' });
    expect(result).toMatchObject({
      done: true,
      changed: true,
      step_consumed: true,
      step_position: 1,
      description: STEPS[0],
      note: 'отлично',
      next_step_position: 2,
      next_step_description: STEPS[1],
    });

    const task = await getTask(admin, user.id, taskId);
    expect(task.plan?.steps.map((s) => s.status)).toEqual(['done', 'pending', 'pending']);
    expect(task.current_step?.position).toBe(2);

    const item = await dayItem();
    expect(item).toMatchObject({ done: true, description: STEPS[0], step_position: 1 });
    expect((await dayItem(addDays(today(), 1))).description).toBe(STEPS[1]);
  });

  it('works without an existing day entry and without a plan', async () => {
    const noPlanTask = await createBackdatedTask(admin, user.id, { title: 'Бег' });
    const result = await markDone(admin, user.id, { taskId: noPlanTask });
    expect(result).toMatchObject({ done: true, step_consumed: false, description: 'Бег' });
  });

  it('is idempotent: a second call only updates the note', async () => {
    await markDone(admin, user.id, { taskId });
    const again = await markDone(admin, user.id, { taskId });
    expect(again).toMatchObject({ changed: false, step_consumed: false });
    const withNote = await markDone(admin, user.id, { taskId, note: 'добавил заметку' });
    expect(withNote).toMatchObject({ changed: true, note: 'добавил заметку', step_consumed: false });

    const task = await getTask(admin, user.id, taskId);
    expect(task.progress.done).toBe(1);
  });

  it('un-marking reopens the day and returns the step to pending', async () => {
    await markDone(admin, user.id, { taskId, note: 'n' });
    const undone = await markDone(admin, user.id, { taskId, done: false });
    expect(undone).toMatchObject({ done: false, changed: true, step_reverted: true, note: 'n' });

    const task = await getTask(admin, user.id, taskId);
    expect(task.current_step?.position).toBe(1);
    expect((await dayItem()).description).toBe(STEPS[0]);
  });

  it('back-filling a past day does not consume the step after a later day is done', async () => {
    await markDone(admin, user.id, { taskId }); // today: step 1
    const backfill = await markDone(admin, user.id, { taskId, date: daysAgo(1) });
    expect(backfill).toMatchObject({ done: true, step_consumed: false });
    expect((await getTask(admin, user.id, taskId)).current_step?.position).toBe(2);
  });

  it('marks consecutive past days step by step', async () => {
    await markDone(admin, user.id, { taskId, date: daysAgo(2) });
    await markDone(admin, user.id, { taskId, date: daysAgo(1) });
    expect((await dayItem(daysAgo(2))).description).toBe(STEPS[0]);
    expect((await dayItem(daysAgo(1))).description).toBe(STEPS[1]);
    expect((await dayItem()).description).toBe(STEPS[2]);
  });

  it('rejects future dates', async () => {
    await expect(
      markDone(admin, user.id, { taskId, date: addDays(today(), 1) }),
    ).rejects.toMatchObject({ kind: 'invalid_input' });
  });

  it('rejects tasks of another user', async () => {
    const other = await createUser(admin);
    try {
      await expect(markDone(admin, other.id, { taskId })).rejects.toBeInstanceOf(DbError);
      await expect(markDone(admin, other.id, { taskId })).rejects.toMatchObject({
        kind: 'not_found',
      });
    } finally {
      await deleteUser(admin, other.id);
    }
  });
});
