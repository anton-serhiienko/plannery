import 'server-only';
import { createServerClient } from '@supabase/ssr';
import type { Database, PlanneryClient } from '@plannery/db';
import { cookies } from 'next/headers';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../env';

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 * Uses the publishable key + the user's session cookie, so RLS applies.
 */
export async function createClient(): Promise<PlanneryClient> {
  const cookieStore = await cookies();
  return createServerClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // proxy.ts refreshes the session, so this is safe to ignore.
        }
      },
    },
  });
}
