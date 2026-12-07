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
