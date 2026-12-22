import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { createBackdatedTask, createUser, deleteUser, serviceClient, type TestUser } from '@plannery/db/testing';
import type { PlanneryClient } from '@plannery/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlanneryServer } from '../src/server';

let admin: PlanneryClient;
let user: TestUser;
let client: Client;

beforeAll(async () => {
  admin = serviceClient();
  user = await createUser(admin);
  const server = createPlanneryServer({ client: admin, userId: user.id });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client.close();
  await deleteUser(admin, user.id);
});

interface ToolOutput {
  isError: boolean;
  text: string;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- test-only
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolOutput> {
  const result = await client.callTool({ name, arguments: args });
  const first = (result.content as { type: string; text?: string }[])[0];
  const text = first?.text ?? '';
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // error results are plain text
  }
  return { isError: result.isError === true, text, json };
}

describe('MCP tools', () => {
  it('get_today returns the date even when there are no tasks', async () => {
    const fresh = await createUser(admin);
    try {
      const server = createPlanneryServer({ client: admin, userId: fresh.id });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      await server.connect(st);
      const freshClient = new Client({ name: 'test-empty', version: '0.0.0' });
      await freshClient.connect(ct);
      const result = await freshClient.callTool({ name: 'get_today', arguments: {} });
      const text = (result.content as { text: string }[])[0]?.text ?? '';
      expect(JSON.parse(text)).toEqual({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), tasks: [] });
      await freshClient.close();
    } finally {
      await deleteUser(admin, fresh.id);
    }
  });

  it('exposes the twelve tools with annotations', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'create_task',
      'get_progress',
      'get_review',
      'get_today',
      'list_tasks',
      'mark_done',
      'set_pause',
      'set_plan',
      'skip_day',
      'update_plan',
      'update_plan_steps',
      'update_task',
    ]);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName['set_plan']?.annotations?.destructiveHint).toBe(true);
    expect(byName['get_today']?.annotations?.readOnlyHint).toBe(true);
    expect(byName['set_plan']?.description).toMatch(/REPLACE/);
    expect(byName['set_plan']?.inputSchema.properties).toHaveProperty('starts_on');
    expect(byName['update_plan']?.annotations?.destructiveHint).toBe(false);
  });

  it('runs the "make a plan and do today\'s step" flow by title', async () => {
    const created = await call('create_task', { title: 'Испанский', duration_min: 20 });
    expect(created.isError).toBe(false);
    expect(created.json.created).toMatchObject({ title: 'Испанский', schedule: 'daily', has_plan: false });

    const plan = await call('set_plan', {
      task: 'испанский', // case-insensitive title
      goal: 'A1 за 2 недели',
      steps: ['Артикли + 10 слов', 'ser/estar + повторить слова', 'Числа'],
    });
    expect(plan.json).toMatchObject({ created: true, steps_count: 3, replaced: null });

    const today = await call('get_today');
    expect(today.json.tasks).toEqual([
      expect.objectContaining({ title: 'Испанский', description: 'Артикли + 10 слов', step: '1 of 3', done: false }),
    ]);

    const done = await call('mark_done', { task: 'Испанский', note: 'легко' });
    expect(done.json).toMatchObject({
      done: true,
      completed_step: 1,
      next_step: { position: 2, description: 'ser/estar + повторить слова' },
    });

    const progress = await call('get_progress', { task: 'Испанский' });
    expect(progress.json).toMatchObject({
      plan: { total: 3, done: 1 },
      streak_days: 1,
      current_step: { position: 2 },
    });
    expect(progress.json.recent[0]).toMatchObject({ description: 'Артикли + 10 слов', note: 'легко' });
  });

  it('reports what set_plan replaced', async () => {
    const r = await call('set_plan', { task: 'Испанский', steps: ['Новый шаг'] });
    expect(r.json.created).toBe(false);
    expect(r.json.replaced.steps).toEqual([
      { position: 1, status: 'done', description: 'Артикли + 10 слов' },
      { position: 2, status: 'pending', description: 'ser/estar + повторить слова' },
      { position: 3, status: 'pending', description: 'Числа' },
    ]);
  });

  it('edits steps and lists them with ids', async () => {
    const r = await call('update_plan_steps', {
      task: 'Испанский',
      ops: [
        { op: 'insert', description: 'Шаг 2' },
        { op: 'insert', position: 1, description: 'Разминка' },
        { op: 'delete', position: 3 },
      ],
    });
    expect(r.isError).toBe(false);
    expect(r.json.deleted).toEqual([{ position: 3, description: 'Шаг 2' }]);
    expect(r.json.steps.map((s: { description: string }) => s.description)).toEqual(['Разминка', 'Новый шаг']);

    const list = await call('list_tasks', { include_steps: true });
    expect(list.json.tasks[0].steps).toHaveLength(2);
    expect(list.json.tasks[0].steps[0]).toEqual(expect.objectContaining({ id: expect.any(String), position: 1 }));
  });

  it('updates and deactivates a task, returning before/after', async () => {
    const r = await call('update_task', { task: 'Испанский', duration_min: 30, limit_min: 90, schedule: [1, 3, 5] });
    expect(r.json.before).toMatchObject({ duration_min: 20, limit_min: null });
    expect(r.json.after).toMatchObject({ duration_min: 30, limit_min: 90, schedule: [1, 3, 5] });
    const today = await call('get_today');
    expect(today.json.tasks[0]).toMatchObject({ limit_min: 90, spent_min: 0, timer_running: false });
    const cleared = await call('update_task', { task: 'Испанский', limit_min: null });
    expect(cleared.json.after.limit_min).toBeNull();

    await call('update_task', { task: 'Испанский', is_active: false });
    expect((await call('list_tasks')).json.tasks).toEqual([]);
    expect((await call('list_tasks', { include_inactive: true })).json.tasks).toHaveLength(1);
  });

  it('returns readable tool errors instead of failing the call', async () => {
    const missing = await call('mark_done', { task: 'Нет такой задачи' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/not_found: No task titled "Нет такой задачи"\. Existing tasks: "Испанский" \(inactive\)/);

    const future = await call('mark_done', { task: 'Испанский', date: '2999-01-01' });
    expect(future.isError).toBe(true);
    expect(future.text).toMatch(/invalid_input: Cannot change a future date/);

    const badDate = await call('get_today', { date: '07.12.2026' });
    expect(badDate.isError).toBe(true);

    const noPlan = await createBackdatedTask(admin, user.id, { title: 'Бег' });
    const ops = await call('update_plan_steps', { task: noPlan, ops: [{ op: 'insert', description: 'x' }] });
    expect(ops.isError).toBe(true);
    expect(ops.text).toMatch(/set_plan/);
  });

  it('never sees another user\'s tasks', async () => {
    const other = await createUser(admin);
    try {
      const foreign = await createBackdatedTask(admin, other.id, { title: 'Чужая задача' });
      const r = await call('mark_done', { task: foreign });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/not_found/);
      const list = await call('list_tasks', { include_inactive: true });
      expect(list.json.tasks.map((t: { title: string }) => t.title)).not.toContain('Чужая задача');
    } finally {
      await deleteUser(admin, other.id);
    }
  });

  it('postpones a plan with starts_on and lists it as upcoming', async () => {
    const created = await call('create_task', { title: 'Гитара' });
    expect(created.isError).toBe(false);
    const start = '2999-12-14';
    const plan = await call('set_plan', { task: 'Гитара', steps: ['Аккорды'], starts_on: start });
    expect(plan.json).toMatchObject({ created: true, starts_on: start });

    const day = await call('get_today');
    expect(day.json.tasks.map((t: { title: string }) => t.title)).not.toContain('Гитара');
    expect(day.json.upcoming).toEqual([expect.objectContaining({ title: 'Гитара', plan_starts_on: start })]);

    const early = await call('mark_done', { task: 'Гитара' });
    expect(early.isError).toBe(true);
    expect(early.text).toMatch(/plan starts on 2999-12-14/);

    const moved = await call('update_plan', { task: 'Гитара', starts_on: null });
    expect(moved.json).toEqual({
      before: { goal: null, starts_on: start },
      after: { goal: null, starts_on: null },
    });
    const now = await call('get_today');
    expect(now.json.tasks).toContainEqual(expect.objectContaining({ title: 'Гитара', description: 'Аккорды' }));
    expect(now.json.upcoming).toBeUndefined();
  });

  it('skips a day, takes it back, records effort and reviews the week', async () => {
    const id = await createBackdatedTask(admin, user.id, { title: 'Йога' });
    const skipped = await call('skip_day', { task: 'Йога', reason: 'sick', note: 'температура' });
    expect(skipped.json).toMatchObject({ skipped: true, skip_reason: 'sick', note: 'температура', changed: true });
    const day = await call('get_today');
    expect(day.json.tasks).toContainEqual(expect.objectContaining({ title: 'Йога', done: false, skip_reason: 'sick' }));

    expect((await call('skip_day', { task: 'Йога', skip: false })).json).toMatchObject({ skipped: false });
    expect((await call('mark_done', { task: 'Йога', effort: 'hard' })).json).toMatchObject({ done: true, effort: 'hard' });
    const tooLate = await call('skip_day', { task: 'Йога' });
    expect(tooLate.isError).toBe(true);
    expect(tooLate.text).toMatch(/un-mark it before skipping/);

    const review = await call('get_review');
    const task = review.json.tasks.find((t: { task_id: string }) => t.task_id === id);
    expect(task).toMatchObject({ done: 1, skipped: 0, missed: 6, open: 0, effort: { easy: 0, normal: 0, hard: 1 } });
    expect(task.days).toHaveLength(7);

    const bad = await call('get_review', { from: '2020-01-01' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/at most 92 days/);
  });

  it('supports a weekly goal and a pause of all tasks', async () => {
    const created = await call('create_task', { title: 'Зал', times_per_week: 1 });
    expect(created.json.created).toMatchObject({ schedule: 'daily', times_per_week: 1 });
    const gym = async () =>
      (await call('get_today')).json.tasks.find((t: { title: string }) => t.title === 'Зал');
    expect(await gym()).toMatchObject({ week: '0 of 1' });
    await call('mark_done', { task: 'Зал' });
    expect(await gym()).toMatchObject({ done: true, week: '1 of 1' });
    expect((await call('get_progress', { task: 'Зал' })).json).toMatchObject({ streak_days: null, streak_weeks: 1 });
    expect((await call('update_task', { task: 'Зал', times_per_week: null })).json.after.times_per_week).toBeNull();
    expect((await call('update_task', { task: 'Зал', times_per_week: 5, schedule: [1, 2] })).isError).toBe(true);

    const paused = await call('set_pause', { until: '2999-01-05' });
    expect(paused.json).toMatchObject({ pause: { ends_on: '2999-01-05' }, replaced: null });
    const day = await call('get_today');
    expect(day.json.paused).toMatchObject({ ends_on: '2999-01-05' });
    expect(day.json.tasks.every((t: { done: boolean }) => t.done)).toBe(true);
    expect((await call('set_pause', { paused: false })).json.ended).toMatchObject({ ends_on: '2999-01-05' });
    expect((await call('get_today')).json.paused).toBeUndefined();
  });

  it('sets and removes the reminder time of a task', async () => {
    const created = await call('create_task', { title: 'Чтение', remind_at: '21:30' });
    expect(created.json.created).toMatchObject({ remind_at: '21:30' });
    const changed = await call('update_task', { task: 'Чтение', remind_at: '09:00' });
    expect(changed.json).toMatchObject({ before: { remind_at: '21:30' }, after: { remind_at: '09:00' } });
    expect((await call('update_task', { task: 'Чтение', remind_at: '9 утра' })).isError).toBe(true);
    expect((await call('update_task', { task: 'Чтение', remind_at: null })).json.after.remind_at).toBeNull();
  });

  it('rejects a malformed start date', async () => {
    const r = await call('update_plan', { task: 'Гитара', starts_on: '14.12.2026' });
    expect(r.isError).toBe(true);
  });
});
