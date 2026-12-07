import type { ReactNode } from 'react';
import { BottomNav } from '@/components/BottomNav';
import { requireSession } from '@/lib/auth';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { profile } = await requireSession();
  return (
    <>
      <main className="pt-safe mx-auto max-w-xl px-4 pb-28">{children}</main>
      <BottomNav isAdmin={profile.is_admin} />
    </>
  );
}
