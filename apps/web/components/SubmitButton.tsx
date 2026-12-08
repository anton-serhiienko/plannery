'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

/** Pending state of forms submitted via onSubmit (useFormStatus only sees `<form action>`). */
export const FormPendingContext = createContext(false);

const VARIANTS = {
  primary: 'bg-accent text-accent-fg hover:brightness-110',
  secondary: 'bg-surface-2 text-fg hover:bg-line',
  danger: 'bg-transparent text-danger border border-danger/40 hover:bg-danger/10',
} as const;

export function SubmitButton({
  children,
  pendingLabel = 'Сохраняю…',
  variant = 'primary',
  className = '',
}: {
  children: ReactNode;
  pendingLabel?: string;
  variant?: keyof typeof VARIANTS;
  className?: string;
}) {
  const { pending: actionPending } = useFormStatus();
  const pending = useContext(FormPendingContext) || actionPending;
  return (
    <button
      type="submit"
      disabled={pending}
      className={`inline-flex h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold transition disabled:opacity-60 ${VARIANTS[variant]} ${className}`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
