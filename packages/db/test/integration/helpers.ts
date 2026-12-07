import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { inject } from 'vitest';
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

export async function createUser(admin: PlanneryClient): Promise<TestUser> {
  const email = `test-${randomUUID()}@plannery.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error('createUser failed');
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
