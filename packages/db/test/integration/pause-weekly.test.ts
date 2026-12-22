import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { addDays, isoWeekday, type IsoDate } from '../../src/logic/dates';
import { getDay, markDone, skipDay } from '../../src/repo/day';
import { collectDuePushes, savePushSubscription, startTimer } from '../../src/repo/notifications';
import { endPause, getPause, listPauses, setPause } from '../../src/repo/pauses';
import { getProgress, getReview } from '../../src/repo/progress';
import { updateTask } from '../../src/repo/tasks';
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
let client: PlanneryClient;
let taskId: string;

beforeEach(async () => {
  admin = serviceClient();
  user = await createUser(admin);
  client = await userClient(user);
  taskId = await createBackdatedTask(admin, user.id, { createdDaysAgo: 60 });
});

afterEach(async () => {
  await deleteUser(admin, user.id);
});

const item = async (date?: IsoDate) => (await getDay(client, user.id, date)).find((i) => i.task_id === taskId);
const done = (date: IsoDate) => markDone(client, user.id, { taskId, date });
/** Day `offset` (0 = Monday) of the ISO week `n` weeks ago. */
const weekDay = (n: number, offset: number): IsoDate =>
  addDays(today(), 1 - isoWeekday(today()) - 7 * n + offset);

async function subscribe(): Promise<(at: string) => Promise<string[]>> {
  await admin.from('profiles').update({ timezone: 'UTC' }).eq('user_id', user.id).throwOnError();
  const endpoint = `https://push.example.test/${randomUUID()}`;
  await savePushSubscription(client, { endpoint, p256dh: 'k', auth: 'a' });
  return async (at) =>
    (await collectDuePushes(admin, new Date(at))).filter((m) => m.endpoint === endpoint).map((m) => m.payload.body);
}

describe('weekly goal', () => {
  beforeEach(async () => {
    await updateTask(client, user.id, taskId, { times_per_week: 2 });
  });

  it('shows the task until the goal of the week is met', async () => {
    await done(weekDay(1, 0));
    expect(await item(weekDay(1, 3))).toMatchObject({ done: false, times_per_week: 2, week_done: 1 });
    await done(weekDay(1, 6)); // Sunday still belongs to the week
    expect(await item(weekDay(1, 3))).toBeUndefined();
    expect(await item(weekDay(1, 6))).toMatchObject({ done: true, week_done: 2 });
    expect(await item(weekDay(0, 0))).toMatchObject({ done: false, week_done: 0 }); // next Monday
    expect(await item(weekDay(2, 6))).toMatchObject({ done: false, week_done: 0 });
  });

  it('a skipped day does not count towards the goal', async () => {
    await done(weekDay(1, 0));
    await skipDay(client, user.id, { taskId, date: weekDay(1, 1), reason: 'rest' });
    expect(await item(weekDay(1, 2))).toMatchObject({ week_done: 1 });
  });

  it('the evening reminder always mentions it until the goal is met', async () => {
    const collect = await subscribe();
    // Tuesday with one of two done: plenty of days left, still reminded.
    await done(weekDay(1, 0));
    expect(await collect(`${weekDay(1, 1)}T17:05:00Z`)).toEqual(['Не выполнено: Испанский']);
    await done(weekDay(1, 2));
    expect(await collect(`${weekDay(1, 3)}T17:05:00Z`)).toEqual([]);
  });

  it('counts the streak in weeks; a week cut by a pause is neutral', async () => {
    // week -1 met, week -2 one of two, week -3 met, week -4 missed
    for (const d of [weekDay(3, 1), weekDay(3, 2), weekDay(2, 1), weekDay(1, 1), weekDay(1, 5)]) await done(d);
    expect(await getProgress(client, user.id, taskId)).toMatchObject({ streak_days: null, streak_weeks: 1 });
    await setPause(client, user.id, { from: weekDay(2, 3), until: weekDay(2, 4) });
    const p = await getProgress(client, user.id, taskId, { recentLimit: 60 });
    expect(p.streak_weeks).toBe(2);
    expect(p.recent.every((d) => d.done)).toBe(true);
  });

  it('is reviewed by week, not by missed days', async () => {
    await done(weekDay(1, 0));
    await done(weekDay(1, 1));
    const review = await getReview(client, user.id, { from: weekDay(2, 0), to: weekDay(1, 6) });
    expect(review.tasks[0]).toMatchObject({
      done: 2,
      missed: 0,
      open: 0,
      times_per_week: 2,
      weeks: [
        { week_start: weekDay(2, 0), done: 0, status: 'missed' },
        { week_start: weekDay(1, 0), done: 2, status: 'met' },
      ],
    });
    expect(review.tasks[0]?.days).toHaveLength(2);

    // Nothing done at all: the task is still in the review.
    const empty = await getReview(client, user.id, { from: weekDay(3, 0), to: weekDay(3, 6) });
    expect(empty.tasks[0]).toMatchObject({ done: 0, days: [], weeks: [{ status: 'missed' }] });
  });

  it('cannot ask for more times than there are days', async () => {
    await expect(
      updateTask(client, user.id, taskId, { schedule: [1, 3], times_per_week: 3 }),
    ).rejects.toMatchObject({ kind: 'invalid_input' });
  });
});

describe('pause', () => {
  it('hides the tasks and silences the reminder until it ends', async () => {
    const collect = await subscribe();
    const utcToday = new Date().toISOString().slice(0, 10);
    expect(await setPause(client, user.id)).toEqual({ pause: { starts_on: utcToday, ends_on: null }, replaced: null });
    expect(await getDay(client, user.id)).toEqual([]);
    expect(await getDay(client, user.id, addDays(utcToday, 30))).toEqual([]);
    expect(await collect(`${utcToday}T17:05:00Z`)).toEqual([]);

    expect(await endPause(client, user.id)).toEqual({ ended: { starts_on: utcToday, ends_on: null } });
    expect(await getPause(client, user.id, utcToday)).toBeNull();
    expect(await item()).toBeDefined();
    expect(await endPause(client, user.id)).toEqual({ ended: null });
  });

  it('keeps the streak and is not a miss in the review', async () => {
    await done(daysAgo(5));
    await done(daysAgo(1));
    expect((await getProgress(client, user.id, taskId)).streak_days).toBe(1);
    // A past break can be recorded afterwards.
    await setPause(client, user.id, { from: daysAgo(4), until: daysAgo(2) });
    expect((await getProgress(client, user.id, taskId)).streak_days).toBe(2);
    expect(await item(daysAgo(3))).toBeUndefined();
    const review = await getReview(client, user.id, { from: daysAgo(5), to: daysAgo(1) });
    expect(review.tasks[0]).toMatchObject({ done: 2, missed: 0 });
    expect(review.pauses).toEqual([{ starts_on: daysAgo(4), ends_on: daysAgo(2) }]);
  });

  it('extends a running pause and ends it yesterday', async () => {
    await setPause(client, user.id, { from: daysAgo(3) });
    const until = addDays(today(), 5);
    expect(await setPause(client, user.id, { until })).toEqual({
      pause: { starts_on: daysAgo(3), ends_on: until },
      replaced: { starts_on: daysAgo(3), ends_on: null },
    });
    await expect(setPause(client, user.id, { from: addDays(today(), 10) })).rejects.toMatchObject({
      kind: 'invalid_input',
      message: expect.stringMatching(/active since/),
    });
    await endPause(client, user.id);
    expect(await listPauses(client, user.id)).toEqual([{ starts_on: daysAgo(3), ends_on: daysAgo(1) }]);
  });

  it('rejects bad and overlapping periods', async () => {
    await expect(setPause(client, user.id, { from: today(), until: daysAgo(1) })).rejects.toMatchObject({
      message: expect.stringMatching(/ends .* before it starts/),
    });
    await setPause(client, user.id, { from: daysAgo(6), until: daysAgo(4) });
    await expect(setPause(client, user.id, { from: daysAgo(5) })).rejects.toMatchObject({
      message: expect.stringMatching(/overlaps/),
    });
    // The table itself refuses it too.
    const { error } = await client
      .from('pauses')
      .insert({ user_id: user.id, starts_on: daysAgo(5), ends_on: null });
    expect(error?.code).toBe('23P01');
  });

  it('stops a running timer', async () => {
    await startTimer(client, user.id, taskId);
    await setPause(client, user.id);
    const { data } = await admin.from('day_entries').select('timer_started_at').eq('task_id', taskId).single();
    expect(data?.timer_started_at).toBeNull();
  });

  it('is private and does not affect other users', async () => {
    await setPause(client, user.id);
    const stranger = await createUser(admin);
    try {
      const other = await userClient(stranger);
      await createBackdatedTask(admin, stranger.id);
      expect(await listPauses(other, user.id)).toEqual([]);
      expect(await getDay(other, stranger.id)).toHaveLength(1);
      const { error } = await other.from('pauses').insert({ user_id: user.id, starts_on: daysAgo(40) });
      expect(error?.code).toBe('42501');
    } finally {
      await deleteUser(admin, stranger.id);
    }
  });
});
