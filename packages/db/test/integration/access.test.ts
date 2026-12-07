import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import type { PlanneryClient } from '../../src/client';
import type { Database } from '../../src/database.types';
import { getDay } from '../../src/repo/day';
import { listTasks } from '../../src/repo/tasks';
import {
  createBackdatedTask,
  createUser,
  deleteRegisteredClients,
  deleteUser,
  oauthToken,
  serviceClient,
  userClient,
  type TestUser,
} from './helpers';

// The seed user is the single admin (supabase/seed.sql).
const ADMIN: TestUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'dev@plannery.local',
  password: 'plannery-dev-123',
};

let service: PlanneryClient;
let adminClient: PlanneryClient;

beforeAll(async () => {
  service = serviceClient();
  adminClient = await userClient(ADMIN);
});

function clientWithToken(token: string): PlanneryClient {
  const { url, publishableKey } = inject('supabase');
  return createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

describe('user approval', () => {
  let pending: TestUser;

  beforeAll(async () => {
    pending = await createUser(service, { status: 'pending' });
    await createBackdatedTask(service, pending.id);
  });
  afterAll(async () => {
    await deleteUser(service, pending.id);
  });

  it('a pending user sees no data and cannot call RPCs', async () => {
    const client = await userClient(pending);
    expect(await listTasks(client, pending.id)).toEqual([]);
    await expect(getDay(client, pending.id)).rejects.toMatchObject({ kind: 'forbidden' });
  });

  it('cannot approve themselves or become admin', async () => {
    const client = await userClient(pending);
    const { error } = await client.from('profiles').update({ status: 'approved', is_admin: true }).eq('user_id', pending.id);
    expect(error).not.toBeNull();
    await expect(client.rpc('admin_set_user_status', { p_user_id: pending.id, p_status: 'approved' })).resolves.toMatchObject({
      error: expect.objectContaining({ message: 'Admin only' }),
    });
  });

  it('the admin lists and approves the user, then data becomes visible', async () => {
    const list = await adminClient.rpc('admin_list_users');
    expect(list.error).toBeNull();
    expect(list.data?.find((u) => u.user_id === pending.id)?.status).toBe('pending');

    expect((await adminClient.rpc('admin_set_user_status', { p_user_id: pending.id, p_status: 'approved' })).error).toBeNull();
    const client = await userClient(pending);
    expect(await listTasks(client, pending.id)).toHaveLength(1);

    expect((await adminClient.rpc('admin_set_user_status', { p_user_id: pending.id, p_status: 'blocked' })).error).toBeNull();
    expect(await listTasks(await userClient(pending), pending.id)).toEqual([]);
  });

  it('the admin cannot block themselves and there is only one admin', async () => {
    const self = await adminClient.rpc('admin_set_user_status', { p_user_id: ADMIN.id, p_status: 'blocked' });
    expect(self.error?.message).toMatch(/own status/);
    const second = await service.from('profiles').update({ is_admin: true }).eq('user_id', pending.id);
    expect(second.error?.code).toBe('23505');
  });
});

describe('OAuth app approval (dynamic client registration)', () => {
  let user: TestUser;
  let token: string;
  let clientId: string;

  beforeAll(async () => {
    user = await createUser(service);
    await createBackdatedTask(service, user.id, { title: 'Через OAuth' });
    const result = await oauthToken(user);
    token = result.accessToken;
    clientId = result.clientId;
    // The access token is a regular Supabase JWT for the user, tagged with the app.
    expect(result.claims).toMatchObject({ sub: user.id, role: 'authenticated', client_id: clientId });
  });
  afterAll(async () => {
    await deleteUser(service, user.id);
    await deleteRegisteredClients(service);
  });

  it('a token of a not-yet-approved app sees nothing', async () => {
    const app = clientWithToken(token);
    expect(await listTasks(app, user.id)).toEqual([]);
    await expect(getDay(app, user.id)).rejects.toMatchObject({ kind: 'forbidden' });
    expect((await app.rpc('oauth_client_status', { p_client_id: clientId })).data).toBe('pending');
  });

  it('the admin sees the app and approves it; the token then works', async () => {
    const apps = await adminClient.rpc('admin_list_oauth_clients');
    expect(apps.data?.find((a) => a.client_id === clientId)).toMatchObject({
      client_name: 'Test MCP client',
      status: 'pending',
    });
    expect((await adminClient.rpc('admin_set_oauth_client_status', { p_client_id: clientId, p_status: 'approved' })).error).toBeNull();
    const app = clientWithToken(token);
    expect((await listTasks(app, user.id)).map((t) => t.title)).toEqual(['Через OAuth']);
    expect((await getDay(app, user.id)).length).toBe(1);
  });

  it('an app token can never use admin functions', async () => {
    const app = clientWithToken(token);
    expect((await app.rpc('admin_list_users')).error?.message).toBe('Admin only');
  });

  it('blocking the app cuts access immediately, even for issued tokens', async () => {
    expect((await adminClient.rpc('admin_set_oauth_client_status', { p_client_id: clientId, p_status: 'blocked' })).error).toBeNull();
    expect(await listTasks(clientWithToken(token), user.id)).toEqual([]);
  });

  it('a non-admin cannot approve apps', async () => {
    const session = await userClient(user);
    const r = await session.rpc('admin_set_oauth_client_status', { p_client_id: clientId, p_status: 'approved' });
    expect(r.error?.message).toBe('Admin only');
  });
});
