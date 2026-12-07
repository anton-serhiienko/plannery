import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import { applyStepOps, setPlan } from '../../src/repo/plans';
import { createBackdatedTask, createUser, deleteUser, serviceClient, type TestUser } from './helpers';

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

const descriptions = (steps: { description: string }[]) => steps.map((s) => s.description);

describe('set_plan', () => {
  it('creates a plan and reports nothing replaced', async () => {
    const r = await setPlan(admin, user.id, { taskId, goal: ' A1 ', steps: [' a ', 'b'] });
    expect(r).toMatchObject({ created: true, replaced: null, goal: 'A1' });
    expect(r.steps.map((s) => [s.position, s.description])).toEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
  });

  it('replacing returns the old goal and steps', async () => {
    await setPlan(admin, user.id, { taskId, goal: 'old', steps: ['x', 'y'] });
    const r = await setPlan(admin, user.id, { taskId, goal: 'new', steps: ['z'] });
    expect(r.created).toBe(false);
    expect(r.replaced?.goal).toBe('old');
    expect(descriptions(r.replaced?.steps ?? [])).toEqual(['x', 'y']);
    expect(descriptions(r.steps)).toEqual(['z']);
  });

  it('rejects empty plans and empty steps', async () => {
    await expect(setPlan(admin, user.id, { taskId, steps: [] })).rejects.toMatchObject({
      kind: 'invalid_input',
    });
    await expect(setPlan(admin, user.id, { taskId, steps: ['ok', '  '] })).rejects.toMatchObject({
      kind: 'invalid_input',
    });
  });
});

describe('apply_step_ops', () => {
  beforeEach(async () => {
    await setPlan(admin, user.id, { taskId, steps: ['a', 'b', 'c', 'd'] });
  });

  it('inserts, moves, updates and deletes in order with contiguous positions', async () => {
    const r = await applyStepOps(admin, user.id, taskId, [
      { op: 'insert', position: 1, description: 'intro' }, // intro a b c d
      { op: 'move', position: 5, to: 2 }, //                     intro d a b c
      { op: 'update', position: 3, description: 'A!' }, //      intro d A! b c
      { op: 'delete', position: 4 }, //                          intro d A! c
      { op: 'insert', description: 'outro' }, //                 intro d A! c outro
    ]);
    expect(descriptions(r.steps)).toEqual(['intro', 'd', 'A!', 'c', 'outro']);
    expect(r.steps.map((s) => s.position)).toEqual([1, 2, 3, 4, 5]);
    expect(descriptions(r.deleted)).toEqual(['b']);
    expect(r.applied).toHaveLength(5);
  });

  it('targets steps by id', async () => {
    const before = await applyStepOps(admin, user.id, taskId, [{ op: 'move', position: 1, to: 4 }]);
    const stepA = before.steps.find((s) => s.description === 'a');
    const r = await applyStepOps(admin, user.id, taskId, [
      { op: 'update', step_id: stepA?.id, status: 'done' },
    ]);
    expect(r.steps.find((s) => s.description === 'a')?.status).toBe('done');
  });

  it('is atomic: one bad op rolls back the whole batch', async () => {
    await expect(
      applyStepOps(admin, user.id, taskId, [
        { op: 'delete', position: 1 },
        { op: 'move', position: 1, to: 99 },
      ]),
    ).rejects.toMatchObject({ kind: 'invalid_input' });
    const r = await applyStepOps(admin, user.id, taskId, [{ op: 'update', position: 1, description: 'a' }]);
    expect(descriptions(r.steps)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('requires an existing plan', async () => {
    const other = await createBackdatedTask(admin, user.id, { title: 'Без плана' });
    await expect(
      applyStepOps(admin, user.id, other, [{ op: 'insert', description: 'x' }]),
    ).rejects.toMatchObject({ kind: 'not_found' });
  });
});
