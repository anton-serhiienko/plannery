import type { PlanneryClient } from '../client';
import { toDbError, unwrap } from '../errors';
import type { IsoDate } from '../logic/dates';
import type { Pause } from '../logic/pause';

/** The running or upcoming pause (there is at most one), or null. */
export async function getPause(client: PlanneryClient, userId: string, today: IsoDate): Promise<Pause | null> {
  const { data, error } = await client
    .from('pauses')
    .select('starts_on, ends_on')
    .eq('user_id', userId)
    .or(`ends_on.is.null,ends_on.gte.${today}`)
    .order('starts_on')
    .limit(1);
  if (error) throw toDbError(error);
  return data[0] ?? null;
}

/** Every pause, past ones included. */
export async function listPauses(client: PlanneryClient, userId: string): Promise<Pause[]> {
  return unwrap(await client.from('pauses').select('starts_on, ends_on').eq('user_id', userId).order('starts_on'));
}

export interface SetPauseInput {
  /** Omit: a running pause keeps its start, a new one starts today. */
  from?: IsoDate;
  /** Last paused day; omit = until further notice. */
  until?: IsoDate;
}

/** Pauses all tasks, replacing the running or upcoming pause. */
export async function setPause(
  client: PlanneryClient,
  userId: string,
  input: SetPauseInput = {},
): Promise<{ pause: Pause; replaced: Pause | null }> {
  const args: { p_user_id: string; p_from?: string; p_until?: string } = { p_user_id: userId };
  if (input.from !== undefined) args.p_from = input.from;
  if (input.until !== undefined) args.p_until = input.until;
  return unwrap(await client.rpc('set_pause', args)) as unknown as { pause: Pause; replaced: Pause | null };
}

/** Brings the tasks back from today. `ended` is the pause as it was, or null if there was none. */
export async function endPause(client: PlanneryClient, userId: string): Promise<{ ended: Pause | null }> {
  return unwrap(await client.rpc('end_pause', { p_user_id: userId })) as unknown as { ended: Pause | null };
}
