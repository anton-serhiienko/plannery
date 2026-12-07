import type { Metadata } from 'next';
import { signUpAction } from '@/app/actions';
import { AuthForm } from '@/components/AuthForm';

export const metadata: Metadata = { title: 'Регистрация' };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">
      <h1 className="text-3xl font-bold tracking-tight">Регистрация</h1>
      <p className="mt-1 mb-8 text-muted">После регистрации администратор должен одобрить аккаунт.</p>
      <AuthForm mode="signup" next={next ?? '/'} action={signUpAction} />
    </main>
  );
}
