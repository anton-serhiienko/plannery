import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

export type PlanneryClient = SupabaseClient<Database>;

/**
 * Server-side client using the SECRET key. It bypasses RLS, so every repo
 * function scopes queries by an explicit userId. Never use it in a browser.
 */
export function createServiceClient(url: string, secretKey: string): PlanneryClient {
  return createClient<Database>(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * Client acting as the user who owns `accessToken` (an Auth session or OAuth app
 * token). Uses the publishable key, so RLS applies.
 */
export function createUserTokenClient(url: string, publishableKey: string, accessToken: string): PlanneryClient {
  return createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
