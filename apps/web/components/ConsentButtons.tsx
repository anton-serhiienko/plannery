'use client';

import { useState, useTransition } from 'react';
import type { ActionState } from '@/lib/errors';

export function ConsentButtons({
  canApprove,
  approveLabel,
  onApprove,
  onDeny,
}: {
  canApprove: boolean;
  approveLabel: string;
  onApprove: () => Promise<ActionState>;
  onDeny: () => Promise<ActionState>;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(action: () => Promise<ActionState>) {
    setError(null);
    startTransition(async () => {
      const r = await action();
      if (r && 'error' in r) setError(r.error);
    });
  }

  return (
    <div className="mt-6">
      <div className="flex gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={() => run(onDeny)}
          className="h-11 flex-1 rounded-xl bg-surface-2 px-3 text-sm font-semibold whitespace-nowrap disabled:opacity-60"
        >
          Отклонить
        </button>
        {canApprove ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(onApprove)}
            className="h-11 flex-[1.4] rounded-xl bg-accent px-3 text-sm font-semibold whitespace-nowrap text-accent-fg disabled:opacity-60"
          >
            {pending ? 'Подождите…' : approveLabel}
          </button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
