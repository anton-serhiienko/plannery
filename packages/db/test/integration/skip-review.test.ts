import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { addDays, isoWeekday } from '../../src/logic/dates';
import { getDay, markDone, skipDay } from '../../src/repo/day';
import { collectDuePushes, savePushSubscription, startTimer } from '../../src/repo/notifications';
import { setPlan } from '../../src/repo/plans';
import { getProgress, getReview } from '../../src/repo/progress';
import { getTask } from '../../src/repo/tasks';
import {
  createBackdatedTask,
  createUser,
  daysAgo,
  deleteUser,
  serviceClient,
  today,
  userClient,
  type TestUser,
} from './helpers';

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

const item = async (date?: string) => (await getDay(admin, user.id, date)).find((i) => i.task_id === taskId);

describe('skip_day', () => {
  it('keeps the plan where it is and shows the reason', async () => {
    await setPlan(admin, user.id, { taskId, steps: ['Шаг 1', 'Шаг 2'] });
    const r = await skipDay(admin, user.id, { taskId, reason: 'sick', note: ' грипп ' });
    expect(r).toMatchObject({ date: today(), skip_reason: 'sick', note: 'грипп', changed: true });
    expect(await item()).toMatchObject({ done: false, skip_reason: 'sick', description: 'Шаг 1' });
    expect((await getTask(admin, user.id, taskId)).current_step?.position).toBe(1);

    expect(await skipDay(admin, user.id, { taskId, reason: 'sick' })).toMatchObject({ changed: false, note: 'грипп' });
    expect(await skipDay(admin, user.id, { taskId, reason: null })).toMatchObject({ skip_reason: null, changed: true });
  });

  it('repairs a streak broken by a missed day', async () => {
    await markDone(admin, user.id, { taskId, date: daysAgo(3) });
    await markDone(admin, user.id, { taskId, date: daysAgo(1) });
    expect((await getProgress(admin, user.id, taskId)).streak_days).toBe(1);
    await skipDay(admin, user.id, { taskId, date: daysAgo(2), reason: 'rest' });
    const p = await getProgress(admin, user.id, taskId);
    expect(p.streak_days).toBe(2);
    expect(p.recent.find((d) => d.date === daysAgo(2))).toMatchObject({ done: false, skip_reason: 'rest' });
  });

  it('marking done replaces the skip; a done day cannot be skipped', async () => {
    await skipDay(admin, user.id, { taskId, reason: 'other' });
    await markDone(admin, user.id, { taskId });
    expect(await item()).toMatchObject({ done: true, skip_reason: null });
    await expect(skipDay(admin, user.id, { taskId, reason: 'rest' })).rejects.toMatchObject({
      kind: 'invalid_input',
      message: expect.stringMatching(/before skipping/),
    });
  });

  it('rejects future and unscheduled days and foreign tasks', async () => {
    await expect(
      skipDay(admin, user.id, { taskId, date: addDays(today(), 1), reason: 'rest' }),
    ).rejects.toMatchObject({ kind: 'invalid_input' });

    const notToday = [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== isoWeekday(today()));
    const other = await createBackdatedTask(admin, user.id, { title: 'Не сегодня', scheduleDays: notToday });
    await expect(skipDay(admin, user.id, { taskId: other, reason: 'rest' })).rejects.toMatchObject({
      message: expect.stringMatching(/is not part of/),
    });

    const stranger = await createUser(admin);
    try {
      const client = await userClient(stranger);
      await expect(skipDay(client, stranger.id, { taskId, reason: 'rest' })).rejects.toMatchObject({ kind: 'not_found' });
      expect((await getReview(client, stranger.id)).tasks).toEqual([]);
    } finally {
      await deleteUser(admin, stranger.id);
    }
  });

  it('stops the timer and silences the evening reminder', async () => {
    await admin.from('profiles').update({ timezone: 'UTC' }).eq('user_id', user.id).throwOnError();
    const client = await userClient(user);
    const endpoint = `https://push.example.test/${randomUUID()}`;
    await savePushSubscription(client, { endpoint, p256dh: 'k', auth: 'a' });
    await startTimer(client, user.id, taskId);
    await skipDay(client, user.id, { taskId, reason: 'sick' });
    expect(await item()).toMatchObject({ timer_started_at: null });
    await expect(startTimer(client, user.id, taskId)).rejects.toMatchObject({
      message: expect.stringMatching(/is skipped today/),
    });

    const evening = new Date(`${new Date().toISOString().slice(0, 10)}T17:05:00Z`);
    expect((await collectDuePushes(admin, evening)).filter((m) => m.endpoint === endpoint)).toEqual([]);
  });
});

describe('effort', () => {
  it('is stored with the mark, updated by a second call and cleared by un-marking', async () => {
    expect(await markDone(admin, user.id, { taskId, effort: 'hard' })).toMatchObject({ effort: 'hard' });
    expect(await markDone(admin, user.id, { taskId })).toMatchObject({ effort: 'hard', changed: false });
    expect(await markDone(admin, user.id, { taskId, effort: 'easy' })).toMatchObject({ effort: 'easy', changed: true });
    expect(await item()).toMatchObject({ effort: 'easy' });
    expect(await markDone(admin, user.id, { taskId, done: false })).toMatchObject({ done: false, effort: null });
  });
});

describe('get_review', () => {
  it('counts days without entries as missed and today as open', async () => {
    await markDone(admin, user.id, { taskId, date: daysAgo(5), effort: 'hard', note: 'трудно' });
    await skipDay(admin, user.id, { taskId, date: daysAgo(3), reason: 'sick' });

    const review = await getReview(await userClient(user), user.id);
    expect(review).toMatchObject({ from: daysAgo(6), to: today() });
    expect(review.tasks).toHaveLength(1);
    expect(review.tasks[0]).toMatchObject({
      title: 'Испанский',
      done: 1,
      skipped: 1,
      missed: 4,
      open: 1,
      effort: { easy: 0, normal: 0, hard: 1 },
      spent_min: 0,
    });
    expect(review.tasks[0]?.days[1]).toEqual({
      date: daysAgo(5),
      status: 'done',
      description: 'Испанский',
      effort: 'hard',
      note: 'трудно',
    });
    expect(review.tasks[0]?.days[0]).toEqual({ date: daysAgo(6), status: 'missed' });
  });

  it('writes nothing, clamps to today and checks the period', async () => {
    await getReview(admin, user.id, { from: daysAgo(10), to: daysAgo(5) });
    const { count } = await admin
      .from('day_entries')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id);
    expect(count).toBe(0);
    expect((await getReview(admin, user.id, { to: addDays(today(), 5) })).to).toBe(today());
    await expect(getReview(admin, user.id, { from: daysAgo(100) })).rejects.toMatchObject({ kind: 'invalid_input' });
    await expect(getReview(admin, user.id, { from: daysAgo(1), to: daysAgo(2) })).rejects.toMatchObject({
      kind: 'invalid_input',
    });
  });
});
