import type { PlanneryClient } from '../client';
import type { Database } from '../database.types';
import { DbError, unwrap } from '../errors';

export type ApprovalStatus = Database['public']['Enums']['approval_status'];

export interface Profile {
  user_id: string;
  timezone: string;
  status: ApprovalStatus;
  is_admin: boolean;
}

export interface AdminUser {
  user_id: string;
  email: string;
  status: ApprovalStatus;
  is_admin: boolean;
  created_at: string;
  decided_at: string | null;
}

export interface AdminOAuthClient {
  client_id: string;
  client_name: string | null;
  client_uri: string | null;
  /** Comma-separated, as stored by Supabase Auth. */
  redirect_uris: string;
  registration_type: string;
  created_at: string;
  status: ApprovalStatus;
  decided_at: string | null;
}

export async function getProfile(client: PlanneryClient, userId: string): Promise<Profile> {
  const row = await client
    .from('profiles')
    .select('user_id, timezone, status, is_admin')
    .eq('user_id', userId)
    .maybeSingle();
  if (row.error === null && row.data === null) {
    throw new DbError('not_found', `Profile ${userId} not found`, 'P0002');
  }
  return unwrap(row);
}

/** The only profile field a user may change; the database checks the IANA name. */
export async function setTimezone(client: PlanneryClient, userId: string, timezone: string): Promise<void> {
  unwrap(await client.from('profiles').update({ timezone }).eq('user_id', userId).select('user_id').single());
}

export async function adminListUsers(client: PlanneryClient): Promise<AdminUser[]> {
  const rows: AdminUser[] = unwrap(await client.rpc('admin_list_users'));
  return rows;
}

export async function adminSetUserStatus(
  client: PlanneryClient,
  userId: string,
  status: ApprovalStatus,
): Promise<void> {
  const { error } = await client.rpc('admin_set_user_status', { p_user_id: userId, p_status: status });
  if (error) unwrap({ data: null, error });
}

export async function adminListOAuthClients(client: PlanneryClient): Promise<AdminOAuthClient[]> {
  const rows: AdminOAuthClient[] = unwrap(await client.rpc('admin_list_oauth_clients'));
  return rows;
}

export async function adminSetOAuthClientStatus(
  client: PlanneryClient,
  clientId: string,
  status: ApprovalStatus,
): Promise<void> {
  const { error } = await client.rpc('admin_set_oauth_client_status', {
    p_client_id: clientId,
    p_status: status,
  });
  if (error) unwrap({ data: null, error });
}

/** Admin decision about an OAuth app; 'pending' when not decided yet. */
export async function oauthClientStatus(client: PlanneryClient, clientId: string): Promise<ApprovalStatus> {
  return unwrap(await client.rpc('oauth_client_status', { p_client_id: clientId }));
}
