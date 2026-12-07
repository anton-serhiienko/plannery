import type { ReactNode } from 'react';
import { BottomNav } from '@/components/BottomNav';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <main className="pt-safe mx-auto max-w-xl px-4 pb-28">{children}</main>
      <BottomNav />
    </>
  );
}
