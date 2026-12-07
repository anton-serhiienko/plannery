'use client';

import { useActionState, useEffect, useRef, type ReactNode } from 'react';
import type { ActionState } from '@/lib/errors';

interface ActionFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  children: ReactNode;
  className?: string;
  /** Clear the inputs after a successful submit (e.g. "add step"). */
  resetOnSuccess?: boolean;
  onSuccess?: () => void;
}

/** A form bound to a server action that shows the action's error message. */
export function ActionForm({ action, children, className, resetOnSuccess, onSuccess }: ActionFormProps) {
  const [state, formAction] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state && 'ok' in state) {
      if (resetOnSuccess) formRef.current?.reset();
      onSuccess?.();
    }
  }, [state, resetOnSuccess, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className={className}>
      {children}
      {state && 'error' in state ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
