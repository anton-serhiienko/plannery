import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { addDays, todayIn, type IsoDate } from '../../src/logic/dates';
import { getDay, markDone, skipDay } from '../../src/repo/day';
import {
  collectDuePushes,
  countPushSubscriptions,
  getNotificationSettings,
  requestTestPush,
  savePushSubscription,
  setNotificationSettings,
  startTimer,
  stopTimer,
} from '../../src/repo/notifications';
import { setPause } from '../../src/repo/pauses';
import { setPlan } from '../../src/repo/plans';
import { updateTask } from '../../src/repo/tasks';
import type { DuePush } from '../../src/repo/types';
import { createBackdatedTask, createUser, deleteUser, serviceClient, userClient, type TestUser } from './helpers';

// The user lives in UTC so "17:00 local" is simply 17:00Z.
const TZ = 'UTC';
const localToday = (): IsoDate => todayIn(TZ);
const at = (date: IsoDate, hhmm: string): Date => new Date(`${date}T${hhmm}:00Z`);
const minutesFromNow = (m: number): Date => new Date(Date.now() + m * 60_000);

let admin: PlanneryClient;
let user: TestUser;
let client: PlanneryClient;
let taskId: string;
let endpoint: string;

async function subscribe(c: PlanneryClient): Promise<string> {
  const ep = `https://push.example.test/${randomUUID()}`;
  await savePushSubscription(c, { endpoint: ep, p256dh: 'BPk-test-key', auth: 'auth-secret' });
  return ep;
}

/** Collects at `now` and keeps only this test's messages (other users may be due too). */
async function collect(now?: Date, endpoints: string[] = [endpoint]): Promise<DuePush[]> {
  return (await collectDuePushes(admin, now)).filter((m) => endpoints.includes(m.endpoint));
}

beforeEach(async () => {
  admin = serviceClient();
  user = await createUser(admin);
  await admin.from('profiles').update({ timezone: TZ }).eq('user_id', user.id).throwOnError();
  client = await userClient(user);
  taskId = await createBackdatedTask(admin, user.id, { title: 'Испанский' });
  endpoint = await subscribe(client);
});

afterEach(async () => {
  await deleteUser(admin, user.id);
});

describe('daily reminder', () => {
  it('fires once after 17:00 local with the open tasks', async () => {
    const day = localToday();
    expect(await collect(at(day, '16:59'))).toEqual([]);

    const due = await collect(at(day, '17:01'));
    expect(due).toEqual([
      {
        endpoint,
        p256dh: 'BPk-test-key',
        auth: 'auth-secret',
        payload: {
          title: 'Задачи на сегодня',
          body: 'Не выполнено: Испанский',
          tag: 'daily',
          url: '/',
          open: 1,
          done: { task_id: taskId, date: day },
        },
      },
    ]);

    // Already sent today.
    expect(await collect(at(day, '17:30'))).toEqual([]);
  });

  it('stays silent when every task of the day is done', async () => {
    await markDone(admin, user.id, { taskId });
    expect(await collect(at(localToday(), '17:05'))).toEqual([]);
  });

  it('lists at most three titles', async () => {
    for (const title of ['Бег', 'Чтение', 'Гитара']) await createBackdatedTask(admin, user.id, { title });
    const [msg] = await collect(at(localToday(), '17:00'));
    expect(msg?.payload.body).toBe('Не выполнено: Испанский, Бег и ещё 2');
    expect(msg?.payload.open).toBe(4);
    expect(msg?.payload.done).toBeUndefined(); // several tasks: nothing single to mark
  });

  it('respects the user settings and the 3-hour window', async () => {
    const day = localToday();
    expect(await getNotificationSettings(admin, user.id)).toEqual({ daily_enabled: true, daily_time: '17:00' });

    await setNotificationSettings(client, user.id, { daily_enabled: true, daily_time: '09:30' });
    expect(await collect(at(day, '09:29'))).toEqual([]);
    expect(await collect(at(day, '12:31'))).toEqual([]); // window [09:30, 12:30) passed
    expect(await collect(at(day, '09:45'))).toHaveLength(1);

    await setNotificationSettings(client, user.id, { daily_enabled: false, daily_time: '09:30' });
    expect(await collect(at(addDays(day, 1), '09:45'))).toEqual([]);
  });

  it('sends one message per device and nothing without a subscription or approval', async () => {
    const second = await subscribe(client);
    expect(await countPushSubscriptions(client, user.id)).toBe(2);
    expect(await collect(at(localToday(), '17:10'), [endpoint, second])).toHaveLength(2);

    const pending = await createUser(admin, { status: 'pending' });
    const other = await createUser(admin);
    try {
      await admin.from('profiles').update({ timezone: TZ }).in('user_id', [pending.id, other.id]).throwOnError();
      await createBackdatedTask(admin, pending.id);
      await createBackdatedTask(admin, other.id);
      // `other` has no subscription; `pending` cannot even subscribe.
      await expect(subscribe(await userClient(pending))).rejects.toMatchObject({ kind: 'forbidden' });
      const all = await collectDuePushes(admin, at(localToday(), '17:20'));
      expect(all.filter((m) => m.endpoint !== endpoint && m.endpoint !== second)).toEqual([]);
    } finally {
      await deleteUser(admin, pending.id);
      await deleteUser(admin, other.id);
    }
  });
});

describe('task reminder', () => {
  // Tomorrow: a time saved now is always still ahead there.
  const tomorrow = () => addDays(localToday(), 1);

  beforeEach(async () => {
    await setNotificationSettings(client, user.id, { daily_enabled: false, daily_time: '17:00' });
  });

  it('fires once at the time of the task, with its current step', async () => {
    await createBackdatedTask(admin, user.id, { title: 'Бег' });
    const { after } = await updateTask(client, user.id, taskId, { remind_at: '09:00' });
    expect(after.remind_at).toBe('09:00');
    const day = tomorrow();
    expect(await collect(at(day, '08:59'))).toEqual([]);
    expect((await collect(at(day, '09:00'))).map((m) => m.payload)).toEqual([
      {
        title: 'Испанский',
        body: 'Пора заняться',
        tag: `task:${taskId}`,
        url: '/',
        open: 2,
        done: { task_id: taskId, date: day },
      },
    ]);
    expect(await collect(at(day, '09:01'))).toEqual([]);

    await setPlan(client, user.id, { taskId, steps: ['Алфавит', 'Глаголы'] });
    const [next] = await collect(at(addDays(day, 1), '11:59'));
    expect(next?.payload.body).toBe('Алфавит');
    expect(await collect(at(addDays(day, 2), '12:01'))).toEqual([]); // window [09:00, 12:00) passed
  });

  it('is independent of the evening reminder, which still lists the task', async () => {
    await setNotificationSettings(client, user.id, { daily_enabled: true, daily_time: '17:00' });
    await updateTask(client, user.id, taskId, { remind_at: '16:30' });
    const day = tomorrow();
    expect((await collect(at(day, '16:30'))).map((m) => m.payload.tag)).toEqual([`task:${taskId}`]);
    expect((await collect(at(day, '17:00'))).map((m) => m.payload.tag)).toEqual(['daily']);
  });

  it('is silent when the task is not part of the day', async () => {
    await updateTask(client, user.id, taskId, { remind_at: '09:00' });
    const day = tomorrow();
    await setPause(client, user.id, { from: day, until: day });
    expect(await collect(at(day, '09:00'))).toEqual([]);
    await updateTask(client, user.id, taskId, { is_active: false });
    expect(await collect(at(addDays(day, 1), '09:00'))).toEqual([]);
    await updateTask(client, user.id, taskId, { is_active: true, remind_at: null });
    expect(await collect(at(addDays(day, 2), '09:00'))).toEqual([]);
  });

  it('is silent when the task is done or skipped', async () => {
    const other = await createBackdatedTask(admin, user.id, { title: 'Бег' });
    for (const id of [taskId, other]) await updateTask(client, user.id, id, { remind_at: '00:00' });
    // Saved after the time has passed today: allow today's reminder again.
    await admin.from('tasks').update({ last_reminded_on: null }).eq('user_id', user.id).throwOnError();
    await markDone(client, user.id, { taskId });
    await skipDay(client, user.id, { taskId: other, reason: 'rest' });
    expect(await collect(at(localToday(), '00:01'))).toEqual([]);
  });

  it('a time that has already passed starts tomorrow; a new time re-arms the reminder', async () => {
    const saved = async () =>
      (await admin.from('tasks').select('last_reminded_on').eq('id', taskId).single().throwOnError()).data
        ?.last_reminded_on;
    await updateTask(client, user.id, taskId, { remind_at: '00:00' });
    expect(await saved()).toBe(localToday());
    // Saving the form again without a new time keeps the mark.
    await updateTask(client, user.id, taskId, { title: 'Español', remind_at: '00:00' });
    expect(await saved()).toBe(localToday());
    await updateTask(client, user.id, taskId, { remind_at: null });
    expect(await saved()).toBeNull();
  });

  it('cuts long titles: the Worker rejects a batch with a title over 200 characters', async () => {
    await updateTask(client, user.id, taskId, { title: 'я'.repeat(200), limit_min: 1 });
    await startTimer(client, user.id, taskId);
    const [msg] = await collect(minutesFromNow(2));
    expect(msg?.payload.title).toHaveLength(180 + ': время вышло'.length);
  });
});

describe('time limit', () => {
  beforeEach(async () => {
    await admin.from('tasks').update({ limit_min: 90 }).eq('id', taskId).throwOnError();
    // Keep the daily reminder out of these checks (they may run inside its window).
    await setNotificationSettings(client, user.id, { daily_enabled: false, daily_time: '17:00' });
  });

  it('notifies once when the running timer reaches the limit', async () => {
    const started = await startTimer(client, user.id, taskId);
    expect(started).toMatchObject({ timer_elapsed_sec: 0, limit_min: 90 });
    // Starting again keeps the first start.
    expect((await startTimer(client, user.id, taskId)).timer_started_at).toBe(started.timer_started_at);

    expect(await collect(minutesFromNow(89))).toEqual([]);
    const due = await collect(minutesFromNow(91));
    expect(due.map((m) => m.payload)).toEqual([
      {
        title: 'Испанский: время вышло',
        body: '1 ч 30 мин — пора передохнуть',
        tag: `limit:${taskId}`,
        url: '/',
        open: 1,
        done: { task_id: taskId, date: started.timer_started_at.slice(0, 10) },
      },
    ]);
    expect(await collect(minutesFromNow(120))).toEqual([]);
  });

  it('adds up start/stop rounds', async () => {
    await startTimer(client, user.id, taskId);
    // Pretend the first round started 60 minutes ago.
    await admin
      .from('day_entries')
      .update({ timer_started_at: new Date(Date.now() - 60 * 60_000).toISOString() })
      .eq('task_id', taskId)
      .throwOnError();
    const stopped = await stopTimer(client, user.id, taskId);
    expect(stopped.stopped).toBe(true);
    expect(stopped.timer_elapsed_sec).toBeGreaterThanOrEqual(3600);
    expect((await stopTimer(client, user.id, taskId)).stopped).toBe(false);

    // Stopped: the time does not grow.
    expect(await collect(minutesFromNow(60))).toEqual([]);

    await startTimer(client, user.id, taskId);
    expect(await collect(minutesFromNow(29))).toEqual([]);
    expect(await collect(minutesFromNow(31))).toHaveLength(1);

    const [item] = await getDay(admin, user.id);
    expect(item).toMatchObject({ limit_min: 90 });
    expect(item?.timer_started_at).not.toBeNull();
  });

  it('marking the day done stops the timer and the push', async () => {
    await startTimer(client, user.id, taskId);
    await markDone(client, user.id, { taskId });
    const [item] = await getDay(admin, user.id);
    expect(item?.timer_started_at).toBeNull();
    expect(await collect(minutesFromNow(120))).toEqual([]);
    await expect(startTimer(client, user.id, taskId)).rejects.toMatchObject({ kind: 'invalid_input' });
  });

  it('rejects tasks that are not part of today', async () => {
    const weekdayTomorrow = ((new Date().getUTCDay() + 1) % 7) || 7; // ISO weekday of tomorrow
    const other = await createBackdatedTask(admin, user.id, { scheduleDays: [weekdayTomorrow] });
    await expect(startTimer(client, user.id, other)).rejects.toMatchObject({ kind: 'invalid_input' });
  });
});

describe('test push', () => {
  it('goes to every device once, and only while fresh', async () => {
    await setNotificationSettings(client, user.id, { daily_enabled: false, daily_time: '17:00' });
    const second = await subscribe(client);
    await requestTestPush(client, user.id);
    const due = await collect(undefined, [endpoint, second]);
    expect(due.map((m) => m.payload.tag)).toEqual(['test', 'test']);
    expect(due[0]?.payload).toEqual({ title: 'Plannery', body: 'Уведомления работают', tag: 'test', url: '/settings' });
    expect(await collect(undefined, [endpoint, second])).toEqual([]);

    await requestTestPush(client, user.id);
    expect(await collect(minutesFromNow(11))).toEqual([]); // stale request is dropped
  });

  it('cannot fake the dispatcher bookkeeping', async () => {
    const { error } = await client
      .from('notification_settings')
      .upsert({ user_id: user.id, last_daily_sent_on: '2000-01-01' });
    expect(error?.code).toBe('42501');
  });
});

describe('subscriptions', () => {
  it('are private and move to whoever subscribes on the device last', async () => {
    const other = await createUser(admin);
    try {
      const otherClient = await userClient(other);
      expect(await countPushSubscriptions(otherClient, user.id)).toBe(0);

      // Same browser, another account: the endpoint now belongs to `other`.
      await savePushSubscription(otherClient, { endpoint, p256dh: 'BPk-new', auth: 'auth-new' });
      expect(await countPushSubscriptions(client, user.id)).toBe(0);
      expect(await countPushSubscriptions(otherClient, other.id)).toBe(1);
    } finally {
      await deleteUser(admin, other.id);
    }
  });

  it('cannot be written directly', async () => {
    const { error } = await client
      .from('push_subscriptions')
      .insert({ user_id: user.id, endpoint: `https://push.example.test/${randomUUID()}`, p256dh: 'x', auth: 'y' });
    expect(error?.code).toBe('42501');
  });
});
