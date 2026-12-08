'use client';

import Link from 'next/link';
import { startTransition, useActionState, type FormEvent } from 'react';
import type { ActionState } from '@/lib/errors';
import { FormPendingContext, SubmitButton } from './SubmitButton';
import { inputClass, labelClass } from './ui';

interface AuthFormProps {
  mode: 'login' | 'signup';
  next: string;
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
}

export function AuthForm({ mode, next, action }: AuthFormProps) {
  const [state, dispatch, pending] = useActionState(action, null);
  const isSignup = mode === 'signup';
  const other = isSignup ? '/login' : '/signup';
  const nextQuery = next !== '/' ? `?next=${encodeURIComponent(next)}` : '';

  // Hydrated: onSubmit runs the action so React 19 does not clear the email after a failed
  // attempt. Before hydration `action` makes it a POST; without it the browser would send a GET
  // with the password in the URL.
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(() => dispatch(formData));
  }

  if (state && 'ok' in state && state.message) {
    return <p className="rounded-xl bg-surface p-4 text-sm">{state.message}</p>;
  }

  return (
    <form action={dispatch} onSubmit={handleSubmit} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label htmlFor="email" className={labelClass}>
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          required
          className={inputClass}
        />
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
      <FormPendingContext value={pending}>
        <SubmitButton className="w-full" pendingLabel={isSignup ? 'Регистрация…' : 'Вход…'}>
          {isSignup ? 'Зарегистрироваться' : 'Войти'}
        </SubmitButton>
      </FormPendingContext>
      <p className="text-center text-sm text-muted">
        {isSignup ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}
        <Link href={`${other}${nextQuery}`} className="inline-block py-2 text-accent">
          {isSignup ? 'Войти' : 'Зарегистрироваться'}
        </Link>
      </p>
    </form>
  );
}
