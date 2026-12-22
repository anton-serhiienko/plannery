import type { Metadata } from 'next';
import { signInAction } from '@/app/actions';
import { AppBadge } from '@/components/AppBadge';
import { AuthForm } from '@/components/AuthForm';

export const metadata: Metadata = { title: 'Вход' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
      <AppBadge count={0} />
      <h1 className="text-3xl font-bold tracking-tight">Plannery</h1>
      <p className="mt-1 mb-8 text-muted">Ежедневные задачи с планом</p>
      <AuthForm mode="login" next={next ?? '/'} action={signInAction} />
    </main>
  );
}
