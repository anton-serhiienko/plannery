import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { signOutAction } from '@/app/actions';
import { requireSignedIn } from '@/lib/auth';

export const metadata: Metadata = { title: 'Ожидает одобрения' };

export default async function PendingPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { profile } = await requireSignedIn();
  const { next } = await searchParams;
  const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
  if (profile.status === 'approved') redirect(target);
  const blocked = profile.status === 'blocked';

  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
      <h1 className="text-2xl font-bold">{blocked ? 'Доступ закрыт' : 'Аккаунт ожидает одобрения'}</h1>
      <p className="mt-2 text-muted">
        {blocked
          ? 'Администратор заблокировал этот аккаунт.'
          : 'Администратор получит заявку и одобрит аккаунт. После этого обнови страницу.'}
      </p>
      <div className="mt-8 flex items-center gap-4">
        {blocked ? null : (
          <Link href={`/pending${next ? `?next=${encodeURIComponent(target)}` : ''}`} className="text-accent">
            Обновить
          </Link>
        )}
        <form action={signOutAction}>
          <button type="submit" className="text-muted hover:text-fg">
            Выйти
          </button>
        </form>
      </div>
    </main>
  );
}
