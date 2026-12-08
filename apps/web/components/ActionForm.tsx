'use client';

import { startTransition, useActionState, useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import type { ActionState } from '@/lib/errors';
import { FormPendingContext } from './SubmitButton';

interface ActionFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  children: ReactNode;
  className?: string;
  /** Clear the inputs after a successful submit (e.g. "add step"). */
  resetOnSuccess?: boolean;
  onSuccess?: () => void;
}

/**
 * A form bound to a server action that shows the action's error message.
 *
 * Once hydrated, onSubmit runs the action itself: React 19 resets an `action` form after every
 * call, failed ones included, which would wipe what the user typed. Calling preventDefault
 * inside a transition makes React skip its own action call and the reset.
 * `action` stays for the moments before hydration: without it the browser falls back to a
 * GET to the current URL, which puts every field (passwords too) into the query string.
 */
export function ActionForm({ action, children, className, resetOnSuccess, onSuccess }: ActionFormProps) {
  const [state, dispatch, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state && 'ok' in state) {
      if (resetOnSuccess) formRef.current?.reset();
      onSuccess?.();
    }
  }, [state, resetOnSuccess, onSuccess]);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(() => dispatch(formData));
  }

  return (
    <form ref={formRef} action={dispatch} onSubmit={handleSubmit} className={className}>
      <FormPendingContext value={pending}>{children}</FormPendingContext>
      {state && 'error' in state ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {state.error}
        </p>
      ) : state?.message ? (
        <p role="status" className="mt-2 text-sm text-muted">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
