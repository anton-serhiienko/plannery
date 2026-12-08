import type { PlanneryClient } from '../client';
import { DbError, toDbError, unwrap } from '../errors';
import type {
  DuePush,
  NotificationSettings,
  PushSubscriptionInput,
  TimerStarted,
  TimerStopped,
} from './types';

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = { daily_enabled: true, daily_time: '17:00' };

/** Starts today's timer for a task (no-op if it already runs). */
export async function startTimer(client: PlanneryClient, userId: string, taskId: string): Promise<TimerStarted> {
  const rows: TimerStarted[] = unwrap(await client.rpc('start_timer', { p_task_id: taskId, p_user_id: userId }));
  const row = rows[0];
  if (!row) throw new DbError('unknown', 'start_timer returned no row');
  return row;
}

/** Stops today's timer for a task; the elapsed time is kept for the day. */
export async function stopTimer(client: PlanneryClient, userId: string, taskId: string): Promise<TimerStopped> {
  const rows: TimerStopped[] = unwrap(await client.rpc('stop_timer', { p_task_id: taskId, p_user_id: userId }));
  const row = rows[0];
  if (!row) throw new DbError('unknown', 'stop_timer returned no row');
  return row;
}

/** "17:00:00" -> "17:00" */
function toHhMm(time: string): string {
  return time.slice(0, 5);
}

/** The user's settings, or the defaults when they never changed them. */
export async function getNotificationSettings(client: PlanneryClient, userId: string): Promise<NotificationSettings> {
  const { data, error } = await client
    .from('notification_settings')
    .select('daily_enabled, daily_time')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw toDbError(error);
  return data
    ? { daily_enabled: data.daily_enabled, daily_time: toHhMm(data.daily_time) }
    : DEFAULT_NOTIFICATION_SETTINGS;
}

export async function setNotificationSettings(
  client: PlanneryClient,
  userId: string,
  settings: NotificationSettings,
): Promise<NotificationSettings> {
  const row = unwrap(
    await client.rpc('set_notification_settings', {
      p_daily_enabled: settings.daily_enabled,
      p_daily_time: settings.daily_time,
      p_user_id: userId,
    }),
  );
  return { daily_enabled: row.daily_enabled, daily_time: toHhMm(row.daily_time) };
}

/** Asks the dispatcher to push a test message to every device of the user (within a minute). */
export async function requestTestPush(client: PlanneryClient, userId: string): Promise<void> {
  const { error } = await client.rpc('request_test_push', { p_user_id: userId });
  if (error) throw toDbError(error);
}

/**
 * Saves this device's push subscription for the signed-in user.
 * Session clients only: the database takes the user from the session.
 */
export async function savePushSubscription(client: PlanneryClient, input: PushSubscriptionInput): Promise<string> {
  return unwrap(
    await client.rpc('save_push_subscription', {
      p_endpoint: input.endpoint,
      p_p256dh: input.p256dh,
      p_auth: input.auth,
    }),
  );
}

export async function deletePushSubscription(client: PlanneryClient, userId: string, endpoint: string): Promise<void> {
  unwrap(await client.from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', endpoint).select('id'));
}

export async function countPushSubscriptions(client: PlanneryClient, userId: string): Promise<number> {
  const { count, error } = await client
    .from('push_subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (error) throw toDbError(error);
  return count ?? 0;
}

/**
 * What is due at `now` across all users, marked as sent in the same call.
 * Service role only: the cron job calls the SQL function directly, tests call this.
 */
export async function collectDuePushes(client: PlanneryClient, now?: Date): Promise<DuePush[]> {
  const args: { p_now?: string } = {};
  if (now !== undefined) args.p_now = now.toISOString();
  return unwrap(await client.rpc('collect_due_pushes', args)) as unknown as DuePush[];
}
