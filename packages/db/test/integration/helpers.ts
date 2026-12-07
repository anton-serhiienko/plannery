import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, inject } from 'vitest';
import './helpers-types';
import { createServiceClient, type PlanneryClient } from '../../src/client';
import type { Database } from '../../src/database.types';
import { unwrap } from '../../src/errors';
import { addDays, todayIn, type IsoDate } from '../../src/logic/dates';

export function serviceClient(): PlanneryClient {
  const { url, secretKey } = inject('supabase');
  return createServiceClient(url, secretKey);
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
}

export async function createUser(
  admin: PlanneryClient,
  options: { status?: 'pending' | 'approved' | 'blocked' } = {},
): Promise<TestUser> {
  const email = `test-${randomUUID()}@plannery.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error('createUser failed');
  // New accounts start as 'pending'; most tests need an approved user.
  const status = options.status ?? 'approved';
  if (status !== 'pending') {
    unwrap(
      await admin.from('profiles').update({ status }).eq('user_id', data.user.id).select('user_id').single(),
    );
  }
  return { id: data.user.id, email, password };
}

export async function deleteUser(admin: PlanneryClient, userId: string): Promise<void> {
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw error;
}

/** A client acting as a signed-in user with the publishable key (RLS applies). */
export async function userClient(user: TestUser): Promise<PlanneryClient> {
  const { url, publishableKey } = inject('supabase');
  const client = createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (error) throw error;
  return client;
}

export const today = (): IsoDate => todayIn('Europe/Kyiv');
export const daysAgo = (n: number): IsoDate => addDays(today(), -n);

/** Inserts a task whose created_at lies in the past, so past dates can be tested. */
export async function createBackdatedTask(
  admin: PlanneryClient,
  userId: string,
  options: { title?: string; scheduleDays?: number[]; createdDaysAgo?: number } = {},
): Promise<string> {
  const createdAt = new Date(Date.now() - (options.createdDaysAgo ?? 30) * 86_400_000);
  const row = unwrap(
    await admin
      .from('tasks')
      .insert({
        user_id: userId,
        title: options.title ?? 'Испанский',
        duration_min: 20,
        schedule_days: options.scheduleDays ?? [1, 2, 3, 4, 5, 6, 7],
        created_at: createdAt.toISOString(),
      })
      .select('id')
      .single(),
  );
  return row.id;
}

const REDIRECT_URI = 'http://localhost:9999/callback';

/** Full OAuth 2.1 flow: dynamic registration, authorize, consent, code exchange. */
export async function oauthToken(user: TestUser): Promise<{ clientId: string; accessToken: string; claims: Record<string, unknown> }> {
  const { url } = inject('supabase');

  const reg = await fetch(`${url}/auth/v1/oauth/clients/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test MCP client',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  expect(reg.status).toBeLessThan(300);
  const { client_id: clientId } = (await reg.json()) as { client_id: string };
  registeredClients.add(clientId);

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = new URL(`${url}/auth/v1/oauth/authorize`);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'test-state',
  }).toString();
  const redirect = await fetch(authorize, { redirect: 'manual' });
  const consentUrl = new URL(redirect.headers.get('location') ?? '');
  expect(consentUrl.pathname).toBe('/oauth/consent');
  const authorizationId = consentUrl.searchParams.get('authorization_id') ?? '';

  const session = await userClient(user);
  const details = await session.auth.oauth.getAuthorizationDetails(authorizationId);
  expect(details.error).toBeNull();
  const approved = await session.auth.oauth.approveAuthorization(authorizationId);
  expect(approved.error).toBeNull();
  const code = new URL(approved.data?.redirect_url ?? '').searchParams.get('code') ?? '';

  const tokenRes = await fetch(`${url}/auth/v1/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });
  expect(tokenRes.status).toBe(200);
  const { access_token: accessToken } = (await tokenRes.json()) as { access_token: string };
  const payload = accessToken.split('.')[1] ?? '';
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
  return { clientId, accessToken, claims };
}

const registeredClients = new Set<string>();

/** Deletes OAuth apps registered by oauthToken() so test runs do not pile up clients. */
export async function deleteRegisteredClients(admin: PlanneryClient): Promise<void> {
  for (const id of registeredClients) {
    await admin.auth.admin.oauth.deleteClient(id);
    registeredClients.delete(id);
  }
}
