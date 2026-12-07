import 'server-only';
import { getProfile, type PlanneryClient, type Profile } from '@plannery/db';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { createClient } from './supabase/server';

export interface SignedIn {
  supabase: PlanneryClient;
  userId: string;
  profile: Profile;
}

/** Signed-in user, whatever their approval status; redirects to /login otherwise. */
export const requireSignedIn = cache(async (): Promise<SignedIn> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect('/login');
  const profile = await getProfile(supabase, userId);
  return { supabase, userId, profile };
});

/** Approved user; pending/blocked accounts go to /pending. Cached per request. */
export const requireSession = cache(async (): Promise<SignedIn> => {
  const session = await requireSignedIn();
  if (session.profile.status !== 'approved') redirect('/pending');
  return session;
});

export async function requireAdmin(): Promise<SignedIn> {
  const session = await requireSession();
  if (!session.profile.is_admin) redirect('/');
  return session;
}
