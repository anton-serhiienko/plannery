import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { getDay, markDone } from '../../src/repo/day';
import { setPlan } from '../../src/repo/plans';
import { getProgress } from '../../src/repo/progress';
import { listTasks } from '../../src/repo/tasks';
import {
  createBackdatedTask,
  createUser,
  daysAgo,
  deleteUser,
  serviceClient,
  userClient,
  type TestUser,
} from './helpers';

let admin: PlanneryClient;
let alice: TestUser;
let bob: TestUser;
let aliceTask: string;
let bobClient: PlanneryClient;
let aliceClient: PlanneryClient;

beforeAll(async () => {
  admin = serviceClient();
  alice = await createUser(admin);
  bob = await createUser(admin);
  aliceTask = await createBackdatedTask(admin, alice.id);
  await setPlan(admin, alice.id, { taskId: aliceTask, steps: ['s1', 's2'] });
  aliceClient = await userClient(alice);
  bobClient = await userClient(bob);
});

afterAll(async () => {
  await deleteUser(admin, alice.id);
  await deleteUser(admin, bob.id);
});

describe('row level security (publishable key + user session)', () => {
  it('the owner sees and edits their data through the same repo functions', async () => {
    expect((await listTasks(aliceClient, alice.id)).map((t) => t.id)).toEqual([aliceTask]);
    const r = await markDone(aliceClient, alice.id, { taskId: aliceTask, date: daysAgo(1) });
    expect(r.step_consumed).toBe(true);
  });

  it('another user sees nothing', async () => {
    const { data } = await bobClient.from('tasks').select('id');
    expect(data).toEqual([]);
    const { data: steps } = await bobClient.from('plan_steps').select('id');
    expect(steps).toEqual([]);
    expect(await getDay(bobClient, bob.id)).toEqual([]);
  });

  it('another user cannot act on behalf of the owner', async () => {
    await expect(getDay(bobClient, alice.id)).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(markDone(bobClient, bob.id, { taskId: aliceTask })).rejects.toMatchObject({
      kind: 'not_found',
    });
  });

  it('another user cannot insert rows into the owner\'s task', async () => {
    const { error } = await bobClient
      .from('day_entries')
      .insert({ user_id: bob.id, task_id: aliceTask, date: daysAgo(5), description_snapshot: 'x' });
    expect(error).not.toBeNull(); // composite FK (task_id, user_id) has no match
  });

  it('anon (no session) cannot read or call RPCs', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const { inject } = await import('vitest');
    const { url, publishableKey } = inject('supabase');
    const anon = createClient(url, publishableKey, { auth: { persistSession: false } });
    const { data } = await anon.from('tasks').select('id');
    expect(data ?? []).toEqual([]);
    const rpc = await anon.rpc('get_day', { p_user_id: alice.id });
    expect(rpc.error).not.toBeNull();
  });

  it('progress counts streak and history', async () => {
    const p = await getProgress(admin, alice.id, aliceTask);
    expect(p.plan).toMatchObject({ total: 2, done: 1 });
    expect(p.streak_days).toBe(1); // yesterday done, today still open
    expect(p.done_days_total).toBe(1);
    expect(p.recent[0]?.date).toBe(daysAgo(1));
  });
});
