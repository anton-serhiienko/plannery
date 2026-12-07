'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import type { ActionState } from '@/lib/errors';
import { SubmitButton } from './SubmitButton';
import { inputClass, labelClass } from './ui';

interface AuthFormProps {
  mode: 'login' | 'signup';
  next: string;
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
}

export function AuthForm({ mode, next, action }: AuthFormProps) {
  const [state, formAction] = useActionState(action, null);
  const isSignup = mode === 'signup';
  const other = isSignup ? '/login' : '/signup';
  const nextQuery = next !== '/' ? `?next=${encodeURIComponent(next)}` : '';

  if (state && 'ok' in state && state.message) {
    return <p className="rounded-xl bg-surface p-4 text-sm">{state.message}</p>;
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="email" className={labelClass}>
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className={inputClass} />
      </div>
      <div>
        <label htmlFor="password" className={labelClass}>
          Пароль{isSignup ? ' (минимум 10 символов)' : ''}
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={isSignup ? 'new-password' : 'current-password'}
          minLength={isSignup ? 10 : undefined}
          required
          className={inputClass}
        />
      </div>
      {state && 'error' in state ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <SubmitButton className="w-full">{isSignup ? 'Зарегистрироваться' : 'Войти'}</SubmitButton>
      <p className="text-center text-sm text-muted">
        {isSignup ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}
        <Link href={`${other}${nextQuery}`} className="text-accent">
          {isSignup ? 'Войти' : 'Зарегистрироваться'}
        </Link>
      </p>
    </form>
  );
}
