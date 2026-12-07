import 'server-only';
import type { PlanneryClient } from '@plannery/db';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { createClient } from './supabase/server';

export interface Session {
  supabase: PlanneryClient;
  userId: string;
}

/** Current user (verified JWT claims) or a redirect to /login. Cached per request. */
export const requireSession = cache(async (): Promise<Session> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect('/login');
  return { supabase, userId };
});
